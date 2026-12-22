"""End-to-end API tests (need fastapi, sqlalchemy, httpx installed: pip install -r requirements.txt)."""
import hashlib
import hmac
import json
import io
from PIL import Image
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

PW = "demo-pass-123"

@pytest.fixture(autouse=True)
def _reset_limiters():
    from app.routers import auth, verify
    verify.reset_verify_limiter()
    auth.reset_login_limiter()
    auth.reset_change_password_limiter()


def login(client, username):
    r = client.post("/api/auth/login", json={"username": username, "password": PW})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def token_of(product_id):
    from app.db import SessionLocal
    from app.models import Product
    with SessionLocal() as db:
        return db.get(Product, product_id).qr_token


def add_consent_version(db, target_type, target_id, status, effective_until=None, revoked_at=None):
    from sqlalchemy import func, select

    from app.audit import now_iso
    from app.deps import new_id
    from app.models import ConsentVersion

    latest_version = db.scalar(
        select(func.max(ConsentVersion.version)).where(
            ConsentVersion.target_type == target_type,
            ConsentVersion.target_id == target_id,
        )
    ) or 0
    record = ConsentVersion(
        id=new_id("cv"),
        target_type=target_type,
        target_id=target_id,
        version=latest_version + 1,
        status=status,
        purpose=f"{target_type}_profile",
        visibility="public" if status == "consented" else "private",
        effective_from=now_iso(),
        effective_until=effective_until,
        created_by="consent-expiry-test",
        source="test",
        revoked_at=revoked_at,
    )
    db.add(record)
    db.commit()
    return record


def connect_artisan_account(client, artisan_id, consent=False):
    username = f"artisan_{artisan_id}"
    registration = client.post(
        "/api/auth/artisan/register",
        json={
            "username": username,
            "password": PW,
            "existing_artisan_id": artisan_id,
        },
    )
    assert registration.status_code == 201, registration.text
    admin = login(client, "admin")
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
    headers = login(client, username)
    if consent:
        response = client.post(
            "/api/artisan/consent",
            headers=headers,
            json={"decision": "accept"},
        )
        assert response.status_code == 200, response.text
    return username, headers


def create_independent_artisan(client, username):
    registration = client.post(
        "/api/auth/artisan/register",
        json={
            "username": username,
            "password": PW,
            "display_name": "Independent Relationship Test Artisan",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert registration.status_code == 201, registration.text
    admin = login(client, "admin")
    account = next(
        row
        for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
        if row["username"] == username
    )
    approved = client.post(
        f"/api/admin/approve/{account['id']}",
        headers=admin,
        json={"type": "artisan_account"},
    )
    assert approved.status_code == 200, approved.text
    return account["artisan_id"], login(client, username), admin


def new_verified_product(client, price_extra=None, connect_artisan=True):
    """Create an artisan who explicitly consents, then create a pending product."""
    ngo, admin = login(client, "ngo_one"), login(client, "admin")
    a = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Sample Test Artisan", "village": "Sample Village", "craft_id": "craft_warli",
        "story": "Invented.", "years_experience": 8})
    assert a.status_code == 201, a.text
    if connect_artisan:
        _, artisan_headers = connect_artisan_account(client, a.json()["id"])
        consent = client.post(
            "/api/artisan/consent",
            headers=artisan_headers,
            json={"decision": "accept"},
        )
        assert consent.status_code == 200, consent.text
    p = client.post("/api/ngo/products", headers=ngo, json={
        "artisan_id": a.json()["id"], "craft_id": "craft_warli", "title": "Sample test product",
        "materials": 100, "hours": 1, "rate": 100, "ngo_cost": 10, "shipping": 10,
        "made_on": "2025-03-08", **(price_extra or {})})
    assert p.status_code == 201, p.text
    return p.json(), ngo, admin


CHECK = {"craft_claim": True, "evidence": True, "price": True, "consent": True}


def test_artisan_consent_persists_and_withdrawal_updates_public_catalog_and_qr(client):
    product, ngo, admin = new_verified_product(client)
    artisan_headers = login(client, f"artisan_{product['artisan_id']}")

    saved = client.get("/api/artisan/consent", headers=artisan_headers)
    assert saved.status_code == 200
    assert saved.json()["consent_status"] == "consented"
    accepted_at = saved.json()["consent_updated_at"]
    assert accepted_at
    assert client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "accept"},
    ).json()["consent_updated_at"] == accepted_at

    approved = client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200, approved.text
    assert client.get(f"/api/products/{product['id']}").status_code == 200
    assert client.get(f"/api/verify/{product['qr_token']}").json()["state"] == "VERIFIED"

    withdrawn = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "withdraw"},
    )
    assert withdrawn.status_code == 200
    assert withdrawn.json()["consent_status"] == "withdrawn"
    assert withdrawn.json()["consent_updated_at"]
    assert client.get(f"/api/products/{product['id']}").status_code == 404
    verification = client.get(f"/api/verify/{product['qr_token']}").json()
    assert verification["state"] == "PENDING"
    assert verification["artisan"] is None

    audit_actions = [
        row["action"]
        for row in client.get("/api/admin/audit?limit=1000", headers=admin).json()
        if row["target_id"] == product["artisan_id"]
    ]
    assert "artisan_consent_accepted" in audit_actions
    assert "artisan_consent_withdrawn" in audit_actions
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_consent_expiry_validation_and_latest_version_authority(client):
    from app import consent
    from app.db import SessionLocal
    from app.models import Artisan

    assert consent.consent_is_current("consented", "2099-12-31", None)
    assert consent.consent_is_current(
        "consented", "2099-12-31T23:59:59-05:00", None
    )
    assert not consent.consent_is_current("consented", "2000-01-01", None)
    assert consent.consent_is_current("consented", None, None)
    assert not consent.consent_is_current("consented", "not-a-date", None)
    assert not consent.consent_is_current("consented", "", None)
    assert not consent.consent_is_current(
        "consented", "2099-12-31", "2026-12-20T00:00:00+00:00"
    )
    assert not consent.consent_is_current("withdrawn", None, None)
    assert not consent.consent_is_current("declined", None, None)

    product, _, _ = new_verified_product(client)
    with SessionLocal() as db:
        artisan = db.get(Artisan, product["artisan_id"])
        assert artisan is not None
        assert not consent.target_consent_is_current(db, "artisan", "missing-artisan")
        assert consent.target_consent_is_current(db, "artisan", artisan.id)

        add_consent_version(db, "artisan", artisan.id, "withdrawn")
        assert not consent.target_consent_is_current(db, "artisan", artisan.id)

        add_consent_version(db, "artisan", artisan.id, "declined")
        assert not consent.target_consent_is_current(db, "artisan", artisan.id)
        add_consent_version(
            db, "artisan", artisan.id, "consented", effective_until="2099-12-31"
        )
        assert consent.target_consent_is_current(db, "artisan", artisan.id)
        add_consent_version(
            db, "artisan", artisan.id, "consented", effective_until="not-a-date"
        )
        assert not consent.target_consent_is_current(db, "artisan", artisan.id)


def test_health_returns_503_when_database_is_unavailable(client, monkeypatch):
    from sqlalchemy.exc import SQLAlchemyError
    from app import main

    def unavailable():
        raise SQLAlchemyError("database unavailable")

    monkeypatch.setattr(main, "database_is_reachable", unavailable)
    response = client.get("/api/health")
    assert response.status_code == 503
    assert response.json()["detail"] == "Database is temporarily unavailable."


def test_expired_artisan_consent_blocks_public_access_and_restores_explicitly(
    client, monkeypatch
):
    import io

    from app.db import SessionLocal
    from app.models import Artisan, NGO, Product, ProductMedia
    from app.routers import media

    class MemoryMediaStore:
        def get(self, _key, _byte_range=None):
            return {"Body": io.BytesIO(b"test media")}

    monkeypatch.setattr(media, "get_media_store", MemoryMediaStore)
    product, _, admin = new_verified_product(client)
    approved = client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200, approved.text
    media_id = "med_consent_expiry_test"
    with SessionLocal() as db:
        artisan = db.get(Artisan, product["artisan_id"])
        product_record = db.get(Product, product["id"])
        assert artisan is not None and product_record is not None
        ngo_id = product_record.owner_ngo_id or artisan.ngo_id
        ngo = db.get(NGO, ngo_id) if ngo_id else None
        assert ngo is not None
        db.add(
            ProductMedia(
                id=media_id,
                product_id=product["id"],
                media_type="image",
                url=f"/api/media/{media_id}",
                content_type="image/jpeg",
                alt_text="Consent expiry test media",
                is_primary=True,
                consent_status="consented",
                source="test/consent-expiry.jpg",
                position=0,
                status="ACTIVE",
                size_bytes=10,
            )
        )
        db.commit()
        add_consent_version(
            db, "artisan", artisan.id, "consented", effective_until="2000-01-01"
        )

    artisan_id = product["artisan_id"]
    artisan_headers = login(client, f"artisan_{artisan_id}")
    assert client.get(f"/api/artisans/{artisan_id}").status_code == 404
    assert all(row["id"] != artisan_id for row in client.get("/api/artisans").json())
    assert client.get(f"/api/products/{product['id']}").status_code == 404
    assert all(row["id"] != product["id"] for row in client.get("/api/products").json())
    assert client.get(f"/api/media/{media_id}").status_code == 404
    assert client.get(f"/api/media/{media_id}", headers=admin).status_code == 404
    assert client.get(f"/api/media/{media_id}", headers=artisan_headers).status_code == 404
    assert client.post("/api/orders", json={"product_id": product["id"]}).status_code == 404
    assert client.get(f"/api/passport/{product['id']}").status_code == 404
    assert client.get(f"/api/passport/{product['id']}/versions").status_code == 404
    verification = client.get(f"/api/verify/{product['qr_token']}").json()
    assert verification["state"] == "PENDING"
    assert verification["artisan"] is None

    with SessionLocal() as db:
        artisan = db.get(Artisan, artisan_id)
        assert artisan is not None
        add_consent_version(
            db, "artisan", artisan.id, "consented", effective_until="2099-12-31"
        )

    assert client.get(f"/api/artisans/{artisan_id}").status_code == 200
    assert client.get(f"/api/products/{product['id']}").status_code == 200
    media_response = client.get(f"/api/media/{media_id}")
    assert media_response.status_code == 200
    assert media_response.content == b"test media"
    assert client.post("/api/orders", json={"product_id": product["id"]}).status_code == 201
    assert client.get(f"/api/passport/{product['id']}").status_code == 200
    assert client.get(f"/api/passport/{product['id']}/versions").status_code == 200
    assert client.get(f"/api/verify/{product['qr_token']}").json()["state"] == "VERIFIED"

def test_declined_consent_is_audited_and_blocks_product_approval(client):
    ngo = login(client, "ngo_one")
    admin = login(client, "admin")
    spoofed = client.post(
        "/api/ngo/artisans",
        headers=ngo,
        json={
            "display_name": "Consent Test Artisan",
            "village": "Sample Village",
            "craft_id": "craft_warli",
            "consent_status": "consented",
        },
    )
    assert spoofed.status_code == 422

    artisan = client.post(
        "/api/ngo/artisans",
        headers=ngo,
        json={
            "display_name": "Consent Test Artisan",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert artisan.status_code == 201
    assert artisan.json()["consent_status"] == "pending"
    _, artisan_headers = connect_artisan_account(client, artisan.json()["id"])
    assert client.get("/api/artisan/consent", headers=artisan_headers).json() == {
        "consent_status": "pending",
        "consent_updated_at": None,
    }

    product = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": artisan.json()["id"],
            "craft_id": "craft_warli",
            "title": "Product awaiting consent",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert product.status_code == 201, product.text
    pending_approval = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert pending_approval.status_code == 422
    assert pending_approval.json()["detail"] == "Artisan consent is not recorded as consented"
    declined = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "decline"},
    )
    assert declined.status_code == 200
    assert declined.json()["consent_status"] == "declined"
    assert declined.json()["consent_updated_at"]
    approval = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approval.status_code == 422
    assert approval.json()["detail"] == "Artisan consent is not recorded as consented"
    assert client.get(f"/api/products/{product.json()['id']}").status_code == 404
    assert client.get(f"/api/verify/{product.json()['qr_token']}").json()["state"] == "PENDING"

    actions = [
        row["action"]
        for row in client.get("/api/admin/audit?limit=1000", headers=admin).json()
        if row["target_id"] == artisan.json()["id"]
    ]
    assert "artisan_consent_declined" in actions


def test_artisan_consent_endpoints_require_the_linked_artisan_account(client):
    product, ngo, admin = new_verified_product(client)
    url = "/api/artisan/consent"
    body = {"decision": "withdraw"}
    assert client.get(url).status_code == 401
    assert client.post(url, json=body).status_code == 401
    assert client.get(url, headers=ngo).status_code == 403
    assert client.post(url, headers=admin, json=body).status_code == 403

    artisan_headers = login(client, f"artisan_{product['artisan_id']}")
    assert client.post(url, headers=artisan_headers, json={"decision": "invalid"}).status_code == 422
    assert client.post(url, headers=artisan_headers, json={"decision": "withdraw"}).status_code == 200
    assert client.post(url, headers=artisan_headers, json={"decision": "withdraw"}).status_code == 409


