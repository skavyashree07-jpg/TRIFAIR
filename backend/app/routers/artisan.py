from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from datetime import date
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require_artisan
from ..models import AIInteraction, Artisan, Craft, ListingSubmission, Order, Product, User
from ..deps import new_id
from .. import audit
from ..serializers import artisan_out, order_out, payout_out, product_out
from ..models import PayoutLedger

router = APIRouter(prefix="/api/artisan", tags=["artisan"])


@router.get("/portal")
def artisan_portal(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    artisan = db.get(Artisan, user.artisan_id)
    if artisan is None:
        raise HTTPException(404, "Artisan profile not found")
    products = list(db.scalars(select(Product).where(Product.artisan_id == artisan.id).order_by(Product.title)))
    product_ids = [product.id for product in products]
    orders = db.scalars(select(Order).where(Order.product_id.in_(product_ids)).order_by(Order.created_at.desc())) if product_ids else []
    payouts = db.scalars(select(PayoutLedger).where(PayoutLedger.artisan_id == artisan.id).order_by(PayoutLedger.id.desc()))
    return {
        "artisan": artisan_out(artisan),
        "products": [product_out(product) for product in products],
        "orders": [order_out(order) for order in orders],
        "payouts": [payout_out(payout) for payout in payouts],
    }


class ListingSubmissionIn(BaseModel):
    client_submission_id: str = Field(min_length=4, max_length=80)
    ai_interaction_id: str | None = None
    images: list[str] = Field(default_factory=list, max_length=12)
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(min_length=1, max_length=4000)
    craft_id: str
    tags: list[str] = Field(default_factory=list, max_length=20)
    materials: float = Field(ge=0)
    hours: float = Field(ge=0)
    rate: float = Field(ge=0)
    ngo_cost: float = Field(ge=0)
    shipping: float = Field(ge=0)
    listed_price: float | None = Field(default=None, ge=0)
    made_on: date | None = None


def listing_submission_out(row: ListingSubmission) -> dict:
    return {
        "id": row.id,
        "client_submission_id": row.client_submission_id,
        "artisan_id": row.artisan_id,
        "ngo_id": row.ngo_id,
        "ai_interaction_id": row.ai_interaction_id,
        "images": row.images,
        "title": row.title,
        "description": row.description,
        "craft_id": row.craft_id,
        "tags": row.tags,
        "materials": float(row.materials),
        "hours": float(row.hours),
        "rate": float(row.rate),
        "ngo_cost": float(row.ngo_cost),
        "shipping": float(row.shipping),
        "listed_price": float(row.listed_price) if row.listed_price is not None else None,
        "made_on": row.made_on,
        "status": row.status,
        "review_comment": row.review_comment,
        "product_id": row.product_id,
        "created_at": row.created_at,
        "reviewed_at": row.reviewed_at,
    }


@router.post("/listing-submissions", status_code=201)
def submit_listing(body: ListingSubmissionIn, user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    existing = db.scalar(select(ListingSubmission).where(
        ListingSubmission.submitter_id == user.id,
        ListingSubmission.client_submission_id == body.client_submission_id,
    ))
    if existing:
        return listing_submission_out(existing)
    artisan = db.get(Artisan, user.artisan_id)
    if not artisan or artisan.status != "ACTIVE" or artisan.consent_status != "consented":
        raise HTTPException(422, "Active artisan consent is required")
    craft = db.get(Craft, body.craft_id)
    if not craft or craft.consent_status != "consented":
        raise HTTPException(422, "A consented craft is required")
    if body.ai_interaction_id:
        interaction = db.get(AIInteraction, body.ai_interaction_id)
        if not interaction or interaction.user_id != user.id:
            raise HTTPException(404, "AI interaction not found")
    submission = ListingSubmission(
        id=new_id("lis"),
        client_submission_id=body.client_submission_id,
        artisan_id=artisan.id,
        ngo_id=artisan.ngo_id,
        submitter_id=user.id,
        ai_interaction_id=body.ai_interaction_id,
        images=body.images,
        title=body.title,
        description=body.description,
        craft_id=body.craft_id,
        tags=body.tags,
        materials=body.materials,
        hours=body.hours,
        rate=body.rate,
        ngo_cost=body.ngo_cost,
        shipping=body.shipping,
        listed_price=body.listed_price,
        made_on=body.made_on.isoformat() if body.made_on else None,
        status="PENDING",
        created_at=audit.now_iso(),
    )
    db.add(submission)
    audit.append(db, user.username, "artisan", "listing_submission_created", "listing_submission", submission.id,
                 {"craft_id": body.craft_id, "ai_interaction_id": body.ai_interaction_id})
    db.commit()
    db.refresh(submission)
    return listing_submission_out(submission)


@router.get("/listing-submissions")
def my_listing_submissions(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    rows = db.scalars(select(ListingSubmission).where(
        ListingSubmission.submitter_id == user.id
    ).order_by(ListingSubmission.created_at.desc()))
    return [listing_submission_out(row) for row in rows]
