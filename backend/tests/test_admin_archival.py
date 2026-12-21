from __future__ import annotations

from decimal import Decimal

import pytest
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import sessionmaker

from app import audit, qr
from app.config import get_settings
from app.db import Base, SessionLocal, upgrade_archival_schema
from app.models import (
    Artisan,
    ArtisanNGORelationship,
    AuditLog,
    Craft,
    NGO,
    Order,
    PaymentEvent,
    PayoutLedger,
    Product,
    ScanLog,
    User,
)
from app.removal_targets import (
    LAKSHMI_ARTISAN_IDS,
    LAKSHMI_CONFIRMATION_PHRASE,
    LAKSHMI_PRODUCT_ID,
)
from app.security import hash_password


def _cleanup_synthetic_targets() -> None:
    with SessionLocal() as db:
        target_user = db.get(User, "user_a06c5c6a3d")
        if target_user and target_user.artisan_id not in LAKSHMI_ARTISAN_IDS:
            raise AssertionError("Synthetic target user ID is linked to an unrelated profile.")

        product_ids = list(
            db.scalars(
                select(Product.id).where(
                    or_(
                        Product.id == LAKSHMI_PRODUCT_ID,
                        Product.artisan_id.in_(LAKSHMI_ARTISAN_IDS),
                    )
                )
            )
        )
        order_ids = list(
            db.scalars(select(Order.id).where(Order.product_id.in_(product_ids)))
        ) if product_ids else []
        db.execute(
            delete(PaymentEvent).where(PaymentEvent.order_id.in_(order_ids))
        )
        db.execute(
            delete(PayoutLedger).where(
                or_(
                    PayoutLedger.artisan_id.in_(LAKSHMI_ARTISAN_IDS),
                    PayoutLedger.order_id.in_(order_ids),
                )
            )
        )
        db.execute(delete(ScanLog).where(ScanLog.product_id.in_(product_ids)))
        db.execute(delete(Order).where(Order.product_id.in_(product_ids)))
        db.execute(
            delete(Product).where(
                or_(
                    Product.id == LAKSHMI_PRODUCT_ID,
                    Product.artisan_id.in_(LAKSHMI_ARTISAN_IDS),
                )
            )
        )
        db.execute(
            delete(ArtisanNGORelationship).where(
                ArtisanNGORelationship.artisan_id.in_(LAKSHMI_ARTISAN_IDS)
            )
        )
        db.execute(
            delete(User).where(
                or_(
                    User.id == "user_a06c5c6a3d",
                    User.artisan_id.in_(LAKSHMI_ARTISAN_IDS),
                )
            )
        )
        db.execute(delete(Artisan).where(Artisan.id.in_(LAKSHMI_ARTISAN_IDS)))
        db.commit()


