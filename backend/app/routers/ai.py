from __future__ import annotations

import base64
import binascii
import json
import re
import warnings
from io import BytesIO
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai_provider import (
    GeminiCredentialsInvalid,
    GeminiInvalidResponse,
    GeminiNotConfigured,
    GeminiQuotaExceeded,
    GeminiTimedOut,
    GeminiUnavailable,
    generate_structured,
)
from ..db import get_db
from ..deps import (
    get_current_user,
    limiter_dependency,
    require_artisan,
    require_ngo,
)
from ..models import Artisan, Craft, Order, Product, User
from ..pricing import PricingError, calculate_price
from ..ratelimit import SlidingWindowLimiter
from ..relationships import ngo_artisan_access, ngo_product_access
from .price import PriceIn

router = APIRouter(prefix="/api/ai", tags=["AI assistance"])

IMAGE_DATA_URI = re.compile(
    r"^data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$"
)
MAX_IMAGE_BYTES = 2 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000
CULTURAL_CAVEAT = (
    "Image analysis cannot establish cultural authenticity, community origin, "
    "or artisan authorship. Confirm details with the artisan."
)
craft_recognition_limiter = SlidingWindowLimiter(limit=5)
listing_limiter = SlidingWindowLimiter(limit=10)
ngo_summary_limiter = SlidingWindowLimiter(limit=5)
price_explanation_limiter = SlidingWindowLimiter(limit=10)


class CraftRecognition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    likely_craft: Literal["Warli", "Gond", "Dokra", "Bodo weaving", "Uncertain"]
    visual_characteristics: list[str] = Field(max_length=8)
    possible_materials: list[str] = Field(max_length=8)
    possible_techniques: list[str] = Field(max_length=8)
    confidence: Literal["low", "medium", "high"]
    uncertainty: str = Field(min_length=1, max_length=500)


class CraftRecognitionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_data: str = Field(min_length=32, max_length=2_800_000)


class CraftRecognitionOut(BaseModel):
    ai_generated: Literal[True] = True
    result: CraftRecognition
    caveat: str


class ListingDraftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    artisan_id: str | None = Field(default=None, max_length=40)
    materials: str = Field(default="", max_length=800)
    techniques: str = Field(default="", max_length=800)
    product_notes: str = Field(default="", max_length=1600)


class ListingDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=160)
    description: str = Field(min_length=1, max_length=1600)
    craft_details: str = Field(min_length=1, max_length=800)
    keywords: list[str] = Field(min_length=1, max_length=8)


class ListingDraftOut(BaseModel):
    ai_generated: Literal[True] = True
    editable: Literal[True] = True
    draft: ListingDraft


class NgoSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=1600)
    suggestions: list[str] = Field(min_length=1, max_length=4)


class NgoSummarySnapshot(BaseModel):
    artisans_by_status: dict[str, int]
    products_by_status: dict[str, int]
    orders_by_status: dict[str, int]
    recent_orders: list[dict[str, str | None]]


class NgoSummaryOut(BaseModel):
    ai_generated: Literal[True] = True
    source: Literal["authenticated_ngo_records"] = "authenticated_ngo_records"
    data_snapshot: NgoSummarySnapshot
    generated: NgoSummary


class FairPriceExplanation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    explanation: str = Field(min_length=1, max_length=1600)


class FairPriceExplanationOut(BaseModel):
    ai_generated: Literal[True] = True
    calculation: dict
    explanation: str


class FairPriceExplanationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_id: str | None = Field(default=None, max_length=40)
    materials: float | None = Field(default=None, ge=0)
    hours: float | None = Field(default=None, ge=0)
    rate: float | None = Field(default=None, ge=0)
    ngo: float | None = Field(default=None, ge=0)
    shipping: float | None = Field(default=None, ge=0)
    fee: float | None = Field(default=None, ge=0)


