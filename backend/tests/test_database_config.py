from __future__ import annotations

from types import SimpleNamespace

import pytest

from app import db


def test_require_postgres_rejects_sqlite_fallback():
    with pytest.raises(RuntimeError, match="not PostgreSQL"):
        db.validate_database_url("sqlite:///./trifair.db", require_postgres=True)


def test_postgres_engine_enables_stale_connection_checks(monkeypatch):
    captured = {}

    def fake_create_engine(url, **kwargs):
        captured["url"] = url
        captured["kwargs"] = kwargs
        return SimpleNamespace()

    monkeypatch.setattr(db, "create_engine", fake_create_engine)
    db.create_app_engine("postgresql://user:pw@db.example/trifair", require_postgres=True)

    assert captured["url"] == "postgresql+psycopg://user:pw@db.example/trifair"
    assert captured["kwargs"]["pool_pre_ping"] is True
    assert captured["kwargs"]["pool_recycle"] == 180
    assert captured["kwargs"]["pool_timeout"] == 5
    assert captured["kwargs"]["connect_args"]["connect_timeout"] == 5
