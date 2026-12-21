from __future__ import annotations

import hmac
import time
from json import JSONDecodeError

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import audit
from ..config import get_settings
from ..db import get_db
from ..deps import get_current_user, get_password_change_user, limiter_dependency, new_id
from ..models import Artisan, Craft, NGO, User
from ..ratelimit import SlidingWindowLimiter
from ..security import (
    DUMMY_HASH,
    create_access_token,
    generate_mfa_secret,
    generate_recovery_codes,
    hash_recovery_code,
    mfa_provisioning_uri,
    verify_mfa_totp,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

_limiter: SlidingWindowLimiter | None = None
_registration_limiter: SlidingWindowLimiter | None = None
_change_password_limiter: SlidingWindowLimiter | None = None


def get_login_limiter() -> SlidingWindowLimiter:
    global _limiter
    if _limiter is None:
        _limiter = SlidingWindowLimiter(10, 60)
    return _limiter


def reset_login_limiter() -> None:
    global _limiter, _registration_limiter
    _limiter = None
    _registration_limiter = None


def get_change_password_limiter() -> SlidingWindowLimiter:
    global _change_password_limiter
    if _change_password_limiter is None:
        _change_password_limiter = SlidingWindowLimiter(10, 60)
    return _change_password_limiter


def reset_change_password_limiter() -> None:
    global _change_password_limiter
    _change_password_limiter = None


def get_registration_limiter() -> SlidingWindowLimiter:
    global _registration_limiter
    if _registration_limiter is None:
        _registration_limiter = SlidingWindowLimiter(5, 3600)
    return _registration_limiter


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=60)
    password: SecretStr = Field(min_length=1, max_length=200)
    mfa_code: str | None = Field(default=None, min_length=6, max_length=12)


class ChangePasswordIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: SecretStr = Field(min_length=1, max_length=200)
    new_password: SecretStr = Field(min_length=12, max_length=200)

    @model_validator(mode="after")
    def require_different_password(self):
        if self.current_password.get_secret_value() == self.new_password.get_secret_value():
            raise ValueError("Choose a password different from the temporary password")
        return self


async def _parse_change_password_body(request: Request) -> ChangePasswordIn:
    try:
        return ChangePasswordIn.model_validate(await request.json())
    except (JSONDecodeError, UnicodeDecodeError, ValidationError):
        raise HTTPException(422, "Invalid password change details.") from None


async def _parse_login_body(request: Request) -> LoginIn:
    try:
        return LoginIn.model_validate(await request.json())
    except (JSONDecodeError, UnicodeDecodeError, ValidationError):
        raise HTTPException(422, "Invalid login details.") from None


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


@router.post(
    "/login",
    dependencies=[Depends(limiter_dependency(get_login_limiter, "login"))],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {
                    "schema": LoginIn.model_json_schema(),
                }
            },
        }
    },
)
async def login(request: Request, db: Session = Depends(get_db)):
    body = await _parse_login_body(request)
    username = body.username.strip().lower()
    user = db.scalar(select(User).where(func.lower(func.trim(User.username)) == username))
    ok = verify_password(body.password.get_secret_value(), user.password_hash if user else DUMMY_HASH)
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
        if artisan is None or artisan.status != "ACTIVE" or artisan.archived_at is not None:
            raise HTTPException(403, "Artisan profile is not active.")
    if user.role == "ngo":
        ngo = db.get(NGO, user.ngo_id) if user.ngo_id else None
        if ngo is None or ngo.status != "ACTIVE":
            raise HTTPException(403, "NGO account is not active.")
    if user.mfa_enabled:
        if not body.mfa_code:
            raise HTTPException(401, "MFA code required")
        accepted = False
        if len(body.mfa_code) == 6 and verify_mfa_totp(user.mfa_secret or "", body.mfa_code):
            current_code = f"{body.mfa_code}:{int(time.time()) // 30}"
            if hmac.compare_digest(current_code, user.mfa_last_code or ""):
                raise HTTPException(401, "MFA code replay detected")
            user.mfa_last_code = current_code
            accepted = True
        else:
            recovery_hash = hash_recovery_code(body.mfa_code)
            remaining = [item for item in (user.mfa_recovery_codes or []) if item != recovery_hash]
            if recovery_hash in (user.mfa_recovery_codes or []):
                user.mfa_recovery_codes = remaining
                accepted = True
        if not accepted:
            raise HTTPException(401, "Invalid MFA code")
    audit.append(db, user.username, user.role, "login", "user", user.id)
    db.commit()
    return {
        "access_token": create_access_token(user.id, user.role, user.ngo_id),
        "token_type": "bearer", "role": user.role, "ngo_id": user.ngo_id, "artisan_id": user.artisan_id,
        "expires_in_hours": get_settings().jwt_hours,
        "must_change_password": user.must_change_password,
    }


@router.post(
    "/change-password",
    dependencies=[
        Depends(limiter_dependency(get_change_password_limiter, "change-password"))
    ],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {
                    "schema": ChangePasswordIn.model_json_schema(),
                }
            },
        }
    },
)
async def change_password(
    request: Request,
    user: User = Depends(get_password_change_user),
    db: Session = Depends(get_db),
):
    body = await _parse_change_password_body(request)
    if not user.must_change_password:
        raise HTTPException(409, "No temporary password change is required.")
    current_password = body.current_password.get_secret_value()
    new_password = body.new_password.get_secret_value()
    if not verify_password(current_password, user.password_hash):
        raise HTTPException(401, "Current password is incorrect.")

    user.password_hash = hash_password(new_password)
    user.must_change_password = False
    audit.append(
        db,
        user.username,
        user.role,
        "temporary_password_changed",
        "user",
        user.id,
    )
    db.commit()
    return {"changed": True}


class MFAVerifyIn(BaseModel):
    code: str = Field(min_length=6, max_length=6)


@router.post("/mfa/enroll")
def enroll_mfa(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.mfa_enabled:
        raise HTTPException(409, "MFA is already enabled")
    secret = generate_mfa_secret()
    user.mfa_secret = secret
    audit.append(db, user.username, user.role, "mfa_enrollment_started", "user", user.id)
    db.commit()
    return {
        "provisioning_uri": mfa_provisioning_uri(secret, user.username),
        "secret": secret,
        "message": "Store this secret securely. Confirm it with a TOTP code before MFA becomes active.",
    }


@router.post("/mfa/confirm")
def confirm_mfa(body: MFAVerifyIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not user.mfa_secret:
        raise HTTPException(409, "Start MFA enrollment first")
    if not verify_mfa_totp(user.mfa_secret, body.code):
        raise HTTPException(401, "Invalid MFA code")
    recovery_plain = generate_recovery_codes()
    user.mfa_recovery_codes = [hash_recovery_code(code) for code in recovery_plain]
    user.mfa_enabled = True
    user.mfa_last_code = None
    audit.append(db, user.username, user.role, "mfa_enabled", "user", user.id)
    db.commit()
    return {
        "enabled": True,
        "recovery_codes": recovery_plain,
        "warning": "Recovery codes are shown once. Store them securely.",
    }


@router.post("/mfa/disable")
def disable_mfa(body: MFAVerifyIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not user.mfa_enabled or not user.mfa_secret:
        return {"enabled": False}
    if not verify_mfa_totp(user.mfa_secret, body.code):
        raise HTTPException(401, "Invalid MFA code")
    user.mfa_enabled = False
    user.mfa_secret = None
    user.mfa_recovery_codes = []
    user.mfa_last_code = None
    audit.append(db, user.username, user.role, "mfa_disabled", "user", user.id)
    db.commit()
    return {"enabled": False}
