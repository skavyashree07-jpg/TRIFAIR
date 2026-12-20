"""PostgreSQL append-only audit protection tests without a PostgreSQL server."""

from types import SimpleNamespace

from app.models import (
    POSTGRESQL_AUDIT_PROTECTION_FUNCTION,
    POSTGRESQL_AUDIT_PROTECTION_TRIGGERS,
    install_postgresql_audit_protection,
)


class _FakeConnection:
    def __init__(self):
        self.statements = []

    def exec_driver_sql(self, statement):
        self.statements.append(statement)
        return None


class _FakeTransaction:
    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, exc_type, exc_value, traceback):
        return False


class _FakePostgresqlEngine:
    dialect = SimpleNamespace(name="postgresql")

    def __init__(self):
        self.connection = _FakeConnection()

    def begin(self):
        return _FakeTransaction(self.connection)


def test_postgresql_audit_protection_is_installed_for_postgresql():
    engine = _FakePostgresqlEngine()

    install_postgresql_audit_protection(engine)

    assert engine.connection.statements[0] == POSTGRESQL_AUDIT_PROTECTION_FUNCTION
    assert len(engine.connection.statements) == 3
    assert engine.connection.statements[1] in POSTGRESQL_AUDIT_PROTECTION_TRIGGERS
    assert engine.connection.statements[2] in POSTGRESQL_AUDIT_PROTECTION_TRIGGERS


def test_postgresql_audit_protection_is_skipped_for_sqlite():
    engine = SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))

    install_postgresql_audit_protection(engine)


def test_postgresql_audit_ddl_blocks_update_and_delete():
    ddl = "\n".join(
        [POSTGRESQL_AUDIT_PROTECTION_FUNCTION, *POSTGRESQL_AUDIT_PROTECTION_TRIGGERS]
    )

    assert "BEFORE UPDATE ON audit_log" in ddl
    assert "BEFORE DELETE ON audit_log" in ddl
    assert "RAISE EXCEPTION 'audit_log is append-only'" in ddl
    assert "CREATE OR REPLACE FUNCTION prevent_audit_log_mutation" in ddl
