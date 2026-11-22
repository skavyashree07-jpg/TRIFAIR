from types import SimpleNamespace

import pytest

import seed
from app.security import verify_password


def test_reset_demo_admin_password_changes_only_admin_credentials(monkeypatch):
    admin = SimpleNamespace(
        id="user_admin",
        username="admin",
        role="admin",
        password_hash="old-hash",
    )
    saved = {"committed": False, "audit": None}

    class FakeSession:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

        def scalar(self, _query):
            return admin

        def commit(self):
            saved["committed"] = True

    monkeypatch.setattr(seed, "init_db", lambda: None)
    monkeypatch.setattr(seed, "SessionLocal", FakeSession)
    monkeypatch.setattr(
        seed.audit,
        "append",
        lambda *args: saved.update(audit=args[1:]),
    )

    seed.reset_demo_admin_password("a-safe-demo-password")

    assert verify_password("a-safe-demo-password", admin.password_hash)
    assert saved["committed"] is True
    assert saved["audit"] == ("local_cli", "admin", "admin_password_reset", "user", "user_admin")


def test_reset_demo_admin_password_rejects_short_password():
    with pytest.raises(ValueError, match="at least 12 characters"):
        seed.reset_demo_admin_password("too-short")