def test_admin_queue_shows_the_actual_link_for_active_accounts(client):
    product, _, admin = new_verified_product(client)
    queue = client.get("/api/admin/queue", headers=admin).json()
    account = next(
        row
        for row in queue["artisan_accounts"]
        if row["username"] == f"artisan_{product['artisan_id']}"
    )
    assert account["status"] == "ACTIVE"
    assert account["artisan_id"] == product["artisan_id"]
    assert account["consent_status"] == "consented"
    assert account["consent_updated_at"]


def test_product_approval_checks_its_own_profile_not_another_account_profile(client):
    product_a, ngo, admin = new_verified_product(client)
    username = f"artisan_{product_a['artisan_id']}"
    artisan_headers = login(client, username)
    profile_a = client.get("/api/artisan/me", headers=artisan_headers).json()
    assert profile_a["id"] == product_a["artisan_id"]
    assert client.get("/api/artisan/consent", headers=artisan_headers).json()[
        "consent_status"
    ] == "consented"

    profile_b = client.post(
        "/api/ngo/artisans",
        headers=ngo,
        json={
            "display_name": "Separate Artisan Profile",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert profile_b.status_code == 201
    product_b = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": profile_b.json()["id"],
            "craft_id": "craft_warli",
            "title": "Product owned by another profile",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert product_b.status_code == 201, product_b.text
    queue = client.get("/api/admin/queue", headers=admin).json()
    account = next(row for row in queue["artisan_accounts"] if row["username"] == username)
    assert account["artisan_id"] == profile_a["id"]
    assert account["consent_status"] == "consented"

    approval = client.post(
        f"/api/admin/approve/{product_b.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approval.status_code == 422
    assert approval.json()["detail"] == "Artisan consent is not recorded as consented"
    assert client.get("/api/artisan/consent", headers=artisan_headers).json()[
        "consent_status"
    ] == "consented"


def test_ngo_product_creation_uses_exact_selected_profile_and_isolates_consent(client):
    from app.db import SessionLocal
    from app.models import Artisan, Product

    ngo = login(client, "ngo_one")
    admin = login(client, "admin")
    profile_without_consent = client.post(
        "/api/ngo/artisans",
        headers=ngo,
        json={
            "display_name": "Lakshmi Devi",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    selected_profile = client.post(
        "/api/ngo/artisans",
        headers=ngo,
        json={
            "display_name": "Lakshmi Devi",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert profile_without_consent.status_code == selected_profile.status_code == 201
    assert profile_without_consent.json()["id"] != selected_profile.json()["id"]

    _, artisan_headers = connect_artisan_account(client, selected_profile.json()["id"])
    decision = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "accept"},
    )
    assert decision.status_code == 200

    def create_product(artisan_id):
        return client.post(
            "/api/ngo/products",
            headers=ngo,
            json={
                "artisan_id": artisan_id,
                "craft_id": "craft_warli",
                "title": "Mysore Silk ownership regression",
                "materials": 100,
                "hours": 1,
                "rate": 100,
                "ngo_cost": 10,
                "shipping": 10,
            },
        )

    selected_product = create_product(selected_profile.json()["id"])
    other_product = create_product(profile_without_consent.json()["id"])
    assert selected_product.status_code == other_product.status_code == 201
    assert selected_product.json()["artisan_id"] == selected_profile.json()["id"]
    assert other_product.json()["artisan_id"] == profile_without_consent.json()["id"]
    with SessionLocal() as db:
        assert db.get(Product, selected_product.json()["id"]).artisan_id == selected_profile.json()["id"]
        assert db.get(Artisan, profile_without_consent.json()["id"]).consent_status == "pending"

    approved = client.post(
        f"/api/admin/approve/{selected_product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200, approved.text
    blocked = client.post(
        f"/api/admin/approve/{other_product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert blocked.status_code == 422
    assert blocked.json()["detail"] == "Artisan consent is not recorded as consented"

    with SessionLocal() as db:
        artisan = db.get(Artisan, selected_profile.json()["id"])
        artisan.status = "SUSPENDED"
        db.commit()
    inactive_product = create_product(selected_profile.json()["id"])
    assert inactive_product.status_code == 409
    assert inactive_product.json()["detail"] == "Artisan profile is not active"


def test_admin_reconciliation_requires_explicit_confirmation_and_preserves_target_consent(client):
    from app.db import SessionLocal
    from app.models import Artisan

    product_a, ngo, admin = new_verified_product(client)
    artisan_headers = login(client, f"artisan_{product_a['artisan_id']}")
    target_profile = client.post(
        "/api/ngo/artisans",
        headers=ngo,
        json={
            "display_name": "Manually Confirmed Artisan",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    ).json()
    created_product = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": target_profile["id"],
            "craft_id": "craft_warli",
            "title": "Awaiting consent after reconciliation",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert created_product.status_code == 201, created_product.text

    account = next(
        row
        for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
        if row["artisan_id"] == product_a["artisan_id"]
    )
    link_url = f"/api/admin/artisan-accounts/{account['id']}/link"
    link_body = {
        "artisan_id": target_profile["id"],
        "expected_artisan_id": product_a["artisan_id"],
        "artisan_confirmed": True,
        "reason": "Artisan confirmed this exact profile ID with the admin.",
    }
    assert client.post(link_url, headers=login(client, "ngo_one"), json=link_body).status_code == 403
    assert client.post(
        link_url,
        headers=admin,
        json={**link_body, "artisan_confirmed": False},
    ).status_code == 422
    stale_link = client.post(
        link_url,
        headers=admin,
        json={**link_body, "expected_artisan_id": "art_stale_link"},
    )
    assert stale_link.status_code == 409

    reconciled = client.post(link_url, headers=admin, json=link_body)
    assert reconciled.status_code == 200
    assert reconciled.json()["artisan_id"] == target_profile["id"]
    assert client.get("/api/artisan/me", headers=artisan_headers).json()["id"] == target_profile["id"]
    assert client.get("/api/artisan/consent", headers=artisan_headers).json() == {
        "consent_status": "pending",
        "consent_updated_at": None,
    }
    blocked = client.post(
        f"/api/admin/approve/{created_product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert blocked.status_code == 422
    assert blocked.json()["detail"] == "Artisan consent is not recorded as consented"

    with SessionLocal() as db:
        old_profile = db.get(Artisan, product_a["artisan_id"])
        new_profile = db.get(Artisan, target_profile["id"])
        assert old_profile.consent_status == "consented"
        assert new_profile.consent_status == "pending"
    audit_rows = client.get("/api/admin/audit?limit=1000", headers=admin).json()
    entry = next(row for row in audit_rows if row["action"] == "artisan_account_relinked")
    assert account["id"] == entry["target_id"]
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_independent_artisan_grant_controls_ngo_product_access_and_public_visibility(client):
    artisan_id, artisan_headers, admin = create_independent_artisan(
        client, "relationship_artisan"
    )
    ngo = login(client, "ngo_one")
    other_ngo = login(client, "ngo_two")

    profile = client.get("/api/artisan/me", headers=artisan_headers)
    assert profile.status_code == 200
    assert profile.json()["id"] == artisan_id
    assert profile.json()["ngo_id"] is None
    assert client.get("/api/artisan/eligible-ngos", headers=artisan_headers).status_code == 200
    assert client.get("/api/artisan/ngo-relationships", headers=ngo).status_code == 403
    assert client.post(
        "/api/artisan/ngo-relationships",
        headers=ngo,
        json={"ngo_id": "ngo_s1", "decision": "grant"},
    ).status_code == 403

    grant = client.post(
        "/api/artisan/ngo-relationships",
        headers=artisan_headers,
        json={"ngo_id": "ngo_s1", "decision": "grant"},
    )
    assert grant.status_code == 200, grant.text
    assert grant.json()["status"] == "ACTIVE"

    product = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": artisan_id,
            "craft_id": "craft_warli",
            "title": "Granted NGO management test",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert product.status_code == 201, product.text
    assert product.json()["artisan_id"] == artisan_id
    from app.db import SessionLocal
    from app.models import Product
    with SessionLocal() as db:
        assert db.get(Product, product.json()["id"]).owner_ngo_id == "ngo_s1"
    assert client.post(
        "/api/ngo/products",
        headers=other_ngo,
        json={
            "artisan_id": artisan_id,
            "craft_id": "craft_warli",
            "title": "Unauthorized NGO product",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
        },
    ).status_code == 404

    blocked = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert blocked.status_code == 422
    assert blocked.json()["detail"] == "Artisan consent is not recorded as consented"

    consent = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "accept"},
    )
    assert consent.status_code == 200
    approval = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approval.status_code == 200, approval.text
    assert client.get(f"/api/products/{product.json()['id']}").status_code == 200
    assert client.get(f"/api/verify/{product.json()['qr_token']}").json()["state"] == "VERIFIED"
    order = client.post(
        "/api/orders",
        json={"product_id": product.json()["id"], "quantity": 1},
    )
    assert order.status_code == 201, order.text
    assert any(
        row["id"] == order.json()["id"]
        for row in client.get("/api/ngo/orders", headers=ngo).json()
    )
    assert all(
        row["id"] != order.json()["id"]
        for row in client.get("/api/ngo/orders", headers=other_ngo).json()
    )
    payout = next(
        row for row in client.get("/api/ngo/payouts", headers=ngo).json()
        if row["order_id"] == order.json()["id"]
    )
    assert payout["amount"] == product.json()["price"]["artisan_share"]
    assert all(
        row["order_id"] != order.json()["id"]
        for row in client.get("/api/ngo/payouts", headers=other_ngo).json()
    )

    revoked = client.post(
        "/api/artisan/ngo-relationships",
        headers=artisan_headers,
        json={"ngo_id": "ngo_s1", "decision": "revoke"},
    )
    assert revoked.status_code == 200, revoked.text
    assert revoked.json()["status"] == "REVOKED"
    assert client.get(f"/api/products/{product.json()['id']}").status_code == 404
    assert client.get(f"/api/verify/{product.json()['qr_token']}").json()["state"] == "REVOKED"
    assert client.get(
        "/api/artisan/consent", headers=artisan_headers
    ).json()["consent_status"] == "consented"
    relationships = client.get("/api/artisan/ngo-relationships", headers=artisan_headers)
    assert relationships.status_code == 200
    assert all(row["ngo_id"] != "ngo_s1" for row in relationships.json())

    audit_rows = client.get("/api/admin/audit?limit=1000", headers=admin).json()
    relationship_audits = [
        row for row in audit_rows if row["action"] in {"artisan_ngo_access_granted", "artisan_ngo_access_revoked"}
    ]
    assert {row["action"] for row in relationship_audits} >= {
        "artisan_ngo_access_granted",
        "artisan_ngo_access_revoked",
    }


def test_verify_uses_exact_active_ngo_relationship_for_linked_consented_artisan(client):
    from app.db import SessionLocal
    from app.models import Artisan, Product

    artisan_id, artisan_headers, admin = create_independent_artisan(
        client, "qr_linked_artisan"
    )
    ngo = login(client, "ngo_one")
    grant = client.post(
        "/api/artisan/ngo-relationships",
        headers=artisan_headers,
        json={"ngo_id": "ngo_s1", "decision": "grant"},
    )
    assert grant.status_code == 200, grant.text

    product = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": artisan_id,
            "craft_id": "craft_warli",
            "title": "Mysore Silk",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert product.status_code == 201, product.text

    consent = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "accept"},
    )
    assert consent.status_code == 200
    approved = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200, approved.text

    with SessionLocal() as db:
        profile = db.get(Artisan, artisan_id)
        profile.display_name = "Lakshmi Devi"
        record = db.get(Product, product.json()["id"])
        record.owner_ngo_id = None
        db.commit()

    verification = client.get(f"/api/verify/{product.json()['qr_token']}").json()
    assert verification["state"] == "VERIFIED"
    assert verification["artisan"] == "Lakshmi Devi"
    assert verification["ngo"] == "Sample Craft Cooperative One"

    ambiguous_grant = client.post(
        "/api/artisan/ngo-relationships",
        headers=artisan_headers,
        json={"ngo_id": "ngo_s2", "decision": "grant"},
    )
    assert ambiguous_grant.status_code == 200, ambiguous_grant.text
    ambiguous = client.get(f"/api/verify/{product.json()['qr_token']}").json()
    assert ambiguous["state"] == "PENDING"
    assert ambiguous["artisan"] is None


def test_admin_product_artisan_correction_requires_verified_submission_and_active_grant(client):
    from app.db import SessionLocal
    from app.models import Artisan, Product

    product, ngo, admin = new_verified_product(client)
    target_id, artisan_headers, _ = create_independent_artisan(
        client, "correction_target_artisan"
    )
    correction_url = f"/api/admin/products/{product['id']}/artisan-link"
    correction = {
        "expected_artisan_id": product["artisan_id"],
        "artisan_id": target_id,
        "original_submission_verified": True,
        "artisan_identity_verified": True,
        "reason": "Verified original NGO submission and artisan identity directly.",
    }
    assert client.post(correction_url, headers=ngo, json=correction).status_code == 403
    assert client.post(correction_url, headers=admin, json=correction).status_code == 409

    granted = client.post(
        "/api/artisan/ngo-relationships",
        headers=artisan_headers,
        json={"ngo_id": "ngo_s1", "decision": "grant"},
    )
    assert granted.status_code == 200, granted.text
    assert client.post(
        correction_url,
        headers=admin,
        json={**correction, "expected_artisan_id": "stale_artisan_id"},
    ).status_code == 409
    corrected = client.post(correction_url, headers=admin, json=correction)
    assert corrected.status_code == 200, corrected.text
    assert corrected.json()["artisan_id"] == target_id
    assert corrected.json()["craft_id"] == "craft_warli"
    assert corrected.json()["status"] == "PENDING"

    with SessionLocal() as db:
        corrected_product = db.get(Product, product["id"])
        assert corrected_product.artisan_id == target_id
        assert corrected_product.owner_ngo_id == "ngo_s1"
        assert db.get(Artisan, target_id).consent_status == "pending"
        assert db.get(Artisan, product["artisan_id"]).consent_status == "consented"

    blocked = client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert blocked.status_code == 422
    assert blocked.json()["detail"] == "Artisan consent is not recorded as consented"

    audit_rows = client.get("/api/admin/audit?limit=1000", headers=admin).json()
    correction_audit = next(
        row for row in audit_rows if row["action"] == "product_artisan_reconciled"
    )
    assert correction_audit["target_id"] == product["id"]
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True

    consent = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "accept"},
    )
    assert consent.status_code == 200
    approved = client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200, approved.text
    corrected_token = client.get("/api/ngo/products", headers=ngo).json()
    assert any(item["id"] == product["id"] for item in corrected_token)
    with SessionLocal() as db:
        qr_token = db.get(Product, product["id"]).qr_token
    assert client.get(f"/api/verify/{qr_token}").json()["state"] == "VERIFIED"

    revoked = client.post(
        "/api/artisan/ngo-relationships",
        headers=artisan_headers,
        json={"ngo_id": "ngo_s1", "decision": "revoke"},
    )
    assert revoked.status_code == 200
    assert client.get(f"/api/products/{product['id']}").status_code == 404
    assert client.get(f"/api/verify/{qr_token}").json()["state"] == "REVOKED"


def test_artisan_product_creation_derives_ownership_from_authenticated_profile(client):
    product, _, admin = new_verified_product(client)
    artisan_headers = login(client, f"artisan_{product['artisan_id']}")
    body = {
        "title": "Created by the linked artisan account",
        "description": "A test product.",
        "materials": 100,
        "hours": 1,
        "rate": 100,
        "ngo_cost": 10,
        "shipping": 10,
    }
    created = client.post("/api/artisan/products", headers=artisan_headers, json=body)
    assert created.status_code == 201, created.text
    assert created.json()["artisan_id"] == product["artisan_id"]
    assert created.json()["craft_id"] == "craft_warli"
    assert created.json()["status"] == "PENDING"
    assert client.post(
        "/api/artisan/products",
        headers=artisan_headers,
        json={**body, "artisan_id": "art_someone_else"},
    ).status_code == 422
    approval = client.post(
        f"/api/admin/approve/{created.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approval.status_code == 200, approval.text


def test_verify_all_states(client):
    assert client.get(f"/api/verify/{token_of('prod_s1')}").json()["state"] == "VERIFIED"
    assert client.get(f"/api/verify/{token_of('prod_s7')}").json()["state"] == "PENDING"
    assert client.get(f"/api/verify/{token_of('prod_s6')}").json()["state"] == "REVOKED"
    t = token_of("prod_s1")
    bad_char = "A" if t[-1] != "A" else "B"
    assert client.get(f"/api/verify/{t[:-1]}{bad_char}").json()["state"] == "NOT_FOUND"  # tampered signature
    assert client.get("/api/verify/not-a-real-code").json()["state"] == "NOT_FOUND"
    v = client.get(f"/api/verify/{t}").json()
    assert v["message"] == "Traced to a verified artisan and NGO."


def test_public_impact_is_aggregate_and_marks_sample_data(client):
    response = client.get("/api/impact")
    assert response.status_code == 200
    data = response.json()
    assert set(data) == {"artisan_earnings_paid", "artisans_supported", "sample_data"}
    assert data["sample_data"] is True
    assert isinstance(data["artisan_earnings_paid"], (int, float))
    assert isinstance(data["artisans_supported"], int)


def test_report_review_revoke_and_verification_warning(client):
    p, _, admin = new_verified_product(client)
    assert client.post(f"/api/admin/approve/{p['id']}", headers=admin, json={
        "type": "product", "checklist": CHECK,
    }).status_code == 200
    report = client.post("/api/reports", json={
        "token": p["qr_token"], "category": "counterfeit",
        "description": "The tag appears to have been copied.",
    })
    assert report.status_code == 201
    assert client.get(f"/api/verify/{p['qr_token']}").json()["state"] == "REPORTED"
    assert client.get("/api/admin/reports", headers=admin).json()[0]["id"] == report.json()["id"]
    decision = client.patch(f"/api/admin/reports/{report.json()['id']}", headers=admin, json={"status": "CONFIRMED_FAKE"})
    assert decision.status_code == 200
    verified = client.get(f"/api/verify/{p['qr_token']}").json()
    assert verified["state"] == "REVOKED" and verified["reported_fake"] is True
    actions = [row["action"] for row in client.get("/api/admin/audit?limit=200", headers=admin).json()]
    assert "token_verified" in actions and "report_decision" in actions
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_story_requires_independent_publication_consent(client):
    ngo = login(client, "ngo_one")
    spoofed = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Consent Sample",
        "village": "Sample Village",
        "craft_id": "craft_warli",
        "story": "This story has not been approved.",
        "consent_status": "consented",
        "story_consent_status": "consented",
    })
    assert spoofed.status_code == 422
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Consent Sample", "village": "Sample Village",
        "craft_id": "craft_warli", "story": "This story has not been approved.",
    })
    assert artisan.status_code == 201
    _, artisan_headers = connect_artisan_account(client, artisan.json()["id"], consent=True)
    public = client.get(f"/api/artisans/{artisan.json()['id']}").json()
    assert public["story"] == ""
    assert public["photo_consent_status"] == "pending"


