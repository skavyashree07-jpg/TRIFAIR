from __future__ import annotations

import logging

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import database_url_from_environment, get_settings


class Base(DeclarativeBase):
    pass


def normalize_database_url(database_url: str) -> str:
    database_url = database_url.strip()
    if database_url.startswith("postgres://"):
        return "postgresql+psycopg://" + database_url.removeprefix("postgres://")
    if database_url.startswith("postgresql://"):
        return "postgresql+psycopg://" + database_url.removeprefix("postgresql://")
    if database_url.startswith("postgresql+psycopg2://"):
        return "postgresql+psycopg://" + database_url.removeprefix("postgresql+psycopg2://")
    return database_url


def database_url_scheme(database_url: str | None) -> str:
    if database_url is None:
        return "missing"
    value = database_url.strip()
    scheme, separator, _ = value.partition(":")
    if not separator or not scheme:
        return "unknown"
    return scheme.lower()


def log_database_url_diagnostic(database_url: str, present: bool) -> None:
    logger.info(
        "TRIFAIR_DB_URL present=%s scheme=%s",
        present,
        database_url_scheme(database_url if present else None),
    )


def validate_database_url(database_url: str, require_postgres: bool) -> str:
    normalized = normalize_database_url(database_url)
    if require_postgres and not normalized.startswith(("postgresql+", "postgresql://")):
        raise RuntimeError("TRIFAIR_REQUIRE_POSTGRES is enabled but the database URL is not PostgreSQL")
    return normalized


def create_app_engine(database_url: str, require_postgres: bool = False):
    normalized = validate_database_url(database_url, require_postgres)
    if normalized.startswith("sqlite"):
        return create_engine(normalized, connect_args={"check_same_thread": False})
    return create_engine(
        normalized,
        pool_pre_ping=True,
        pool_recycle=180,
        pool_timeout=5,
        connect_args={"connect_timeout": 5},
    )


logger = logging.getLogger(__name__)
_settings = get_settings()
database_url, database_url_present = database_url_from_environment()
log_database_url_diagnostic(database_url, database_url_present)
database_url = validate_database_url(database_url, _settings.require_postgres)
engine = create_app_engine(database_url, _settings.require_postgres)


def log_database_diagnostic(stage: str) -> None:
    from . import models  # noqa: F401  (register all application tables)

    expected = set(Base.metadata.tables)
    present = set(inspect(engine).get_table_names())
    missing = sorted(expected - present)
    logger.info(
        "TRIFAIR database diagnostic stage=%s dialect=%s database=%s "
        "expected_tables=%d present_tables=%d missing_tables=%s",
        stage,
        engine.dialect.name,
        engine.url.database or "unknown",
        len(expected),
        len(expected & present),
        ",".join(missing) or "none",
    )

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


def database_is_reachable() -> bool:
    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
    return True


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
                    years_experience INTEGER,
                    story_consent_status VARCHAR(20) NOT NULL DEFAULT 'pending',
                    photo_consent_status VARCHAR(20) NOT NULL DEFAULT 'pending',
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
                "id, ngo_id, display_name, village, craft_id, story, years_experience, "
                "story_consent_status, photo_consent_status, consent_status, "
                "consent_updated_at, endorsed_by, status, archived_at, sample"
            )
            years_experience = (
                "years_experience" if "years_experience" in column_names else "NULL"
            )
            story_consent = (
                "story_consent_status"
                if "story_consent_status" in column_names
                else "'pending'"
            )
            photo_consent = (
                "photo_consent_status"
                if "photo_consent_status" in column_names
                else "'pending'"
            )
            consent_timestamp = (
                "consent_updated_at" if "consent_updated_at" in column_names else "NULL"
            )
            archival_timestamp = (
                "archived_at" if "archived_at" in column_names else "NULL"
            )
            cursor.execute(
                f"INSERT INTO artisans_migration ({columns_sql}) "
                "SELECT id, ngo_id, display_name, village, craft_id, story, "
                f"{years_experience}, {story_consent}, {photo_consent}, consent_status, "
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
    """Idempotently upgrade Artisan and NGO account links without replacing data."""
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
        if "must_change_password" not in user_columns:
            connection.exec_driver_sql(
                "ALTER TABLE users ADD COLUMN must_change_password "
                "BOOLEAN NOT NULL DEFAULT FALSE"
            )
        connection.exec_driver_sql(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_artisan_id ON users (artisan_id)"
        )
        duplicate_ngo_account = connection.exec_driver_sql(
            "SELECT ngo_id FROM users WHERE ngo_id IS NOT NULL "
            "GROUP BY ngo_id HAVING COUNT(*) > 1 LIMIT 1"
        ).first()
        if duplicate_ngo_account:
            raise RuntimeError(
                "Cannot enforce one login account per NGO: duplicate ngo_id "
                f"{duplicate_ngo_account[0]!r} exists and requires manual reconciliation."
            )
        connection.exec_driver_sql(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_ngo_id "
            "ON users (ngo_id) WHERE ngo_id IS NOT NULL"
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
    migrations = {
        "products": {"made_on": "VARCHAR(10)"},
        "listing_submissions": {"images": "JSON"},
        "artisans": {
            "years_experience": "INTEGER",
            "story_consent_status": "VARCHAR(20) NOT NULL DEFAULT 'pending'",
            "photo_consent_status": "VARCHAR(20) NOT NULL DEFAULT 'pending'",
        },
        "users": {
            "artisan_id": "VARCHAR(40)",
            "mfa_secret": "VARCHAR(64)",
            "mfa_enabled": "BOOLEAN NOT NULL DEFAULT 0",
            "mfa_recovery_codes": "JSON",
            "mfa_last_code": "VARCHAR(12)",
        },
        "product_media": {
            "content_type": "VARCHAR(100) NOT NULL DEFAULT 'image/jpeg'",
            "position": "INTEGER NOT NULL DEFAULT 0",
            "status": "VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'",
            "size_bytes": "INTEGER NOT NULL DEFAULT 0",
        },
    }
    inspector = inspect(engine)
    for table, additions in migrations.items():
        if table not in inspector.get_table_names():
            continue
        columns = {column["name"] for column in inspector.get_columns(table)}
        for column, sql_type in additions.items():
            if column not in columns:
                with engine.begin() as connection:
                    connection.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {column} {sql_type}")
    if "users" in inspector.get_table_names() and "artisan_id" in {
        column["name"] for column in inspect(engine).get_columns("users")
    }:
        with engine.begin() as connection:
            connection.exec_driver_sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_artisan_id "
                "ON users (artisan_id) WHERE artisan_id IS NOT NULL"
            )
    if "product_provenance_versions" in inspector.get_table_names():
        with engine.begin() as connection:
            connection.exec_driver_sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_product_provenance_version "
                "ON product_provenance_versions (product_id, version)"
            )
    _backfill_foundation_records()
    models.install_postgresql_audit_protection(engine)


