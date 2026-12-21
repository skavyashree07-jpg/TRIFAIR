from __future__ import annotations

import base64
import io
import json
import secrets
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit
from ..ai.artisan_assistant import suggest_listing
from ..ai.craft_recognition import recognize
from ..ai.pricing_intelligence import explain_price
from ..ai.provider import run_json_prompt
from ..db import get_db
from ..config import get_settings
from ..deps import new_id, require_artisan, require_ngo, require_staff
from ..models import AIApproval, AIInteraction, Artisan, NGO, Order, PayoutLedger, Product, User
from ..serializers import product_price

router = APIRouter(prefix="/api/ai", tags=["ai-foundation"])


class ListingIn(BaseModel):
    description: str = Field(min_length=3, max_length=3000)
    craft_hint: str = Field(default="", max_length=120)


class RecognitionIn(BaseModel):
    description: str = Field(default="", max_length=3000)
    image_present: bool = False


class PriceExplainIn(BaseModel):
    product_id: str


class VoiceCommandIn(BaseModel):
    text: str = Field(min_length=2, max_length=1000)
    language: str = Field(default="en", pattern="^(en|hi|kn)$")


class AIApprovalIn(BaseModel):
    interaction_id: str
    output_type: str = Field(min_length=2, max_length=40)


class AIApprovalDecision(BaseModel):
    status: str = Field(pattern="^(approved|rejected|revision_requested)$")
    review_comment: str | None = Field(default=None, max_length=2000)


class TranslationIn(BaseModel):
    text: str = Field(min_length=1, max_length=10000)
    target_language: str = Field(pattern="^(en|hi|kn)$")


def _record(db: Session, user: User, audience: str, feature: str, summary: str, output: dict,
            provider: str, fallback: bool) -> AIInteraction:
    row = AIInteraction(
        id=new_id("ai"), user_id=user.id, role=user.role, audience=audience,
        feature=feature, input_summary=summary[:500], output_json=output,
        provider=provider, fallback_used=fallback, human_approved=False,
        created_at=audit.now_iso(),
    )
    db.add(row)
    db.flush()
    return row


@router.get("/status")
def ai_status():
    from ..config import get_settings
    s = get_settings()
    configured = s.ai_provider == "openai_compatible" and bool(s.ai_api_url and s.ai_api_key)
    return {
        "provider": s.ai_provider if configured else "deterministic_fallback",
        "fallback_available": True,
        "vision_provider": s.vision_provider,
        "speech": {
            "stt_provider": s.stt_provider,
            "tts_provider": s.tts_provider,
            "configured": bool(s.stt_api_key and s.stt_api_url) or bool(s.tts_api_key and s.tts_api_url),
        },
        "translation": {
            "provider": s.translation_provider,
            "configured": bool(s.translation_api_key and s.translation_api_url),
        },
        "sample_data": True,
        "human_approval_required": True,
    }


@router.post("/voice/command")
async def voice_command(body: VoiceCommandIn, user: User = Depends(require_staff),
                        db: Session = Depends(get_db)):
    text = body.text.strip().lower()
    if any(word in text for word in ("order", "पेंडिंग", "ऑर्डर")):
        intent = "orders"
        route = "/operations"
    elif any(word in text for word in ("payout", "payment", "भुगतान", "ಪಾವತಿ")):
        intent = "payouts"
        route = "/operations"
    elif any(word in text for word in ("learn", "learning", "सीख", "ಕಲಿ")):
        intent = "learning"
        route = "/heritage"
    elif any(word in text for word in ("product", "listing", "उत्पाद", "ಉತ್ಪನ್ನ")):
        intent = "products"
        route = "/operations"
    else:
        intent = "help"
        route = "/help"
    output = {
        "intent": intent,
        "suggested_route": route,
        "response": "This command was interpreted locally. Confirm the destination before continuing.",
        "speech_recognition": "browser",
        "speech_synthesis": "browser",
        "provider": "deterministic_fallback",
        "fallback_used": True,
        "requires_human_confirmation": True,
        "language": body.language,
    }
    _record(db, user, "staff", "voice_command", "Voice or text command",
            output, "deterministic_fallback", True)
    db.commit()
    return output