def test_artisan_account_and_scoped_operations_dashboard(client):
    ngo = login(client, "ngo_one")
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Portal Test Artisan", "village": "Sample Village",
        "craft_id": "craft_warli",
    }).json()
    username, artisan_token = connect_artisan_account(client, artisan["id"], consent=True)
    artisan_login = client.post("/api/auth/login", json={"username": username, "password": PW})
    assert artisan_login.status_code == 200
    assert artisan_login.json()["role"] == "artisan"
    assert client.get("/api/artisan/portal", headers=artisan_token).json()["artisan"]["id"] == artisan["id"]
    own_dashboard = client.get("/api/operations/dashboard", headers=artisan_token)
    assert own_dashboard.status_code == 200
    assert own_dashboard.json()["artisans_supported"] == 1
    assert client.get("/api/ngo/artisans", headers=artisan_token).status_code == 403
    assert client.get("/api/operations/dashboard", headers=ngo).status_code == 200
def _insert_demo_story_product(video_id):
    from app.config import get_settings
    from app.db import SessionLocal
    from app.models import Artisan, Craft, Product
    from app.qr import generate_token

    metadata = {
        "dokra": {
            "product_id": "prod_lakshmi_dokra_demo",
            "artisan_id": "art_lakshmi_dokra_demo",
            "craft_id": "craft_dokra",
            "label": "demo_story_video:dokra",
            "title": "Traditional Dokra Brass Horse Figurine",
        },
        "mysore-silk": {
            "product_id": "prod_lakshmi_mysore_silk_demo",
            "artisan_id": "art_lakshmi_mysore_silk_demo",
            "craft_id": "craft_mysore_silk_demo",
            "label": "demo_story_video:mysore-silk",
            "title": "Traditional Purple Mysore Silk Saree with Golden Zari Border",
        },
    }[video_id]
    with SessionLocal() as db:
        if video_id == "mysore-silk":
            db.add(
                Craft(
                    id=metadata["craft_id"],
                    name="Mysore Silk",
                    tribe="Not specified",
                    region="Mysuru, Karnataka",
                    history="",
                    steps=[],
                    symbols=[],
                    gi_status={"status": "unverified", "registry_url": None, "verified_on": None},
                    consent_status="pending",
                    reviewed_on=None,
                    sample=True,
                )
            )
            db.flush()
        db.add(
            Artisan(
                id=metadata["artisan_id"],
                ngo_id="ngo_s1",
                display_name="Lakshmi Aunty" if video_id == "dokra" else "Lakshmi Devi",
                village="Not specified",
                craft_id=metadata["craft_id"],
                story="Fictional story used only in this test.",
                consent_status="pending",
                status="ACTIVE",
                sample=True,
            )
        )
        db.flush()
        token = generate_token(get_settings().qr_secret)
        db.add(
            Product(
                id=metadata["product_id"],
                artisan_id=metadata["artisan_id"],
                craft_id=metadata["craft_id"],
                title=metadata["title"],
                description="Fictional product used only in this test.",
                images=[],
                materials=Decimal("10.00"),
                hours=Decimal("2.00"),
                rate=Decimal("5.00"),
                ngo_cost=Decimal("1.00"),
                shipping=Decimal("2.00"),
                platform_fee=Decimal("0.82"),
                qr_token=token,
                status="PENDING",
                labels=[metadata["label"]],
                sample=True,
            )
        )
        db.commit()
        return token, metadata["artisan_id"]


@pytest.mark.parametrize("video_id", ["dokra", "mysore-silk"])
def test_demo_story_video_is_allowlisted_and_never_claims_verified_identity(client, video_id):
    from app.db import SessionLocal
    from app.models import Artisan, Product

    token, artisan_id = _insert_demo_story_product(video_id)
    with SessionLocal() as db:
        product = db.scalar(select(Product).where(Product.qr_token == token))
        product.status = "VERIFIED"
        db.commit()
    result = client.get(f"/api/verify/{token}").json()

    assert result["state"] == "PENDING"
    assert result["artisan"] is None
    assert result["demo_story"]["demo"] is True
    assert result["demo_story"]["video_id"] == video_id
    assert result["demo_story"]["product"]["title"]
    expected_name = "Lakshmi Aunty" if video_id == "dokra" else "Lakshmi Devi"
    assert result["demo_story"]["artisan"]["name"] == expected_name

    with SessionLocal() as db:
        artisan = db.get(Artisan, artisan_id)
        artisan.consent_status = "withdrawn"
        db.commit()

    withdrawn = client.get(f"/api/verify/{token}").json()
    assert withdrawn["state"] == "PENDING"
    assert "demo_story" not in withdrawn


def test_pending_product_without_allowlisted_video_has_no_demo_story(client):
    result = client.get(f"/api/verify/{token_of('prod_s7')}").json()
    assert result["state"] == "PENDING"
    assert "demo_story" not in result
def test_consent_filter_hides_unconsented(client):
    ids = {a["id"] for a in client.get("/api/artisans").json()}
    assert "art_s5" not in ids and "art_s1" in ids
    assert client.get("/api/artisans/art_s5").status_code == 404
    pids = {p["id"] for p in client.get("/api/products").json()}
    assert "prod_s1" in pids and not ({"prod_s6", "prod_s7", "prod_s8"} & pids)
    assert client.get("/api/products/prod_s7").status_code == 404
    assert client.get("/api/vault/designs/des_s3").status_code == 404  # consent pending
    assert "des_s3" not in {d["id"] for d in client.get("/api/vault/designs").json()}


def test_price_calc(client):
    r = client.post("/api/price/calc", json={"materials": 300, "hours": 10, "rate": 80, "ngo": 100, "shipping": 120, "fee": 66})
    assert r.status_code == 200 and r.json()["total"] == 1386 and r.json()["artisan_share"] == 1100
    assert client.post("/api/price/calc", json={"materials": -1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1, "fee": 1}).status_code == 422


