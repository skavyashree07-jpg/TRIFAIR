from __future__ import annotations

import io
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.db import SessionLocal
from app.models import ProductMedia

PASSWORD = "demo-pass-123"
CHECKLIST = {
    "craft_claim": True,
    "evidence": True,
    "price": True,
    "consent": True,
}


@pytest.fixture(autouse=True)
def reset_auth_limiters():
    from app.routers import auth, verify

    auth.reset_login_limiter()
    verify.reset_verify_limiter()


def login(client: TestClient, username: str) -> dict[str, str]:
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": PASSWORD},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_admin_studio_creates_pending_records_and_enforces_exact_ngo_relationship(client):
    admin = login(client, "admin")
    ngo_one = login(client, "ngo_one")
    ngo_two = login(client, "ngo_two")
    suffix = uuid4().hex[:8]

    created = client.post(
        "/api/admin/artisans",
        headers=admin,
        json={
            "display_name": f"Studio Artisan {suffix}",
            "village": "Sample Village",
            "craft_id": "craft_warli",
            "story": "Private until story consent is recorded.",
            "years_experience": 4,
            "ngo_id": "ngo_s1",
        },
    )
    assert created.status_code == 201, created.text
    artisan = created.json()
    assert artisan["consent_status"] == "pending"
    assert artisan["story_consent_status"] == "pending"
    assert artisan["photo_consent_status"] == "pending"
    assert artisan["story"] == ""

    admin_records = client.get("/api/admin/artisans", headers=admin)
    assert admin_records.status_code == 200
    record = next(row for row in admin_records.json() if row["id"] == artisan["id"])
    assert record["authorized_ngo_ids"] == []
    assert record["consent_status"] == "pending"
    assert client.get("/api/admin/artisans", headers=ngo_one).status_code == 403

    product = client.post(
        "/api/admin/products",
        headers=admin,
        json={
            "artisan_id": artisan["id"],
            "owner_ngo_id": "ngo_s1",
            "craft_id": "craft_warli",
            "title": f"Studio product {suffix}",
            "materials": 100,
            "hours": 2,
            "rate": 50,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert product.status_code == 201, product.text
    assert product.json()["artisan_id"] == artisan["id"]
    assert product.json()["status"] == "PENDING"

    invalid_owner = client.post(
        "/api/admin/products",
        headers=admin,
        json={
            "artisan_id": artisan["id"],
            "owner_ngo_id": "ngo_s2",
            "craft_id": "craft_warli",
            "title": f"Unauthorized product {suffix}",
            "materials": 100,
            "hours": 2,
            "rate": 50,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert invalid_owner.status_code == 403

    denied = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECKLIST},
    )
    assert denied.status_code == 422
    assert "consent" in denied.json()["detail"].lower()

    ngo_artisans = client.get("/api/ngo/artisans", headers=ngo_one)
    assert artisan["id"] in {row["id"] for row in ngo_artisans.json()}
    assert artisan["id"] not in {
        row["id"] for row in client.get("/api/ngo/artisans", headers=ngo_two).json()
    }

    audit_actions = [
        row["action"]
        for row in client.get("/api/admin/audit?limit=1000", headers=admin).json()
        if row["target_id"] in {artisan["id"], product.json()["id"]}
    ]
    assert "artisan_profile_created" in audit_actions
    assert "product_created" in audit_actions
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


class MemoryMediaStore:
    def __init__(self):
        self.objects: dict[str, bytes] = {}

    def put(self, key, body, content_type, size):
        self.objects[key] = body.read()

    def get(self, key, byte_range=None):
        data = self.objects.get(key)
        if data is None:
            return None
        if byte_range:
            start_text, end_text = byte_range.removeprefix("bytes=").split("-", 1)
            start, end = int(start_text), int(end_text)
            data = data[start : end + 1]
        return {"Body": io.BytesIO(data)}

    def delete(self, key):
        self.objects.pop(key, None)


def png_bytes() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (4, 4), color="red").save(output, format="PNG")
    return output.getvalue()


def create_pending_ngo_product(client: TestClient):
    ngo = login(client, "ngo_one")
    artisan = client.post(
        "/api/ngo/artisans",
        headers=ngo,
        json={
            "display_name": f"Media Artisan {uuid4().hex[:8]}",
            "village": "Sample Village",
            "craft_id": "craft_warli",
        },
    )
    assert artisan.status_code == 201, artisan.text
    product = client.post(
        "/api/ngo/products",
        headers=ngo,
        json={
            "artisan_id": artisan.json()["id"],
            "craft_id": "craft_warli",
            "title": f"Media product {uuid4().hex[:8]}",
            "materials": 100,
            "hours": 2,
            "rate": 50,
            "ngo_cost": 10,
            "shipping": 10,
        },
    )
    assert product.status_code == 201, product.text
    return artisan.json(), product.json(), ngo


def consent_artisan(client: TestClient, artisan_id: str) -> dict[str, str]:
    username = f"media_artisan_{uuid4().hex[:10]}"
    registration = client.post(
        "/api/auth/artisan/register",
        json={
            "username": username,
            "password": PASSWORD,
            "existing_artisan_id": artisan_id,
        },
    )
    assert registration.status_code == 201, registration.text
    admin = login(client, "admin")
    queue = client.get("/api/admin/queue", headers=admin).json()
    account = next(row for row in queue["artisan_accounts"] if row["username"] == username)
    approved = client.post(
        f"/api/admin/approve/{account['id']}",
        headers=admin,
        json={"type": "artisan_account"},
    )
    assert approved.status_code == 200, approved.text
    headers = login(client, username)
    accepted = client.post(
        "/api/artisan/consent",
        headers=headers,
        json={"decision": "accept"},
    )
    assert accepted.status_code == 200, accepted.text
    return headers


def test_artisan_story_edit_keeps_publication_consent_pending_and_audits_change(client):
    artisan, _, _ = create_pending_ngo_product(client)
    headers = consent_artisan(client, artisan["id"])

    updated = client.patch(
        "/api/artisan/me",
        headers=headers,
        json={"story": "A new story that still needs separate story consent."},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["story"] == ""
    assert updated.json()["story_consent_status"] == "pending"

    with SessionLocal() as db:
        from app.models import Artisan

        record = db.get(Artisan, artisan["id"])
        assert record is not None
        assert record.story == "A new story that still needs separate story consent."
        assert record.story_consent_status == "pending"

    admin = login(client, "admin")
    audit_actions = [
        row["action"]
        for row in client.get("/api/admin/audit?limit=1000", headers=admin).json()
        if row["target_id"] == artisan["id"]
    ]
    assert "artisan_profile_updated" in audit_actions
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_media_is_private_until_consent_and_approval_then_withdrawal_hides_it(
    client, monkeypatch
):
    from app.routers import media

    store = MemoryMediaStore()
    monkeypatch.setattr(media, "get_media_store", lambda: store)
    artisan, product, ngo = create_pending_ngo_product(client)
    image = client.post(
        f"/api/products/{product['id']}/media",
        headers=ngo,
        data={"alt_text": "Hand-painted detail", "position": "0"},
        files={"file": ("detail.png", png_bytes(), "image/png")},
    )
    assert image.status_code == 201, image.text
    media_id = image.json()["id"]
    assert image.json()["consent_status"] == "pending"
    assert client.get(f"/api/media/{media_id}").status_code == 404
    assert client.get(f"/api/media/{media_id}", headers=ngo).status_code == 200

    video_bytes = b"\x00\x00\x00\x18ftypisom00000000"
    video = client.post(
        f"/api/products/{product['id']}/media",
        headers=ngo,
        data={"alt_text": "Short weaving demonstration", "position": "1"},
        files={"file": ("process.mp4", video_bytes, "video/mp4")},
    )
    assert video.status_code == 201, video.text
    range_result = client.get(
        f"/api/media/{video.json()['id']}",
        headers={**ngo, "Range": "bytes=4-11"},
    )
    assert range_result.status_code == 206
    assert range_result.content == video_bytes[4:12]
    assert range_result.headers["content-range"] == f"bytes 4-11/{len(video_bytes)}"

    artisan_headers = consent_artisan(client, artisan["id"])
    admin = login(client, "admin")
    approved = client.post(
        f"/api/admin/approve/{product['id']}",
        headers=admin,
        json={"type": "product", "checklist": CHECKLIST},
    )
    assert approved.status_code == 200, approved.text
    public = client.get(f"/api/media/{media_id}")
    assert public.status_code == 200
    assert public.content == png_bytes()
    verification = client.get(f"/api/verify/{product['qr_token']}").json()
    assert {item["id"] for item in verification["product_media"]} == {
        image.json()["id"],
        video.json()["id"],
    }

    withdrawn = client.post(
        "/api/artisan/consent",
        headers=artisan_headers,
        json={"decision": "withdraw"},
    )
    assert withdrawn.status_code == 200
    assert client.get(f"/api/media/{media_id}").status_code == 404
    verification_after_withdrawal = client.get(f"/api/verify/{product['qr_token']}").json()
    assert verification_after_withdrawal["state"] == "PENDING"
    assert verification_after_withdrawal.get("product_media", []) == []

    with SessionLocal() as db:
        image_record = db.get(ProductMedia, media_id)
        video_record = db.get(ProductMedia, video.json()["id"])
        assert image_record is not None and image_record.status == "ACTIVE"
        assert image_record.consent_status == "withdrawn"
        assert video_record is not None and video_record.consent_status == "withdrawn"
    assert client.get("/api/admin/audit/verify", headers=admin).json()["ok"] is True


def test_media_rejects_mismatched_content_and_returns_clear_storage_error(client, monkeypatch):
    from app.routers import media
    from app.media_storage import MediaStorageNotConfigured

    admin = login(client, "admin")
    monkeypatch.setattr(
        media,
        "get_media_store",
        lambda: (_ for _ in ()).throw(
            MediaStorageNotConfigured("Persistent product media storage is not configured.")
        ),
    )

    mismatch = client.post(
        "/api/products/prod_s1/media",
        headers=admin,
        data={"alt_text": "Invalid file", "position": "0"},
        files={"file": ("invalid.png", b"not an image", "image/png")},
    )
    assert mismatch.status_code == 422

    unavailable = client.post(
        "/api/products/prod_s1/media",
        headers=admin,
        data={"alt_text": "Storage test", "position": "0"},
        files={"file": ("image.png", png_bytes(), "image/png")},
    )
    assert unavailable.status_code == 503
    assert "storage is not configured" in unavailable.json()["detail"].lower()


def test_webm_upload_and_authorized_retrieval(client, monkeypatch):
    from app.routers import media

    store = MemoryMediaStore()
    monkeypatch.setattr(media, "get_media_store", lambda: store)
    _, product, ngo = create_pending_ngo_product(client)
    webm_bytes = b"\x1aE\xdf\xa3webm-data"
    uploaded = client.post(
        f"/api/products/{product['id']}/media",
        headers=ngo,
        data={"alt_text": "WebM demonstration", "position": "0"},
        files={"file": ("process.webm", webm_bytes, "video/webm")},
    )
    assert uploaded.status_code == 201, uploaded.text
    assert client.get(f"/api/media/{uploaded.json()['id']}").status_code == 404
    retrieved = client.get(
        f"/api/media/{uploaded.json()['id']}",
        headers=ngo,
    )
    assert retrieved.status_code == 200
    assert retrieved.content == webm_bytes


def test_media_rejects_oversized_file_before_storage(client, monkeypatch):
    from app.routers import media

    monkeypatch.setattr(
        media,
        "get_settings",
        lambda: SimpleNamespace(media_max_image_bytes=1, media_max_video_bytes=1),
    )
    response = client.post(
        "/api/products/prod_s1/media",
        headers=login(client, "admin"),
        data={"alt_text": "Oversized image", "position": "0"},
        files={"file": ("image.png", png_bytes(), "image/png")},
    )
    assert response.status_code == 413
    assert "exceeds" in response.json()["detail"].lower()


def test_s3_media_store_uses_configured_persistent_storage(monkeypatch):
    from app import media_storage

    client_call = {}
    put_call = {}
    get_call = {}

    class FakeS3Client:
        def put_object(self, **kwargs):
            put_call.update(kwargs)

        def get_object(self, **kwargs):
            get_call.update(kwargs)
            return {"Body": io.BytesIO(b"persistent media")}

    def fake_client(service, **kwargs):
        client_call["service"] = service
        client_call.update(kwargs)
        return FakeS3Client()

    monkeypatch.setattr(
        media_storage,
        "get_settings",
        lambda: SimpleNamespace(
            media_s3_endpoint_url="https://account.r2.cloudflarestorage.com",
            media_s3_bucket="trifair-media",
            media_s3_access_key_id="test-access-key",
            media_s3_secret_access_key="test-secret-key",
            media_s3_region="auto",
        ),
    )
    monkeypatch.setattr(media_storage.boto3, "client", fake_client)

    store = media_storage.S3MediaStore()
    store.put(
        "products/prod_test/med_test.mp4",
        io.BytesIO(b"video"),
        "video/mp4",
        5,
    )
    restarted_store = media_storage.S3MediaStore()
    stored = restarted_store.get("products/prod_test/med_test.mp4", "bytes=0-4")

    assert client_call == {
        "service": "s3",
        "endpoint_url": "https://account.r2.cloudflarestorage.com",
        "region_name": "auto",
        "aws_access_key_id": "test-access-key",
        "aws_secret_access_key": "test-secret-key",
        "config": client_call["config"],
    }
    assert client_call["config"].signature_version == "s3v4"
    assert client_call["config"].s3["addressing_style"] == "path"
    assert client_call["config"].connect_timeout == 5
    assert client_call["config"].read_timeout == 30
    assert put_call["Bucket"] == "trifair-media"
    assert put_call["Key"] == "products/prod_test/med_test.mp4"
    assert put_call["ContentLength"] == 5
    assert put_call["ContentType"] == "video/mp4"
    assert get_call == {
        "Bucket": "trifair-media",
        "Key": "products/prod_test/med_test.mp4",
        "Range": "bytes=0-4",
    }
    assert stored["Body"].read() == b"persistent media"
