from __future__ import annotations

from sqlalchemy import create_engine, event, inspect
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import get_settings


class Base(DeclarativeBase):
    pass


_settings = get_settings()
database_url = _settings.db_url

if database_url.startswith("postgres://"):
    database_url = "postgresql+psycopg://" + database_url.removeprefix("postgres://")
elif database_url.startswith("postgresql://"):
    database_url = "postgresql+psycopg://" + database_url.removeprefix("postgresql://")
elif database_url.startswith("postgresql+psycopg2://"):
    database_url = "postgresql+psycopg://" + database_url.removeprefix("postgresql+psycopg2://")

_kwargs = {"connect_args": {"check_same_thread": False}} if database_url.startswith("sqlite") else {}
engine = create_engine(database_url, **_kwargs)

if engine.dialect.name == "sqlite":

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_conn, _):  # enforce foreign keys in SQLite
        dbapi_conn.execute("PRAGMA foreign_keys=ON")


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _make_sqlite_artisan_ngo_optional(target_engine) -> None:
    """Rebuild only the artisan table while preserving rows and dependent IDs."""
    with target_engine.connect() as connection:
        columns = inspect(connection).get_columns("artisans")
    column_names = {column["name"] for column in columns}
    ngo_column = next(column for column in columns if column["name"] == "ngo_id")
    if not ngo_column["nullable"]:
        raw = target_engine.raw_connection()
        cursor = raw.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys = OFF")
            cursor.execute("BEGIN")
            cursor.execute(
                """
                CREATE TABLE artisans_migration (
                    id VARCHAR(40) NOT NULL PRIMARY KEY,
                    ngo_id VARCHAR(40),
                    display_name VARCHAR(120) NOT NULL,
                    village VARCHAR(120) NOT NULL,
                    craft_id VARCHAR(40) NOT NULL,
                    story TEXT NOT NULL,
                    consent_status VARCHAR(20) NOT NULL,
                    consent_updated_at VARCHAR(32),
                    endorsed_by VARCHAR(160),
                    status VARCHAR(20) NOT NULL,
                    archived_at VARCHAR(32),
                    sample BOOLEAN NOT NULL,
                    FOREIGN KEY(ngo_id) REFERENCES ngos(id),
                    FOREIGN KEY(craft_id) REFERENCES crafts(id)
                )
                """
            )
            columns_sql = (
                "id, ngo_id, display_name, village, craft_id, story, consent_status, "
                "consent_updated_at, endorsed_by, status, archived_at, sample"
            )
            consent_timestamp = (
                "consent_updated_at" if "consent_updated_at" in column_names else "NULL"
            )
            archival_timestamp = (
                "archived_at" if "archived_at" in column_names else "NULL"
            )
            cursor.execute(
                f"INSERT INTO artisans_migration ({columns_sql}) "
                "SELECT id, ngo_id, display_name, village, craft_id, story, consent_status, "
                f"{consent_timestamp}, endorsed_by, status, {archival_timestamp}, sample FROM artisans"
            )
            cursor.execute("DROP TABLE artisans")
            cursor.execute("ALTER TABLE artisans_migration RENAME TO artisans")
            violations = cursor.execute("PRAGMA foreign_key_check").fetchall()
            if violations:
                raise RuntimeError("Artisan schema migration found existing foreign-key violations")
            raw.commit()
        except Exception:
            raw.rollback()
            raise
        finally:
            cursor.execute("PRAGMA foreign_keys = ON")
            cursor.close()
            raw.close()


def upgrade_artisan_account_schema(target_engine=engine) -> None:
    """Idempotently add Artisan account links without changing existing records."""
    if target_engine.dialect.name == "sqlite":
        _make_sqlite_artisan_ngo_optional(target_engine)

    with target_engine.begin() as connection:
        inspector = inspect(connection)
        artisan_columns = {column["name"]: column for column in inspector.get_columns("artisans")}
        user_columns = {column["name"] for column in inspector.get_columns("users")}

        if "consent_updated_at" not in artisan_columns:
            connection.exec_driver_sql(
                "ALTER TABLE artisans ADD COLUMN consent_updated_at VARCHAR(32)"
            )

        if target_engine.dialect.name == "postgresql" and not artisan_columns["ngo_id"]["nullable"]:
            connection.exec_driver_sql("ALTER TABLE artisans ALTER COLUMN ngo_id DROP NOT NULL")

        if "artisan_id" not in user_columns:
            connection.exec_driver_sql(
                "ALTER TABLE users ADD COLUMN artisan_id VARCHAR(40) "
                "REFERENCES artisans(id)"
            )
        if "account_status" not in user_columns:
            connection.exec_driver_sql(
                "ALTER TABLE users ADD COLUMN account_status VARCHAR(12) "
                "NOT NULL DEFAULT 'ACTIVE'"
            )
        connection.exec_driver_sql(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_artisan_id ON users (artisan_id)"
        )


def upgrade_product_owner_schema(target_engine=engine) -> None:
    with target_engine.begin() as connection:
        product_columns = {
            column["name"] for column in inspect(connection).get_columns("products")
        }
        if "owner_ngo_id" not in product_columns:
            connection.exec_driver_sql(
                "ALTER TABLE products ADD COLUMN owner_ngo_id VARCHAR(40) "
                "REFERENCES ngos(id)"
            )


def upgrade_archival_schema(target_engine=engine) -> None:
    """Add nullable archival timestamps while preserving existing records."""
    with target_engine.begin() as connection:
        inspector = inspect(connection)
        additions = {
            "artisans": ("archived_at", "VARCHAR(32)"),
            "products": ("archived_at", "VARCHAR(32)"),
            "users": ("disabled_at", "VARCHAR(32)"),
        }
        for table, (column, column_type) in additions.items():
            columns = {item["name"] for item in inspector.get_columns(table)}
            if column not in columns:
                connection.exec_driver_sql(
                    f"ALTER TABLE {table} ADD COLUMN {column} {column_type}"
                )


def init_db() -> None:
    from . import models  # noqa: F401  (register tables)

    Base.metadata.create_all(engine)
    upgrade_artisan_account_schema()
    upgrade_product_owner_schema()
    upgrade_archival_schema()
    models.install_postgresql_audit_protection(engine)