@pytest.fixture
def synthetic_removal_records(client):
    from app.routers import auth, verify

    auth.reset_login_limiter()
    verify.reset_verify_limiter()
    _cleanup_synthetic_targets()

    with SessionLocal() as db:
        independent = Artisan(
            id="art_3ae823db68",
            ngo_id=None,
            display_name="Lakshmi Devi",
            village="Sample Village",
            craft_id="craft_dokra",
            story="Synthetic regression record.",
            consent_status="consented",
            consent_updated_at="2026-12-20T06:41:31+00:00",
            status="ACTIVE",
            sample=False,
        )
        ngo_profile = Artisan(
            id="art_64150b92e6",
            ngo_id="ngo_s1",
            display_name="Lakshmi Devi",
            village="Sample Village",
            craft_id="craft_bodo",
            story="Synthetic regression record.",
            consent_status="pending",
            status="ACTIVE",
            sample=False,
        )
        account = User(
            id="user_a06c5c6a3d",
            username="lakshmi_devi",
            password_hash=hash_password("test-archival-password"),
            role="artisan",
            ngo_id=None,
            artisan_id=independent.id,
            account_status="ACTIVE",
        )
        token = qr.generate_token(get_settings().qr_secret)
        product = Product(
            id=LAKSHMI_PRODUCT_ID,
            artisan_id=ngo_profile.id,
            owner_ngo_id=None,
            craft_id=ngo_profile.craft_id,
            title="Mysore Silk",
            description="Synthetic archival regression record.",
            images=[],
            materials=Decimal("100"),
            hours=Decimal("1"),
            rate=Decimal("100"),
            ngo_cost=Decimal("10"),
            shipping=Decimal("10"),
            platform_fee=Decimal("11"),
            listed_price=None,
            price_review="NONE",
            price_reason=None,
            qr_token=token,
            status="PENDING",
            labels=[],
            verified_by=None,
            verified_on=None,
            sample=False,
        )
        db.add_all(
            [
                independent,
                ngo_profile,
                account,
                product,
                ArtisanNGORelationship(
                    artisan_id=independent.id,
                    ngo_id="ngo_s1",
                    status="ACTIVE",
                    granted_on="2026-12-20T07:52:43+00:00",
                ),
            ]
        )
        db.flush()
        order = Order(
            id="ord_archival_synthetic",
            product_id=product.id,
            quantity=1,
            total=Decimal("231"),
            artisan_share=Decimal("200"),
            buyer_label="Synthetic",
            status="PLACED",
            payment_status="UNPAID",
            created_at=audit.now_iso(),
            sample=False,
        )
        db.add_all(
            [
                order,
                PayoutLedger(
                    id="pay_archival_synthetic",
                    ngo_id="ngo_s1",
                    artisan_id=ngo_profile.id,
                    order_id=order.id,
                    licence_id=None,
                    kind="SALE",
                    amount=Decimal("200"),
                    status="PENDING",
                    bank_reference=None,
                    paid_on=None,
                    sample=False,
                ),
                PaymentEvent(
                    idempotency_key="payment_archival_synthetic",
                    order_id=order.id,
                    status="SUCCESS",
                    processed_at=audit.now_iso(),
                ),
                ScanLog(
                    product_id=product.id,
                    token_hash=qr.token_hash(token),
                    scanned_at=audit.now_iso(),
                ),
            ]
        )
        audit.append(
            db,
            "lakshmi_devi",
            "artisan",
            "artisan_account_requested",
            "user",
            account.id,
            {"artisan_id": independent.id},
        )
        audit.append(
            db,
            "ngo_one",
            "ngo",
            "artisan_created",
            "artisan",
            ngo_profile.id,
            {"artisan_id": ngo_profile.id},
        )
        audit.append(
            db,
            "ngo_one",
            "ngo",
            "product_created",
            "product",
            product.id,
            {"artisan_id": ngo_profile.id},
        )
        db.commit()

    admin_login = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "demo-pass-123"},
    )
    artisan_login = client.post(
        "/api/auth/login",
        json={"username": "lakshmi_devi", "password": "test-archival-password"},
    )
    assert admin_login.status_code == artisan_login.status_code == 200
    yield {
        "admin_headers": {
            "Authorization": f"Bearer {admin_login.json()['access_token']}"
        },
        "artisan_headers": {
            "Authorization": f"Bearer {artisan_login.json()['access_token']}"
        },
        "qr_token": token,
    }
    _cleanup_synthetic_targets()


def _archive_payload(preview: dict) -> dict:
    return {
        "artisan_ids": preview["artisan_ids"],
        "account_ids": [account["id"] for account in preview["accounts"]],
        "product_ids": [product["id"] for product in preview["products"]],
        "preview_fingerprint": preview["preview_fingerprint"],
        "confirmation_phrase": LAKSHMI_CONFIRMATION_PHRASE,
        "reason": "Verified duplicate records and dependencies for archival.",
    }