def test_product_money_fields_persist_with_half_up_cents(client):
    from app.db import SessionLocal
    from app.models import Product

    product, _, _ = new_verified_product(
        client,
        {
            "materials": 1.005,
            "hours": 1.005,
            "rate": 10.005,
            "ngo_cost": 2.345,
            "shipping": 3.005,
        },
    )

    expected = {
        "materials": 1.01,
        "hours": 1.01,
        "rate": 10.01,
        "ngo_cost": 2.35,
        "shipping": 3.01,
        "platform_fee": 0.82,
    }
    assert {field: product[field] for field in expected} == expected

    with SessionLocal() as db:
        stored = db.get(Product, product["id"])
        assert stored is not None
        assert stored.materials == Decimal("1.01")
        assert stored.hours == Decimal("1.01")
        assert stored.rate == Decimal("10.01")
        assert stored.ngo_cost == Decimal("2.35")
        assert stored.shipping == Decimal("3.01")
        assert stored.platform_fee == Decimal("0.82")


def test_user_artisan_link_is_unique_at_database_level(client):
    from uuid import uuid4

    from app.db import SessionLocal
    from app.models import User

    product, _, _ = new_verified_product(client, connect_artisan=False)
    suffix = uuid4().hex
    with SessionLocal() as db:
        db.add(
            User(
                id=f"linked_{suffix}",
                username=f"linked_{suffix}",
                password_hash="test-hash",
                role="artisan",
                artisan_id=product["artisan_id"],
                account_status="ACTIVE",
            )
        )
        db.commit()

        db.add(
            User(
                id=f"dup_{suffix}",
                username=f"duplicate_{suffix}",
                password_hash="test-hash",
                role="artisan",
                artisan_id=product["artisan_id"],
                account_status="ACTIVE",
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        assert db.query(User).filter_by(artisan_id=product["artisan_id"]).count() == 1


def test_login_and_permissions(client):
    assert client.post("/api/auth/login", json={"username": "admin", "password": "wrong"}).status_code == 401
    oversized_password = "secret-that-must-not-be-echoed-" * 8
    invalid_login = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": oversized_password},
    )
    assert invalid_login.status_code == 422
    assert oversized_password not in invalid_login.text
    assert client.get("/api/admin/queue").status_code == 401
    admin_login = client.post("/api/auth/login", json={"username": "admin", "password": PW})
    ngo_login = client.post("/api/auth/login", json={"username": "ngo_one", "password": PW})
    assert admin_login.status_code == ngo_login.status_code == 200
    assert admin_login.json()["role"] == "admin"
    assert ngo_login.json()["role"] == "ngo"
    ngo = {"Authorization": f"Bearer {ngo_login.json()['access_token']}"}
    admin = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}
    assert client.get("/api/admin/queue", headers=ngo).status_code == 403
    assert client.get("/api/ngo/payouts", headers=admin).status_code == 403
    assert client.get("/api/admin/queue", headers=admin).status_code == 200
    # NGO isolation
    two = login(client, "ngo_two")
    other = client.get("/api/ngo/payouts", headers=two).json()
    mine = client.get("/api/ngo/payouts", headers=ngo).json()
    assert not ({p["id"] for p in other} & {p["id"] for p in mine})
    assert client.patch(f"/api/ngo/payouts/{other[0]['id']}", headers=ngo, json={"status": "READY"}).status_code == 404
    assert client.post("/api/ngo/products", headers=ngo, json={
        "artisan_id": "art_s3", "craft_id": "craft_dokra", "title": "x", "materials": 1, "hours": 1, "rate": 1,
        "ngo_cost": 0, "shipping": 0}).status_code == 404  # art_s3 belongs to ngo_two


