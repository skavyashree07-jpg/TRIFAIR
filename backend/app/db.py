from __future__ import annotations

from sqlalchemy import create_engine, event, inspect
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import get_settings


class Base(DeclarativeBase):
    pass


_settings = get_settings()
_kwargs = {"connect_args": {"check_same_thread": False}} if _settings.db_url.startswith("sqlite") else {}
engine = create_engine(_settings.db_url, **_kwargs)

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


def init_db() -> None:
    from . import models  # noqa: F401  (register tables)

    Base.metadata.create_all(engine)
    migrations = {
        "products": {"made_on": "VARCHAR(10)"},
        "artisans": {
            "years_experience": "INTEGER",
            "story_consent_status": "VARCHAR(20) NOT NULL DEFAULT 'pending'",
            "photo_consent_status": "VARCHAR(20) NOT NULL DEFAULT 'pending'",
        },
        "users": {"artisan_id": "VARCHAR(40)"},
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


def _backfill_foundation_records() -> None:
    """Create only additive initial versions for existing records; never reset or replace them."""
    from sqlalchemy import select
    from . import audit
    from .models import (
        Artisan, ConsentVersion, NGO, Product, ProductProvenanceVersion,
    )

    with SessionLocal() as db:
        changed = False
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
            (("ngo", n.id, n.consent_status, "ngo_operations", "public") for n in db.scalars(select(NGO))),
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
