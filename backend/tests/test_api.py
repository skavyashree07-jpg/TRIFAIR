"""End-to-end API tests (need fastapi, sqlalchemy, httpx installed: pip install -r requirements.txt)."""
import hashlib
import hmac
import json
import io
from PIL import Image

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

PW = "demo-pass-123"


@pytest.fixture(scope="session")
def client():
    from app.db import SessionLocal
    from app.main import app
    import seed

    with TestClient(app) as c:  # runs startup, creating tables
        with SessionLocal() as db:
            seed.seed(db, PW)
        yield c


@pytest.fixture(autouse=True)
def _reset_limiters():
    from app.routers import auth, verify
    verify.reset_verify_limiter()
    auth.reset_login_limiter()


def login(client, username):
    r = client.post("/api/auth/login", json={"username": username, "password": PW})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def token_of(product_id):
    from app.db import SessionLocal
    from app.models import Product
    with SessionLocal() as db:
        return db.get(Product, product_id).qr_token


def new_verified_product(client, price_extra=None):
    """Create artisan + product as ngo_one, approve as admin. Returns (product_id, token)."""
    ngo, admin = login(client, "ngo_one"), login(client, "admin")
    a = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Sample Test Artisan", "village": "Sample Village", "craft_id": "craft_warli",
        "story": "Invented.", "years_experience": 8, "consent_status": "consented"}).json()
    p = client.post("/api/ngo/products", headers=ngo, json={
        "artisan_id": a["id"], "craft_id": "craft_warli", "title": "Sample test product",
        "materials": 100, "hours": 1, "rate": 100, "ngo_cost": 10, "shipping": 10,
        "made_on": "2025-03-08", **(price_extra or {})})
    assert p.status_code == 201, p.text
    return p.json(), ngo, admin


CHECK = {"craft_claim": True, "evidence": True, "price": True, "consent": True}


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
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Consent Sample", "village": "Sample Village",
        "craft_id": "craft_warli", "story": "This story has not been approved.",
        "consent_status": "consented", "story_consent_status": "pending",
        "photo_consent_status": "withdrawn",
    })
    assert artisan.status_code == 201
    public = client.get(f"/api/artisans/{artisan.json()['id']}").json()
    assert public["story"] == ""
    assert public["photo_consent_status"] == "withdrawn"


def test_artisan_account_and_scoped_operations_dashboard(client):
    ngo, admin = login(client, "ngo_one"), login(client, "admin")
    artisan = client.post("/api/ngo/artisans", headers=ngo, json={
        "display_name": "Portal Test Artisan", "village": "Sample Village",
        "craft_id": "craft_warli", "consent_status": "consented",
    }).json()
    created = client.post(f"/api/admin/artisans/{artisan['id']}/account", headers=admin, json={
        "username": "portal_artisan", "password": "sample-artisan-pass-123",
    })
    assert created.status_code == 201
    artisan_login = client.post("/api/auth/login", json={
        "username": "portal_artisan", "password": "sample-artisan-pass-123",
    }).json()
    artisan_token = {"Authorization": f"Bearer {artisan_login['access_token']}"}
    assert artisan_login["role"] == "artisan"
    assert client.get("/api/artisan/portal", headers=artisan_token).json()["artisan"]["id"] == artisan["id"]
    own_dashboard = client.get("/api/operations/dashboard", headers=artisan_token)
    assert own_dashboard.status_code == 200
    assert own_dashboard.json()["artisans_supported"] == 1
    assert client.get("/api/ngo/artisans", headers=artisan_token).status_code == 403
    assert client.get("/api/operations/dashboard", headers=ngo).status_code == 200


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


def test_login_and_permissions(client):
    assert client.post("/api/auth/login", json={"username": "admin", "password": "wrong"}).status_code == 401
    assert client.get("/api/admin/queue").status_code == 401
    ngo, admin = login(client, "ngo_one"), login(client, "admin")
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
    h = hashlib.sha256(b"sample design file").hexdigest()
    body = {"community": "Sample community", "title": "Sample test design", "meaning": "Invented.", "file_hash": h,
            "consent_status": "consented", "licence_policy": "COMMERCIAL", "visibility": "public"}
    d = client.post("/api/vault/designs", headers=one, json=body)
    assert d.status_code == 201 and d.json()["registered_on"]
    assert client.post("/api/vault/designs", headers=one, json=body).status_code == 409  # same hash
    assert client.post("/api/vault/designs", headers=one, json={**body, "file_hash": "xyz"}).status_code == 422
    did = d.json()["id"]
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
        "consent_status": "consented",
    }).json()
    account = client.post(
        f"/api/admin/artisans/{artisan['id']}/account",
        headers=login(client, "admin"),
        json={"username": "ai_foundation_artisan", "password": "ai-foundation-pass-123"},
    )
    assert account.status_code == 201
    artisan_login = client.post("/api/auth/login", json={
        "username": "ai_foundation_artisan",
        "password": "ai-foundation-pass-123",
    }).json()
    artisan_headers = {"Authorization": f"Bearer {artisan_login['access_token']}"}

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
        "consent_status": "consented",
    }).json()
    account = client.post(
        f"/api/admin/artisans/{artisan['id']}/account",
        headers=login(client, "admin"),
        json={"username": "learning_foundation_artisan", "password": "learning-foundation-pass-123"},
    )
    assert account.status_code == 201
    login_result = client.post("/api/auth/login", json={
        "username": "learning_foundation_artisan",
        "password": "learning-foundation-pass-123",
    }).json()
    headers = {"Authorization": f"Bearer {login_result['access_token']}"}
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
        "consent_status": "consented",
    }).json()
    account = client.post(
        f"/api/admin/artisans/{artisan['id']}/account",
        headers=login(client, "admin"),
        json={"username": "approval_test_artisan", "password": "approval-test-pass-123"},
    )
    assert account.status_code == 201
    login_result = client.post("/api/auth/login", json={
        "username": "approval_test_artisan",
        "password": "approval-test-pass-123",
    }).json()
    headers = {"Authorization": f"Bearer {login_result['access_token']}"}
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
        "consent_status": "consented",
    }).json()
    account = client.post(
        f"/api/admin/artisans/{artisan['id']}/account",
        headers=login(client, "admin"),
        json={"username": "listing_submission_artisan", "password": "listing-submission-pass-123"},
    )
    assert account.status_code == 201
    login_result = client.post("/api/auth/login", json={
        "username": "listing_submission_artisan",
        "password": "listing-submission-pass-123",
    }).json()
    headers = {"Authorization": f"Bearer {login_result['access_token']}"}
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
