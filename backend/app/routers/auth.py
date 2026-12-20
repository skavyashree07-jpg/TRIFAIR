from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import audit
from ..config import get_settings
from ..db import get_db
from ..deps import limiter_dependency, new_id
from ..models import Artisan, Craft, User
from ..ratelimit import SlidingWindowLimiter
from ..security import DUMMY_HASH, create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])

_limiter: SlidingWindowLimiter | None = None
_registration_limiter: SlidingWindowLimiter | None = None


def get_login_limiter() -> SlidingWindowLimiter:
    global _limiter
    if _limiter is None:
        _limiter = SlidingWindowLimiter(10, 60)
    return _limiter


def reset_login_limiter() -> None:
    global _limiter, _registration_limiter
    _limiter = None
    _registration_limiter = None


def get_registration_limiter() -> SlidingWindowLimiter:
    global _registration_limiter
    if _registration_limiter is None:
        _registration_limiter = SlidingWindowLimiter(5, 3600)
    return _registration_limiter


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=1, max_length=200)


class ArtisanRegistrationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=3, max_length=60, pattern=r"^[A-Za-z0-9._-]+$")
    password: str = Field(min_length=12, max_length=200)
    existing_artisan_id: str | None = Field(default=None, min_length=1, max_length=40)
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    village: str | None = Field(default=None, min_length=1, max_length=120)
    craft_id: str | None = Field(default=None, min_length=1, max_length=40)
    story: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def require_new_or_existing_profile(self):
        profile_fields = (self.display_name, self.village, self.craft_id)
        if self.existing_artisan_id:
            if any(value is not None for value in profile_fields) or self.story:
                raise ValueError("Provide either an existing artisan ID or new profile details")
        elif not all(value and value.strip() for value in profile_fields):
            raise ValueError("New Artisan registration requires display_name, village and craft_id")
        return self


@router.post(
    "/artisan/register",
    status_code=201,
    dependencies=[Depends(limiter_dependency(get_registration_limiter, "artisan-registration"))],
)
def register_artisan(body: ArtisanRegistrationIn, db: Session = Depends(get_db)):
    username = body.username.strip().lower()
    if db.scalar(select(User.id).where(func.lower(User.username) == username)):
        raise HTTPException(409, "Username is already in use")

    if body.existing_artisan_id:
        artisan = db.get(Artisan, body.existing_artisan_id)
        if artisan is None:
            raise HTTPException(404, "Artisan profile not found")
        if artisan.status != "ACTIVE" or artisan.archived_at is not None:
            raise HTTPException(409, "Only an active artisan profile can be linked")
        if db.scalar(select(User.id).where(User.artisan_id == artisan.id)):
            raise HTTPException(409, "This artisan profile already has an account")
    else:
        if not body.display_name or not body.village or not body.craft_id:
            raise HTTPException(422, "New Artisan registration requires profile details")
        craft = db.get(Craft, body.craft_id)
        if craft is None:
            raise HTTPException(422, "Unknown craft_id")
        artisan = Artisan(
            id=new_id("art"),
            ngo_id=None,
            display_name=body.display_name.strip(),
            village=body.village.strip(),
            craft_id=craft.id,
            story=body.story.strip(),
            consent_status="pending",
            status="PENDING",
            sample=False,
        )
        db.add(artisan)
        db.flush()

    user = User(
        id=new_id("user"),
        username=username,
        password_hash=hash_password(body.password),
        role="artisan",
        ngo_id=None,
        artisan_id=artisan.id,
        account_status="PENDING",
    )
    db.add(user)
    audit.append(
        db,
        username,
        "artisan",
        "artisan_account_requested",
        "user",
        user.id,
        {"artisan_id": artisan.id, "existing_profile": body.existing_artisan_id is not None},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Username or artisan profile is already linked") from None
    return {
        "status": user.account_status,
        "message": "Registration submitted. An administrator must approve the account before sign-in.",
    }


@router.post("/login", dependencies=[Depends(limiter_dependency(get_login_limiter, "login"))])
def login(body: LoginIn, db: Session = Depends(get_db)):
    username = body.username.strip().lower()
    user = db.scalar(select(User).where(func.lower(func.trim(User.username)) == username))
    ok = verify_password(body.password, user.password_hash if user else DUMMY_HASH)
    if not user or not ok:
        raise HTTPException(401, "Wrong username or password")
    if user.disabled_at is not None:
        raise HTTPException(403, "This account has been disabled.")
    if user.role == "artisan":
        if user.account_status == "PENDING":
            raise HTTPException(403, "Artisan account is pending administrator approval.")
        if user.account_status == "REJECTED":
            raise HTTPException(403, "Artisan account request was not approved. Contact your NGO.")
        if user.account_status != "ACTIVE":
            raise HTTPException(403, "Artisan account is not active.")
        artisan = db.get(Artisan, user.artisan_id) if user.artisan_id else None
        if artisan is None or artisan.status != "ACTIVE":
            raise HTTPException(403, "Artisan profile is not active.")
    audit.append(db, user.username, user.role, "login", "user", user.id)
    db.commit()
    return {
        "access_token": create_access_token(user.id, user.role, user.ngo_id),
        "token_type": "bearer", "role": user.role, "ngo_id": user.ngo_id,
        "artisan_id": user.artisan_id,
        "expires_in_hours": get_settings().jwt_hours,
    }
