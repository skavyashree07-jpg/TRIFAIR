from __future__ import annotations

import hashlib
from datetime import datetime
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import BigInteger, inspect, select
from sqlalchemy.exc import IntegrityError


DEMO_PASSWORD = "demo-pass-123"
CHECKLIST = {
    "craft_claim": True,
    "evidence": True,
    "price": True,
    "consent": True,
}
PNG_DATA_URI = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Jx8AAAAASUVORK5CYII="
)


@pytest.fixture(scope="module")
def postgres_client(postgres_app):
    with TestClient(postgres_app) as client:
        yield client


@pytest.fixture(autouse=True)
def reset_rate_limiters():
    from app.routers import auth, verify

    auth.reset_login_limiter()
    verify.reset_verify_limiter()


def _login(client: TestClient, username: str, password: str = DEMO_PASSWORD) -> dict[str, str]:
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _new_artisan(
    client: TestClient,
    headers: dict[str, str],
    *,
    consent_status: str = "consented",
    craft_id: str = "craft_warli",
) -> dict:
    response = client.post(
        "/api/ngo/artisans",
        headers=headers,
        json={
            "display_name": f"Postgres Artisan {uuid4().hex[:8]}",
            "village": "Sample Village",
            "craft_id": craft_id,
            "story": "PostgreSQL integration profile.",
        },
    )
    assert response.status_code == 201, response.text
    artisan = response.json()
    if consent_status == "consented":
        username = f"artisan_{artisan['id']}"
        registration = client.post(
            "/api/auth/artisan/register",
            json={
                "username": username,
                "password": "postgres-artisan-password",
                "existing_artisan_id": artisan["id"],
            },
        )
        assert registration.status_code == 201, registration.text
        admin = _login(client, "admin")
        account = next(
            row
            for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
            if row["username"] == username
        )
        approval = client.post(
            f"/api/admin/approve/{account['id']}",
            headers=admin,
            json={"type": "artisan_account"},
        )
        assert approval.status_code == 200, approval.text
        artisan_login = _login(client, username, "postgres-artisan-password")
        accepted = client.post(
            "/api/artisan/consent",
            headers=artisan_login,
            json={"decision": "accept"},
        )
        assert accepted.status_code == 200, accepted.text
        artisan.update(accepted.json())
    return artisan


