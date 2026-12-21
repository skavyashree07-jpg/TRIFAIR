import os
import tempfile

import pytest
from fastapi.testclient import TestClient

# Environment must be set before the app is imported.
_tmp = tempfile.mkdtemp()
os.environ.update(
    TRIFAIR_QR_SECRET="test-qr-secret-0123456789",
    TRIFAIR_JWT_SECRET="trifair-test-only-jwt-secret-2026-32bytes",
    TRIFAIR_PAYMENT_SECRET="test-pay-secret-0123456789",
    TRIFAIR_DB_URL=f"sqlite:///{_tmp}/test.db",
    TRIFAIR_DATA_DIR=os.path.join(os.path.dirname(__file__), "..", "..", "data"),
    TRIFAIR_PLATFORM_FEE_PCT="5",
    GEMINI_API_KEY="",
    GEMINI_MODEL="gemini-3.8-flash",
)


@pytest.fixture(scope="session")
def client():
    from app.db import SessionLocal
    from app.main import app
    import seed

    with TestClient(app) as test_client:
        with SessionLocal() as db:
            seed.seed(db, "demo-pass-123")
        yield test_client