@router.post("/translate")
async def translate_response(body: TranslationIn, user: User = Depends(require_staff),
                            db: Session = Depends(get_db)):
    settings = get_settings()
    original = body.text
    if settings.translation_provider != "openai_compatible" or not settings.translation_api_url or not settings.translation_api_key:
        output = {
            "original": original,
            "translated": original,
            "target_language": body.target_language,
            "provider": "deterministic_fallback",
            "fallback_used": True,
            "message": "Live translation is not configured.",
        }
    else:
        try:
            language_names = {"en": "English", "hi": "Hindi", "kn": "Kannada"}
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.post(
                    settings.translation_api_url,
                    headers={
                        "Authorization": f"Bearer {settings.translation_api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": settings.translation_model,
                        "messages": [
                            {"role": "system", "content": "Translate faithfully. Preserve craft names, proper names and culturally specific terminology."},
                            {"role": "user", "content": f"Translate to {language_names[body.target_language]}:\n{original}"},
                        ],
                        "temperature": 0,
                    },
                )
                response.raise_for_status()
                data = response.json()
                translated = data["choices"][0]["message"]["content"]
            output = {
                "original": original,
                "translated": translated,
                "target_language": body.target_language,
                "provider": settings.translation_provider,
                "fallback_used": False,
            }
        except Exception:
            output = {
                "original": original,
                "translated": original,
                "target_language": body.target_language,
                "provider": "deterministic_fallback",
                "fallback_used": True,
                "message": "Translation provider unavailable. Original text retained.",
            }
    _record(db, user, "staff", "translation", f"Translation to {body.target_language}",
            output, output["provider"], output["fallback_used"])
    db.commit()
    return output


@router.post("/artisan/listing")
async def artisan_listing(body: ListingIn, user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    output = await suggest_listing(body.description, body.craft_hint)
    provider = output.pop("_provider", "deterministic_fallback")
    fallback = output.pop("_fallback_used", True)
    interaction = _record(db, user, "artisan", "listing_assistant", f"Listing description; craft hint: {body.craft_hint}",
            output, "openai_compatible" if not fallback else "deterministic_fallback", fallback)
    db.commit()
    output["provider"] = provider
    output["fallback_used"] = fallback
    output["interaction_id"] = interaction.id
    return output


@router.post("/ngo/summary")
async def ngo_summary(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    from sqlalchemy import func

    artisans = db.scalar(select(func.count(Artisan.id)).where(Artisan.ngo_id == user.ngo_id)) or 0
    products = db.scalar(
        select(func.count(Product.id)).join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id)
    ) or 0
    pending_orders = db.scalar(
        select(func.count(Order.id)).join(Product, Order.product_id == Product.id)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(
            Artisan.ngo_id == user.ngo_id,
            Order.sample.is_(False),
            Order.status.in_(("PLACED", "NGO_CONFIRMED", "PACKED", "SHIPPED")),
        )
    ) or 0
    sample_pending_orders = db.scalar(
        select(func.count(Order.id)).join(Product, Order.product_id == Product.id)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(
            Artisan.ngo_id == user.ngo_id,
            Order.sample.is_(True),
            Order.status.in_(("PLACED", "NGO_CONFIRMED", "PACKED", "SHIPPED")),
        )
    ) or 0
    actual_orders = db.scalar(
        select(func.count(Order.id)).join(Product, Order.product_id == Product.id)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id, Order.sample.is_(False))
    ) or 0
    actual_order_value = db.scalar(
        select(func.coalesce(func.sum(Order.total), 0)).join(Product, Order.product_id == Product.id)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id, Order.sample.is_(False))
    ) or 0
    sample_orders = db.scalar(
        select(func.count(Order.id)).join(Product, Order.product_id == Product.id)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id, Order.sample.is_(True))
    ) or 0
    ready_payouts = db.scalar(
        select(func.count(PayoutLedger.id)).where(PayoutLedger.ngo_id == user.ngo_id, PayoutLedger.status == "READY")
    ) or 0
    missing_consent = db.scalar(
        select(func.count(Artisan.id)).where(
            Artisan.ngo_id == user.ngo_id,
            Artisan.consent_status != "consented",
        )
    ) or 0
    pending_products = db.scalar(
        select(func.count(Product.id)).join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id, Product.status == "PENDING")
    ) or 0
    provenance_issues = db.scalar(
        select(func.count(Product.id)).join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id, Product.status.in_(("REVOKED", "EXPIRED")))
    ) or 0
    fallback = {
        "summary": (
            f"The NGO manages {artisans} artisans and {products} products. "
            f"It has {actual_orders} recorded non-sample orders worth ₹{float(actual_order_value):.2f}, "
            f"{pending_orders} active orders, and {ready_payouts} ready payouts."
        ),
        "priority_actions": [
            "No recorded non-sample orders are available for sales insights." if not actual_orders else
            f"Review recorded order activity across {actual_orders} non-sample orders.",
            f"{sample_orders} demonstration orders are excluded from sales insights." if sample_orders else
            "No demonstration orders are included in sales insights.",
            f"{sample_pending_orders} active demonstration orders are excluded from the recorded-order follow-up count."
            if sample_pending_orders else "No active demonstration orders are included in the follow-up count.",
            f"Review {missing_consent} artisan profiles with missing or withdrawn consent." if missing_consent else "No artisan consent gaps detected.",
            f"Review {pending_products} products awaiting approval." if pending_products else "No products awaiting approval.",
            f"Investigate {provenance_issues} revoked or expired product provenance records." if provenance_issues else "No revoked or expired product provenance detected.",
            "Advance or follow up pending orders." if pending_orders else "No active order follow-up detected.",
            "Prepare ready payout references." if ready_payouts else "No ready payouts detected.",
        ],
        "generated": True,
        "requires_human_approval": True,
    }
    prompt = f"Summarize these authorized NGO operations data and prioritize work: {fallback['summary']}"
    output, provider, fallback_used = await run_json_prompt(prompt, fallback)
    output.pop("_provider", None)
    output.pop("_fallback_used", None)
    _record(db, user, "ngo", "ngo_summary", "Authorized NGO counts and pending operations",
            output, provider, fallback_used)
    db.commit()
    output["provider"] = provider
    output["fallback_used"] = fallback_used
    return output