def test_admin_provisions_ngo_login_and_forces_temporary_password_change(client):
    from app.db import SessionLocal
    from app.models import AuditLog, User
    from app.security import verify_password

    admin = login(client, "admin")
    temporary_password = "OneTime-NGO-Password-2026"
    new_password = "Changed-NGO-Password-2026"
    created = client.post(
        "/api/admin/ngos",
        headers=admin,
        json={"name": "Provisioning Test NGO", "region": "Test Region"},
    )
    assert created.status_code == 201, created.text
    ngo_id = created.json()["id"]

    provisioning_input = {
        "username": "  provisioning_ngo  ",
        "temporary_password": temporary_password,
    }
    rejected_secret = "Bad1"
    invalid_provisioning = client.post(
        f"/api/admin/ngos/{ngo_id}/account",
        headers=admin,
        json={"username": "invalid_ngo", "temporary_password": rejected_secret},
    )
    assert invalid_provisioning.status_code == 422
    assert rejected_secret not in invalid_provisioning.text
    assert client.post(
        f"/api/admin/ngos/{ngo_id}/account",
        json=provisioning_input,
    ).status_code == 401
    assert client.post(
        f"/api/admin/ngos/{ngo_id}/account",
        headers=login(client, "ngo_one"),
        json=provisioning_input,
    ).status_code == 403
    assert client.post(
        f"/api/admin/ngos/{ngo_id}/account",
        headers=admin,
        json=provisioning_input,
    ).status_code == 409

    approved = client.post(
        f"/api/admin/approve/{ngo_id}",
        headers=admin,
        json={"type": "ngo"},
    )
    assert approved.status_code == 200, approved.text

    provisioned = client.post(
        f"/api/admin/ngos/{ngo_id}/account",
        headers=admin,
        json=provisioning_input,
    )
    assert provisioned.status_code == 201, provisioned.text
    account = provisioned.json()
    assert account == {
        "id": account["id"],
        "username": "provisioning_ngo",
        "role": "ngo",
        "ngo_id": ngo_id,
        "must_change_password": True,
    }
    assert temporary_password not in provisioned.text

    queue = client.get("/api/admin/queue", headers=admin)
    assert queue.status_code == 200
    listed_ngo = next(row for row in queue.json()["ngo_accounts"] if row["id"] == ngo_id)
    assert listed_ngo["login_account"] == {
        "username": "provisioning_ngo",
        "role": "ngo",
    }

    with SessionLocal() as db:
        user = db.get(User, account["id"])
        assert user is not None
        assert user.role == "ngo"
        assert user.ngo_id == ngo_id
        assert user.artisan_id is None
        assert user.must_change_password is True
        assert user.password_hash != temporary_password
        assert verify_password(temporary_password, user.password_hash)
        audit_rows = list(
            db.scalars(
                select(AuditLog).where(AuditLog.target_id == user.id)
            )
        )
        assert audit_rows
        assert all(temporary_password not in (row.detail or "") for row in audit_rows)

    temporary_login = client.post(
        "/api/auth/login",
        json={"username": "provisioning_ngo", "password": temporary_password},
    )
    assert temporary_login.status_code == 200, temporary_login.text
    assert temporary_login.json()["must_change_password"] is True
    temporary_headers = {
        "Authorization": f"Bearer {temporary_login.json()['access_token']}"
    }
    assert client.get("/api/ngo/artisans", headers=temporary_headers).status_code == 403
    assert client.post(
        "/api/auth/change-password",
        headers=temporary_headers,
        json={
            "current_password": "incorrect-temporary-password",
            "new_password": new_password,
        },
    ).status_code == 401
    for _ in range(9):
        assert client.post(
            "/api/auth/change-password",
            headers=temporary_headers,
            json={
                "current_password": "incorrect-temporary-password",
                "new_password": new_password,
            },
        ).status_code == 401
    assert client.post(
        "/api/auth/change-password",
        headers=temporary_headers,
        json={
            "current_password": "incorrect-temporary-password",
            "new_password": new_password,
        },
    ).status_code == 429

    from app.routers import auth
    auth.reset_change_password_limiter()

    invalid_change = client.post(
        "/api/auth/change-password",
        headers=temporary_headers,
        json={
            "current_password": "Current-NGO-Secret",
            "new_password": "Bad2",
        },
    )
    assert invalid_change.status_code == 422
    assert "Current-NGO-Secret" not in invalid_change.text
    assert "Bad2" not in invalid_change.text
    assert client.post(
        "/api/auth/change-password",
        headers=temporary_headers,
        json={
            "current_password": temporary_password,
            "new_password": new_password,
            "unexpected": "forbidden",
        },
    ).status_code == 422
    changed = client.post(
        "/api/auth/change-password",
        headers=temporary_headers,
        json={
            "current_password": temporary_password,
            "new_password": new_password,
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json() == {"changed": True}

    assert client.post(
        "/api/auth/login",
        json={"username": "provisioning_ngo", "password": temporary_password},
    ).status_code == 401
    changed_login = client.post(
        "/api/auth/login",
        json={"username": "provisioning_ngo", "password": new_password},
    )
    assert changed_login.status_code == 200, changed_login.text
    assert changed_login.json()["must_change_password"] is False
    changed_headers = {
        "Authorization": f"Bearer {changed_login.json()['access_token']}"
    }
    assert client.get("/api/ngo/artisans", headers=changed_headers).status_code == 200

    with SessionLocal() as db:
        user = db.get(User, account["id"])
        assert user is not None
        assert user.must_change_password is False
        assert verify_password(new_password, user.password_hash)
        assert not verify_password(temporary_password, user.password_hash)
        assert all(
            temporary_password not in (row.detail or "")
            and new_password not in (row.detail or "")
            for row in db.scalars(select(AuditLog).where(AuditLog.target_id == user.id))
        )

    assert client.post(
        f"/api/admin/ngos/{ngo_id}/account",
        headers=admin,
        json={
            "username": "another_username",
            "temporary_password": temporary_password,
        },
    ).status_code == 409

    second_ngo = client.post(
        "/api/admin/ngos",
        headers=admin,
        json={"name": "Second Provisioning Test NGO", "region": "Test Region"},
    )
    assert second_ngo.status_code == 201
    second_ngo_id = second_ngo.json()["id"]
    assert client.post(
        f"/api/admin/approve/{second_ngo_id}",
        headers=admin,
        json={"type": "ngo"},
    ).status_code == 200
    assert client.post(
        f"/api/admin/ngos/{second_ngo_id}/account",
        headers=admin,
        json={
            "username": "PROVISIONING_NGO",
            "temporary_password": temporary_password,
        },
    ).status_code == 409


def test_active_ngo_without_consent_allows_product_approval_and_inactive_ngo_rejected(
    client,
):
    admin = login(client, "admin")
    temporary_password = "NGO-Temporary-Password-2026"
    new_password = "NGO-Changed-Password-2026"

    profile = client.post(
        "/api/admin/ngos",
        headers=admin,
        json={"name": "Consent Approval NGO", "region": "Test Region"},
    )
    assert profile.status_code == 201, profile.text
    ngo_id = profile.json()["id"]
    assert client.post(
        f"/api/admin/approve/{ngo_id}",
        headers=admin,
        json={"type": "ngo"},
    ).status_code == 200

    provisioned = client.post(
        f"/api/admin/ngos/{ngo_id}/account",
        headers=admin,
        json={
            "username": "consent_approval_ngo",
            "temporary_password": temporary_password,
        },
    )
    assert provisioned.status_code == 201, provisioned.text
    temporary_login = client.post(
        "/api/auth/login",
        json={"username": "consent_approval_ngo", "password": temporary_password},
    )
    assert temporary_login.status_code == 200, temporary_login.text
    temporary_headers = {
        "Authorization": f"Bearer {temporary_login.json()['access_token']}"
    }
    changed = client.post(
        "/api/auth/change-password",
        headers=temporary_headers,
        json={
            "current_password": temporary_password,
            "new_password": new_password,
        },
    )
    assert changed.status_code == 200, changed.text
    changed_login = client.post(
        "/api/auth/login",
        json={"username": "consent_approval_ngo", "password": new_password},
    )
    assert changed_login.status_code == 200, changed_login.text
    ngo_headers = {
        "Authorization": f"Bearer {changed_login.json()['access_token']}"
    }

    artisan = client.post(
        "/api/ngo/artisans",
        headers=ngo_headers,
        json={
            "display_name": "Lakshmi Devi",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert artisan.status_code == 201, artisan.text
    _, artisan_headers = connect_artisan_account(client, artisan.json()["id"])

    product = client.post(
        "/api/ngo/products",
        headers=ngo_headers,
        json={
            "artisan_id": artisan.json()["id"],
            "craft_id": "craft_warli",
            "title": "Mysore Silk",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert product.status_code == 201, product.text

    missing_artisan_consent = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert missing_artisan_consent.status_code == 422
    assert missing_artisan_consent.json()["detail"] == (
        "Artisan consent is not recorded as consented"
    )

    consented = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "accept"},
    )
    assert consented.status_code == 200, consented.text

    from app.db import SessionLocal
    from app.models import ConsentVersion, NGO

    with SessionLocal() as db:
        ngo_record = db.get(NGO, ngo_id)
        assert ngo_record is not None and ngo_record.status == "ACTIVE"
        assert db.scalar(
            select(ConsentVersion.id).where(
                ConsentVersion.target_type == "ngo",
                ConsentVersion.target_id == ngo_id,
            )
        ) is None
        ngo_record.status = "PENDING"
        db.commit()

    inactive = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert inactive.status_code == 422
    assert inactive.json()["detail"] == "The NGO is not active"

    with SessionLocal() as db:
        ngo_record = db.get(NGO, ngo_id)
        assert ngo_record is not None
        ngo_record.status = "ACTIVE"
        db.commit()

    approved = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "VERIFIED"
    assert client.get(f"/api/products/{product.json()['id']}").status_code == 200
    verification = client.get(f"/api/verify/{product.json()['qr_token']}")
    assert verification.status_code == 200
    assert verification.json()["state"] == "VERIFIED"
    assert verification.json()["artisan"] == "Lakshmi Devi"

@pytest.mark.parametrize("status", ["PENDING", "REVOKED"])
def test_non_active_ngo_profiles_cannot_login_or_use_protected_routes(client, status):
    from app.db import SessionLocal
    from app.models import NGO, User
    from app.security import create_access_token, hash_password

    ngo_id = f"ngo_login_gate_{status.lower()}"
    username = f"ngo_login_gate_{status.lower()}"
    with SessionLocal() as db:
        db.add(
            NGO(
                id=ngo_id,
                name=f"Login Gate {status}",
                region="Test Region",
                status=status,
                sample=False,
            )
        )
        db.add(
            User(
                id=f"user_login_gate_{status.lower()}",
                username=username,
                password_hash=hash_password(PW),
                role="ngo",
                ngo_id=ngo_id,
                account_status="ACTIVE",
            )
        )
        db.commit()

    login_response = client.post(
        "/api/auth/login",
        json={"username": username, "password": PW},
    )
    assert login_response.status_code == 403
    token = create_access_token(f"user_login_gate_{status.lower()}", "ngo", ngo_id)
    assert client.get(
        "/api/ngo/artisans",
        headers={"Authorization": f"Bearer {token}"},
    ).status_code == 403


def test_admin_overview_is_authorized_and_uses_database_counts(client):
    from app.db import SessionLocal
    from app.models import Artisan, NGO, Product, User

    assert client.get("/api/admin/overview").status_code == 401
    assert client.get("/api/admin/overview", headers=login(client, "ngo_one")).status_code == 403
    response = client.get("/api/admin/overview", headers=login(client, "admin"))
    assert response.status_code == 200
    overview = response.json()

    with SessionLocal() as db:
        assert overview["artisans"]["total"] == db.query(Artisan).count()
        assert overview["ngos"]["total"] == db.query(NGO).count()
        assert overview["products"]["total"] == db.query(Product).count()
        assert overview["artisan_accounts"]["total"] == (
            db.query(User).filter(User.role == "artisan").count()
        )
        assert overview["ngos"]["pending"] == (
            db.query(NGO).filter(NGO.status == "PENDING").count()
        )


def test_admin_read_and_decision_endpoints_reject_non_admin_users(client):
    ngo = login(client, "ngo_one")
    admin_paths = (
        "/api/admin/queue",
        "/api/admin/overview",
        "/api/admin/audit",
        "/api/admin/audit/verify",
        "/api/admin/scan-alerts",
    )
    for path in admin_paths:
        assert client.get(path).status_code == 401
        assert client.get(path, headers=ngo).status_code == 403

    for path, body in (
        ("/api/admin/approve/nonexistent", {"type": "ngo"}),
        ("/api/admin/revoke/nonexistent", {"type": "ngo", "reason": "Not permitted"}),
    ):
        assert client.post(path, json=body).status_code == 401
        assert client.post(path, headers=ngo, json=body).status_code == 403


def test_admin_rejects_pending_product_and_ngo_with_audit_entries(client):
    from app.db import SessionLocal
    from app.deps import new_id
    from app.models import NGO

    product, _, admin = new_verified_product(client)
    assert client.get("/api/admin/queue", headers=admin).json()["products_all"]
    rejected_product = client.post(
        f"/api/admin/revoke/{product['id']}",
        headers=admin,
        json={"type": "product", "reason": "Evidence did not support this claim."},
    )
    assert rejected_product.status_code == 200
    assert rejected_product.json()["status"] == "REVOKED"
    assert client.get(f"/api/verify/{product['qr_token']}").json()["state"] == "REVOKED"
    assert client.get(f"/api/products/{product['id']}").status_code == 404
    assert client.post(
        f"/api/admin/revoke/{product['id']}",
        headers=admin,
        json={"type": "product", "reason": "     "},
    ).status_code == 422

    with SessionLocal() as db:
        ngo_id = new_id("ngo")
        db.add(NGO(
            id=ngo_id,
            name="Admin review test NGO",
            region="Test region",
            status="PENDING",
            sample=False,
        ))
        db.commit()
    rejected_ngo = client.post(
        f"/api/admin/revoke/{ngo_id}",
        headers=admin,
        json={"type": "ngo", "reason": "Registration documents were incomplete."},
    )
    assert rejected_ngo.status_code == 200
    assert rejected_ngo.json()["status"] == "REVOKED"

    actions = {
        row["action"]
        for row in client.get("/api/admin/audit?limit=1000", headers=admin).json()
    }
    assert "product_rejected" in actions
    assert "ngo_rejected" in actions
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_admin_product_queue_includes_review_details_and_enforces_approval_transition(client):
    product, _, admin = new_verified_product(client)
    queue = client.get("/api/admin/queue", headers=admin).json()
    pending = next(item for item in queue["products"] if item["id"] == product["id"])
    pending_all = next(item for item in queue["products_all"] if item["id"] == product["id"])

    for item in (pending, pending_all):
        assert item["title"] == product["title"]
        assert item["images"] == product["images"]
        assert item["price"]["components"]["materials"] == product["price"]["components"]["materials"]
        assert item["price"]["total"] == product["price"]["total"]

    approved = client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "VERIFIED"
    assert client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    ).status_code == 409
    assert client.get(f"/api/products/{product['id']}").status_code == 200


def test_artisan_registration_waits_for_admin_approval(client):
        registration = {
            "username": "independent_artisan_test",
            "password": "a-long-test-password",
            "display_name": "Independent Test Artisan",
            "village": "Sample Village",
            "craft_id": "craft_warli",
            "story": "A test profile.",
        }
        response = client.post("/api/auth/artisan/register", json=registration)
        assert response.status_code == 201
        assert response.json()["status"] == "PENDING"
        assert "access_token" not in response.json()

        pending_login = client.post(
            "/api/auth/login",
            json={"username": registration["username"], "password": registration["password"]},
        )
        assert pending_login.status_code == 403
        assert "pending" in pending_login.json()["detail"].lower()

        # Public registration cannot select a privileged role.
        forbidden_role = client.post(
            "/api/auth/artisan/register",
            json={**registration, "username": "role_escalation_test", "role": "admin"},
        )
        assert forbidden_role.status_code == 422

        admin = login(client, "admin")
        queue = client.get("/api/admin/queue", headers=admin).json()
        request = next(row for row in queue["artisan_accounts"] if row["username"] == registration["username"])
        assert "password_hash" not in request
        assert request["status"] == "PENDING"
        assert request["display_name"] == registration["display_name"]
        assert request["profile_status"] == "PENDING"
        assert request["consent_status"] == "pending"
        assert request["craft_name"]
        assert request["profile_type"] == "independent"
        assert client.post(
            f"/api/admin/approve/{request['id']}",
            headers=login(client, "ngo_one"),
            json={"type": "artisan_account"},
        ).status_code == 403
        approval = client.post(
            f"/api/admin/approve/{request['id']}",
            headers=admin,
            json={"type": "artisan_account"},
        )
        assert approval.status_code == 200
        assert approval.json()["status"] == "ACTIVE"
        assert client.post(
            f"/api/admin/approve/{request['id']}",
            headers=admin,
            json={"type": "artisan_account"},
        ).status_code == 409
        refreshed_request = next(
            row for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
            if row["username"] == registration["username"]
        )
        assert refreshed_request["status"] == "ACTIVE"

        signed_in = client.post(
            "/api/auth/login",
            json={
                "username": f"  {registration['username'].upper()}  ",
                "password": registration["password"],
            },
        )
        assert signed_in.status_code == 200
        assert signed_in.json()["role"] == "artisan"
        assert signed_in.json()["token_type"] == "bearer"
        assert signed_in.json()["ngo_id"] is None
        assert signed_in.json()["artisan_id"] == request["artisan_id"]
        assert signed_in.json()["expires_in_hours"] > 0
        assert client.post(
            "/api/auth/login",
            json={"username": registration["username"], "password": "incorrect-password"},
        ).status_code == 401
        headers = {"Authorization": f"Bearer {signed_in.json()['access_token']}"}

        profile = client.get("/api/artisan/me", headers=headers)
        assert profile.status_code == 200
        assert profile.json()["ngo_id"] is None
        assert profile.json()["consent_status"] == "pending"
        assert "password_hash" not in profile.json()
        assert client.patch(
            "/api/artisan/me",
            headers=headers,
            json={"display_name": "Updated Artisan", "status": "ACTIVE", "ngo_id": "ngo_s1"},
        ).status_code == 422
        updated = client.patch(
            "/api/artisan/me",
            headers=headers,
            json={"display_name": "Updated Artisan"},
        )
        assert updated.status_code == 200
        assert updated.json()["display_name"] == "Updated Artisan"
        assert client.get("/api/admin/queue", headers=headers).status_code == 403
        assert client.get("/api/ngo/artisans", headers=headers).status_code == 403
        assert client.get("/api/vault/designs/manage", headers=headers).status_code == 403
        assert client.get("/api/artisan/me").status_code == 401


def test_rejected_artisan_cannot_log_in(client):
    registration = {
        "username": "rejected_artisan_login_test",
        "password": "a-long-test-password",
        "display_name": "Rejected Test Artisan",
        "village": "Sample Village",
        "craft_id": "craft_warli",
    }
    registered = client.post("/api/auth/artisan/register", json=registration)
    assert registered.status_code == 201

    admin = login(client, "admin")
    queue = client.get("/api/admin/queue", headers=admin).json()
    request = next(
        row for row in queue["artisan_accounts"]
        if row["username"] == registration["username"]
    )
    rejected = client.post(
        f"/api/admin/revoke/{request['id']}",
        headers=admin,
        json={"type": "artisan_account", "reason": "Identity could not be verified."},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "REJECTED"
    assert client.post(
        f"/api/admin/revoke/{request['id']}",
        headers=admin,
        json={"type": "artisan_account", "reason": "Identity could not be verified."},
    ).status_code == 409

    from app.db import SessionLocal
    from app.models import Artisan, User

    with SessionLocal() as db:
        rejected_user = db.get(User, request["id"])
        rejected_profile = db.get(Artisan, request["artisan_id"])
        assert rejected_user.account_status == "REJECTED"
        assert rejected_user.artisan_id is None
        assert rejected_profile.status == "SUSPENDED"

    response = client.post(
        "/api/auth/login",
        json={"username": registration["username"], "password": registration["password"]},
    )
    assert response.status_code == 403
    assert "not approved" in response.json()["detail"].lower()


def test_linked_artisan_profile_is_unique_and_owned_records_are_isolated(client):
        product_one, ngo, admin = new_verified_product(client, connect_artisan=False)
        product_two, _, _ = new_verified_product(client, connect_artisan=False)

        from app.db import SessionLocal
        from app.models import Artisan

        with SessionLocal() as db:
            profile_count = db.query(Artisan).count()

        def request_account(profile_id, username):
            return client.post(
                "/api/auth/artisan/register",
                json={
                    "username": username,
                    "password": "a-long-test-password",
                    "existing_artisan_id": profile_id,
                },
            )

        first = request_account(product_one["artisan_id"], "linked_artisan_one")
        assert first.status_code == 201
        duplicate = request_account(product_one["artisan_id"], "linked_artisan_duplicate")
        assert duplicate.status_code == 409

        with SessionLocal() as db:
            assert db.query(Artisan).count() == profile_count

        second = request_account(product_two["artisan_id"], "linked_artisan_two")
        assert second.status_code == 201

        admin_queue = client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
        accounts = {
            row["username"]: row["id"]
            for row in admin_queue
            if row["username"] in ("linked_artisan_one", "linked_artisan_two")
        }
        for account_id in accounts.values():
            assert client.post(
                f"/api/admin/approve/{account_id}",
                headers=admin,
                json={"type": "artisan_account"},
            ).status_code == 200

        def account_headers(username):
            response = client.post(
                "/api/auth/login",
                json={"username": username, "password": "a-long-test-password"},
            )
            assert response.status_code == 200
            return {"Authorization": f"Bearer {response.json()['access_token']}"}

        first_headers = account_headers("linked_artisan_one")
        second_headers = account_headers("linked_artisan_two")
        for artisan_headers in (first_headers, second_headers):
            accepted = client.post(
                "/api/artisan/consent",
                headers=artisan_headers,
                json={"decision": "accept"},
            )
            assert accepted.status_code == 200
        for product in (product_one, product_two):
            approval = client.post(
                f"/api/admin/approve/{product['id']}",
                headers=admin,
                json={"type": "product", "checklist": CHECK},
            )
            assert approval.status_code == 200
        order_one = client.post("/api/orders", json={"product_id": product_one["id"]}).json()
        order_two = client.post("/api/orders", json={"product_id": product_two["id"]}).json()

        own_products = client.get("/api/artisan/products", headers=first_headers).json()
        assert [row["id"] for row in own_products] == [product_one["id"]]
        assert client.get(
            f"/api/artisan/products/{product_two['id']}", headers=first_headers
        ).status_code == 404
        own_orders = client.get("/api/artisan/orders", headers=first_headers).json()
        assert [row["id"] for row in own_orders] == [order_one["id"]]
        assert "buyer_label" not in own_orders[0]
        assert client.get(
            f"/api/artisan/orders/{order_two['id']}", headers=first_headers
        ).status_code == 404
        own_payouts = client.get("/api/artisan/payouts", headers=first_headers).json()
        assert [row["order_id"] for row in own_payouts] == [order_one["id"]]
        assert "bank_reference" not in own_payouts[0]
        assert client.get(
            f"/api/artisan/payouts/{own_payouts[0]['id']}", headers=second_headers
        ).status_code == 404
        assert client.patch(
            f"/api/orders/{order_one['id']}/status",
            headers=first_headers,
            json={"status": "NGO_CONFIRMED"},
        ).status_code == 403
        assert client.get("/api/artisan/me", headers=ngo).status_code == 403


def test_sqlite_artisan_account_schema_upgrade_preserves_existing_rows(tmp_path):
        from sqlalchemy import create_engine, inspect, text

        from app.db import upgrade_artisan_account_schema, upgrade_product_owner_schema

        engine = create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
        with engine.begin() as connection:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
            connection.exec_driver_sql("CREATE TABLE ngos (id VARCHAR(40) PRIMARY KEY)")
            connection.exec_driver_sql("CREATE TABLE crafts (id VARCHAR(40) PRIMARY KEY)")
            connection.exec_driver_sql(
                "CREATE TABLE artisans (id VARCHAR(40) PRIMARY KEY, ngo_id VARCHAR(40) NOT NULL "
                "REFERENCES ngos(id), display_name VARCHAR(120) NOT NULL, village VARCHAR(120) NOT NULL, "
                "craft_id VARCHAR(40) NOT NULL REFERENCES crafts(id), story TEXT NOT NULL, "
                "consent_status VARCHAR(20) NOT NULL, endorsed_by VARCHAR(160), "
                "status VARCHAR(20) NOT NULL, sample BOOLEAN NOT NULL)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE users (id VARCHAR(40) PRIMARY KEY, username VARCHAR(60) NOT NULL UNIQUE, "
                "password_hash VARCHAR(300) NOT NULL, role VARCHAR(10) NOT NULL, "
                "ngo_id VARCHAR(40) REFERENCES ngos(id))"
            )
            connection.exec_driver_sql("CREATE TABLE products (id VARCHAR(40), artisan_id VARCHAR(40) REFERENCES artisans(id))")
            connection.exec_driver_sql("INSERT INTO ngos VALUES ('ngo_existing')")
            connection.exec_driver_sql("INSERT INTO crafts VALUES ('craft_existing')")
            connection.exec_driver_sql(
                "INSERT INTO artisans VALUES ('art_existing', 'ngo_existing', 'Existing Artisan', "
                "'Sample Village', 'craft_existing', '', 'pending', NULL, 'ACTIVE', 0)"
            )
            connection.exec_driver_sql(
                "INSERT INTO users VALUES ('user_existing', 'existing', 'hash', 'ngo', 'ngo_existing')"
            )
            connection.exec_driver_sql("INSERT INTO products VALUES ('prod_existing', 'art_existing')")

        upgrade_artisan_account_schema(engine)
        upgrade_product_owner_schema(engine)
        columns = {column["name"]: column for column in inspect(engine).get_columns("artisans")}
        assert columns["ngo_id"]["nullable"] is True
        assert columns["consent_updated_at"]["nullable"] is True
        user_columns = {column["name"] for column in inspect(engine).get_columns("users")}
        assert {"artisan_id", "account_status", "must_change_password"} <= user_columns
        user_indexes = {index["name"] for index in inspect(engine).get_indexes("users")}
        assert "uq_users_ngo_id" in user_indexes
        product_columns = {
            column["name"]: column for column in inspect(engine).get_columns("products")
        }
        assert product_columns["owner_ngo_id"]["nullable"] is True
        with engine.connect() as connection:
            existing = connection.execute(
                text("SELECT display_name, ngo_id, consent_updated_at FROM artisans WHERE id='art_existing'")
            ).one()
            assert existing == ("Existing Artisan", "ngo_existing", None)
            assert connection.execute(text("SELECT account_status FROM users")).scalar_one() == "ACTIVE"
            assert connection.execute(
                text("SELECT must_change_password FROM users")
            ).scalar_one() == 0
            assert connection.execute(
                text("SELECT id, artisan_id, owner_ngo_id FROM products")
            ).one() == ("prod_existing", "art_existing", None)
        with pytest.raises(IntegrityError):
            with engine.begin() as connection:
                connection.exec_driver_sql(
                    "INSERT INTO users (id, username, password_hash, role, ngo_id, artisan_id, "
                    "account_status, must_change_password) VALUES "
                    "('user_duplicate_ngo', 'duplicate_ngo', 'hash', 'ngo', 'ngo_existing', "
                    "NULL, 'ACTIVE', 0)"
                )
        engine.dispose()


def test_full_flow_and_immediate_revoke(client):
    p, ngo, admin = new_verified_product(client)
    assert p["status"] == "PENDING" and p["platform_fee"] == 11  # server-computed 5%
    assert p["made_on"] == "2025-03-08"
    assert client.get(f"/api/artisans/{p['artisan_id']}").json()["years_experience"] == 8
    assert client.get(f"/api/verify/{p['qr_token']}").json()["state"] == "PENDING"
    assert client.get(f"/api/products/{p['id']}").status_code == 404  # not public until approved
    assert client.post(f"/api/admin/approve/{p['id']}", headers=admin, json={"type": "product"}).status_code == 422
    assert client.post(f"/api/admin/approve/{p['id']}", headers=admin, json={"type": "product", "checklist": {**CHECK, "price": False}}).status_code == 422
    assert client.post(f"/api/admin/approve/{p['id']}", headers=admin, json={"type": "product", "checklist": CHECK}).status_code == 200
    verified = client.get(f"/api/verify/{p['qr_token']}").json()
    assert verified["state"] == "VERIFIED"
    assert verified["product_name"] == p["title"]
    assert verified["made_on"] == "2025-03-08"
    assert verified["hours_worked"] == 1

    o = client.post("/api/orders", json={"product_id": p["id"], "quantity": 2}).json()
    assert o["total"] == 462 and o["status"] == "PLACED"
    assert client.get(f"/api/orders/{o['id']}").json()["id"] == o["id"]
    led = [x for x in client.get("/api/ngo/payouts", headers=ngo).json() if x["order_id"] == o["id"]][0]
    assert led["amount"] == 400 and led["status"] == "PENDING"

    assert client.patch(f"/api/orders/{o['id']}/status", headers=ngo, json={"status": "SHIPPED"}).status_code == 409  # no skipping
    for s in ["NGO_CONFIRMED", "PACKED", "SHIPPED", "DELIVERED"]:
        assert client.patch(f"/api/orders/{o['id']}/status", headers=ngo, json={"status": s}).status_code == 200
    assert client.patch(f"/api/orders/{o['id']}/status", headers=ngo, json={"status": "DELIVERED"}).status_code == 200  # idempotent
    assert client.patch(f"/api/orders/{o['id']}/status", headers=login(client, "ngo_two"), json={"status": "PLACED"}).status_code == 404

    led = [x for x in client.get("/api/ngo/payouts", headers=ngo).json() if x["id"] == led["id"]][0]
    assert led["status"] == "READY"
    url = f"/api/ngo/payouts/{led['id']}"
    assert client.patch(url, headers=ngo, json={"status": "PAID"}).status_code == 422  # needs a reference
    assert client.patch(url, headers=ngo, json={"status": "PAID", "bank_reference": "bad ref!"}).status_code == 422
    assert client.patch(url, headers=ngo, json={"status": "PAID", "bank_reference": "SBX-1001"}).status_code == 200
    assert client.patch(url, headers=ngo, json={"status": "PAID", "bank_reference": "SBX-1001"}).status_code == 200  # idempotent
    assert client.patch(url, headers=ngo, json={"status": "PENDING"}).status_code == 409

    # revoke: the very next scan reflects it
    assert client.post(f"/api/admin/revoke/{p['id']}", headers=admin, json={"type": "product", "reason": "Test revoke"}).status_code == 200
    assert client.get(f"/api/verify/{p['qr_token']}").json()["state"] == "REVOKED"
    assert client.post("/api/orders", json={"product_id": p["id"]}).status_code == 404
    actions = [r["action"] for r in client.get("/api/admin/audit?limit=200", headers=admin).json()]
    assert "product_revoked" in actions and "product_approved" in actions
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_revoking_artisan_or_ngo_revokes_verify(client):
    p, ngo, admin = new_verified_product(client)
    client.post(f"/api/admin/approve/{p['id']}", headers=admin, json={"type": "product", "checklist": CHECK})
    assert client.get(f"/api/verify/{p['qr_token']}").json()["state"] == "VERIFIED"
    client.post(f"/api/admin/revoke/{p['artisan_id']}", headers=admin, json={"type": "artisan", "reason": "Test suspend"})
    assert client.get(f"/api/verify/{p['qr_token']}").json()["state"] == "REVOKED"


def test_below_minimum_needs_admin_reason(client):
    p, ngo, admin = new_verified_product(client, {"listed_price": 220})  # total 231, artisan share 200
    assert p["price_review"] == "PENDING"
    q = client.get("/api/admin/queue", headers=admin).json()
    assert p["id"] in [x["product_id"] for x in q["price_reviews"]]
    body = {"type": "product", "checklist": CHECK}
    assert client.post(f"/api/admin/approve/{p['id']}", headers=admin, json=body).status_code == 422
    assert client.post(f"/api/admin/approve/{p['id']}", headers=admin, json={**body, "reason": "short"}).status_code == 422
    assert client.post(f"/api/admin/approve/{p['id']}", headers=admin, json={**body, "reason": "Fair-trade fair discount agreed with artisan"}).status_code == 200
    assert client.get(f"/api/products/{p['id']}").json()["price"]["charged_total"] == 220
    entries = client.get("/api/admin/audit?limit=50", headers=admin).json()
    assert "price_override_approved" in [e["action"] for e in entries]


def test_listing_below_artisan_share_or_above_total_rejected(client):
    ngo = login(client, "ngo_one")
    base = {"artisan_id": "art_s1", "craft_id": "craft_warli", "title": "x", "materials": 100, "hours": 1, "rate": 100, "ngo_cost": 10, "shipping": 10}
    assert client.post("/api/ngo/products", headers=ngo, json={**base, "listed_price": 150}).status_code == 422
    assert client.post("/api/ngo/products", headers=ngo, json={**base, "listed_price": 500}).status_code == 422


def test_payment_callback_is_signed_and_idempotent(client):
    o = client.post("/api/orders", json={"product_id": "prod_s1"}).json()
    body = json.dumps({"idempotency_key": "key-12345678", "order_id": o["id"], "status": "SUCCESS"}).encode()
    sig = hmac.new(b"test-pay-secret-0123456789", body, hashlib.sha256).hexdigest()
    h = {"X-Signature": sig, "Content-Type": "application/json"}
    assert client.post("/api/payments/callback", content=body, headers={"X-Signature": "bad"}).status_code == 401
    first = client.post("/api/payments/callback", content=body, headers=h).json()
    again = client.post("/api/payments/callback", content=body, headers=h).json()
    assert first["duplicate"] is False and again["duplicate"] is True
    assert client.get(f"/api/orders/{o['id']}").json()["payment_status"] == "PAID_SANDBOX"


def test_verify_rate_limited(client):
    t = token_of("prod_s1")
    codes = [client.get(f"/api/verify/{t}").status_code for _ in range(35)]
    assert codes[0] == 200 and codes[-1] == 429


def test_scan_alerts_flag_busy_tokens(client):
    from app.db import SessionLocal
    from app.models import ScanLog
    from app.audit import now_iso
    with SessionLocal() as db:
        db.add_all([ScanLog(product_id="prod_s5", token_hash="h", scanned_at=now_iso()) for _ in range(25)])
        db.commit()
    alerts = client.get("/api/admin/scan-alerts", headers=login(client, "admin")).json()
    assert "prod_s5" in [a["product_id"] for a in alerts]


def test_audit_log_is_append_only(client):
    from app.db import SessionLocal
    with SessionLocal() as db:
        with pytest.raises(Exception):
            db.execute(text("UPDATE audit_log SET actor='evil'"))
            db.commit()
    with SessionLocal() as db:
        with pytest.raises(Exception):
            db.execute(text("DELETE FROM audit_log"))
            db.commit()


def test_design_vault_flow(client):
    one, two = login(client, "ngo_one"), login(client, "ngo_two")
    admin = login(client, "admin")
    h = hashlib.sha256(b"sample design file").hexdigest()
    body = {"community": "Sample community", "title": "Sample test design", "meaning": "Invented.", "file_hash": h,
            "consent_status": "consented", "licence_policy": "COMMERCIAL", "visibility": "public"}
    assert client.get("/api/vault/designs/manage").status_code == 401
    assert client.post("/api/vault/designs", json=body).status_code == 401
    assert client.post("/api/vault/designs", headers=admin, json=body).status_code == 403

    d = client.post("/api/vault/designs", headers=one, json=body)
    assert d.status_code == 201 and d.json()["registered_on"]
    assert client.post("/api/vault/designs", headers=one, json=body).status_code == 409  # same hash
    assert client.post("/api/vault/designs", headers=one, json={**body, "file_hash": "xyz"}).status_code == 422
    did = d.json()["id"]

    private_body = {
        **body,
        "title": "Private NGO two design",
        "file_hash": hashlib.sha256(b"private design file").hexdigest(),
        "consent_status": "pending",
        "licence_policy": "NOT_AVAILABLE",
        "visibility": "private",
    }
    private = client.post("/api/vault/designs", headers=two, json=private_body)
    assert private.status_code == 201
    private_id = private.json()["id"]
    one_designs = client.get("/api/vault/designs/manage", headers=one).json()
    two_designs = client.get("/api/vault/designs/manage", headers=two).json()
    admin_designs = client.get("/api/vault/designs/manage", headers=admin).json()
    assert did in {design["id"] for design in one_designs}
    assert private_id not in {design["id"] for design in one_designs}
    assert private_id in {design["id"] for design in two_designs}
    assert did not in {design["id"] for design in two_designs}
    assert {did, private_id} <= {design["id"] for design in admin_designs}
    assert client.get(f"/api/vault/designs/{private_id}", headers=one).status_code == 404
    assert client.get(f"/api/vault/designs/{private_id}", headers=two).status_code == 200

    passport = client.get(f"/api/vault/designs/{did}").json()  # public passport
    assert passport["file_hash"] == h and "does not replace" in passport["note"]

    lic = client.post("/api/vault/licences", json={"design_id": did, "requester": "Sample Buyer", "purpose": "Sample use", "quantity": 50}).json()
    assert lic["status"] == "REQUESTED"
    assert client.patch(f"/api/vault/licences/{lic['id']}", headers=two, json={"status": "APPROVED", "fee": 500}).status_code == 404
    ok = client.patch(f"/api/vault/licences/{lic['id']}", headers=one, json={"status": "APPROVED", "fee": 500})
    assert ok.status_code == 200 and ok.json()["fee"] == 500
    assert client.patch(f"/api/vault/licences/{lic['id']}", headers=one, json={"status": "APPROVED", "fee": 500}).status_code == 200  # idempotent
    assert client.patch(f"/api/vault/licences/{lic['id']}", headers=one, json={"status": "DECLINED"}).status_code == 409
    royalties = [p for p in client.get("/api/ngo/payouts", headers=one).json() if p["kind"] == "ROYALTY" and p["licence_id"] == lic["id"]]
    assert len(royalties) == 1 and royalties[0]["amount"] == 500

    # view-only design cannot be licensed
    assert client.post("/api/vault/licences", json={"design_id": "des_s2", "requester": "X", "purpose": "Sample use"}).status_code == 403


def test_ai_foundation_fallback_and_authorization(client):
    status = client.get("/api/ai/status")
    assert status.status_code == 200
    assert status.json()["fallback_available"] is True
    assert status.json()["human_approval_required"] is True

    ngo = login(client, "ngo_one")
    summary = client.post("/api/ai/ngo/summary", headers=ngo)
    assert summary.status_code == 200
    assert "summary" in summary.json()
    assert "priority_actions" in summary.json()
    assert "requires_human_approval" in summary.json()

    craft = client.post(
        "/api/ai/craft/recognize",
        headers=login(client, "admin"),
        json={"description": "Dokra lost-wax brass craft with folk motifs", "image_present": True},
    )
    assert craft.status_code == 200
    assert "Dokra metal craft" in craft.json()["possible_categories"]
    assert "authenticity_warning" in craft.json()

    price = client.post(
        "/api/ai/pricing/explain",
        headers=login(client, "admin"),
        json={"product_id": "prod_s1"},
    )
    assert price.status_code == 200
    assert price.json()["calculation_authoritative"] is True


def test_ai_listing_role_permission_and_interaction_log(client):
    ngo = login(client, "ngo_one")
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "AI Foundation Artisan",
        "village": "Sample Village",
        "craft_id": "craft_warli",
    }).json()
    _, artisan_headers = connect_artisan_account(client, artisan["id"], consent=True)

    result = client.post(
        "/api/ai/artisan/listing",
        headers=artisan_headers,
        json={"description": "Hand painted natural cotton wall hanging made with traditional geometric patterns", "craft_hint": "Warli-inspired painting"},
    )
    assert result.status_code == 200
    assert result.json()["requires_human_approval"] is True
    assert result.json()["generated"] is True

    interactions = client.get("/api/ai/interactions", headers=artisan_headers)
    assert interactions.status_code == 200
    assert interactions.json()
    assert all(row["audience"] == "artisan" for row in interactions.json())


def test_provenance_and_consent_versions(client):
    passport = client.get("/api/passport/prod_s1")
    assert passport.status_code == 200
    assert passport.json()["passport_status"] in ("PENDING", "VERIFIED")
    assert passport.json()["disclaimer"]
    versions = client.get("/api/passport/prod_s1/versions")
    assert versions.status_code == 200
    assert versions.json() and versions.json()[0]["version"] >= 1

    ngo = login(client, "ngo_one")
    design = client.post("/api/vault/designs", headers=ngo, json={
        "community": "Foundation Test Community",
        "title": "Foundation Consent Design",
        "meaning": "Synthetic consent test.",
        "file_hash": hashlib.sha256(b"foundation consent design").hexdigest(),
        "consent_status": "consented",
        "licence_policy": "NON_COMMERCIAL",
        "visibility": "public",
    })
    assert design.status_code == 201
    did = design.json()["id"]

    updated = client.post(
        f"/api/vault/designs/{did}/consent",
        headers=ngo,
        json={"status": "consented", "visibility": "view_only", "purpose": "Community renewal test", "effective_until": "2027-12-31"},
    )
    assert updated.status_code == 200
    assert updated.json()["visibility"] == "view_only"

    history = client.get(f"/api/vault/designs/{did}/consent-history", headers=ngo)
    assert history.status_code == 200
    assert history.json()[0]["version"] >= 1

    revoked = client.post(
        f"/api/vault/designs/{did}/consent",
        headers=ngo,
        json={"status": "withdrawn", "visibility": "private", "purpose": "Community revocation test"},
    )
    assert revoked.status_code == 200
    assert revoked.json()["revoked_at"]
    assert client.get(f"/api/vault/designs/{did}").status_code == 404


def test_foundation_backfills_are_idempotent_across_restarts(client):
    from app.db import init_db
    from app.models import ConsentVersion, ProductProvenanceVersion
    from app.db import SessionLocal
    init_db()
    init_db()
    with SessionLocal() as db:
        provenance_keys = [
            (row.product_id, row.version)
            for row in db.scalars(select(ProductProvenanceVersion))
        ]
        assert len(provenance_keys) == len(set(provenance_keys))
        consent_keys = [
            (row.target_type, row.target_id, row.version)
            for row in db.scalars(select(ConsentVersion))
        ]
        assert len(consent_keys) == len(set(consent_keys))


def test_design_consent_expiry_hides_public_listing_and_preserves_history(client):
    ngo = login(client, "ngo_one")
    design = client.post("/api/vault/designs", headers=ngo, json={
        "community": "Expiry Sample",
        "title": "Expired consent design",
        "meaning": "Synthetic expiry test.",
        "file_hash": hashlib.sha256(b"expiry consent foundation").hexdigest(),
        "consent_status": "consented",
        "licence_policy": "COMMERCIAL",
        "visibility": "public",
    })
    assert design.status_code == 201
    did = design.json()["id"]
    expired = client.post(
        f"/api/vault/designs/{did}/consent",
        headers=ngo,
        json={"status": "consented", "visibility": "public", "purpose": "Expiring consent", "effective_until": "2000-01-01"},
    )
    assert expired.status_code == 200
    assert client.get("/api/vault/designs").json()
    assert did not in {row["id"] for row in client.get("/api/vault/designs").json()}
    assert client.get(f"/api/vault/designs/{did}").status_code == 404


def test_ai_fallback_metadata_and_owner_access(client):
    ngo = login(client, "ngo_one")
    ngo_result = client.post("/api/ai/ngo/summary", headers=ngo)
    assert ngo_result.status_code == 200
    assert ngo_result.json()["fallback_used"] is True
    assert ngo_result.json()["provider"] == "deterministic_fallback"

    ngo_rows = client.get("/api/ai/interactions", headers=ngo).json()
    assert ngo_rows
    assert all(row["role"] == "ngo" for row in ngo_rows)
    assert all(row["fallback_used"] is True for row in ngo_rows)

    two = login(client, "ngo_two")
    two_rows = client.get("/api/ai/interactions", headers=two).json()
    assert isinstance(two_rows, list)
    assert all(row["role"] == "ngo" for row in two_rows)

    admin_rows = client.get("/api/ai/interactions", headers=login(client, "admin")).json()
    assert len(admin_rows) >= len(ngo_rows)


def test_provenance_history_is_append_only(client):
    from app.db import SessionLocal
    from app.models import ProductProvenanceVersion
    with SessionLocal() as db:
        row = db.scalar(
            select(ProductProvenanceVersion).where(
                ProductProvenanceVersion.product_id == "prod_s1"
            ).order_by(ProductProvenanceVersion.version).limit(1)
        )
        if row:
            row.status = "TAMPERED"
            with pytest.raises(Exception):
                db.commit()
            db.rollback()


def test_heritage_knowledge_and_learning_progress(client):
    crafts = client.get("/api/heritage/crafts")
    assert crafts.status_code == 200
    assert crafts.json()
    assert crafts.json()[0]["source_references"]

    detail = client.get("/api/heritage/crafts/craft_warli")
    assert detail.status_code == 200
    assert "production_steps" in detail.json()["knowledge"]
    assert "care_instructions" in detail.json()["knowledge"]
    assert detail.json()["related"]

    ngo = login(client, "ngo_one")
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Learning Test Artisan",
        "village": "Sample Village",
        "craft_id": "craft_warli",
    }).json()
    _, headers = connect_artisan_account(client, artisan["id"], consent=True)
    update = client.put("/api/heritage/learning/progress", headers=headers, json={
        "module_key": "product-photography",
        "progress_pct": 75,
        "language": "en",
        "status": "IN_PROGRESS",
    })
    assert update.status_code == 200
    assert update.json()["progress_pct"] == 75
    assert client.get("/api/heritage/learning/progress", headers=headers).json()[0]["module_key"] == "product-photography"