def _new_product(
    client: TestClient,
    headers: dict[str, str],
    artisan: dict,
    *,
    images: list[str] | None = None,
    title: str | None = None,
    pricing: dict | None = None,
) -> dict:
    response = client.post(
        "/api/ngo/products",
        headers=headers,
        json={
            "artisan_id": artisan["id"],
            "craft_id": artisan["craft_id"],
            "title": title or f"Postgres Product {uuid4().hex[:8]}",
            "description": "Integration-test item.",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
            "images": images or [],
            **(pricing or {}),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_postgresql_auth_normalization_and_artisan_approval_states(postgres_client):
    client = postgres_client
    suffix = uuid4().hex[:10]
    username = f"PG_Applicant_{suffix}"
    password = "postgres-test-password-2026"
    registration = client.post(
        "/api/auth/artisan/register",
        json={
            "username": username,
            "password": password,
            "display_name": f"Applicant {suffix}",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert registration.status_code == 201
    assert registration.json()["status"] == "PENDING"
    assert "access_token" not in registration.json()
    assert client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    ).status_code == 403

    admin = _login(client, "admin")
    ngo = _login(client, "ngo_one")
    assert client.get("/api/admin/queue", headers=ngo).status_code == 403
    pending = next(
        row
        for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
        if row["username"] == username.lower()
    )
    assert client.post(
        f"/api/admin/approve/{pending['id']}",
        headers=ngo,
        json={"type": "artisan_account"},
    ).status_code == 403
    assert client.post(
        f"/api/admin/approve/{pending['id']}",
        headers=admin,
        json={"type": "artisan_account"},
    ).status_code == 200
    signed_in = client.post(
        "/api/auth/login",
        json={"username": f"  {username.upper()}  ", "password": password},
    )
    assert signed_in.status_code == 200
    assert signed_in.json()["role"] == "artisan"
    assert signed_in.json()["artisan_id"] == pending["artisan_id"]
    assert client.post(
        "/api/auth/login",
        json={"username": username, "password": "incorrect-password"},
    ).status_code == 401

    rejected_username = f"PG_Rejected_{suffix}"
    rejected_password = "postgres-rejected-password"
    rejected_registration = client.post(
        "/api/auth/artisan/register",
        json={
            "username": rejected_username,
            "password": rejected_password,
            "display_name": "Rejected Applicant",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert rejected_registration.status_code == 201
    rejected = next(
        row
        for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
        if row["username"] == rejected_username.lower()
    )
    assert client.post(
        f"/api/admin/revoke/{rejected['id']}",
        headers=admin,
        json={"type": "artisan_account", "reason": "The registration could not be verified."},
    ).status_code == 200
    rejected_login = client.post(
        "/api/auth/login",
        json={"username": rejected_username, "password": rejected_password},
    )
    assert rejected_login.status_code == 403
    assert "access_token" not in rejected_login.json()

    assert client.post(
        "/api/auth/login",
        json={"username": "admin", "password": DEMO_PASSWORD},
    ).json()["role"] == "admin"
    assert client.post(
        "/api/auth/login",
        json={"username": "ngo_one", "password": DEMO_PASSWORD},
    ).json()["role"] == "ngo"


def test_postgresql_artisan_profile_product_ownership_and_status(postgres_client):
    client = postgres_client
    ngo_one = _login(client, "ngo_one")
    ngo_two = _login(client, "ngo_two")
    admin = _login(client, "admin")
    own_artisan = _new_artisan(client, ngo_one)
    own_product = _new_product(client, ngo_one, own_artisan)
    other_artisan = _new_artisan(client, ngo_two, craft_id="craft_dokra")
    other_product = _new_product(client, ngo_two, other_artisan)

    from app.db import SessionLocal
    from app.models import Artisan

    with SessionLocal() as db:
        artisan_count = db.query(Artisan).count()

    username = f"pg_owner_{uuid4().hex[:10]}"
    password = "postgres-owner-password"
    linked = client.post(
        "/api/auth/artisan/register",
        json={
            "username": username,
            "password": password,
            "existing_artisan_id": own_artisan["id"],
        },
    )
    assert linked.status_code == 201
    with SessionLocal() as db:
        assert db.query(Artisan).count() == artisan_count
    account = next(
        row
        for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
        if row["username"] == username
    )
    assert client.post(
        f"/api/admin/approve/{account['id']}",
        headers=admin,
        json={"type": "artisan_account"},
    ).status_code == 200
    headers = _login(client, username, password)

    profile = client.get("/api/artisan/me", headers=headers)
    assert profile.status_code == 200
    assert profile.json()["id"] == own_artisan["id"]
    assert profile.json()["account_status"] == "ACTIVE"
    assert "password_hash" not in profile.json()
    products = client.get("/api/artisan/products", headers=headers)
    assert products.status_code == 200
    assert [row["id"] for row in products.json()] == [own_product["id"]]
    assert client.get(
        f"/api/artisan/products/{other_product['id']}",
        headers=headers,
    ).status_code == 404
    assert client.get("/api/admin/queue", headers=headers).status_code == 403
    assert client.get("/api/ngo/products", headers=headers).status_code == 403

    assert client.post(
        f"/api/admin/revoke/{own_artisan['id']}",
        headers=admin,
        json={"type": "artisan", "reason": "Temporary safety suspension."},
    ).status_code == 200
    assert client.get("/api/artisan/me", headers=headers).status_code == 403
    assert client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    ).status_code == 403


def test_postgresql_ngo_product_images_editing_and_verification_reset(postgres_client):
    client = postgres_client
    ngo = _login(client, "ngo_one")
    other_ngo = _login(client, "ngo_two")
    admin = _login(client, "admin")
    artisan = _new_artisan(client, ngo)
    product = _new_product(client, ngo, artisan, images=[PNG_DATA_URI])

    assert product["images"] == [PNG_DATA_URI]
    assert client.patch(
        f"/api/ngo/products/{product['id']}",
        headers=other_ngo,
        json={"title": "Cross-NGO edit"},
    ).status_code == 404
    assert client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": artisan["id"],
            "craft_id": artisan["craft_id"],
            "title": "Invalid upload",
            "materials": 1,
            "hours": 1,
            "rate": 1,
            "ngo_cost": 1,
            "shipping": 1,
            "images": ["data:image/png;base64,Zm9v"],
        },
    ).status_code == 422

    from app.db import SessionLocal
    from app.models import Product

    with SessionLocal() as db:
        stored = db.get(Product, product["id"])
        assert stored.images == [PNG_DATA_URI]
        assert stored.status == "PENDING"

    approved = client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECKLIST},
    )
    assert approved.status_code == 200, approved.text
    token = product["qr_token"]
    assert client.get(f"/api/verify/{token}").json()["state"] == "VERIFIED"
    public = client.get(f"/api/products/{product['id']}")
    assert public.status_code == 200
    assert public.json()["images"] == [PNG_DATA_URI]

    edited = client.patch(
        f"/api/ngo/products/{product['id']}",
        headers=ngo,
        json={"title": "Revised PostgreSQL product", "images": [PNG_DATA_URI]},
    )
    assert edited.status_code == 200, edited.text
    updated = edited.json()
    assert updated["title"] == "Revised PostgreSQL product"
    assert updated["images"] == [PNG_DATA_URI]
    assert updated["artisan_id"] == artisan["id"]
    assert updated["craft_id"] == artisan["craft_id"]
    assert updated["qr_token"] == token
    assert updated["status"] == "PENDING"
    assert updated["verified_by"] is None
    assert updated["verified_on"] is None
    assert client.get(f"/api/verify/{token}").json()["state"] == "PENDING"
    assert client.get(f"/api/products/{product['id']}").status_code == 404
    with SessionLocal() as db:
        stored = db.get(Product, product["id"])
        assert stored.images == [PNG_DATA_URI]
        assert stored.qr_token == token
        assert stored.verified_by is None


