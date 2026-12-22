from __future__ import annotations

from types import SimpleNamespace

import pytest

from app import db


def test_require_postgres_rejects_sqlite_fallback():
    with pytest.raises(RuntimeError, match="not PostgreSQL"):
        db.validate_database_url("sqlite:///./trifair.db", require_postgres=True)


def test_missing_database_url_uses_sqlite_default_but_fails_postgres_enforcement(monkeypatch):
    from app import config

    monkeypatch.delenv("TRIFAIR_DB_URL", raising=False)
    default_url, present = config.database_url_from_environment()

    assert present is False
    assert default_url == "sqlite:///./trifair.db"
    with pytest.raises(RuntimeError, match="not PostgreSQL"):
        db.validate_database_url(default_url, require_postgres=True)


def test_whitespace_padded_postgres_url_is_normalized_without_changing_credentials():
    normalized = db.normalize_database_url(
        "  postgresql://user:secret@db.example/trifair  "
    )

    assert normalized == "postgresql+psycopg://user:secret@db.example/trifair"
    assert db.validate_database_url(normalized, require_postgres=True) == normalized


def test_postgres_url_is_accepted_and_sqlite_url_is_rejected():
    postgres_url = "postgresql+psycopg://user:secret@db.example/trifair"
    assert db.validate_database_url(postgres_url, require_postgres=True) == postgres_url

    with pytest.raises(RuntimeError, match="not PostgreSQL"):
        db.validate_database_url("sqlite:///./trifair.db", require_postgres=True)


def test_database_url_diagnostic_logs_presence_and_scheme_without_url(caplog, monkeypatch):
    from app import config

    monkeypatch.setenv(
        "TRIFAIR_DB_URL",
        "postgresql://user:private-password@db.example/trifair",
    )
    raw_url, present = config.database_url_from_environment()
    with caplog.at_level("INFO"):
        db.log_database_url_diagnostic(raw_url, present)

    assert "TRIFAIR_DB_URL present=True scheme=postgresql" in caplog.text
    assert "private-password" not in caplog.text
    assert "db.example" not in caplog.text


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