def _backfill_foundation_records() -> None:
    """Create only additive initial versions for existing records; never reset or replace them."""
    from sqlalchemy import select
    from . import audit
    from .models import (
        Artisan, ArtisanStory, ConsentVersion, Craft, CraftKnowledge,
        KnowledgeRelationship, NGO, Product, ProductProvenanceVersion,
    )

    with SessionLocal() as db:
        changed = False
        for craft in db.scalars(select(Craft)):
            if db.scalar(select(CraftKnowledge.id).where(CraftKnowledge.craft_id == craft.id).limit(1)):
                continue
            db.add(CraftKnowledge(
                id=f"knowledge_{craft.id}",
                craft_id=craft.id,
                title=f"{craft.name} heritage note",
                summary=f"Demonstration heritage summary for {craft.name}. Community review required.",
                production_steps=list(craft.steps),
                care_instructions=["Store appropriately for the material.", "Clean gently.", "Keep away from prolonged direct heat or sunlight."],
                source_references=["Community-reviewed source required"],
                consent_status=craft.consent_status,
                sensitivity="PUBLIC",
                sample=True,
            ))
            if not db.scalar(select(KnowledgeRelationship.id).where(
                KnowledgeRelationship.source_type == "craft",
                KnowledgeRelationship.source_id == craft.id,
            ).limit(1)):
                db.add(KnowledgeRelationship(
                    id=f"relationship_{craft.id}",
                    source_type="craft",
                    source_id=craft.id,
                    target_type="region",
                    target_id=craft.region,
                    relationship="originates_from",
                    consent_status=craft.consent_status,
                    source_reference="Startup backfill",
                ))
            changed = True

        for artisan in db.scalars(select(Artisan)):
            if db.scalar(select(ArtisanStory.id).where(ArtisanStory.artisan_id == artisan.id).limit(1)):
                continue
            db.add(ArtisanStory(
                id=f"story_{artisan.id}",
                artisan_id=artisan.id,
                title=f"Demonstration journey for {artisan.display_name}",
                story=f"{artisan.display_name} is a fictional sample artisan. Its story illustrates NGO-supported digital access and transparent pricing.",
                challenges=["Digital listing creation", "Transparent costing", "Marketplace visibility"],
                ngo_support="The linked NGO supports onboarding, listing review and fulfilment coordination.",
                consent_status=artisan.story_consent_status,
                sample=True,
            ))
            changed = True
        for product in db.scalars(select(Product)):
            if db.scalar(select(ProductProvenanceVersion.id).where(
                ProductProvenanceVersion.product_id == product.id
            ).limit(1)):
                continue
            artisan = db.get(Artisan, product.artisan_id)
            ngo = db.get(NGO, artisan.ngo_id) if artisan else None
            snapshot = {
                "product_name": product.title,
                "artisan_id": product.artisan_id,
                "ngo_id": ngo.id if ngo else None,
                "product_status": product.status,
                "artisan_status": artisan.status if artisan else None,
                "ngo_status": ngo.status if ngo else None,
                "consent_status": artisan.consent_status if artisan else None,
                "sample": product.sample,
            }
            db.add(ProductProvenanceVersion(
                id=f"pv_{product.id}",
                product_id=product.id,
                version=1,
                status=product.status,
                snapshot=snapshot,
                source="startup_migration",
                created_by="system",
                created_at=audit.now_iso(),
            ))
            changed = True

        targets = (
            (("artisan", a.id, a.consent_status, "artisan_profile", "public") for a in db.scalars(select(Artisan))),
        )
        for rows in targets:
            for target_type, target_id, status, purpose, visibility in rows:
                if db.scalar(select(ConsentVersion.id).where(
                    ConsentVersion.target_type == target_type,
                    ConsentVersion.target_id == target_id,
                ).limit(1)):
                    continue
                db.add(ConsentVersion(
                    id=f"cv_{target_type}_{target_id}",
                    target_type=target_type,
                    target_id=target_id,
                    version=1,
                    status=status,
                    purpose=purpose,
                    visibility=visibility,
                    effective_from=audit.now_iso(),
                    created_by="system",
                    source="startup_migration",
                ))
                changed = True
        if changed:
            db.commit()