@router.post("/pricing/explain")
async def pricing_explain(body: PriceExplainIn, user: User = Depends(require_staff), db: Session = Depends(get_db)):
    product = db.get(Product, body.product_id)
    if not product:
        raise HTTPException(404, "Product not found")
    if user.role == "ngo":
        artisan = db.get(Artisan, product.artisan_id)
        if not artisan or artisan.ngo_id != user.ngo_id:
            raise HTTPException(404, "Product not found")
    result, effective = product_price(product)
    price = result.as_json()
    price["charged_total"] = float(effective)
    from ..ai.pricing_intelligence import explain_price
    output = await explain_price(price)
    provider = output.pop("_provider", "deterministic_fallback")
    fallback = output.get("_fallback_used", False)
    output.pop("_fallback_used", None)
    _record(db, user, "staff", "pricing_explanation", f"Server-calculated price for product {product.id}",
            output, provider if not fallback else "deterministic_fallback", bool(fallback))
    db.commit()
    output["provider"] = provider
    output["fallback_used"] = bool(fallback)
    return output


@router.post("/craft/recognize")
async def craft_recognize(body: RecognitionIn, user: User = Depends(require_staff), db: Session = Depends(get_db)):
    output = await recognize(body.description, body.image_present)
    provider = output.pop("_provider", "deterministic_fallback")
    fallback = output.get("_fallback_used", False)
    output.pop("_fallback_used", None)
    _record(db, user, "staff", "craft_recognition", "Craft image description or category hint",
            output, provider if not fallback else "deterministic_fallback", bool(fallback))
    db.commit()
    output["provider"] = provider
    output["fallback_used"] = bool(fallback)
    return output


