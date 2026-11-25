"""Password hashing (scrypt, standard library) and JWT helpers."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from datetime import datetime, timedelta, timezone

import jwt

from .config import get_settings

_N, _R, _P = 2**14, 8, 1


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=_N, r=_R, p=_P, dklen=32)
    b = lambda x: base64.b64encode(x).decode()
    return f"scrypt${_N}${_R}${_P}${b(salt)}${b(dk)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt, dk = stored.split("$")
        if scheme != "scrypt":
            return False
        expected = base64.b64decode(dk)
        actual = hashlib.scrypt(
            password.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p), dklen=len(expected)
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


# Used to keep login timing similar when the username does not exist.
DUMMY_HASH = hash_password(secrets.token_urlsafe(12))


def create_access_token(user_id: str, role: str, ngo_id: str | None) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {"sub": user_id, "role": role, "ngo": ngo_id, "iat": now, "exp": now + timedelta(hours=s.jwt_hours)}
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256")


def decode_access_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None


def generate_mfa_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _totp(secret: str, timestamp: int | None = None, digits: int = 6) -> str:
    if timestamp is None:
        timestamp = int(time.time())
    counter = timestamp // 30
    key = base64.b32decode(secret + "=" * ((8 - len(secret) % 8) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(value % (10 ** digits)).zfill(digits)


def verify_mfa_totp(secret: str, code: str, timestamp: int | None = None) -> bool:
    if not code or not code.isdigit():
        return False
    timestamp = timestamp if timestamp is not None else int(time.time())
    return any(
        hmac.compare_digest(code, _totp(secret, timestamp + window * 30))
        for window in (-1, 0, 1)
    )


def mfa_provisioning_uri(secret: str, account_name: str) -> str:
    issuer = "TRIFAIR"
    label = f"{issuer}:{account_name}"
    return (
        "otpauth://totp/"
        f"{label}?secret={secret}&issuer={issuer}&algorithm=SHA1&digits=6&period=30"
    )


def generate_recovery_codes(count: int = 10) -> list[str]:
    return [secrets.token_urlsafe(9).replace("-", "").replace("_", "").upper()[:12] for _ in range(count)]


def hash_recovery_code(code: str) -> str:
    return hashlib.sha256(code.upper().replace("-", "").replace(" ", "").encode()).hexdigest()
