from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import require_artisan
from ..models import Artisan, ArtisanNGORelationship, NGO, Order, PayoutLedger, Product, User
from ..product_creation import ProductDetailsIn, create_product_record
from ..serializers import artisan_out, order_out, product_out

router = APIRouter(prefix="/api/artisan", tags=["artisan"])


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
    for field, value in changes.items():
        setattr(artisan, field, value.strip() if isinstance(value, str) else value)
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

    artisan.consent_status = next_status
    artisan.consent_updated_at = audit.now_iso()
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
        {"from": previous_status, "to": next_status},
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
    return [product_out(product) for product in products]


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
    return product_out(product)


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