@router.post("/craft/upload")
async def upload_craft_image(
    file: UploadFile = File(...),
    description: str = "",
    user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    from ..config import get_settings

    settings = get_settings()
    if file.content_type not in ("image/jpeg", "image/png", "image/webp"):
        raise HTTPException(422, "Only JPEG, PNG and WebP images are accepted")
    content = await file.read(settings.upload_max_bytes + 1)
    if not content:
        raise HTTPException(422, "Uploaded image is empty")
    if len(content) > settings.upload_max_bytes:
        raise HTTPException(413, "Uploaded image exceeds the configured size limit")
    try:
        with Image.open(io.BytesIO(content)) as source:
            source.verify()
        with Image.open(io.BytesIO(content)) as source:
            source.load()
            width, height = source.size
            if width < 64 or height < 64 or width > 8000 or height > 8000:
                raise HTTPException(422, "Image dimensions must be between 64 and 8000 pixels")
            source.seek(0)
            source = source.convert("RGB")
            safe_name = f"{secrets.token_hex(16)}.jpg"
            upload_dir = settings.upload_dir
            if not upload_dir.is_absolute():
                upload_dir = Path(__file__).resolve().parents[2] / upload_dir
            upload_dir.mkdir(parents=True, exist_ok=True)
            destination = upload_dir / safe_name
            source.save(destination, format="JPEG", quality=88, optimize=True)
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError):
        raise HTTPException(422, "The file is not a valid image") from None

    provider = "deterministic_fallback"
    fallback_used = True
    output = {
        "possible_categories": [],
        "visual_characteristics": [],
        "suggested_tags": [],
        "draft_description": description[:1000],
        "photography_problems": [],
        "confidence": None,
        "generated": True,
        "requires_human_approval": True,
        "authenticity_warning": "Vision predictions are not proof of origin, tribal affiliation or authenticity.",
        "provider": provider,
        "fallback_used": True,
        "message": "Secure image received. No vision provider is configured.",
    }

    if settings.vision_provider == "openai_compatible" and settings.vision_api_url and settings.vision_api_key:
        try:
            encoded = base64.b64encode(destination.read_bytes()).decode("ascii")
            async with httpx.AsyncClient(timeout=20.0) as client:
                response = await client.post(
                    settings.vision_api_url,
                    headers={
                        "Authorization": f"Bearer {settings.vision_api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": settings.vision_model,
                        "messages": [{
                            "role": "user",
                            "content": [
                                {"type": "text", "text":
                                    "Analyze a craft photograph and return JSON only with possible_categories, "
                                    "visual_characteristics, suggested_tags, draft_description, confidence, "
                                    "photography_problems, and uncertainty. This is not authenticity evidence."},
                                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{encoded}"}},
                            ],
                        }],
                        "temperature": 0.2,
                    },
                )
                response.raise_for_status()
                data = response.json()
                content = data["choices"][0]["message"]["content"]
                parsed = json.loads(content)
                if not isinstance(parsed, dict):
                    raise ValueError("Vision response was not a JSON object")
                parsed.setdefault("generated", True)
                parsed.setdefault("requires_human_approval", True)
                parsed["authenticity_warning"] = (
                    "Vision predictions are not proof of origin, tribal affiliation or authenticity."
                )
                provider = settings.vision_provider
                fallback_used = False
                output = parsed
                output["provider"] = provider
                output["fallback_used"] = False
        except Exception:
            provider = "deterministic_fallback"
            fallback_used = True
            output["provider"] = provider
            output["fallback_used"] = True
            output["message"] = "Vision provider unavailable. Secure image stored, but no recognition result was generated."

    _record(db, user, "staff", "craft_image_recognition", "Secure craft image metadata and optional vision result",
            output, provider, fallback_used)
    db.commit()
    return {
        "image_id": destination.name,
        "width": width,
        "height": height,
        "stored": True,
        "public_url": None,
        **output,
    }


@router.get("/interactions")
def ai_interactions(user: User = Depends(require_staff), db: Session = Depends(get_db)):
    q = select(AIInteraction).order_by(AIInteraction.created_at.desc()).limit(100)
    if user.role != "admin":
        q = q.where(AIInteraction.user_id == user.id)
    return [
        {
            "id": row.id, "role": row.role, "audience": row.audience, "feature": row.feature,
            "input_summary": row.input_summary, "output": row.output_json,
            "provider": row.provider, "fallback_used": row.fallback_used,
            "human_approved": row.human_approved, "created_at": row.created_at,
        }
        for row in db.scalars(q)
    ]