def test_postgresql_admin_ngo_and_product_decisions_enforce_consent(postgres_client):
    client = postgres_client
    admin = _login(client, "admin")
    ngo = _login(client, "ngo_one")

    from app.db import SessionLocal
    from app.deps import new_id
    from app.models import NGO, User
    from app.security import hash_password

    suffix = uuid4().hex[:10]
    pending_ngo = NGO(
        id=new_id("ngo"),
        name=f"Postgres Review NGO {suffix}",
        region="Test region",
        consent_status="pending",
        status="PENDING",
        sample=False,
    )
    pending_user = User(
        id=new_id("user"),
        username=f"pg_ngo_{suffix}",
        password_hash=hash_password("postgres-ngo-password"),
        role="ngo",
        ngo_id=pending_ngo.id,
        account_status="ACTIVE",
    )
    with SessionLocal() as db:
        db.add_all([pending_ngo, pending_user])
        db.commit()

    ngo_headers = _login(client, pending_user.username, "postgres-ngo-password")
    assert client.get("/api/ngo/artisans", headers=ngo_headers).status_code == 403
    assert client.post(
        f"/api/admin/approve/{pending_ngo.id}",
        headers=ngo,
        json={"type": "ngo"},
    ).status_code == 403
    assert client.post(
        f"/api/admin/approve/{pending_ngo.id}",
        headers=admin,
        json={"type": "ngo"},
    ).json()["status"] == "ACTIVE"
    assert client.get("/api/ngo/artisans", headers=ngo_headers).status_code == 200
    assert client.post(
        f"/api/admin/revoke/{pending_ngo.id}",
        headers=admin,
        json={"type": "ngo", "reason": "Repeated policy violations."},
    ).json()["status"] == "REVOKED"
    assert client.get("/api/ngo/artisans", headers=ngo_headers).status_code == 403

    unconsented = _new_artisan(client, ngo, consent_status="pending")
    blocked_product = _new_product(client, ngo, unconsented)
    assert client.post(
        f"/api/admin/approve/{blocked_product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECKLIST},
    ).status_code == 422
    assert client.get(f"/api/products/{blocked_product['id']}").status_code == 404
    assert client.post(
        f"/api/admin/revoke/{blocked_product['id']}",
        headers=admin,
        json={"type": "product", "reason": "Consent evidence was not provided."},
    ).json()["status"] == "REVOKED"

    allowed_artisan = _new_artisan(client, ngo)
    allowed_product = _new_product(client, ngo, allowed_artisan)
    assert client.post(
        f"/api/admin/approve/{allowed_product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECKLIST},
    ).status_code == 200
    assert client.get(f"/api/products/{allowed_product['id']}").status_code == 200
    actions = {
        row["action"]
        for row in client.get("/api/admin/audit?limit=1000", headers=admin).json()
    }
    assert {
        "ngo_approved",
        "ngo_revoked",
        "product_rejected",
        "product_approved",
    } <= actions
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_postgresql_design_vault_ownership_passports_and_licences(postgres_client):
    client = postgres_client
    ngo_one = _login(client, "ngo_one")
    ngo_two = _login(client, "ngo_two")
    admin = _login(client, "admin")
    content_hash = hashlib.sha256(uuid4().bytes).hexdigest()
    design_body = {
        "community": "Sample community",
        "title": f"Postgres design {uuid4().hex[:8]}",
        "meaning": "Integration test record.",
        "file_hash": content_hash,
        "consent_status": "consented",
        "licence_policy": "COMMERCIAL",
        "visibility": "public",
    }
    design_response = client.post(
        "/api/vault/designs",
        headers=ngo_one,
        json=design_body,
    )
    assert design_response.status_code == 201, design_response.text
    design = design_response.json()
    assert design["id"] in {
        row["id"] for row in client.get("/api/vault/designs").json()
    }
    assert client.post(
        "/api/vault/designs",
        headers=ngo_one,
        json=design_body,
    ).status_code == 409
    assert client.get(
        f"/api/vault/designs/{design['id']}"
    ).json()["file_hash"] == content_hash
    assert design["id"] in {
        row["id"]
        for row in client.get("/api/vault/designs/manage", headers=ngo_one).json()
    }
    assert design["id"] not in {
        row["id"]
        for row in client.get("/api/vault/designs/manage", headers=ngo_two).json()
    }
    assert design["id"] in {
        row["id"]
        for row in client.get("/api/vault/designs/manage", headers=admin).json()
    }

    private_hash = hashlib.sha256(uuid4().bytes).hexdigest()
    private = client.post(
        "/api/vault/designs",
        headers=ngo_two,
        json={
            **design_body,
            "title": "Private PostgreSQL design",
            "file_hash": private_hash,
            "consent_status": "pending",
            "licence_policy": "NOT_AVAILABLE",
            "visibility": "private",
        },
    )
    assert private.status_code == 201
    assert client.get(
        f"/api/vault/designs/{private.json()['id']}",
        headers=ngo_one,
    ).status_code == 404

    request = client.post(
        "/api/vault/licences",
        json={
            "design_id": design["id"],
            "requester": "Integration test requester",
            "purpose": "PostgreSQL integration test use",
            "quantity": 3,
        },
    )
    assert request.status_code == 201, request.text
    licence = request.json()
    assert licence["status"] == "REQUESTED"
    assert licence["id"] not in {
        row["id"] for row in client.get("/api/vault/licences", headers=ngo_two).json()
    }
    assert client.patch(
        f"/api/vault/licences/{licence['id']}",
        headers=ngo_two,
        json={"status": "APPROVED", "fee": 12.34},
    ).status_code == 404
    decision = client.patch(
        f"/api/vault/licences/{licence['id']}",
        headers=ngo_one,
        json={"status": "APPROVED", "fee": 12.34},
    )
    assert decision.status_code == 200
    assert decision.json()["fee"] == 12.34
    assert client.patch(
        f"/api/vault/licences/{licence['id']}",
        headers=ngo_one,
        json={"status": "DECLINED"},
    ).status_code == 409

    from app.db import SessionLocal
    from app.models import Licence, PayoutLedger

    with SessionLocal() as db:
        stored = db.get(Licence, licence["id"])
        royalty = db.scalar(
            select(PayoutLedger).where(PayoutLedger.licence_id == licence["id"])
        )
        assert stored.created_at
        assert stored.decided_by == "ngo_one"
        assert (
            datetime.fromisoformat(stored.created_at.replace("Z", "+00:00")).tzinfo
            is not None
        )
        assert royalty is not None
        assert royalty.kind == "ROYALTY"
        assert royalty.amount == Decimal("12.34")


