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


def database_url_from_environment() -> tuple[str, bool]:
    raw_url = os.environ.get("TRIFAIR_DB_URL")
    if raw_url is None:
        return "sqlite:///./trifair.db", False
    return raw_url, True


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
    require_postgres: bool
    data_dir: Path
    platform_fee_pct: float
    verify_rate_limit_per_min: int
    scan_alert_threshold: int  # scans of one token per hour before it is flagged
    cors_origins: list[str]
    port: int
    jwt_hours: int = 8
    ai_provider: str = "fallback"
    ai_api_url: str | None = None
    ai_api_key: str | None = None
    ai_model: str = "trifair-fallback"
    vision_provider: str = "fallback"
    vision_api_url: str | None = None
    vision_api_key: str | None = None
    vision_model: str = "trifair-fallback"
    upload_dir: Path = Path("./uploads")
    upload_max_bytes: int = 5 * 1024 * 1024
    media_s3_endpoint_url: str | None = None
    media_s3_bucket: str | None = None
    media_s3_access_key_id: str | None = None
    media_s3_secret_access_key: str | None = None
    media_s3_region: str = "auto"
    media_max_image_bytes: int = 10 * 1024 * 1024
    media_max_video_bytes: int = 100 * 1024 * 1024
    public_api_url: str | None = None
    stt_provider: str = "browser"
    stt_api_url: str | None = None
    stt_api_key: str | None = None
    tts_provider: str = "browser"
    tts_api_url: str | None = None
    tts_api_key: str | None = None
    translation_provider: str = "fallback"
    translation_api_url: str | None = None
    translation_api_key: str | None = None
    translation_model: str = "trifair-fallback"


@lru_cache
def get_settings() -> Settings:
    database_url, _ = database_url_from_environment()
    return Settings(
        qr_secret=_secret("TRIFAIR_QR_SECRET"),
        jwt_secret=_secret("TRIFAIR_JWT_SECRET"),
        payment_secret=_secret("TRIFAIR_PAYMENT_SECRET"),
        gemini_api_key=os.environ.get("GEMINI_API_KEY") or None,
        gemini_model=os.environ.get("GEMINI_MODEL", "gemini-3.8-flash"),
        db_url=database_url,
        require_postgres=os.environ.get("TRIFAIR_REQUIRE_POSTGRES", "false").lower() == "true",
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
        ai_provider=os.environ.get("TRIFAIR_AI_PROVIDER", "fallback").lower(),
        ai_api_url=os.environ.get("TRIFAIR_AI_API_URL") or None,
        ai_api_key=os.environ.get("TRIFAIR_AI_API_KEY") or None,
        ai_model=os.environ.get("TRIFAIR_AI_MODEL", "trifair-fallback"),
        vision_provider=os.environ.get("TRIFAIR_VISION_PROVIDER", "fallback").lower(),
        vision_api_url=os.environ.get("TRIFAIR_VISION_API_URL") or None,
        vision_api_key=os.environ.get("TRIFAIR_VISION_API_KEY") or None,
        vision_model=os.environ.get("TRIFAIR_VISION_MODEL", "trifair-fallback"),
        upload_dir=Path(os.environ.get("TRIFAIR_UPLOAD_DIR", "./uploads")),
        upload_max_bytes=int(os.environ.get("TRIFAIR_UPLOAD_MAX_BYTES", str(5 * 1024 * 1024))),
        media_s3_endpoint_url=os.environ.get("TRIFAIR_MEDIA_S3_ENDPOINT_URL") or None,
        media_s3_bucket=os.environ.get("TRIFAIR_MEDIA_S3_BUCKET") or None,
        media_s3_access_key_id=os.environ.get("TRIFAIR_MEDIA_S3_ACCESS_KEY_ID") or None,
        media_s3_secret_access_key=os.environ.get("TRIFAIR_MEDIA_S3_SECRET_ACCESS_KEY") or None,
        media_s3_region=os.environ.get("TRIFAIR_MEDIA_S3_REGION", "auto"),
        media_max_image_bytes=int(
            os.environ.get("TRIFAIR_MEDIA_MAX_IMAGE_BYTES", str(10 * 1024 * 1024))
        ),
        media_max_video_bytes=int(
            os.environ.get("TRIFAIR_MEDIA_MAX_VIDEO_BYTES", str(100 * 1024 * 1024))
        ),
        public_api_url=os.environ.get("TRIFAIR_PUBLIC_API_URL") or None,
        stt_provider=os.environ.get("TRIFAIR_STT_PROVIDER", "browser").lower(),
        stt_api_url=os.environ.get("TRIFAIR_STT_API_URL") or None,
        stt_api_key=os.environ.get("TRIFAIR_STT_API_KEY") or None,
        tts_provider=os.environ.get("TRIFAIR_TTS_PROVIDER", "browser").lower(),
        tts_api_url=os.environ.get("TRIFAIR_TTS_API_URL") or None,
        tts_api_key=os.environ.get("TRIFAIR_TTS_API_KEY") or None,
        translation_provider=os.environ.get("TRIFAIR_TRANSLATION_PROVIDER", "fallback").lower(),
        translation_api_url=os.environ.get("TRIFAIR_TRANSLATION_API_URL") or None,
        translation_api_key=os.environ.get("TRIFAIR_TRANSLATION_API_KEY") or None,
        translation_model=os.environ.get("TRIFAIR_TRANSLATION_MODEL", "trifair-fallback"),
    )
