from __future__ import annotations

import hmac
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit
from ..config import get_settings
from ..db import get_db
from ..deps import get_current_user, limiter_dependency
from ..models import User
from ..ratelimit import SlidingWindowLimiter
from ..security import (
    DUMMY_HASH,
    create_access_token,
    generate_mfa_secret,
    generate_recovery_codes,
    hash_recovery_code,
    mfa_provisioning_uri,
    verify_mfa_totp,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

_limiter: SlidingWindowLimiter | None = None


def get_login_limiter() -> SlidingWindowLimiter:
    global _limiter
    if _limiter is None:
        _limiter = SlidingWindowLimiter(10, 60)
    return _limiter


def reset_login_limiter() -> None:
    global _limiter
    _limiter = None


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=1, max_length=200)
    mfa_code: str | None = Field(default=None, min_length=6, max_length=12)


@router.post("/login", dependencies=[Depends(limiter_dependency(get_login_limiter, "login"))])
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.username == body.username))
    ok = verify_password(body.password, user.password_hash if user else DUMMY_HASH)
    if not user or not ok:
        raise HTTPException(401, "Wrong username or password")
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
    }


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
