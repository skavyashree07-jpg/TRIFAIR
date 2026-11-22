from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit
from ..ai.artisan_assistant import suggest_listing
from ..ai.craft_recognition import recognize
from ..ai.pricing_intelligence import explain_price
from ..ai.provider import run_json_prompt
from ..db import get_db
from ..deps import new_id, require_artisan, require_ngo, require_staff
from ..models import AIInteraction, Artisan, NGO, Order, PayoutLedger, Product, User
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


def _record(db: Session, user: User, audience: str, feature: str, summary: str, output: dict,
            provider: str, fallback: bool) -> None:
    db.add(AIInteraction(
        id=new_id("ai"), user_id=user.id, role=user.role, audience=audience,
        feature=feature, input_summary=summary[:500], output_json=output,
        provider=provider, fallback_used=fallback, human_approved=False,
        created_at=audit.now_iso(),
    ))


@router.get("/status")
def ai_status():
    from ..config import get_settings
    s = get_settings()
    configured = s.ai_provider == "openai_compatible" and bool(s.ai_api_url and s.ai_api_key)
    return {
        "provider": s.ai_provider if configured else "deterministic_fallback",
        "fallback_available": True,
        "vision_provider": s.vision_provider,
        "sample_data": True,
        "human_approval_required": True,
    }


@router.post("/artisan/listing")
async def artisan_listing(body: ListingIn, user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    output = await suggest_listing(body.description, body.craft_hint)
    provider = output.pop("_provider", "deterministic_fallback")
    fallback = output.pop("_fallback_used", True)
    _record(db, user, "artisan", "listing_assistant", f"Listing description; craft hint: {body.craft_hint}",
            output, "openai_compatible" if not fallback else "deterministic_fallback", fallback)
    db.commit()
    output["provider"] = provider
    output["fallback_used"] = fallback
    return output


@router.post("/ngo/summary")
async def ngo_summary(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    artisan_count = db.scalar(select(Artisan.id).where(Artisan.ngo_id == user.ngo_id).limit(1))
    from sqlalchemy import func
    artisans = db.scalar(select(func.count(Artisan.id)).where(Artisan.ngo_id == user.ngo_id)) or 0
    products = db.scalar(
        select(func.count(Product.id)).join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id)
    ) or 0
    pending_orders = db.scalar(
        select(func.count(Order.id)).join(Product, Order.product_id == Product.id)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id, Order.status.in_(("PLACED", "NGO_CONFIRMED", "PACKED", "SHIPPED")))
    ) or 0
    ready_payouts = db.scalar(
        select(func.count(PayoutLedger.id)).where(PayoutLedger.ngo_id == user.ngo_id, PayoutLedger.status == "READY")
    ) or 0
    fallback = {
        "summary": f"The NGO manages {artisans} artisans, {products} products, {pending_orders} active orders and {ready_payouts} ready payouts.",
        "priority_actions": [
            "Review any artisan profiles with missing consent." if artisans else "Register an artisan.",
            "Review products awaiting approval." if products else "Create the first NGO-supported product.",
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
