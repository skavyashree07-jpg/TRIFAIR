from __future__ import annotations

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import new_id, require_artisan
from ..serializers import artisan_out, order_out, payout_out, product_out

from ..models import (
    AIInteraction,
    Artisan,
    ArtisanNGORelationship,
    ConsentVersion,
    Craft,
    ListingSubmission,
    NGO,
    Order,
    PayoutLedger,
    Product,
    ProductMedia,
    User,
)
from ..product_creation import (
    ProductDetailsIn,
    ProductPatchIn,
    create_product_record,
    update_product_record,
)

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
        "products": [product_out(product, include_private_media=True) for product in products],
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

def _owned_artisan(user: User, db: Session) -> Artisan:
    artisan = db.get(Artisan, user.artisan_id) if user.artisan_id else None
    if artisan is None:
        raise HTTPException(403, "Artisan profile is not linked to this account")
    return artisan


def _profile_out(user: User, artisan: Artisan) -> dict:
    return {
        **artisan_out(artisan),
        "account_status": user.account_status,
    }


class ProfilePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    village: str | None = Field(default=None, min_length=1, max_length=120)
    story: str | None = Field(default=None, max_length=4000)


class ConsentDecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["accept", "decline", "withdraw"]


class NgoRelationshipDecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ngo_id: str = Field(min_length=1, max_length=40)
    decision: Literal["grant", "revoke"]


def _consent_out(artisan: Artisan) -> dict:
    return {
        "consent_status": artisan.consent_status,
        "consent_updated_at": artisan.consent_updated_at,
    }