def test_postgresql_qr_verification_scan_privacy_and_revocation(postgres_client):
    client = postgres_client
    ngo = _login(client, "ngo_one")
    admin = _login(client, "admin")
    artisan = _new_artisan(client, ngo)
    product = _new_product(client, ngo, artisan)
    assert client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECKLIST},
    ).status_code == 200

    verified = client.get(f"/api/verify/{product['qr_token']}")
    assert verified.status_code == 200
    assert verified.json()["state"] == "VERIFIED"
    assert verified.json()["artisan"] == artisan["display_name"]
    assert verified.json()["ngo"] == "Sample Craft Cooperative One"
    assert {
        "product_id",
        "qr_token",
        "token_hash",
        "ip",
        "email",
        "phone",
    }.isdisjoint(verified.json())

    from app import qr
    from app.db import SessionLocal
    from app.models import ScanLog

    with SessionLocal() as db:
        scans = list(
            db.scalars(
                select(ScanLog).where(ScanLog.product_id == product["id"])
            )
        )
        assert len(scans) == 1
        assert scans[0].token_hash == qr.token_hash(product["qr_token"])
        assert product["qr_token"] not in scans[0].token_hash
        assert (
            datetime.fromisoformat(scans[0].scanned_at.replace("Z", "+00:00")).tzinfo
            is not None
        )

    token = product["qr_token"]
    replacement = "A" if token[-1] != "A" else "B"
    assert client.get(f"/api/verify/{token[:-1]}{replacement}").json()["state"] == "NOT_FOUND"
    assert client.get("/api/verify/not-a-signed-token").json()["state"] == "NOT_FOUND"
    with SessionLocal() as db:
        assert db.query(ScanLog).filter(ScanLog.product_id == product["id"]).count() == 1

    assert client.post(
        f"/api/admin/revoke/{product['id']}",
        headers=admin,
        json={"type": "product", "reason": "Verification evidence was withdrawn."},
    ).status_code == 200
    assert client.get(f"/api/verify/{token}").json()["state"] == "REVOKED"
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_postgresql_decimal_json_unique_index_and_fair_price_rounding(postgres_client, postgres_engine):
    client = postgres_client
    ngo = _login(client, "ngo_one")
    price = client.post(
        "/api/price/calc",
        json={
            "materials": 1.005,
            "hours": 1.5,
            "rate": 10.005,
            "ngo": 2.345,
            "shipping": 3.005,
            "fee": 0.005,
        },
    )
    assert price.status_code == 200
    assert price.json() == {
        "components": {
            "materials": 1.01,
            "labour": 15.02,
            "ngo": 2.35,
            "shipping": 3.01,
            "fee": 0.01,
        },
        "total": 21.4,
        "artisan_share": 16.03,
        "artisan_pct": 74.91,
    }

    artisan = _new_artisan(client, ngo)
    product = _new_product(
        client,
        ngo,
        artisan,
        images=[PNG_DATA_URI],
        pricing={
            "materials": 1.005,
            "hours": 1.005,
            "rate": 10.005,
            "ngo_cost": 2.345,
            "shipping": 3.005,
        },
    )

    assert product["hours"] == 1.01
    assert product["rate"] == 10.01
    assert product["platform_fee"] == 0.82

    from app.db import SessionLocal
    from app.models import Product, User

    product_columns = {
        column["name"]: column["type"]
        for column in inspect(postgres_engine).get_columns("products")
    }
    money_columns = (
        "materials",
        "hours",
        "rate",
        "ngo_cost",
        "shipping",
        "platform_fee",
        "listed_price",
    )
    assert all(isinstance(product_columns[name], BigInteger) for name in money_columns)

    with SessionLocal() as db:
        stored = db.get(Product, product["id"])
        assert stored.materials == Decimal("1.01")
        assert stored.hours == Decimal("1.01")
        assert stored.rate == Decimal("10.01")
        assert stored.ngo_cost == Decimal("2.35")
        assert stored.shipping == Decimal("3.01")
        assert stored.platform_fee == Decimal("0.82")
        assert stored.images == [PNG_DATA_URI]
        assert isinstance(stored.labels, list)

        existing_link = User(
            id=f"linked_{uuid4().hex[:12]}",
            username=f"pg_linked_{uuid4().hex[:8]}",
            password_hash="test-hash",
            role="artisan",
            artisan_id=artisan["id"],
            account_status="ACTIVE",
        )
        db.add(existing_link)
        db.commit()

        duplicate_link = User(
            id=f"duplicate_{uuid4().hex[:12]}",
            username=f"pg_duplicate_{uuid4().hex[:8]}",
            password_hash="test-hash",
            role="artisan",
            artisan_id=artisan["id"],
            account_status="ACTIVE",
        )
        db.add(duplicate_link)
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

    indexes = inspect(postgres_engine).get_indexes("users")
    assert any(
        index["name"] == "uq_users_artisan_id"
        and index["unique"]
        and index["column_names"] == ["artisan_id"]
        for index in indexes
    )
