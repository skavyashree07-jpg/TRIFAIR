from __future__ import annotations

import re
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import audit, qr
from ..config import get_settings
from ..db import get_db
from ..deps import new_id, require_ngo
from ..models import Artisan, Craft, ListingSubmission, Order, PayoutLedger, Product, User
from ..pricing import PricingError, calculate_price, check_listing, platform_fee_for, to_decimal
from ..product_creation import ProductDetailsIn, create_product_record, validate_product_images
from ..relationships import (
    ngo_artisan_access,
    ngo_can_manage_artisan,
    ngo_has_artisan_relationship,
    ngo_product_access,
)
from ..serializers import artisan_out, order_out_staff, payout_out, product_out

router = APIRouter(prefix="/api/ngo", tags=["ngo"])

_REF = re.compile(r"^[A-Za-z0-9/_-]{4,40}$")
class ArtisanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str = Field(min_length=1, max_length=120)  # a display name or alias only
    village: str = Field(min_length=1, max_length=120)  # village name only, never precise location
    craft_id: str
    story: str = Field(default="", max_length=4000)
    years_experience: int | None = Field(default=None, ge=0, le=100)
    endorsed_by: str | None = Field(default=None, max_length=160)


@router.post("/artisans", status_code=201)
def create_artisan(body: ArtisanIn, user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    if not db.get(Craft, body.craft_id):
        raise HTTPException(422, "Unknown craft_id")
    a = Artisan(
        id=new_id("art"), ngo_id=user.ngo_id, status="ACTIVE", sample=False,
        consent_status="pending", **body.model_dump(),
    )
    db.add(a)
    audit.append(db, user.username, "ngo", "artisan_created", "artisan", a.id, {"consent_status": "pending"})
    db.commit()
    return artisan_out(a)


@router.get("/artisans")
def my_artisans(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    return [
        artisan_out(artisan)
        for artisan in db.scalars(
            select(Artisan)
            .where(ngo_artisan_access(user.ngo_id))
            .order_by(Artisan.display_name, Artisan.id)
        )
    ]


class ProductIn(ProductDetailsIn):
    artisan_id: str
    craft_id: str


@router.post("/products", status_code=201)
def create_product(body: ProductIn, user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    artisan = db.get(Artisan, body.artisan_id)
    if (
        not artisan
        or artisan.archived_at is not None
        or not ngo_has_artisan_relationship(db, user.ngo_id, artisan)
    ):
        raise HTTPException(404, "Artisan not found")
    if artisan.status != "ACTIVE":
        raise HTTPException(409, "Artisan profile is not active")
    if not db.get(Craft, body.craft_id):
        raise HTTPException(422, "Unknown craft_id")
    return create_product_record(
        artisan,
        body.craft_id,
        body,
        user.username,
        "ngo",
        db,
        owner_ngo_id=user.ngo_id,
    )


class ProductPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    images: list[str] | None = Field(default=None, max_length=12)
    materials: float | None = Field(default=None, ge=0)
    hours: float | None = Field(default=None, ge=0)
    rate: float | None = Field(default=None, ge=0)
    ngo_cost: float | None = Field(default=None, ge=0)
    shipping: float | None = Field(default=None, ge=0)
    listed_price: float | None = Field(default=None, ge=0)

    @field_validator("title", "description", "images", "materials", "hours", "rate", "ngo_cost", "shipping")
    @classmethod
    def reject_null_values(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title must not be blank")
        return value

    @field_validator("images")
    @classmethod
    def validate_images(cls, images: list[str] | None) -> list[str] | None:
        return validate_product_images(images) if images is not None else images


@router.patch("/products/{product_id}")
def update_product(
    product_id: str,
    body: ProductPatch,
    user: User = Depends(require_ngo),
    db: Session = Depends(get_db),
):
    product = db.scalar(_my_products_query(user.ngo_id).where(Product.id == product_id))
    if product is None:
        raise HTTPException(404, "Product not found")
    if product.status == "REVOKED":
        raise HTTPException(409, "Revoked products cannot be edited")

    changes = body.model_dump(exclude_unset=True)
    if not changes:
        return product_out(product, include_internal=True)

    changed_fields = [
        name for name, value in changes.items()
        if getattr(product, name) != value
    ]
    if not changed_fields:
        return product_out(product, include_internal=True)

    pricing_fields = {"materials", "hours", "rate", "ngo_cost", "shipping", "listed_price"}
    price_changed = bool(pricing_fields.intersection(changed_fields))
    for name in changed_fields:
        if name not in pricing_fields:
            setattr(product, name, changes[name])

    if price_changed:
        materials = changes.get("materials", product.materials)
        hours = changes.get("hours", product.hours)
        rate = changes.get("rate", product.rate)
        ngo_cost = changes.get("ngo_cost", product.ngo_cost)
        shipping = changes.get("shipping", product.shipping)
        listed_price = changes.get(
            "listed_price",
            float(product.listed_price) if product.listed_price is not None else None,
        )
        try:
            labour = calculate_price(materials, hours, rate, 0, 0, 0)
            fee = platform_fee_for(
                labour.artisan_share,
                ngo_cost,
                shipping,
                get_settings().platform_fee_pct,
            )
            result = calculate_price(materials, hours, rate, ngo_cost, shipping, fee)
            listing = check_listing(result, listed_price)
        except PricingError as exc:
            raise HTTPException(422, str(exc)) from None
        product.materials = result.materials
        product.hours = to_decimal(hours, "hours")
        product.rate = to_decimal(rate, "rate")
        product.ngo_cost = result.ngo
        product.shipping = result.shipping
        product.platform_fee = result.fee
        product.listed_price = listing.effective_price if listing.below_minimum else None
        product.price_review = "PENDING" if listing.below_minimum else "NONE"
        product.price_reason = None

    was_verified = product.status == "VERIFIED"
    product.status = "PENDING"
    product.verified_by = None
    product.verified_on = None
    product.labels = [label for label in product.labels if label != "NGO-verified"]
    audit.append(
        db,
        user.username,
        "ngo",
        "product_updated",
        "product",
        product.id,
        {"updated_fields": changed_fields, "verification_reset": was_verified},
    )
    db.commit()
    return product_out(product, include_internal=True)


def _my_products_query(ngo_id: str):
    return (
        select(Product)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .where(ngo_product_access(ngo_id))
    )


@router.get("/products")
def my_products(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    return [product_out(p, include_internal=True) for p in db.scalars(_my_products_query(user.ngo_id))]


@router.get("/orders")
def my_orders(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    q = (select(Order).join(Product, Order.product_id == Product.id)
         .join(Artisan, Product.artisan_id == Artisan.id)
         .where(ngo_product_access(user.ngo_id))
         .order_by(Order.created_at.desc()))
    return [order_out_staff(o) for o in db.scalars(q)]


@router.get("/payouts")
def my_payouts(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(PayoutLedger)
        .outerjoin(Artisan, PayoutLedger.artisan_id == Artisan.id)
        .where(
            PayoutLedger.ngo_id == user.ngo_id,
            or_(PayoutLedger.artisan_id.is_(None), ngo_artisan_access(user.ngo_id)),
        )
        .order_by(PayoutLedger.id)
    )
    return [payout_out(payout) for payout in rows]


class ListingDecision(BaseModel):
    status: str = Field(pattern="^(approved|rejected|revision_requested)$")
    review_comment: str | None = Field(default=None, max_length=2000)


def listing_out(row: ListingSubmission) -> dict:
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


@router.get("/listing-submissions")
def listing_submissions(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(ListingSubmission)
        .where(ListingSubmission.ngo_id == user.ngo_id)
        .order_by(ListingSubmission.created_at.desc())
    )
    return [listing_out(row) for row in rows]


@router.patch("/listing-submissions/{submission_id}")
def decide_listing_submission(submission_id: str, body: ListingDecision,
                              user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    submission = db.get(ListingSubmission, submission_id)
    if not submission or submission.ngo_id != user.ngo_id:
        raise HTTPException(404, "Listing submission not found")
    if submission.status != "PENDING":
        raise HTTPException(409, f"Listing submission is already {submission.status}")
    if body.status == "approved":
        try:
            fee = platform_fee_for(
                calculate_price(submission.materials, submission.hours, submission.rate, 0, 0, 0).artisan_share,
                submission.ngo_cost,
                submission.shipping,
                get_settings().platform_fee_pct,
            )
            result = calculate_price(
                submission.materials,
                submission.hours,
                submission.rate,
                submission.ngo_cost,
                submission.shipping,
                fee,
            )
            listing_check = check_listing(result, submission.listed_price)
        except PricingError as error:
            raise HTTPException(422, str(error)) from None
        product = Product(
            id=new_id("prod"),
            artisan_id=submission.artisan_id,
            owner_ngo_id=submission.ngo_id,
            craft_id=submission.craft_id,
            title=submission.title,
            description=submission.description,
            images=submission.images,
            materials=result.materials,
            hours=submission.hours,
            rate=submission.rate,
            ngo_cost=result.ngo,
            shipping=result.shipping,
            platform_fee=result.fee,
            made_on=submission.made_on,
            listed_price=listing_check.effective_price if listing_check.below_minimum else None,
            price_review="PENDING" if listing_check.below_minimum else "NONE",
            qr_token=qr.generate_token(get_settings().qr_secret),
            status="PENDING",
            labels=["NGO-submitted"],
            sample=False,
        )
        db.add(product)
        db.flush()
        submission.product_id = product.id
    submission.status = body.status
    submission.reviewer_id = user.id
    submission.review_comment = body.review_comment
    submission.reviewed_at = audit.now_iso()
    audit.append(db, user.username, "ngo", f"listing_submission_{body.status}", "listing_submission",
                 submission.id,
                 {"product_id": submission.product_id, "comment": body.review_comment})
    db.commit()
    db.refresh(submission)
    return listing_out(submission)


class PayoutPatch(BaseModel):
    status: str
    bank_reference: str | None = None  # a transaction reference only; never account numbers


_NEXT = {"PENDING": "READY", "READY": "PAID"}


@router.patch("/payouts/{payout_id}")
def update_payout(payout_id: str, body: PayoutPatch, user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    led = db.get(PayoutLedger, payout_id)
    artisan = db.get(Artisan, led.artisan_id) if led and led.artisan_id else None
    if (
        not led
        or led.ngo_id != user.ngo_id
        or (led.artisan_id is not None and (artisan is None or not ngo_can_manage_artisan(db, user.ngo_id, artisan)))
    ):
        raise HTTPException(404, "Payout not found")
    if body.status not in ("PENDING", "READY", "PAID"):
        raise HTTPException(422, "status must be PENDING, READY or PAID")
    if body.bank_reference is not None and not _REF.match(body.bank_reference):
        raise HTTPException(422, "bank_reference must be 4-40 letters, digits, / _ - (a reference, not account details)")
    if body.status == led.status:
        if body.status == "PAID" and body.bank_reference not in (None, led.bank_reference):
            raise HTTPException(409, "Payout already paid with a different reference")
        return payout_out(led)  # idempotent repeat
    if _NEXT.get(led.status) != body.status:
        raise HTTPException(409, f"Cannot move from {led.status} to {body.status}")
    if body.status == "PAID":
        if not body.bank_reference:
            raise HTTPException(422, "bank_reference is required to mark a payout PAID")
        led.bank_reference = body.bank_reference
        led.paid_on = audit.now_iso()[:10]
    old = led.status
    led.status = body.status
    audit.append(db, user.username, "ngo", "payout_status", "payout", led.id,
                 {"from": old, "to": body.status, "kind": led.kind})
    db.commit()
    return payout_out(led)