def _require_ai_account(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    if user.role == "ngo":
        return require_ngo(user, db)
    if user.role == "artisan":
        return require_artisan(user, db)
    if user.role == "admin":
        return user
    raise HTTPException(status_code=403, detail="AI assistance is not available for this account")


async def _generate(
    prompt: str,
    response_model: type[BaseModel],
    image: tuple[bytes, str] | None = None,
) -> BaseModel:
    try:
        return await generate_structured(prompt, response_model, image)
    except GeminiNotConfigured:
        raise HTTPException(
            status_code=503,
            detail="AI assistance is unavailable because the backend Gemini key is not configured.",
        ) from None
    except GeminiTimedOut:
        raise HTTPException(status_code=504, detail="Gemini did not respond in time. Please retry.") from None
    except GeminiQuotaExceeded:
        raise HTTPException(
            status_code=429,
            detail="Gemini quota is temporarily unavailable. Please try again later.",
        ) from None
    except GeminiCredentialsInvalid:
        raise HTTPException(
            status_code=503,
            detail="Gemini credentials or model configuration are invalid.",
        ) from None
    except GeminiInvalidResponse:
        raise HTTPException(
            status_code=502,
            detail="Gemini returned a response that could not be validated. Please retry.",
        ) from None
    except GeminiUnavailable:
        raise HTTPException(status_code=503, detail="Gemini is temporarily unavailable.") from None


def _decode_image(image_data: str) -> tuple[bytes, str]:
    match = IMAGE_DATA_URI.fullmatch(image_data)
    if not match:
        raise HTTPException(
            status_code=422,
            detail="Upload a valid PNG, JPEG or WebP image as a base64 data URL.",
        )
    mime_type, encoded = match.groups()
    if len(encoded) > ((MAX_IMAGE_BYTES + 2) // 3) * 4:
        raise HTTPException(status_code=413, detail="The image must be 2 MiB or smaller.")
    try:
        image_bytes = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=422, detail="The image data is invalid.") from None
    if not image_bytes or len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="The image must be 2 MiB or smaller.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(image_bytes)) as image:
                expected_format = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}[
                    mime_type
                ]
                if image.format != expected_format:
                    raise ValueError("Image content does not match the declared type")
                if image.width * image.height > MAX_IMAGE_PIXELS:
                    raise ValueError("Image dimensions exceed the supported limit")
                image.verify()
    except (
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        UnidentifiedImageError,
        OSError,
        SyntaxError,
        ValueError,
    ):
        raise HTTPException(
            status_code=422,
            detail="The image content is invalid or does not match its declared type.",
        ) from None
    return image_bytes, mime_type


@router.post(
    "/craft-recognition",
    response_model=CraftRecognitionOut,
    dependencies=[
        Depends(_require_ai_account),
        Depends(limiter_dependency(lambda: craft_recognition_limiter, "ai-craft-recognition")),
    ],
)
async def recognize_craft(body: CraftRecognitionIn):
    image = _decode_image(body.image_data)
    result = await _generate(
        "Analyze this image for visual resemblance to one of these craft categories only: "
        "Warli, Gond, Dokra, or Bodo weaving. If the evidence is insufficient or does not "
        "match, use Uncertain. Describe only visible characteristics. List materials and "
        "techniques as possibilities, not facts, unless directly visible. Never infer or "
        "claim cultural authenticity, community origin, artisan identity, provenance, or "
        "certification. Use low confidence when uncertain and explain the uncertainty.",
        CraftRecognition,
        image,
    )
    return CraftRecognitionOut(result=result, caveat=CULTURAL_CAVEAT)


