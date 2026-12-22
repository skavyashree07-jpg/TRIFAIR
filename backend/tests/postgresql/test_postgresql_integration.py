from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError


EXPECTED_TABLES = {
    "artisans",
    "audit_log",
    "crafts",
    "designs",
    "licences",
    "ngos",
    "orders",
    "payment_events",
    "payout_ledger",
    "products",
    "scan_log",
    "users",
}
def test_database_initialization_and_expected_tables(postgres_engine):
    from app.db import Base

    with postgres_engine.connect() as connection:
        tables = set(
            connection.execute(
                text(
                    "SELECT tablename FROM pg_tables "
                    "WHERE schemaname = 'public'"
                )
            ).scalars()
        )
        assert EXPECTED_TABLES.issubset(tables)
        assert set(Base.metadata.tables) == EXPECTED_TABLES


def test_fresh_demo_seeding_and_repeated_startup(postgres_app, postgres_engine):
    import seed
    from app import main
    from app.db import SessionLocal
    from app.models import Product, Craft

    with SessionLocal() as db:
        if db.scalar(select(Craft.id).limit(1)) is None:
            seed.seed(db, "demo-pass-123")

    main.seed_demo_database_if_empty()
    main.seed_demo_database_if_empty()

    with SessionLocal() as db:
        assert db.scalar(
            select(func.count()).select_from(Craft).where(Craft.sample.is_(True))
        ) == 4
        assert db.scalar(
            select(func.count()).select_from(Product).where(Product.sample.is_(True))
        ) == 9


def test_repeated_startup_preserves_created_records(postgres_app, postgres_engine):
    from decimal import Decimal

    from app.db import SessionLocal, init_db
    from app.models import Artisan, Craft, NGO, Product

    with SessionLocal() as db:
        craft = db.scalar(select(Craft).limit(1))
        assert craft is not None
        db.add_all([
            NGO(
                id="ngo_persistence_test",
                name="Persistence Test NGO",
                region="Test",
                status="ACTIVE",
                sample=False,
            ),
            Artisan(
                id="art_persistence_test",
                ngo_id="ngo_persistence_test",
                display_name="Persistence Test Artisan",
                village="Test",
                craft_id=craft.id,
                consent_status="consented",
                status="ACTIVE",
                sample=False,
            ),
            Product(
                id="prod_persistence_test",
                artisan_id="art_persistence_test",
                owner_ngo_id="ngo_persistence_test",
                craft_id=craft.id,
                title="Persistence Test Product",
                materials=Decimal("1"),
                hours=Decimal("1"),
                rate=Decimal("1"),
                ngo_cost=Decimal("1"),
                shipping=Decimal("1"),
                platform_fee=Decimal("1"),
                qr_token="qr_persistence_test",
                status="VERIFIED",
                sample=False,
            ),
        ])
        db.commit()

    init_db()

    with SessionLocal() as db:
        assert db.get(NGO, "ngo_persistence_test") is not None
        assert db.get(Artisan, "art_persistence_test") is not None
        assert db.get(Product, "prod_persistence_test") is not None


def test_foreign_key_constraints(postgres_engine):
    from app.db import SessionLocal
    from app.models import Artisan

    with SessionLocal() as db:
        orphan = Artisan(
            id="test_orphan_artisan",
            ngo_id="test_missing_ngo",
            display_name="Test Artisan",
            village="Test Village",
            craft_id="test_missing_craft",
            story="Test",
            consent_status="pending",
            status="ACTIVE",
            sample=True,
        )
        db.add(orphan)
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()


def test_audit_insert_allowed_and_mutations_rejected(postgres_engine):
    from app import audit
    from app.db import SessionLocal
    from app.models import AuditLog
    from sqlalchemy.exc import DBAPIError

    with SessionLocal() as db:
        row = audit.append(
            db,
            "postgres-test",
            "admin",
            "postgres_integration_test",
            "test",
            "audit",
            {"result": "ok"},
        )
        db.commit()
        audit_id = row.id

    with SessionLocal() as db:
        with pytest.raises(DBAPIError):
            db.execute(
                text("UPDATE audit_log SET actor = 'changed' WHERE id = :audit_id"),
                {"audit_id": audit_id},
            )
            db.commit()
        db.rollback()

    with SessionLocal() as db:
        with pytest.raises(DBAPIError):
            db.execute(
                text("DELETE FROM audit_log WHERE id = :audit_id"),
                {"audit_id": audit_id},
            )
            db.commit()
        db.rollback()

    with SessionLocal() as db:
        assert db.get(AuditLog, audit_id) is not None


def test_basic_api_functionality(postgres_app):
    with TestClient(postgres_app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200

        login = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "demo-pass-123"},
        )
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

        crafts = client.get("/api/crafts")
        assert crafts.status_code == 200
        assert isinstance(crafts.json(), list)

        admin_queue = client.get("/api/admin/queue", headers=headers)
        assert admin_queue.status_code == 200


def test_artisan_account_registration_and_approval_on_postgresql(postgres_app):
    with TestClient(postgres_app) as client:
        registration = client.post(
            "/api/auth/artisan/register",
            json={
                "username": "postgres_artisan_test",
                "password": "postgres-artisan-test-password",
                "display_name": "PostgreSQL Test Artisan",
                "village": "Sample Village",
                "craft_id": "craft_warli",
            },
        )
        assert registration.status_code == 201
        assert client.post(
            "/api/auth/login",
            json={
                "username": "postgres_artisan_test",
                "password": "postgres-artisan-test-password",
            },
        ).status_code == 403

        admin_login = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "demo-pass-123"},
        )
        admin_headers = {
            "Authorization": f"Bearer {admin_login.json()['access_token']}"
        }
        queue = client.get("/api/admin/queue", headers=admin_headers).json()
        account = next(
            row for row in queue["artisan_accounts"]
            if row["username"] == "postgres_artisan_test"
        )
        approved = client.post(
            f"/api/admin/approve/{account['id']}",
            headers=admin_headers,
            json={"type": "artisan_account"},
        )
        assert approved.status_code == 200

        artisan_login = client.post(
            "/api/auth/login",
            json={
                "username": "postgres_artisan_test",
                "password": "postgres-artisan-test-password",
            },
        )
        assert artisan_login.status_code == 200
        assert artisan_login.json()["role"] == "artisan"
        artisan_headers = {
            "Authorization": f"Bearer {artisan_login.json()['access_token']}"
        }
        assert client.get("/api/artisan/me", headers=artisan_headers).json()["ngo_id"] is None