@router.post("/approvals", status_code=201)
def submit_ai_approval(body: AIApprovalIn, user: User = Depends(require_staff), db: Session = Depends(get_db)):
    interaction = db.get(AIInteraction, body.interaction_id)
    if not interaction or interaction.user_id != user.id:
        raise HTTPException(404, "AI interaction not found")
    existing = db.scalar(select(AIApproval).where(
        AIApproval.interaction_id == interaction.id,
        AIApproval.output_type == body.output_type,
        AIApproval.status == "PENDING",
    ))
    if existing:
        return ai_approval_out(existing, db)
    ngo_id = user.ngo_id
    if user.role == "admin":
        ngo_id = None
    elif user.role == "artisan":
        artisan = db.get(Artisan, user.artisan_id)
        ngo_id = artisan.ngo_id if artisan else None
    approval = AIApproval(
        id=new_id("aiapr"),
        interaction_id=interaction.id,
        output_type=body.output_type,
        submitter_id=user.id,
        ngo_id=ngo_id,
        status="PENDING",
        submitted_at=audit.now_iso(),
    )
    db.add(approval)
    audit.append(db, user.username, user.role, "ai_output_submitted", "ai_approval", approval.id,
                 {"interaction_id": interaction.id, "output_type": body.output_type})
    db.commit()
    db.refresh(approval)
    return ai_approval_out(approval, db)


def ai_approval_out(row: AIApproval, db: Session) -> dict:
    interaction = db.get(AIInteraction, row.interaction_id)
    return {
        "id": row.id,
        "interaction_id": row.interaction_id,
        "feature": interaction.feature if interaction else "unknown",
        "output": interaction.output_json if interaction else {},
        "output_type": row.output_type,
        "submitter_id": row.submitter_id,
        "reviewer_id": row.reviewer_id,
        "ngo_id": row.ngo_id,
        "status": row.status,
        "review_comment": row.review_comment,
        "submitted_at": row.submitted_at,
        "reviewed_at": row.reviewed_at,
    }


@router.get("/approvals")
def list_ai_approvals(user: User = Depends(require_staff), db: Session = Depends(get_db)):
    q = select(AIApproval).order_by(AIApproval.submitted_at.desc()).limit(200)
    if user.role == "artisan":
        q = q.where(AIApproval.submitter_id == user.id)
    elif user.role == "ngo":
        q = q.where(AIApproval.ngo_id == user.ngo_id)
    return [ai_approval_out(row, db) for row in db.scalars(q)]


@router.patch("/approvals/{approval_id}")
def decide_ai_approval(approval_id: str, body: AIApprovalDecision,
                       user: User = Depends(require_staff), db: Session = Depends(get_db)):
    approval = db.get(AIApproval, approval_id)
    if not approval:
        raise HTTPException(404, "AI approval not found")
    if user.role == "ngo" and approval.ngo_id != user.ngo_id:
        raise HTTPException(404, "AI approval not found")
    if user.role not in ("admin", "ngo"):
        raise HTTPException(403, "Only authorized NGO or admin reviewers may decide this approval")
    if approval.status != "PENDING":
        raise HTTPException(409, f"AI approval is already {approval.status}")
    approval.status = body.status
    approval.reviewer_id = user.id
    approval.review_comment = body.review_comment
    approval.reviewed_at = audit.now_iso()
    audit.append(db, user.username, user.role, f"ai_output_{body.status}", "ai_approval", approval.id,
                 {"interaction_id": approval.interaction_id, "comment": body.review_comment})
    db.commit()
    db.refresh(approval)
    return ai_approval_out(approval, db)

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
    GeminiProviderError,
    GeminiQuotaExceeded,
    GeminiRequestRejected,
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

recovery_router = APIRouter(tags=["AI assistance"])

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
    except GeminiRequestRejected:
        raise HTTPException(
            status_code=502,
            detail="Gemini rejected the configured request. Check the model and response schema.",
        ) from None
    except GeminiUnavailable:
        raise HTTPException(status_code=503, detail="Gemini is temporarily unavailable.") from None
    except GeminiProviderError:
        raise HTTPException(
            status_code=502,
            detail="Gemini returned an unexpected provider error. Please retry.",
        ) from None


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


@recovery_router.post(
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


@recovery_router.post(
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


@recovery_router.post(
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


@recovery_router.post(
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


router.include_router(recovery_router)
