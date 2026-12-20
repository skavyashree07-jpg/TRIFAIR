from __future__ import annotations

import os
import sys

import pytest
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker


TEST_HOST = "172.17.160.1"
TEST_PORT = 5432
TEST_DATABASE = "trifair_test"
TEST_USERNAME = "trifair_test_user"


def _validated_test_url() -> str:
    raw_url = os.environ.get("TEST_DATABASE_URL")
    if not raw_url:
        raise pytest.UsageError(
            "TEST_DATABASE_URL is required; TRIFAIR_DB_URL is never used as a PostgreSQL test fallback"
        )

    try:
        parsed = make_url(raw_url)
    except Exception as exc:
        raise pytest.UsageError("TEST_DATABASE_URL is not a valid SQLAlchemy database URL") from exc

    if parsed.drivername not in ("postgresql", "postgresql+psycopg"):
        raise pytest.UsageError("TEST_DATABASE_URL must use PostgreSQL")
    if parsed.host != TEST_HOST or parsed.port != TEST_PORT:
        raise pytest.UsageError("TEST_DATABASE_URL must use 172.17.160.1:5432")
    if parsed.database != TEST_DATABASE:
        raise pytest.UsageError("TEST_DATABASE_URL must use database trifair_test")
    if parsed.username != TEST_USERNAME:
        raise pytest.UsageError("TEST_DATABASE_URL must use the dedicated test database user")
    if not parsed.password:
        raise pytest.UsageError("TEST_DATABASE_URL must include a password")
    if parsed.query:
        raise pytest.UsageError("TEST_DATABASE_URL must not contain a query string")

    return raw_url


def _assert_isolated_database(target_engine) -> None:
    if target_engine.dialect.name != "postgresql":
        raise pytest.UsageError("The application engine is not PostgreSQL")
    if (
        target_engine.url.host != TEST_HOST
        or target_engine.url.port != TEST_PORT
        or target_engine.url.database != TEST_DATABASE
        or target_engine.url.username != TEST_USERNAME
    ):
        raise pytest.UsageError("The application engine is not configured for the dedicated local test database")

    with target_engine.connect() as connection:
        identity = connection.execute(
            text("SELECT current_database(), current_user, current_schema()")
        ).one()
        if identity != (TEST_DATABASE, TEST_USERNAME, "public"):
            raise pytest.UsageError(
                "Connected outside the dedicated test database identity and public schema"
            )


@pytest.fixture(scope="session")
def postgres_engine():
    test_url = _validated_test_url()
    os.environ["TRIFAIR_DB_URL"] = test_url
    os.environ["TRIFAIR_QR_SECRET"] = "test-qr-secret-0123456789"
    os.environ["TRIFAIR_JWT_SECRET"] = "trifair-test-only-jwt-secret-2026-32bytes"
    os.environ["TRIFAIR_PAYMENT_SECRET"] = "test-pay-secret-0123456789"
    os.environ["TRIFAIR_DEMO_PASSWORD"] = "demo-pass-123"
    os.environ["TRIFAIR_AUTO_SEED"] = "true"
    os.environ["TRIFAIR_PLATFORM_FEE_PCT"] = "5"
    os.environ["TRIFAIR_DATA_DIR"] = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "..", "data")
    )

    if "app.db" in sys.modules:
        raise pytest.UsageError(
            "app.db was imported before PostgreSQL test configuration; refusing an unsafe database setup"
        )

    from app.config import get_settings

    get_settings.cache_clear()
    from app.db import Base, engine, init_db
    from app import models

    _assert_isolated_database(engine)

    with engine.begin() as connection:
        Base.metadata.drop_all(connection)
        connection.exec_driver_sql(
            "DROP FUNCTION IF EXISTS prevent_audit_log_mutation() CASCADE"
        )

    init_db()

    yield engine

    _assert_isolated_database(engine)
    with engine.begin() as connection:
        Base.metadata.drop_all(connection)
        connection.exec_driver_sql(
            "DROP FUNCTION IF EXISTS prevent_audit_log_mutation() CASCADE"
        )
    engine.dispose()


@pytest.fixture(scope="session")
def postgres_session_factory(postgres_engine):
    from app.db import SessionLocal

    factory = sessionmaker(bind=postgres_engine, expire_on_commit=False)
    yield factory


@pytest.fixture(scope="module")
def postgres_app(postgres_engine):
    import seed
    from app.db import SessionLocal
    from app.main import app
    from app.models import Craft

    with SessionLocal() as db:
        if db.scalar(select(Craft.id).limit(1)) is None:
            seed.seed(db, "demo-pass-123")

    yield app