@router.post(
    "/listing-draft",
    response_model=ListingDraftOut,
    dependencies=[
        Depends(_require_ai_account),
        Depends(limiter_dependency(lambda: listing_limiter, "ai-listing-draft")),
    ],
)
async def create_listing_draft(
    body: ListingDraftIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if user.role == "ngo":
        if not body.artisan_id:
            raise HTTPException(status_code=422, detail="Select an artisan managed by this NGO.")
        artisan = db.scalar(
            select(Artisan).where(
                Artisan.id == body.artisan_id,
                Artisan.status == "ACTIVE",
                ngo_artisan_access(user.ngo_id),
            )
        )
        if artisan is None:
            raise HTTPException(status_code=404, detail="Artisan not found.")
    elif user.role == "artisan":
        if body.artisan_id and body.artisan_id != user.artisan_id:
            raise HTTPException(status_code=403, detail="You can only draft for your own Artisan profile.")
        artisan = db.get(Artisan, user.artisan_id) if user.artisan_id else None
        if artisan is None:
            raise HTTPException(status_code=403, detail="Your Artisan profile is not linked.")
    else:
        raise HTTPException(status_code=403, detail="Only Artisan or NGO accounts can draft listings.")

    if not any((body.materials.strip(), body.techniques.strip(), body.product_notes.strip())):
        raise HTTPException(status_code=422, detail="Provide at least one product fact for the draft.")
    craft = db.get(Craft, artisan.craft_id)
    if craft is None:
        raise HTTPException(status_code=422, detail="The Artisan profile has no valid craft.")

    facts = {
        "craft_name": craft.name,
        "materials": body.materials.strip(),
        "techniques": body.techniques.strip(),
        "product_notes": body.product_notes.strip(),
    }
    prompt = (
        "Create an editable product listing draft using only the supplied facts. Do not invent "
        "artisan identity, origin, materials, techniques, provenance, certifications, cultural "
        "meaning, or claims of authenticity. Leave unsupported details out. Keep the title and "
        "description factual and concise. Return useful keywords derived only from these facts. "
        "This is a draft for human review, never a published listing.\n"
        f"Source facts: {json.dumps(facts, ensure_ascii=False)}"
    )
    draft = await _generate(prompt, ListingDraft)
    return ListingDraftOut(draft=draft)


@router.post(
    "/ngo-summary",
    response_model=NgoSummaryOut,
    dependencies=[
        Depends(require_ngo),
        Depends(limiter_dependency(lambda: ngo_summary_limiter, "ai-ngo-summary")),
    ],
)
async def summarize_ngo_records(
    user: User = Depends(require_ngo),
    db: Session = Depends(get_db),
):
    artisan_statuses = dict(
        db.execute(
            select(Artisan.status, func.count())
            .where(ngo_artisan_access(user.ngo_id))
            .group_by(Artisan.status)
        ).all()
    )
    product_statuses = dict(
        db.execute(
            select(Product.status, func.count())
            .join(Artisan, Product.artisan_id == Artisan.id)
            .where(ngo_product_access(user.ngo_id))
            .group_by(Product.status)
        ).all()
    )
    order_statuses = dict(
        db.execute(
            select(Order.status, func.count())
            .join(Product, Order.product_id == Product.id)
            .join(Artisan, Product.artisan_id == Artisan.id)
            .where(ngo_product_access(user.ngo_id))
            .group_by(Order.status)
        ).all()
    )
    recent_order_rows = db.execute(
        select(Order.status, Order.payment_status, Order.created_at, Product.title)
        .join(Product, Order.product_id == Product.id)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(ngo_product_access(user.ngo_id))
        .order_by(Order.created_at.desc())
        .limit(5)
    ).all()
    snapshot = NgoSummarySnapshot(
        artisans_by_status=artisan_statuses,
        products_by_status=product_statuses,
        orders_by_status=order_statuses,
        recent_orders=[
            {
                "status": row.status,
                "payment_status": row.payment_status,
                "created_at": row.created_at,
                "product_title": row.title,
            }
            for row in recent_order_rows
        ],
    )
    generated = await _generate(
        "Summarize these actual, NGO-authorized platform records for the NGO manager. "
        "Separate observations from suggestions. Do not invent counts, people, amounts, "
        "causes, or activity. Do not infer payment completion beyond the supplied statuses. "
        "Return a concise summary and up to four actionable, non-sensitive suggestions.\n"
        f"Records: {snapshot.model_dump_json()}",
        NgoSummary,
    )
    return NgoSummaryOut(data_snapshot=snapshot, generated=generated)


@router.post(
    "/fair-price-explanation",
    response_model=FairPriceExplanationOut,
    dependencies=[
        Depends(limiter_dependency(lambda: price_explanation_limiter, "ai-fair-price")),
    ],
)
async def explain_fair_price(
    body: FairPriceExplanationIn,
    user: User = Depends(_require_ai_account),
    db: Session = Depends(get_db),
):
    if body.product_id is not None:
        supplied_prices = body.model_dump(exclude={"product_id"})
        if any(value is not None for value in supplied_prices.values()):
            raise HTTPException(
                status_code=422,
                detail="Provide a product ID without client-supplied pricing values.",
            )
        product_query = (
            select(Product)
            .join(Artisan, Product.artisan_id == Artisan.id)
            .where(Product.id == body.product_id)
        )
        if user.role == "ngo":
            product_query = product_query.where(ngo_product_access(user.ngo_id))
        elif user.role == "artisan":
            product_query = product_query.where(Artisan.id == user.artisan_id)
        product = db.scalar(product_query)
        if product is None:
            raise HTTPException(status_code=404, detail="Product not found.")
        price_input = PriceIn(
            materials=float(product.materials),
            hours=float(product.hours),
            rate=float(product.rate),
            ngo=float(product.ngo_cost),
            shipping=float(product.shipping),
            fee=float(product.platform_fee),
        )
    else:
        supplied_prices = body.model_dump(exclude={"product_id"})
        missing_fields = [name for name, value in supplied_prices.items() if value is None]
        if missing_fields:
            raise HTTPException(
                status_code=422,
                detail=f"Missing pricing fields: {', '.join(missing_fields)}.",
            )
        price_input = PriceIn(**supplied_prices)

    try:
        calculation = calculate_price(**price_input.model_dump())
    except PricingError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    actual = calculation.as_json()
    explanation = await _generate(
        "Explain the meaning of the supplied fair-price breakdown in plain language. "
        "Materials are the raw inputs; labor is hours multiplied by the hourly rate; NGO "
        "cost covers the supplied organization costs; shipping is the supplied delivery "
        "cost; the platform fee is the supplied fee. Explain that the overall total is "
        "their sum and artisan share is materials plus labor. Do not recalculate, change, "
        "or repeat any numeric amount. The separate calculation object is authoritative.\n"
        f"Authoritative calculated breakdown: {json.dumps(actual)}",
        FairPriceExplanation,
    )
    return FairPriceExplanationOut(calculation=actual, explanation=explanation.explanation)