def test_offline_sync_duplicate_and_owner_access(client):
    ngo = login(client, "ngo_one")
    first = client.post("/api/offline/sync", headers=ngo, json={
        "client_record_id": "offline-product-001",
        "entity_type": "product",
        "entity_id": "prod_s1",
        "operation": "UPDATE",
        "payload": {"title": "Offline draft title"},
    })
    assert first.status_code == 200
    duplicate = client.post("/api/offline/sync", headers=ngo, json={
        "client_record_id": "offline-product-001",
        "entity_type": "product",
        "entity_id": "prod_s1",
        "operation": "UPDATE",
        "payload": {"title": "Changed offline draft title"},
    })
    assert duplicate.json()["duplicate"] is True
    assert duplicate.json()["record"]["id"] == first.json()["record"]["id"]

    two = login(client, "ngo_two")
    assert all(row["client_record_id"] != "offline-product-001"
               for row in client.get("/api/offline/sync", headers=two).json())


def test_voice_command_and_intelligence_alerts(client):
    ngo = login(client, "ngo_one")
    voice = client.post("/api/ai/voice/command", headers=ngo, json={
        "text": "Show pending orders",
        "language": "en",
    })
    assert voice.status_code == 200
    assert voice.json()["intent"] == "orders"
    assert voice.json()["fallback_used"] is True

    demand = client.get("/api/intelligence/demand/ngo", headers=ngo)
    assert demand.status_code == 200
    assert demand.json()["dataset_size"] >= 0
    assert demand.json()["confidence"]["real_world_market_claim"] is False

    admin = login(client, "admin")
    scan = client.post("/api/intelligence/similarity/scan", headers=admin)
    assert scan.status_code == 200
    assert "human" in scan.json()["note"].lower()


