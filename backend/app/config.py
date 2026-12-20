"""Settings read from environment variables. No secrets live in code."""
from __future__ import annotations

import os
from dataclasses import dataclass
from dotenv import load_dotenv
from functools import lru_cache
from pathlib import Path

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

class ConfigError(RuntimeError):
    pass


def _secret(name: str) -> str:
    value = os.environ.get(name, "")
    if len(value) < 16:
        raise ConfigError(
            f"{name} must be set to a random string of at least 16 characters "
            "(see .env.example)."
        )
    return value


@dataclass(frozen=True)
class Settings:
    qr_secret: str
    jwt_secret: str
    payment_secret: str
    gemini_api_key: str | None
    gemini_model: str
    db_url: str
    data_dir: Path
    platform_fee_pct: float
    verify_rate_limit_per_min: int
    scan_alert_threshold: int  # scans of one token per hour before it is flagged
    cors_origins: list[str]
    port: int
    jwt_hours: int = 8


@lru_cache
def get_settings() -> Settings:
    return Settings(
        qr_secret=_secret("TRIFAIR_QR_SECRET"),
        jwt_secret=_secret("TRIFAIR_JWT_SECRET"),
        payment_secret=_secret("TRIFAIR_PAYMENT_SECRET"),
        gemini_api_key=os.environ.get("GEMINI_API_KEY") or None,
        gemini_model=os.environ.get("GEMINI_MODEL", "gemini-3.8-flash"),
        db_url=os.environ.get("TRIFAIR_DB_URL", "sqlite:///./trifair.db"),
        data_dir=Path(os.environ.get("TRIFAIR_DATA_DIR", "../data")),
        platform_fee_pct=float(os.environ.get("TRIFAIR_PLATFORM_FEE_PCT", "5")),
        verify_rate_limit_per_min=int(os.environ.get("TRIFAIR_VERIFY_RATE_LIMIT", "30")),
        scan_alert_threshold=int(os.environ.get("TRIFAIR_SCAN_ALERT_THRESHOLD", "20")),
        cors_origins=[
            o.strip()
            for o in os.environ.get(
                "TRIFAIR_CORS_ORIGINS",
                "http://localhost:8080,http://127.0.0.1:8080,http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
            ).split(",")
            if o.strip()
        ],
        port=int(os.environ.get("TRIFAIR_PORT", "8001")),
    )