def test_admin_removal_preview_reports_verified_links_and_preserved_dependencies(
    client, synthetic_removal_records
):
    from app.routers import admin as admin_router

    from app.db import SessionLocal

    unauthorized = client.get("/api/admin/artisan-removal/preview")
    assert unauthorized.status_code == 401
    ngo_headers = {
        "Authorization": f"Bearer {client.post('/api/auth/login', json={'username': 'ngo_one', 'password': 'demo-pass-123'}).json()['access_token']}"
    }
    assert client.get(
        "/api/admin/artisan-removal/preview", headers=ngo_headers
    ).status_code == 403

    preview_response = client.get(
        "/api/admin/artisan-removal/preview",
        headers=synthetic_removal_records["admin_headers"],
    )
    assert preview_response.status_code == 200, preview_response.text
    preview = preview_response.json()
    assert preview["artisan_ids"] == list(LAKSHMI_ARTISAN_IDS)
    assert preview["product_id"] == LAKSHMI_PRODUCT_ID
    assert preview["can_archive"] is True
    assert preview["audit_chain"]["ok"] is True
    assert [(row["id"], row["artisan_id"]) for row in preview["accounts"]] == [
        ("user_a06c5c6a3d", "art_3ae823db68")
    ]
    assert preview["profiles"][1]["linked_accounts"] == []
    assert preview["products"][0]["id"] == LAKSHMI_PRODUCT_ID
    assert len(preview["related_records"]["orders"]) == 1
    assert len(preview["related_records"]["payouts"]) == 1
    assert len(preview["related_records"]["payment_events"]) == 1
    assert preview["related_records"]["scan_logs"][0]["count"] == 1
    assert preview["related_records"]["hard_deletion"].startswith("Never performed")

    payload = _archive_payload(preview)
    assert client.post(
        "/api/admin/artisan-removal/archive",
        headers=ngo_headers,
        json=payload,
    ).status_code == 403
    wrong_targets = {**payload, "artisan_ids": [LAKSHMI_ARTISAN_IDS[0], "art_unrelated"]}
    rejected = client.post(
        "/api/admin/artisan-removal/archive",
        headers=synthetic_removal_records["admin_headers"],
        json=wrong_targets,
    )
    assert rejected.status_code == 422
    with SessionLocal() as db:
        assert db.get(Artisan, LAKSHMI_ARTISAN_IDS[0]).status == "ACTIVE"
        assert db.get(Product, LAKSHMI_PRODUCT_ID).status == "PENDING"

    original_verify = admin_router.audit.verify_db_chain
    admin_router.audit.verify_db_chain = lambda _db: (False, 99)
    try:
        invalid_chain_preview = client.get(
            "/api/admin/artisan-removal/preview",
            headers=synthetic_removal_records["admin_headers"],
        ).json()
        assert invalid_chain_preview["can_archive"] is False
        assert "row 99" in invalid_chain_preview["blockers"][0]
        assert client.post(
            "/api/admin/artisan-removal/archive",
            headers=synthetic_removal_records["admin_headers"],
            json=payload,
        ).status_code == 409
    finally:
        admin_router.audit.verify_db_chain = original_verify


def test_admin_archival_disables_verified_account_and_preserves_history(
    client, synthetic_removal_records
):
    from app.db import SessionLocal

    headers = synthetic_removal_records["admin_headers"]
    before = client.get("/api/admin/artisan-removal/preview", headers=headers).json()
    payload = _archive_payload(before)
    response = client.post(
        "/api/admin/artisan-removal/archive",
        headers=headers,
        json=payload,
    )
    assert response.status_code == 200, response.text
    assert response.json()["account_ids"] == ["user_a06c5c6a3d"]
    assert response.json()["artisan_ids"] == list(LAKSHMI_ARTISAN_IDS)
    assert response.json()["product_ids"] == [LAKSHMI_PRODUCT_ID]

    assert client.get(
        "/api/artisan/me", headers=synthetic_removal_records["artisan_headers"]
    ).status_code == 401
    disabled_login = client.post(
        "/api/auth/login",
        json={"username": "lakshmi_devi", "password": "test-archival-password"},
    )
    assert disabled_login.status_code == 403
    assert client.get(
        f"/api/verify/{synthetic_removal_records['qr_token']}"
    ).json()["state"] == "NOT_FOUND"
    assert client.get(f"/api/products/{LAKSHMI_PRODUCT_ID}").status_code == 404

    with SessionLocal() as db:
        for artisan_id in LAKSHMI_ARTISAN_IDS:
            artisan = db.get(Artisan, artisan_id)
            assert artisan.status == "ARCHIVED"
            assert artisan.archived_at
        account = db.get(User, "user_a06c5c6a3d")
        assert account.account_status == "DISABLED"
        assert account.disabled_at
        assert account.artisan_id == "art_3ae823db68"
        assert db.get(Artisan, "art_3ae823db68").consent_status == "consented"
        assert db.get(Artisan, "art_64150b92e6").consent_status == "pending"

        product = db.get(Product, LAKSHMI_PRODUCT_ID)
        assert product.status == "REVOKED"
        assert product.archived_at
        assert product.artisan_id == "art_64150b92e6"
        assert product.qr_token != synthetic_removal_records["qr_token"]
        assert not qr.has_valid_signature(product.qr_token, get_settings().qr_secret)
        assert db.get(Order, "ord_archival_synthetic").status == "PLACED"
        assert db.get(Order, "ord_archival_synthetic").payment_status == "UNPAID"
        assert db.get(PayoutLedger, "pay_archival_synthetic").status == "PENDING"
        assert db.get(PaymentEvent, "payment_archival_synthetic") is not None
        assert db.scalar(
            select(ScanLog.id).where(ScanLog.product_id == LAKSHMI_PRODUCT_ID)
        ) is not None
        relationship = db.get(
            ArtisanNGORelationship, ("art_3ae823db68", "ngo_s1")
        )
        assert relationship.status == "REVOKED"
        assert relationship.revoked_on

        # A non-target seeded account and product are untouched.
        assert db.get(Product, "prod_s1").status == "VERIFIED"
        assert db.get(User, "user_ngo_one").account_status == "ACTIVE"
        assert audit.verify_db_chain(db)[0] is True
        removal_events = list(
            db.scalars(
                select(AuditLog).where(
                    AuditLog.action == "lakshmi_artisan_removal_archived"
                )
            )
        )
        assert len(removal_events) == 1
        assert removal_events[0].actor == "admin"
        assert removal_events[0].actor_role == "admin"
        assert "Verified duplicate records" in removal_events[0].detail