def test_ai_listing_requires_artisan_and_rejects_invalid_input(client):
    assert client.post("/api/ai/artisan/listing", json={
        "description": "A sample product",
    }).status_code == 401
    ngo = login(client, "ngo_one")
    assert client.post("/api/ai/artisan/listing", headers=ngo, json={
        "description": "A sample product",
    }).status_code == 403
    admin = login(client, "admin")
    invalid = client.post("/api/ai/artisan/listing", headers=admin, json={
        "description": "x",
    })
    assert invalid.status_code == 403


def test_ai_voice_and_pricing_validation(client):
    ngo = login(client, "ngo_one")
    invalid_language = client.post("/api/ai/voice/command", headers=ngo, json={
        "text": "Show my orders",
        "language": "fr",
    })
    assert invalid_language.status_code == 422

    missing_product = client.post("/api/ai/pricing/explain", headers=ngo, json={
        "product_id": "missing-product",
    })
    assert missing_product.status_code == 404

    wrong_ngo_product = client.post("/api/ai/pricing/explain", headers=ngo, json={
        "product_id": "prod_s4",
    })
    assert wrong_ngo_product.status_code == 404


def test_ai_approval_is_role_protected_and_persistent(client):
    ngo = login(client, "ngo_one")
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Approval Test Artisan",
        "village": "Sample Village",
        "craft_id": "craft_warli",
    }).json()
    _, headers = connect_artisan_account(client, artisan["id"], consent=True)
    generated = client.post("/api/ai/artisan/listing", headers=headers, json={
        "description": "A hand painted cotton wall panel with geometric motifs",
        "craft_hint": "Warli-inspired painting",
    })
    assert generated.status_code == 200

    interaction_id = client.get("/api/ai/interactions", headers=headers).json()[0]["id"]
    submitted = client.post("/api/ai/approvals", headers=headers, json={
        "interaction_id": interaction_id,
        "output_type": "listing_suggestion",
    })
    assert submitted.status_code == 201
    approval_id = submitted.json()["id"]
    assert submitted.json()["status"] == "PENDING"
    assert submitted.json()["feature"] == "listing_assistant"
    assert submitted.json()["output"]["requires_human_approval"] is True

    assert client.patch(f"/api/ai/approvals/{approval_id}", headers=headers, json={
        "status": "approved",
    }).status_code == 403

    decided = client.patch(f"/api/ai/approvals/{approval_id}", headers=ngo, json={
        "status": "approved",
        "review_comment": "Suggestion reviewed without publishing.",
    })
    assert decided.status_code == 200
    assert decided.json()["status"] == "approved"
    assert decided.json()["review_comment"] == "Suggestion reviewed without publishing."
    assert client.get("/api/ai/approvals", headers=headers).json()[0]["status"] == "approved"


