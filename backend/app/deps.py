from __future__ import annotations

import secrets

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .db import get_db
from .models import Artisan, NGO, User
from .ratelimit import SlidingWindowLimiter
from .security import decode_access_token

bearer = HTTPBearer(auto_error=False)


def new_id(prefix: str) -> str:
    return f"{prefix    }_{secrets.token_hex(5)}"


def client_key(request: Request) -> str:
    # Behind a reverse proxy, configure the proxy to set the real client address.
    return request.client.host if request.client else "unknown"


def limiter_dependency(limiter_getter, name: str):
    def dep(request: Request):
        if not limiter_getter().allow(f"{name}:{client_key(request)}"):
            raise HTTPException(status_code=429, detail="Too many requests. Please wait a minute.")

    return dep


def _user_from_credentials(
    creds: HTTPAuthorizationCredentials | None,
    db: Session,
) -> User | None:
    if not creds:
        return None
    payload = decode_access_token(creds.credentials)
    if not payload:
        return None
    user = db.get(User, payload.get("sub"))
    if user is not None and (
        user.disabled_at is not None
        or (user.role == "artisan" and user.account_status != "ACTIVE")
    ):
        return None
    return user


def get_optional_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User | None:
    user = _user_from_credentials(creds, db)
    if user is not None and user.must_change_password:
        return None
    return user


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    user = _user_from_credentials(creds, db)
    if user is None:
        raise HTTPException(status_code=401, detail="Login required", headers={"WWW-Authenticate": "Bearer"})
    if user.must_change_password:
        raise HTTPException(status_code=403, detail="Change your temporary password before continuing.")
    return user


def get_password_change_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    user = _user_from_credentials(creds, db)
    if user is None:
        raise HTTPException(status_code=401, detail="Login required", headers={"WWW-Authenticate": "Bearer"})
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    return user


def require_ngo(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    if user.role != "ngo" or not user.ngo_id:
        raise HTTPException(status_code=403, detail="NGO only")
    ngo = db.get(NGO, user.ngo_id)
    if ngo is None or ngo.status != "ACTIVE":
        raise HTTPException(status_code=403, detail="NGO account is not active")
    return user


def require_artisan(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    if user.role != "artisan":
        raise HTTPException(status_code=403, detail="Artisan only")
    if user.account_status != "ACTIVE":
        raise HTTPException(status_code=403, detail="Artisan account is not active")
    artisan = db.get(Artisan, user.artisan_id) if user.artisan_id else None
    if artisan is None or artisan.status != "ACTIVE" or artisan.archived_at is not None:
        raise HTTPException(status_code=403, detail="Artisan profile is not active")
    return user


def require_staff(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    """Admin, active NGO user, or active consented artisan."""
    if user.role == "admin":
        return user
    if user.role == "artisan":
        artisan_user = require_artisan(user, db)
        artisan = db.get(Artisan, artisan_user.artisan_id)
        if artisan is None or artisan.consent_status != "consented":
            raise HTTPException(status_code=403, detail="Active artisan consent is required")
        return artisan_user
    return require_ngo(user, db)