def test_archival_rolls_back_all_changes_when_audit_append_fails(
    client, synthetic_removal_records, monkeypatch
):
    from app.db import SessionLocal
    from app.routers import admin as admin_router

    preview = client.get(
        "/api/admin/artisan-removal/preview",
        headers=synthetic_removal_records["admin_headers"],
    ).json()
    starting_audit_count = None
    with SessionLocal() as db:
        starting_audit_count = db.query(AuditLog).count()
    original_append = admin_router.audit.append
    calls = 0

    def fail_on_second_append(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("synthetic audit append failure")
        return original_append(*args, **kwargs)

    monkeypatch.setattr(admin_router.audit, "append", fail_on_second_append)
    with pytest.raises(RuntimeError, match="synthetic audit append failure"):
        client.post(
            "/api/admin/artisan-removal/archive",
            headers=synthetic_removal_records["admin_headers"],
            json=_archive_payload(preview),
        )

    with SessionLocal() as db:
        assert db.get(User, "user_a06c5c6a3d").account_status == "ACTIVE"
        assert db.get(Artisan, "art_3ae823db68").status == "ACTIVE"
        assert db.get(Artisan, "art_64150b92e6").status == "ACTIVE"
        assert db.get(Product, LAKSHMI_PRODUCT_ID).status == "PENDING"
        assert db.get(ArtisanNGORelationship, ("art_3ae823db68", "ngo_s1")).status == "ACTIVE"
        assert db.query(AuditLog).count() == starting_audit_count
        assert audit.verify_db_chain(db)[0] is True


def test_archival_schema_upgrade_is_idempotent_and_preserves_existing_rows(tmp_path):
    from sqlalchemy import create_engine, inspect, text

    engine = create_engine(f"sqlite:///{tmp_path / 'archival-legacy.db'}")
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE artisans (id TEXT PRIMARY KEY, status TEXT)")
        connection.exec_driver_sql("CREATE TABLE products (id TEXT PRIMARY KEY, status TEXT)")
        connection.exec_driver_sql("CREATE TABLE users (id TEXT PRIMARY KEY, account_status TEXT)")
        connection.exec_driver_sql("INSERT INTO artisans VALUES ('art_keep', 'ACTIVE')")
        connection.exec_driver_sql("INSERT INTO products VALUES ('prod_keep', 'PENDING')")
        connection.exec_driver_sql("INSERT INTO users VALUES ('user_keep', 'ACTIVE')")

    upgrade_archival_schema(engine)
    upgrade_archival_schema(engine)
    with engine.connect() as connection:
        assert connection.execute(
            text("SELECT id, status, archived_at FROM artisans")
        ).one() == ("art_keep", "ACTIVE", None)
        assert connection.execute(
            text("SELECT id, status, archived_at FROM products")
        ).one() == ("prod_keep", "PENDING", None)
        assert connection.execute(
            text("SELECT id, account_status, disabled_at FROM users")
        ).one() == ("user_keep", "ACTIVE", None)
    assert {
        table: {column["name"] for column in inspect(engine).get_columns(table)}
        for table in ("artisans", "products", "users")
    } == {
        "artisans": {"id", "status", "archived_at"},
        "products": {"id", "status", "archived_at"},
        "users": {"id", "account_status", "disabled_at"},
    }
    engine.dispose()


def test_seed_never_recreates_archived_lakshmi_target_records(monkeypatch):
    from sqlalchemy import create_engine

    import seed

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    test_sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    craft = {
        "id": "craft_bodo",
        "name": "Bodo weaving",
        "tribe": "Bodo",
        "region": "Assam",
        "history": "",
        "steps": [],
        "symbols": [],
        "gi_status": {"status": "unverified", "registry_url": None, "verified_on": None},
        "consent_status": "consented",
        "reviewed_on": None,
        "sample": False,
    }
    ngo = {
        "id": "ngo_s1",
        "name": "NGO one",
        "region": "Assam",
        "consent_status": "consented",
        "status": "ACTIVE",
        "verified_on": "2026-01-01",
        "sample": False,
    }
    artisans = [
        {
            "id": artisan_id,
            "ngo_id": "ngo_s1",
            "display_name": "Lakshmi Devi",
            "village": "Sample Village",
            "craft_id": "craft_bodo",
            "story": "",
            "consent_status": "pending",
            "consent_updated_at": None,
            "endorsed_by": None,
            "status": "ACTIVE",
            "sample": False,
        }
        for artisan_id in LAKSHMI_ARTISAN_IDS
    ] + [
        {
            "id": "art_seed_keep",
            "ngo_id": "ngo_s1",
            "display_name": "Unrelated Artisan",
            "village": "Other Village",
            "craft_id": "craft_bodo",
            "story": "",
            "consent_status": "consented",
            "consent_updated_at": None,
            "endorsed_by": None,
            "status": "ACTIVE",
            "sample": False,
        }
    ]

    def product_record(product_id: str, artisan_id: str) -> dict:
        return {
            "id": product_id,
            "artisan_id": artisan_id,
            "owner_ngo_id": None,
            "craft_id": "craft_bodo",
            "title": product_id,
            "description": "",
            "images": [],
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
            "platform_fee": 11,
            "listed_price": None,
            "price_review": "NONE",
            "price_reason": None,
            "qr_token": "untrusted-placeholder",
            "status": "PENDING",
            "labels": [],
            "verified_by": None,
            "verified_on": None,
            "sample": False,
        }

    products = [
        product_record(LAKSHMI_PRODUCT_ID, LAKSHMI_ARTISAN_IDS[1]),
        product_record("prod_lakshmi_other", LAKSHMI_ARTISAN_IDS[0]),
        product_record("prod_seed_keep", "art_seed_keep"),
    ]
    sources = {
        "crafts.json": [craft],
        "ngos.json": [
            ngo,
            {**ngo, "id": "ngo_s2", "name": "NGO two"},
        ],
        "artisans.json": artisans,
        "products.json": products,
        "orders.json": [
            {
                "id": "ord_target_seed",
                "product_id": LAKSHMI_PRODUCT_ID,
                "quantity": 1,
                "created_at": "2026-01-01",
                "status": "PLACED",
                "payment_status": "UNPAID",
            },
            {
                "id": "ord_keep_seed",
                "product_id": "prod_seed_keep",
                "quantity": 1,
                "created_at": "2026-01-01",
                "status": "PLACED",
                "payment_status": "UNPAID",
            },
        ],
        "payouts.json": [
            {
                "id": "pay_target_seed",
                "artisan_id": LAKSHMI_ARTISAN_IDS[1],
                "order_id": "ord_target_seed",
                "amount": 200,
                "status": "PENDING",
            },
            {
                "id": "pay_keep_seed",
                "artisan_id": "art_seed_keep",
                "order_id": "ord_keep_seed",
                "amount": 200,
                "status": "PENDING",
            },
        ],
        "designs.json": [],
        "licences.json": [],
    }
    monkeypatch.setattr(seed, "load", lambda filename: sources[filename])
    try:
        with test_sessions() as db:
            seed.seed(db, "test-password")
            for artisan_id in LAKSHMI_ARTISAN_IDS:
                assert db.get(Artisan, artisan_id) is None
            assert db.get(Product, LAKSHMI_PRODUCT_ID) is None
            assert db.get(Product, "prod_lakshmi_other") is None
            assert db.get(Order, "ord_target_seed") is None
            assert db.get(PayoutLedger, "pay_target_seed") is None
            assert db.get(Product, "prod_seed_keep") is not None
            assert db.get(Order, "ord_keep_seed") is not None
            assert db.get(PayoutLedger, "pay_keep_seed") is not None
    finally:
        engine.dispose()