def test_controlled_listing_submission_requires_ngo_review(client):
    ngo = login(client, "ngo_one")
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Listing Submission Artisan",
        "village": "Sample Village",
        "craft_id": "craft_warli",
    }).json()
    _, headers = connect_artisan_account(client, artisan["id"], consent=True)
    body = {
        "client_submission_id": "controlled-listing-001",
        "title": "Reviewed cotton wall panel",
        "description": "A hand painted cotton wall panel for sample listing review.",
        "craft_id": "craft_warli",
        "tags": ["wall panel", "hand painted"],
        "materials": 300,
        "hours": 10,
        "rate": 80,
        "ngo_cost": 100,
        "shipping": 120,
    }
    submitted = client.post("/api/artisan/listing-submissions", headers=headers, json=body)
    assert submitted.status_code == 201
    submission_id = submitted.json()["id"]
    assert submitted.json()["status"] == "PENDING"
    assert submitted.json()["product_id"] is None

    duplicate = client.post("/api/artisan/listing-submissions", headers=headers, json=body)
    assert duplicate.status_code == 201
    assert duplicate.json()["id"] == submission_id

    wrong_ngo = login(client, "ngo_two")
    assert client.patch(
        f"/api/ngo/listing-submissions/{submission_id}",
        headers=wrong_ngo,
        json={"status": "approved"},
    ).status_code == 404

    approved = client.patch(
        f"/api/ngo/listing-submissions/{submission_id}",
        headers=ngo,
        json={"status": "approved", "review_comment": "Listing reviewed and accepted."},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved"
    assert approved.json()["product_id"]
    assert client.get(f"/api/products/{approved.json()['product_id']}").status_code == 404


def test_secure_craft_image_upload_and_fallback(client):
    buffer = io.BytesIO()
    Image.new("RGB", (200, 200), color=(120, 80, 40)).save(buffer, format="PNG")
    admin = login(client, "admin")

    invalid = client.post(
        "/api/ai/craft/upload",
        headers=admin,
        files={"file": ("craft.txt", b"not an image", "text/plain")},
        data={"description": "Dokra brass craft"},
    )
    assert invalid.status_code == 422

    uploaded = client.post(
        "/api/ai/craft/upload",
        headers=admin,
        files={"file": ("craft.png", buffer.getvalue(), "image/png")},
        data={"description": "Dokra lost-wax brass craft"},
    )
    assert uploaded.status_code == 200
    assert uploaded.json()["stored"] is True
    assert uploaded.json()["public_url"] is None
    assert uploaded.json()["fallback_used"] is True
    assert "provider" in uploaded.json()
    assert uploaded.json()["requires_human_approval"] is True


def test_mfa_enrollment_confirmation_and_login(client):
    from app.db import SessionLocal
    from app.models import User
    from app.security import _totp

    headers = login(client, "admin")
    enrollment = client.post("/api/auth/mfa/enroll", headers=headers)
    assert enrollment.status_code == 200
    secret = enrollment.json()["secret"]
    code = _totp(secret)
    confirmed = client.post("/api/auth/mfa/confirm", headers=headers, json={"code": code})
    assert confirmed.status_code == 200
    assert confirmed.json()["enabled"] is True
    assert confirmed.json()["recovery_codes"]

    challenge = client.post("/api/auth/login", json={"username": "admin", "password": PW})
    assert challenge.status_code == 401
    assert "MFA" in challenge.json()["detail"]

    now_code = _totp(secret)
    logged = client.post("/api/auth/login", json={
        "username": "admin",
        "password": PW,
        "mfa_code": now_code,
    })
    assert logged.status_code == 200
    assert logged.json()["role"] == "admin"

    replay = client.post("/api/auth/login", json={
        "username": "admin",
        "password": PW,
        "mfa_code": now_code,
    })
    assert replay.status_code == 401

    # Cleanup: disable MFA for later tests without resetting other records.
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.username == "admin"))
        user.mfa_enabled = False
        user.mfa_secret = None
        user.mfa_recovery_codes = []
        user.mfa_last_code = None
        db.commit()


def test_community_cultural_knowledge_review(client):
    ngo = login(client, "ngo_one")
    submitted = client.post("/api/cultural/submissions", headers=ngo, json={
        "craft_id": "craft_warli",
        "title": "Community review sample",
        "content": "This is a synthetic community-submitted record for testing review states.",
        "language": "en",
        "region": "Sample region",
        "source_attribution": "Sample community reviewer record",
        "contributor_consent": "consented",
    })
    assert submitted.status_code == 201
    assert submitted.json()["status"] == "draft"
    sid = submitted.json()["id"]
    assert sid not in {row["id"] for row in client.get("/api/cultural/approved").json()}

    admin = login(client, "admin")
    under_review = client.patch(
        f"/api/cultural/submissions/{sid}",
        headers=admin,
        json={"status": "under_review", "review_comment": "Source review started."},
    )
    assert under_review.status_code == 200
    approved = client.patch(
        f"/api/cultural/submissions/{sid}",
        headers=admin,
        json={"status": "approved", "review_comment": "Approved for demonstration only."},
    )
    assert approved.status_code == 200
    assert approved.json()["revision_history"]
    assert sid in {row["id"] for row in client.get("/api/cultural/approved").json()}


def test_translation_and_real_forecast_fallback(client):
    ngo = login(client, "ngo_one")
    translated = client.post("/api/ai/translate", headers=ngo, json={
        "text": "This craft is hand finished.",
        "target_language": "hi",
    })
    assert translated.status_code == 200
    assert translated.json()["original"] == "This craft is hand finished."
    assert translated.json()["fallback_used"] is True

    forecast = client.get("/api/intelligence/forecast/ngo", headers=ngo)
    assert forecast.status_code == 200
    assert forecast.json()["sufficient_data"] is False
    assert forecast.json()["forecast"] == []
    assert forecast.json()["sample_data"] is True
def test_ngo_product_management_upload_edit_and_scope(client):
    from app.db import SessionLocal
    from app.models import Product

    p, ngo, admin = new_verified_product(client)
    other_ngo = login(client, "ngo_two")
    image = (
        "data:image/png;base64,"
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Jx8AAAAASUVORK5CYII="
    )
    created = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": p["artisan_id"],
            "craft_id": p["craft_id"],
            "title": "Product with uploaded image",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
            "images": [image],
        },
    )
    assert created.status_code == 201
    assert created.json()["images"] == [image]
    invalid_upload = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": p["artisan_id"],
            "craft_id": p["craft_id"],
            "title": "Invalid uploaded image",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
            "images": ["data:image/png;base64,Zm9v"],
        },
    )
    assert invalid_upload.status_code == 422

    mine = client.get("/api/ngo/products", headers=ngo)
    theirs = client.get("/api/ngo/products", headers=other_ngo)
    assert mine.status_code == theirs.status_code == 200
    assert p["id"] in {row["id"] for row in mine.json()}
    assert p["id"] not in {row["id"] for row in theirs.json()}
    assert client.get("/api/ngo/products").status_code == 401
    assert client.get("/api/ngo/products", headers=admin).status_code == 403
    assert client.patch(f"/api/ngo/products/{p['id']}", json={"title": "Changed"}).status_code == 401
    assert client.patch(
        f"/api/ngo/products/{p['id']}", headers=admin, json={"title": "Changed"}
    ).status_code == 403
    assert client.patch(
        f"/api/ngo/products/{p['id']}", headers=other_ngo, json={"title": "Changed"}
    ).status_code == 404

    approved = client.post(
        f"/api/admin/approve/{p['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    )
    assert approved.status_code == 200
    assert client.get(f"/api/products/{p['id']}").status_code == 200

    edited = client.patch(
        f"/api/ngo/products/{p['id']}",
        headers=ngo,
        json={
            "title": "Updated hand-painted panel",
            "description": "Revised details.",
            "images": [image],
        },
    )
    assert edited.status_code == 200, edited.text
    result = edited.json()
    assert result["title"] == "Updated hand-painted panel"
    assert result["description"] == "Revised details."
    assert result["images"] == [image]
    assert result["artisan_id"] == p["artisan_id"]
    assert result["craft_id"] == p["craft_id"]
    assert result["qr_token"] == p["qr_token"]
    assert result["status"] == "PENDING"
    assert result["verified_by"] is None and result["verified_on"] is None
    assert client.get(f"/api/verify/{p['qr_token']}").json()["state"] == "PENDING"
    assert client.get(f"/api/products/{p['id']}").status_code == 404

    with SessionLocal() as db:
        stored = db.get(Product, p["id"])
        assert stored.images == [image]
        assert stored.qr_token == p["qr_token"]

    assert client.post(
        f"/api/admin/approve/{p['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    ).status_code == 200
    public = client.get(f"/api/products/{p['id']}")
    assert public.status_code == 200
    assert public.json()["images"] == [image]

    price_edit = client.patch(
        f"/api/ngo/products/{p['id']}",
        headers=ngo,
        json={"listed_price": 220},
    )
    assert price_edit.status_code == 200
    assert price_edit.json()["price_review"] == "PENDING"
    assert price_edit.json()["status"] == "PENDING"
    assert client.post(
        f"/api/admin/approve/{p['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECK},
    ).status_code == 422

    assert client.patch(
        f"/api/ngo/products/{p['id']}",
        headers=ngo,
        json={"title": "   "},
    ).status_code == 422
    assert client.patch(
        f"/api/ngo/products/{p['id']}",
        headers=ngo,
        json={"status": "VERIFIED"},
    ).status_code == 422
    assert client.patch(
        f"/api/ngo/products/{p['id']}",
        headers=ngo,
        json={"images": ["data:image/png;base64,Zm9v"]},
    ).status_code == 422
    assert client.patch(
        f"/api/ngo/products/{p['id']}",
        headers=ngo,
        json={"artisan_id": "art_s3"},
    ).status_code == 422
    assert client.post("/api/ngo/products", json={
        "artisan_id": "art_s1", "craft_id": "craft_warli", "title": "Unauthorized",
        "materials": 100, "hours": 1, "rate": 100, "ngo_cost": 10, "shipping": 10,
    }).status_code == 401


def test_ngo_cannot_edit_revoked_product(client):
    p, ngo, admin = new_verified_product(client)
    revoked = client.post(
        f"/api/admin/revoke/{p['id']}",
        headers=admin,
        json={"type": "product", "reason": "Test revocation"},
    )
    assert revoked.status_code == 200
    response = client.patch(
        f"/api/ngo/products/{p['id']}",
        headers=ngo,
        json={"title": "Attempt to restore"},
    )
    assert response.status_code == 409
    assert response.json()["detail"] == "Revoked products cannot be edited"
