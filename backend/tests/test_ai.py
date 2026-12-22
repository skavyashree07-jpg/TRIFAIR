from __future__ import annotations

import asyncio
import base64
import json
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from PIL import Image

PW = "demo-pass-123"


def login(client, username):
    response = client.post("/api/auth/login", json={"username": username, "password": PW})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.fixture(autouse=True)
def reset_ai_limiters():
    from app.routers import ai, auth

    auth.reset_login_limiter()

    for limiter in (
        ai.craft_recognition_limiter,
        ai.listing_limiter,
        ai.ngo_summary_limiter,
        ai.price_explanation_limiter,
    ):
        limiter._hits.clear()


def png_data_uri():
    image = Image.new("RGB", (2, 2), color=(120, 80, 40))
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


def install_fake_gemini(
    monkeypatch,
    payload=None,
    *,
    text=None,
    error=None,
    error_sequence=None,
    delay=0,
):
    from app import ai_provider

    class FakeModels:
        def __init__(self):
            self.calls = []

        async def generate_content(self, **kwargs):
            self.calls.append(kwargs)
            if delay:
                await asyncio.sleep(delay)
            if error_sequence is not None:
                next_error = error_sequence.pop(0)
                if next_error is not None:
                    raise next_error
                return SimpleNamespace(text=text if text is not None else json.dumps(payload))
            if error is not None:
                raise error
            return SimpleNamespace(text=text if text is not None else json.dumps(payload))

    class FakeAsyncClient:
        def __init__(self):
            self.models = FakeModels()
            self.aio = self

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

    client = FakeAsyncClient()
    monkeypatch.setattr(
        ai_provider,
        "get_settings",
        lambda: SimpleNamespace(
            gemini_api_key="test-key-not-a-real-credential",
            gemini_model="gemini-3.8-flash",
        ),
    )
    monkeypatch.setattr(ai_provider, "create_client", lambda api_key: client)
    return client


def schema_payload(schema):
    if hasattr(schema, "model_dump"):
        return schema.model_dump(mode="json", by_alias=True, exclude_none=True)
    return schema


def assert_no_unsupported_schema_fields(value):
    unsupported = {
        "$defs",
        "$ref",
        "$schema",
        "additionalProperties",
        "additional_properties",
        "allOf",
        "const",
        "default",
        "definitions",
        "examples",
        "not",
        "oneOf",
        "patternProperties",
        "title",
        "uniqueItems",
    }
    if isinstance(value, dict):
        assert unsupported.isdisjoint(value)
        properties = value.get("properties", {})
        if isinstance(properties, dict):
            for property_schema in properties.values():
                assert_no_unsupported_schema_fields(property_schema)
        items = value.get("items")
        if isinstance(items, dict):
            assert_no_unsupported_schema_fields(items)
        for option in value.get("anyOf", []):
            assert_no_unsupported_schema_fields(option)


