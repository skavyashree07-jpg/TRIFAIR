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