@router.get("/me")
def my_profile(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    return _profile_out(user, _owned_artisan(user, db))


@router.patch("/me")
def update_my_profile(
    body: ProfilePatch,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if not changes:
        raise HTTPException(422, "At least one editable profile field is required")
    if any(field in changes and not changes[field].strip() for field in ("display_name", "village")):
        raise HTTPException(422, "Display name and village cannot be blank")
    artisan = _owned_artisan(user, db)
    changed_fields = [
        field for field, value in changes.items() if getattr(artisan, field) != value
    ]
    if not changed_fields:
        return _profile_out(user, artisan)
    for field, value in changes.items():
        setattr(artisan, field, value.strip() if isinstance(value, str) else value)
    if "story" in changed_fields:
        artisan.story_consent_status = "pending"
    audit.append(
        db,
        user.username,
        "artisan",
        "artisan_profile_updated",
        "artisan",
        artisan.id,
        {
            "updated_fields": changed_fields,
            "story_consent_reset": "story" in changed_fields,
        },
    )
    db.commit()
    db.refresh(artisan)
    return _profile_out(user, artisan)


@router.get("/consent")
def my_consent(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    return _consent_out(_owned_artisan(user, db))


@router.get("/eligible-ngos")
def eligible_ngos(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    artisan = _owned_artisan(user, db)
    if artisan.ngo_id is not None:
        return []
    return [
        {"id": ngo.id, "name": ngo.name, "region": ngo.region}
        for ngo in db.scalars(
            select(NGO)
            .where(NGO.status == "ACTIVE")
            .order_by(NGO.name, NGO.id)
        )
    ]


@router.get("/ngo-relationships")
def my_ngo_relationships(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    artisan = _owned_artisan(user, db)
    rows = db.execute(
        select(ArtisanNGORelationship, NGO)
        .join(NGO, NGO.id == ArtisanNGORelationship.ngo_id)
        .where(
            ArtisanNGORelationship.artisan_id == artisan.id,
            ArtisanNGORelationship.status == "ACTIVE",
        )
        .order_by(NGO.name, NGO.id)
    )
    return [
        {
            "ngo_id": relationship.ngo_id,
            "ngo_name": ngo.name,
            "granted_on": relationship.granted_on,
        }
        for relationship, ngo in rows
    ]


@router.post("/ngo-relationships")
def update_ngo_relationship(
    body: NgoRelationshipDecisionIn,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    artisan = _owned_artisan(user, db)
    if artisan.status != "ACTIVE":
        raise HTTPException(409, "Artisan profile is not active")
    if artisan.ngo_id == body.ngo_id:
        raise HTTPException(409, "This NGO already manages the Artisan profile")
    ngo = db.get(NGO, body.ngo_id)
    if ngo is None or ngo.status != "ACTIVE":
        raise HTTPException(404, "Active NGO not found")

    relationship = db.get(ArtisanNGORelationship, (artisan.id, ngo.id))
    if body.decision == "grant":
        if relationship is not None and relationship.status == "ACTIVE":
            return {"artisan_id": artisan.id, "ngo_id": ngo.id, "status": "ACTIVE"}
        granted_on = audit.now_iso()
        if relationship is None:
            relationship = ArtisanNGORelationship(
                artisan_id=artisan.id,
                ngo_id=ngo.id,
                status="ACTIVE",
                granted_on=granted_on,
            )
            db.add(relationship)
        else:
            relationship.status = "ACTIVE"
            relationship.granted_on = granted_on
            relationship.revoked_on = None
        action = "artisan_ngo_access_granted"
    else:
        if relationship is None or relationship.status != "ACTIVE":
            raise HTTPException(409, "There is no active NGO relationship to revoke")
        relationship.status = "REVOKED"
        relationship.revoked_on = audit.now_iso()
        action = "artisan_ngo_access_revoked"

    audit.append(
        db,
        user.username,
        "artisan",
        action,
        "artisan_ngo_relationship",
        f"{artisan.id}:{ngo.id}",
        {
            "artisan_id": artisan.id,
            "ngo_id": ngo.id,
            "decision": body.decision,
        },
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "NGO relationship changed; refresh and try again") from None
    return {"artisan_id": artisan.id, "ngo_id": ngo.id, "status": relationship.status}


@router.post("/consent")
def update_my_consent(
    body: ConsentDecisionIn,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    artisan = _owned_artisan(user, db)
    previous_status = artisan.consent_status

    if body.decision == "withdraw":
        if previous_status != "consented":
            raise HTTPException(409, "There is no active consent to withdraw")
        next_status = "withdrawn"
    elif body.decision == "decline":
        if previous_status == "consented":
            raise HTTPException(409, "Use withdraw to end active consent")
        next_status = "declined"
    else:
        next_status = "consented"

    if next_status == previous_status:
        return _consent_out(artisan)

    changed_at = audit.now_iso()
    artisan.consent_status = next_status
    artisan.consent_updated_at = changed_at
    media_rows = list(
        db.scalars(
            select(ProductMedia)
            .join(Product, ProductMedia.product_id == Product.id)
            .where(
                Product.artisan_id == artisan.id,
                ProductMedia.status == "ACTIVE",
            )
        )
    )
    for media in media_rows:
        media.consent_status = next_status
    latest = db.scalar(
        select(ConsentVersion)
        .where(
            ConsentVersion.target_type == "artisan",
            ConsentVersion.target_id == artisan.id,
        )
        .order_by(ConsentVersion.version.desc())
        .limit(1)
    )
    db.add(
        ConsentVersion(
            id=new_id("cv"),
            target_type="artisan",
            target_id=artisan.id,
            version=(latest.version + 1) if latest else 1,
            status=next_status,
            purpose="artisan_profile",
            visibility="public" if next_status == "consented" else "private",
            effective_from=changed_at,
            created_by=user.username,
            source="artisan_portal",
            revoked_at=changed_at if next_status == "withdrawn" else None,
        )
    )
    action = {
        "consented": "artisan_consent_accepted",
        "declined": "artisan_consent_declined",
        "withdrawn": "artisan_consent_withdrawn",
    }[next_status]
    audit.append(
        db,
        user.username,
        "artisan",
        action,
        "artisan",
        artisan.id,
        {
            "from": previous_status,
            "to": next_status,
            "media_records_updated": len(media_rows),
        },
    )
    db.commit()
    db.refresh(artisan)
    return _consent_out(artisan)


def _own_product_query(artisan_id: str, product_id: str | None = None):
    query = select(Product).where(Product.artisan_id == artisan_id)
    if product_id is not None:
        query = query.where(Product.id == product_id)
    return query


@router.get("/products")
def my_products(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    artisan = _owned_artisan(user, db)
    products = db.scalars(_own_product_query(artisan.id).order_by(Product.title))
    return [product_out(product, include_private_media=True) for product in products]


@router.post("/products", status_code=201)
def create_my_product(
    body: ProductDetailsIn,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    artisan = _owned_artisan(user, db)
    return create_product_record(
        artisan,
        artisan.craft_id,
        body,
        user.username,
        "artisan",
        db,
    )


@router.get("/products/{product_id}")
def my_product(
    product_id: str,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    artisan = _owned_artisan(user, db)
    product = db.scalar(_own_product_query(artisan.id, product_id))
    if product is None:
        raise HTTPException(404, "Product not found")
    return product_out(product, include_private_media=True)


@router.patch("/products/{product_id}")
def update_my_product(
    product_id: str,
    body: ProductPatchIn,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    artisan = _owned_artisan(user, db)
    product = db.scalar(_own_product_query(artisan.id, product_id))
    if product is None:
        raise HTTPException(404, "Product not found")
    if product.status == "REVOKED" or product.archived_at is not None:
        raise HTTPException(409, "Revoked or archived products cannot be edited")
    return update_product_record(
        product,
        body.model_dump(exclude_unset=True),
        user.username,
        "artisan",
        db,
    )


def _own_order_query(artisan_id: str, order_id: str | None = None):
    query = (
        select(Order, Product.title)
        .join(Product, Product.id == Order.product_id)
        .where(Product.artisan_id == artisan_id)
    )
    if order_id is not None:
        query = query.where(Order.id == order_id)
    return query


def _order_out(order: Order, product_title: str) -> dict:
    return {
        **order_out(order),
        "artisan_share": float(order.artisan_share),
        "product_title": product_title,
    }


@router.get("/orders")
def my_orders(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    artisan = _owned_artisan(user, db)
    rows = db.execute(_own_order_query(artisan.id).order_by(Order.created_at.desc()))
    return [_order_out(order, title) for order, title in rows]


@router.get("/orders/{order_id}")
def my_order(
    order_id: str,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    artisan = _owned_artisan(user, db)
    row = db.execute(_own_order_query(artisan.id, order_id)).first()
    if row is None:
        raise HTTPException(404, "Order not found")
    return _order_out(row[0], row[1])


def _own_payout_query(artisan_id: str, payout_id: str | None = None):
    query = select(PayoutLedger).where(PayoutLedger.artisan_id == artisan_id)
    if payout_id is not None:
        query = query.where(PayoutLedger.id == payout_id)
    return query


def _payout_out(payout: PayoutLedger) -> dict:
    return {
        "id": payout.id,
        "order_id": payout.order_id,
        "licence_id": payout.licence_id,
        "kind": payout.kind,
        "amount": float(payout.amount),
        "status": payout.status,
        "paid_on": payout.paid_on,
    }


@router.get("/payouts")
def my_payouts(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    artisan = _owned_artisan(user, db)
    payouts = db.scalars(_own_payout_query(artisan.id).order_by(PayoutLedger.id))
    return [_payout_out(payout) for payout in payouts]


@router.get("/payouts/{payout_id}")
def my_payout(
    payout_id: str,
    user: User = Depends(require_artisan),
    db: Session = Depends(get_db),
):
    artisan = _owned_artisan(user, db)
    payout = db.scalar(_own_payout_query(artisan.id, payout_id))
    if payout is None:
        raise HTTPException(404, "Payout not found")
    return _payout_out(payout)