def make_ngo_artisan(client, headers, suffix):
    response = client.post(
        "/api/ngo/artisans",
        headers=headers,
        json={
            "display_name": f"AI test artisan {suffix}",
            "village": "Sample Village",
            "craft_id": "craft_warli",
            "story": "Details supplied by the artisan.",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_ai_is_unavailable_without_a_key_and_application_still_works(client, monkeypatch):
    from app import ai_provider

    monkeypatch.setattr(
        ai_provider,
        "get_settings",
        lambda: SimpleNamespace(gemini_api_key=None, gemini_model="gemini-3.8-flash"),
    )
    response = client.post(
        "/api/ai/fair-price-explanation",
        headers=login(client, "ngo_one"),
        json={"materials": 1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1, "fee": 1},
    )

    assert response.status_code == 503
    assert "unavailable" in response.json()["detail"].lower()
    assert "test-key-not-a-real-credential" not in response.text


def test_listing_draft_uses_owned_craft_and_returns_editable_content(client, monkeypatch):
    fake = install_fake_gemini(
        monkeypatch,
        {
            "title": "Hand-painted wall panel",
            "description": "A painted panel made with the supplied natural pigments.",
            "craft_details": "Warli painting, as recorded on the Artisan profile.",
            "keywords": ["wall panel", "hand-painted"],
        },
    )
    ngo = login(client, "ngo_one")
    artisan = make_ngo_artisan(client, ngo, uuid4().hex[:8])

    response = client.post(
        "/api/ai/listing-draft",
        headers=ngo,
        json={
            "artisan_id": artisan["id"],
            "materials": "Natural pigments and cotton cloth",
            "techniques": "Hand painting",
            "product_notes": "Small wall panel; details confirmed with the artisan.",
        },
    )

    assert response.status_code == 200, response.text
    assert response.json()["ai_generated"] is True
    assert response.json()["editable"] is True
    assert response.json()["draft"]["title"] == "Hand-painted wall panel"
    assert "Natural pigments" in fake.models.calls[0]["contents"][0]
    assert_no_unsupported_schema_fields(
        schema_payload(fake.models.calls[0]["config"].response_schema)
    )


def test_ai_routes_require_auth_and_reject_cross_ngo_listing_context(client, monkeypatch):
    install_fake_gemini(
        monkeypatch,
        {
            "title": "Draft",
            "description": "Draft description.",
            "craft_details": "Warli painting.",
            "keywords": ["painting"],
        },
    )
    ngo_one = login(client, "ngo_one")
    ngo_two = login(client, "ngo_two")
    artisan = make_ngo_artisan(client, ngo_one, uuid4().hex[:8])
    body = {
        "artisan_id": artisan["id"],
        "materials": "Cotton cloth",
        "techniques": "",
        "product_notes": "A wall panel",
    }

    assert client.post("/api/ai/listing-draft", json=body).status_code == 401
    cross_ngo = client.post("/api/ai/listing-draft", headers=ngo_two, json=body)
    assert cross_ngo.status_code == 404


def test_craft_image_recognition_validates_image_and_uses_mocked_gemini(client, monkeypatch):
    fake = install_fake_gemini(
        monkeypatch,
        {
            "likely_craft": "Warli",
            "visual_characteristics": ["Geometric figures"],
            "possible_materials": ["Pigment"],
            "possible_techniques": ["Painting"],
            "confidence": "low",
            "uncertainty": "The image is very small.",
        },
    )
    ngo = login(client, "ngo_one")
    response = client.post(
        "/api/ai/craft-recognition",
        headers=ngo,
        json={"image_data": png_data_uri()},
    )

    assert response.status_code == 200, response.text
    assert response.json()["result"]["likely_craft"] == "Warli"
    assert "cannot establish" in response.json()["caveat"]
    assert fake.models.calls[0]["contents"][1].inline_data.mime_type == "image/png"


@pytest.mark.parametrize(
    "image_data",
    [
        "data:image/svg+xml;base64,PHN2Zy8+",
        "data:image/png;base64,Zm9v",
        "data:image/jpeg;base64," + base64.b64encode(
            Image.new("RGB", (2, 2)).tobytes()
        ).decode("ascii"),
    ],
)
def test_craft_image_recognition_rejects_invalid_images(client, image_data):
    response = client.post(
        "/api/ai/craft-recognition",
        headers=login(client, "ngo_one"),
        json={"image_data": image_data},
    )

    assert response.status_code == 422


def test_craft_image_recognition_enforces_upload_size(client):
    headers = login(client, "ngo_one")
    oversized = "data:image/png;base64," + base64.b64encode(
        b"x" * (2 * 1024 * 1024 + 1)
    ).decode("ascii")
    too_large = client.post(
        "/api/ai/craft-recognition",
        headers=headers,
        json={"image_data": oversized},
    )
    assert too_large.status_code == 413


def test_craft_image_recognition_enforces_rate_limit(client):
    headers = login(client, "ngo_one")
    responses = [
        client.post(
            "/api/ai/craft-recognition",
            headers=headers,
            json={"image_data": "data:image/png;base64,Zm9v"},
        )
        for _ in range(6)
    ]
    assert [response.status_code for response in responses[:5]] == [422] * 5
    assert responses[5].status_code == 429


def test_gemini_malformed_output_is_rejected(client, monkeypatch):
    install_fake_gemini(monkeypatch, text="not valid JSON")
    response = client.post(
        "/api/ai/fair-price-explanation",
        headers=login(client, "ngo_one"),
        json={"materials": 1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1, "fee": 1},
    )

    assert response.status_code == 502
    assert "could not be validated" in response.json()["detail"]


def test_gemini_schema_sanitizer_removes_unsupported_keywords_and_resolves_local_refs():
    from app.ai_provider import _sanitize_gemini_schema

    schema = _sanitize_gemini_schema(
        {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "$defs": {
                "Nested": {
                    "type": "object",
                    "title": "Nested",
                    "properties": {
                        "count": {
                            "type": "integer",
                            "minimum": 0,
                            "exclusiveMinimum": True,
                        }
                    },
                    "required": ["count"],
                    "additionalProperties": False,
                    "allOf": [{"type": "object"}],
                }
            },
            "type": "object",
            "title": "Root",
            "additionalProperties": False,
            "properties": {
                "label": {
                    "type": "string",
                    "description": "A visible label.",
                    "enum": ["woven", "painted"],
                    "default": "woven",
                    "examples": ["woven"],
                    "not": {"type": "null"},
                },
                "nested": {"$ref": "#/$defs/Nested", "title": "Nested"},
            },
            "required": ["label", "nested"],
            "patternProperties": {"^x": {"type": "string"}},
        }
    )

    assert schema == {
        "type": "object",
        "properties": {
            "label": {
                "type": "string",
                "description": "A visible label.",
                "enum": ["woven", "painted"],
            },
            "nested": {
                "type": "object",
                "properties": {"count": {"type": "integer", "minimum": 0}},
                "required": ["count"],
            },
        },
        "required": ["label", "nested"],
    }
    assert_no_unsupported_schema_fields(schema)


@pytest.mark.parametrize(
    ("model_name", "payload"),
    [
        (
            "CraftRecognition",
            {
                "likely_craft": "Warli",
                "visual_characteristics": ["Geometric figures"],
                "possible_materials": ["Pigment"],
                "possible_techniques": ["Painting"],
                "confidence": "low",
                "uncertainty": "The image is small.",
            },
        ),
        (
            "ListingDraft",
            {
                "title": "Woven basket",
                "description": "A basket made from the supplied materials.",
                "craft_details": "Hand weaving.",
                "keywords": ["basket", "weaving"],
            },
        ),
        (
            "NgoSummary",
            {"summary": "One product is pending review.", "suggestions": ["Review the product."]},
        ),
        ("FairPriceExplanation", {"explanation": "Labor reflects the entered hours and rate."}),
    ],
)
def test_all_ai_models_send_sanitized_schema_and_validate_responses(
    monkeypatch, model_name, payload
):
    from app import ai_provider
    from app.routers import ai

    response_model = getattr(ai, model_name)
    fake = install_fake_gemini(monkeypatch, payload)

    result = asyncio.run(ai_provider.generate_structured("Generate the requested response.", response_model))

    config = fake.models.calls[0]["config"]
    schema = schema_payload(config.response_schema)
    assert_no_unsupported_schema_fields(schema)
    assert schema["type"].lower() == "object"
    assert set(schema["properties"]) == set(payload)
    assert set(schema["required"]) == set(payload)
    assert isinstance(result, response_model)
    assert result.model_dump() == payload
    assert config.thinking_config.thinking_level == ai_provider.types.ThinkingLevel.LOW
    assert config.temperature is None
    if model_name == "CraftRecognition":
        assert schema["properties"]["likely_craft"]["enum"] == [
            "Warli",
            "Gond",
            "Dokra",
            "Bodo weaving",
            "Uncertain",
        ]


def test_gemini_sdk_uses_the_shared_90_second_timeout(monkeypatch):
    from app import ai_provider

    class FakeHttpOptions:
        def __init__(self, **kwargs):
            self.kwargs = kwargs

    monkeypatch.setattr(ai_provider.types, "HttpOptions", FakeHttpOptions)
    monkeypatch.setattr(ai_provider.genai, "Client", lambda **kwargs: kwargs)

    client_options = ai_provider.create_client("test-key-not-a-real-credential")

    assert ai_provider.GEMINI_TIMEOUT_SECONDS == 90
    assert client_options["http_options"].kwargs["timeout"] == 90_000


def test_gemini_retries_only_transient_provider_errors(monkeypatch):
    from google.genai.errors import APIError
    from app import ai_provider
    from app.routers.ai import FairPriceExplanation

    unavailable = APIError(503, {"status": "UNAVAILABLE", "message": "temporary"})
    fake = install_fake_gemini(
        monkeypatch,
        {"explanation": "Recovered response."},
        error_sequence=[unavailable, None],
    )
    monkeypatch.setattr(ai_provider, "GEMINI_RETRY_BACKOFF_SECONDS", 0)

    result = asyncio.run(
        ai_provider.generate_structured(
            "Generate the requested response.",
            FairPriceExplanation,
        )
    )

    assert result.explanation == "Recovered response."
    assert len(fake.models.calls) == 2

    deadline = APIError(504, {"status": "DEADLINE_EXCEEDED", "message": "deadline"})
    fake = install_fake_gemini(
        monkeypatch,
        {"explanation": "Recovered after deadline."},
        error_sequence=[deadline, None],
    )
    result = asyncio.run(
        ai_provider.generate_structured(
            "Generate the requested response.",
            FairPriceExplanation,
        )
    )
    assert result.explanation == "Recovered after deadline."
    assert len(fake.models.calls) == 2

    quota = APIError(429, {"status": "RESOURCE_EXHAUSTED", "message": "quota"})
    fake = install_fake_gemini(monkeypatch, error=quota)
    with pytest.raises(ai_provider.GeminiQuotaExceeded):
        asyncio.run(
            ai_provider.generate_structured(
                "Generate the requested response.",
                FairPriceExplanation,
            )
        )
    assert len(fake.models.calls) == 1


def test_gemini_async_timeout_returns_504(client, monkeypatch):
    from app import ai_provider

    install_fake_gemini(
        monkeypatch,
        {"explanation": "A test response."},
        delay=0.05,
    )
    monkeypatch.setattr(ai_provider, "GEMINI_TIMEOUT_SECONDS", 0.001)

    response = client.post(
        "/api/ai/fair-price-explanation",
        headers=login(client, "ngo_one"),
        json={"materials": 1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1, "fee": 1},
    )

    assert response.status_code == 504


@pytest.mark.parametrize(
    ("error_code", "error_status", "status_code"),
    [
        pytest.param(504, None, 504, id="http-504"),
        pytest.param(500, "DEADLINE_EXCEEDED", 504, id="deadline-exceeded"),
        pytest.param(400, "INVALID_ARGUMENT", 502, id="invalid-provider-request"),
        pytest.param(401, "UNAUTHENTICATED", 503, id="invalid-credentials"),
        pytest.param(403, "PERMISSION_DENIED", 503, id="forbidden-credentials"),
        pytest.param(404, "NOT_FOUND", 503, id="missing-model"),
        pytest.param(429, "RESOURCE_EXHAUSTED", 429, id="quota"),
        pytest.param(500, "INTERNAL", 503, id="provider-internal-error"),
        pytest.param(503, "UNAVAILABLE", 503, id="provider-unavailable"),
        pytest.param(418, "UNKNOWN_CLIENT_ERROR", 502, id="unknown-provider-client-error"),
        pytest.param(600, "UNKNOWN_PROVIDER_ERROR", 502, id="unknown-provider-error"),
    ],
)
def test_gemini_timeout_quota_and_provider_errors_are_sanitized(
    client, monkeypatch, error_code, error_status, status_code
):
    from google.genai.errors import APIError

    failure = APIError(
        error_code,
        {"status": error_status, "message": "private provider detail"},
    )
    install_fake_gemini(monkeypatch, error=failure)

    response = client.post(
        "/api/ai/fair-price-explanation",
        headers=login(client, "ngo_one"),
        json={"materials": 1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1, "fee": 1},
    )

    assert response.status_code == status_code
    assert "private provider detail" not in response.text


@pytest.mark.parametrize(
    "text",
    [
        pytest.param("", id="empty"),
        pytest.param("not-json", id="malformed-json"),
        pytest.param('{"explanation":""}', id="invalid-schema"),
    ],
)
def test_invalid_structured_gemini_responses_return_sanitized_502(client, monkeypatch, text):
    install_fake_gemini(monkeypatch, text=text)

    response = client.post(
        "/api/ai/fair-price-explanation",
        headers=login(client, "ngo_one"),
        json={"materials": 1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1, "fee": 1},
    )

    assert response.status_code == 502
    if text:
        assert text not in response.text


def test_gemini_api_error_logs_only_safe_code_and_status(monkeypatch, caplog):
    import logging

    from google.genai.errors import APIError

    from app import ai_provider
    from app.routers.ai import FairPriceExplanation

    secret_values = (
        "private prompt contents",
        "private provider detail",
        "test-key-not-a-real-credential",
        "api_key=must-not-be-logged",
    )
    failure = APIError(
        400,
        {
            "status": "INVALID_ARGUMENT api_key=must-not-be-logged",
            "message": "private provider detail",
        },
    )
    install_fake_gemini(monkeypatch, error=failure)

    with caplog.at_level(logging.ERROR, logger="app.ai_provider"):
        with pytest.raises(ai_provider.GeminiRequestRejected):
            asyncio.run(
                ai_provider.generate_structured("private prompt contents", FairPriceExplanation)
            )

    assert "code=400" in caplog.text
    assert "status=UNKNOWN" in caplog.text
    for secret in secret_values:
        assert secret not in caplog.text


@pytest.mark.parametrize(
    ("exception", "status_code"),
    [
        pytest.param(httpx.ConnectError("private transport detail"), 503, id="connection-error"),
        pytest.param(httpx.ReadTimeout("private timeout detail"), 504, id="transport-timeout"),
    ],
)
def test_gemini_transport_errors_are_classified_without_logging_details(
    client, monkeypatch, caplog, exception, status_code
):
    import logging

    install_fake_gemini(monkeypatch, error=exception)

    with caplog.at_level(logging.WARNING, logger="app.ai_provider"):
        response = client.post(
            "/api/ai/fair-price-explanation",
            headers=login(client, "ngo_one"),
            json={"materials": 1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1, "fee": 1},
        )

    assert response.status_code == status_code
    assert "private transport detail" not in caplog.text
    assert "private timeout detail" not in caplog.text


def test_ai_fair_price_explanation_returns_authoritative_backend_calculation(client, monkeypatch):
    install_fake_gemini(monkeypatch, {"explanation": "Labor is based on the entered hours and rate."})
    ngo = login(client, "ngo_one")
    input_data = {"materials": 1, "hours": 2, "rate": 3, "ngo": 2, "shipping": 3, "fee": 4}

    calculated = client.post("/api/price/calc", json=input_data)
    explained = client.post(
        "/api/ai/fair-price-explanation",
        headers=ngo,
        json=input_data,
    )

    assert calculated.status_code == 200
    assert explained.status_code == 200
    assert explained.json()["calculation"] == calculated.json()
    assert explained.json()["explanation"] == "Labor is based on the entered hours and rate."


def test_ai_fair_price_explanation_uses_owned_product_pricing_and_rejects_cross_ngo(
    client, monkeypatch
):
    fake = install_fake_gemini(monkeypatch, {"explanation": "The stored cost components determine this price."})
    ngo_one = login(client, "ngo_one")
    ngo_two = login(client, "ngo_two")

    def create_product(headers, suffix):
        artisan = make_ngo_artisan(client, headers, suffix)
        response = client.post(
            "/api/ngo/products",
            headers=headers,
            json={
                "artisan_id": artisan["id"],
                "craft_id": artisan["craft_id"],
                "title": f"AI price test {suffix}",
                "description": "",
                "materials": 125,
                "hours": 2,
                "rate": 80,
                "ngo_cost": 25,
                "shipping": 18,
                "images": [],
            },
        )
        assert response.status_code == 201, response.text
        return response.json()

    own_product = create_product(ngo_one, uuid4().hex[:8])
    other_product = create_product(ngo_two, uuid4().hex[:8])

    response = client.post(
        "/api/ai/fair-price-explanation",
        headers=ngo_one,
        json={"product_id": own_product["id"]},
    )
    expected_calculation = client.post(
        "/api/price/calc",
        json={
            "materials": own_product["materials"],
            "hours": own_product["hours"],
            "rate": own_product["rate"],
            "ngo": own_product["ngo_cost"],
            "shipping": own_product["shipping"],
            "fee": own_product["platform_fee"],
        },
    )

    assert response.status_code == 200, response.text
    assert response.json()["calculation"] == expected_calculation.json()
    assert response.json()["explanation"] == "The stored cost components determine this price."
    assert own_product["title"] not in fake.models.calls[0]["contents"][0]

    client_supplied_price = client.post(
        "/api/ai/fair-price-explanation",
        headers=ngo_one,
        json={"product_id": own_product["id"], "materials": 1},
    )
    incomplete_calculator_input = client.post(
        "/api/ai/fair-price-explanation",
        headers=ngo_one,
        json={"materials": 1, "hours": 1, "rate": 1, "ngo": 1, "shipping": 1},
    )
    assert client_supplied_price.status_code == 422
    assert incomplete_calculator_input.status_code == 422

    cross_ngo = client.post(
        "/api/ai/fair-price-explanation",
        headers=ngo_one,
        json={"product_id": other_product["id"]},
    )
    assert cross_ngo.status_code == 404
    assert len(fake.models.calls) == 1


def test_ngo_summary_only_includes_the_requesting_ngo_records(client, monkeypatch):
    fake = install_fake_gemini(
        monkeypatch,
        {"summary": "Your records are ready for review.", "suggestions": ["Review pending products."]},
    )
    ngo_two = login(client, "ngo_two")
    artisan = make_ngo_artisan(client, ngo_two, uuid4().hex[:8])
    artisan_username = f"ai_artisan_{artisan['id']}"
    registration = client.post(
        "/api/auth/artisan/register",
        json={
            "username": artisan_username,
            "password": PW,
            "existing_artisan_id": artisan["id"],
        },
    )
    assert registration.status_code == 201, registration.text
    admin = login(client, "admin")
    account = next(
        row
        for row in client.get("/api/admin/queue", headers=admin).json()["artisan_accounts"]
        if row["username"] == artisan_username
    )
    account_approval = client.post(
        f"/api/admin/approve/{account['id']}",
        headers=admin,
        json={"type": "artisan_account"},
    )
    assert account_approval.status_code == 200, account_approval.text
    artisan_login = login(client, artisan_username)
    consent = client.post(
        "/api/artisan/consent",
        headers=artisan_login,
        json={"decision": "accept"},
    )
    assert consent.status_code == 200, consent.text
    product = client.post(
        "/api/ngo/products",
        headers=ngo_two,
        json={
            "artisan_id": artisan["id"],
            "craft_id": artisan["craft_id"],
            "title": "PRIVATE_NGO_TWO_AI_SUMMARY_MARKER",
            "description": "",
            "materials": 100,
            "hours": 1,
            "rate": 100,
            "ngo_cost": 10,
            "shipping": 10,
            "images": [],
        },
    )
    assert product.status_code == 201, product.text
    approval = client.post(
        f"/api/admin/approve/{product.json()['id']}",
        headers=admin,
        json={
            "type": "product",
            "checklist": {
                "craft_claim": True,
                "evidence": True,
                "price": True,
                "consent": True,
            },
        },
    )
    assert approval.status_code == 200, approval.text
    order = client.post("/api/orders", json={"product_id": product.json()["id"]})
    assert order.status_code == 201, order.text

    ngo_one = login(client, "ngo_one")
    response = client.post("/api/ai/ngo-summary", headers=ngo_one, json={})

    assert response.status_code == 200, response.text
    assert response.json()["source"] == "authenticated_ngo_records"
    assert "PRIVATE_NGO_TWO_AI_SUMMARY_MARKER" not in response.text
    assert "PRIVATE_NGO_TWO_AI_SUMMARY_MARKER" not in fake.models.calls[0]["contents"][0]
