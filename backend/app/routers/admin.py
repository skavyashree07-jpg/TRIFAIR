from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal
from json import JSONDecodeError

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError, field_validator
from sqlalchemy import func, inspect, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from .. import audit
from ..config import get_settings
from ..db import get_db
from ..deps import new_id, require_admin
from ..models import (
    NGO,
    AIApproval,
    AIInteraction,
    Artisan,
    ArtisanNGORelationship,
    AuditLog,
    ConsentVersion,
    Craft,
    Order,
    PaymentEvent,
    PayoutLedger,
    Product,
    ProductMedia,
    Report,
    ScanLog,
    User,
)
from ..security import hash_password
from .. import qr
from ..product_creation import (
    ProductDetailsIn,
    ProductPatchIn,
    create_product_record,
    update_product_record,
)
from ..removal_targets import (
    LAKSHMI_ARTISAN_IDS,
    LAKSHMI_CONFIRMATION_PHRASE,
    LAKSHMI_PRODUCT_ID,
)
from ..relationships import ngo_can_manage_artisan
from ..serializers import product_out
from .passport import record_provenance_version

router = APIRouter(prefix="/api/admin", tags=["admin"])

CHECKLIST = ("craft_claim", "evidence", "price", "consent")

ARCHIVE_TARGET_LABEL = "lakshmi-artisan-removal"


def _archival_preview(db: Session) -> dict:
    artisan_ids = list(LAKSHMI_ARTISAN_IDS)
    artisans = list(
        db.scalars(select(Artisan).where(Artisan.id.in_(artisan_ids)).order_by(Artisan.id))
    )
    accounts = list(
        db.scalars(
            select(User)
            .where(User.artisan_id.in_(artisan_ids))
            .order_by(User.id)
        )
    )
    products = list(
        db.scalars(
            select(Product)
            .where(
                or_(
                    Product.id == LAKSHMI_PRODUCT_ID,
                    Product.artisan_id.in_(artisan_ids),
                )
            )
            .order_by(Product.id)
        )
    )
    product_ids = [product.id for product in products]
    orders = list(
        db.scalars(
            select(Order)
            .where(Order.product_id.in_(product_ids))
            .order_by(Order.id)
        )
    ) if product_ids else []
    order_ids = [order.id for order in orders]
    payouts = list(
        db.scalars(
            select(PayoutLedger)
            .where(
                or_(
                    PayoutLedger.artisan_id.in_(artisan_ids),
                    PayoutLedger.order_id.in_(order_ids),
                )
            )
            .order_by(PayoutLedger.id)
        )
    )
    payment_events = list(
        db.scalars(
            select(PaymentEvent)
            .where(PaymentEvent.order_id.in_(order_ids))
            .order_by(PaymentEvent.processed_at, PaymentEvent.idempotency_key)
        )
    ) if order_ids else []
    relationships = list(
        db.scalars(
            select(ArtisanNGORelationship)
            .where(ArtisanNGORelationship.artisan_id.in_(artisan_ids))
            .order_by(ArtisanNGORelationship.artisan_id, ArtisanNGORelationship.ngo_id)
        )
    )
    scan_rows = list(
        db.scalars(
            select(ScanLog)
            .where(ScanLog.product_id.in_(product_ids))
            .order_by(ScanLog.id)
        )
    ) if product_ids else []

    audit_ok, first_bad_audit_id = audit.verify_db_chain(db)
    audit_head = db.execute(
        select(AuditLog.id, AuditLog.hash).order_by(AuditLog.id.desc()).limit(1)
    ).first()
    profiles_out = [
        {
            "id": artisan.id,
            "display_name": artisan.display_name,
            "ngo_id": artisan.ngo_id,
            "craft_id": artisan.craft_id,
            "status": artisan.status,
            "archived_at": artisan.archived_at,
            "consent_status": artisan.consent_status,
            "consent_updated_at": artisan.consent_updated_at,
            "linked_accounts": [
                {
                    "id": user.id,
                    "username": user.username,
                    "role": user.role,
                    "account_status": user.account_status,
                    "disabled_at": user.disabled_at,
                }
                for user in accounts
                if user.artisan_id == artisan.id
            ],
        }
        for artisan in artisans
    ]
    accounts_out = [
        {
            "id": user.id,
            "username": user.username,
            "role": user.role,
            "artisan_id": user.artisan_id,
            "account_status": user.account_status,
            "disabled_at": user.disabled_at,
        }
        for user in accounts
    ]
    products_out = [
        {
            "id": product.id,
            "title": product.title,
            "artisan_id": product.artisan_id,
            "status": product.status,
            "owner_ngo_id": product.owner_ngo_id,
            "archived_at": product.archived_at,
            "qr_active": qr.has_valid_signature(
                product.qr_token, get_settings().qr_secret
            ),
        }
        for product in products
    ]
    orders_out = [
        {
            "id": order.id,
            "product_id": order.product_id,
            "status": order.status,
            "payment_status": order.payment_status,
            "total": float(order.total),
            "artisan_share": float(order.artisan_share),
        }
        for order in orders
    ]
    payouts_out = [
        {
            "id": payout.id,
            "artisan_id": payout.artisan_id,
            "order_id": payout.order_id,
            "kind": payout.kind,
            "amount": float(payout.amount),
            "status": payout.status,
            "paid_on": payout.paid_on,
        }
        for payout in payouts
    ]
    payments_out = [
        {
            "order_id": payment.order_id,
            "status": payment.status,
            "processed_at": payment.processed_at,
        }
        for payment in payment_events
    ]
    relationships_out = [
        {
            "artisan_id": relationship.artisan_id,
            "ngo_id": relationship.ngo_id,
            "status": relationship.status,
            "granted_on": relationship.granted_on,
            "revoked_on": relationship.revoked_on,
        }
        for relationship in relationships
    ]

    blockers: list[str] = []
    if len(artisans) != len(LAKSHMI_ARTISAN_IDS):
        blockers.append("One or more exact Artisan profile IDs are missing.")
    if not any(product.id == LAKSHMI_PRODUCT_ID for product in products):
        blockers.append("The exact Mysore Silk product ID is missing.")
    elif next(
        product for product in products if product.id == LAKSHMI_PRODUCT_ID
    ).artisan_id not in artisan_ids:
        blockers.append("The Mysore Silk product no longer belongs to either exact target profile.")
    if any(artisan.archived_at is not None for artisan in artisans) or any(
        product.id == LAKSHMI_PRODUCT_ID and product.archived_at is not None
        for product in products
    ):
        blockers.append("At least one exact target has already been archived.")
    if not audit_ok:
        blockers.append(
            f"Audit chain integrity check failed at row {first_bad_audit_id}."
        )
    if "disputes" in set(inspect(db.get_bind()).get_table_names()):
        blockers.append(
            "A disputes table exists but has no supported preview mapping; archival is blocked."
        )

    related = {
        "orders": orders_out,
        "payouts": payouts_out,
        "payment_events": payments_out,
        "scan_logs": [
            {
                "product_id": product_id,
                "count": sum(row.product_id == product_id for row in scan_rows),
            }
            for product_id in product_ids
        ],
        "ngo_relationships": relationships_out,
        "disputes": {
            "tracked": False,
            "note": "The current schema has no disputes table; external disputes are not represented.",
        },
        "hard_deletion": "Never performed; all financial and audit records are retained.",
    }
    fingerprint_source = {
        "profiles": profiles_out,
        "accounts": accounts_out,
        "products": [
            {
                **row,
                "qr_token_hash": qr.token_hash(
                    next(product.qr_token for product in products if product.id == row["id"])
                ),
            }
            for row in products_out
        ],
        "orders": orders_out,
        "payouts": payouts_out,
        "payments": payments_out,
        "relationships": relationships_out,
        "scan_log_ids": [row.id for row in scan_rows],
        "audit_ok": audit_ok,
        "audit_head": (audit_head.id, audit_head.hash) if audit_head else None,
        "blockers": blockers,
    }
    fingerprint = hashlib.sha256(
        json.dumps(fingerprint_source, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()

    return {
        "artisan_ids": artisan_ids,
        "product_id": LAKSHMI_PRODUCT_ID,
        "profiles": profiles_out,
        "accounts": accounts_out,
        "products": products_out,
        "related_records": related,
        "audit_chain": {"ok": audit_ok, "first_bad_id": first_bad_audit_id},
        "audit_head_id": audit_head.id if audit_head else None,
        "blockers": blockers,
        "can_archive": not blockers,
        "confirmation_phrase": LAKSHMI_CONFIRMATION_PHRASE,
        "preview_fingerprint": fingerprint,
    }


@router.get("/artisan-removal/preview")
def preview_lakshmi_artisan_removal(
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return _archival_preview(db)


class ArtisanRemovalArchiveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    artisan_ids: list[str] = Field(min_length=2, max_length=2)
    account_ids: list[str] = Field(max_length=100)
    product_ids: list[str] = Field(min_length=1, max_length=1000)
    preview_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmation_phrase: Literal[
        "ARCHIVE art_3ae823db68 art_64150b92e6 prod_1b25712299"
    ]
    reason: str = Field(min_length=20, max_length=1000)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 20:
            raise ValueError("reason must contain at least 20 non-whitespace characters")
        return value


@router.post("/artisan-removal/archive")
def archive_lakshmi_artisan_records(
    body: ArtisanRemovalArchiveIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    preview = _archival_preview(db)
    if not preview["can_archive"]:
        raise HTTPException(409, "; ".join(preview["blockers"]))
    if sorted(body.artisan_ids) != sorted(preview["artisan_ids"]):
        raise HTTPException(422, "Confirmation must include both exact Artisan profile IDs.")
    if sorted(body.account_ids) != sorted(
        account["id"] for account in preview["accounts"]
    ):
        raise HTTPException(422, "Confirmed account IDs do not match verified profile links.")
    if sorted(body.product_ids) != sorted(
        product["id"] for product in preview["products"]
    ):
        raise HTTPException(422, "Confirmed product IDs do not match the reviewed preview.")
    if body.preview_fingerprint != preview["preview_fingerprint"]:
        raise HTTPException(409, "Records changed since preview; refresh and review again.")
    if body.confirmation_phrase != LAKSHMI_CONFIRMATION_PHRASE:
        raise HTTPException(422, "Type the exact confirmation phrase shown in the preview.")

    audit_ok, first_bad_id = audit.verify_db_chain(db)
    if not audit_ok:
        raise HTTPException(
            409, f"Audit chain integrity check failed at row {first_bad_id}."
        )

    profiles = list(
        db.scalars(
            select(Artisan)
            .where(Artisan.id.in_(LAKSHMI_ARTISAN_IDS))
            .order_by(Artisan.id)
        )
    )
    accounts = list(
        db.scalars(
            select(User)
            .where(User.artisan_id.in_(LAKSHMI_ARTISAN_IDS))
            .order_by(User.id)
        )
    )
    products = list(
        db.scalars(
            select(Product)
            .where(
                or_(
                    Product.id == LAKSHMI_PRODUCT_ID,
                    Product.artisan_id.in_(LAKSHMI_ARTISAN_IDS),
                )
            )
            .order_by(Product.id)
        )
    )
    order_ids = [order["id"] for order in preview["related_records"]["orders"]]
    payouts = list(
        db.scalars(
            select(PayoutLedger)
            .where(
                or_(
                    PayoutLedger.artisan_id.in_(LAKSHMI_ARTISAN_IDS),
                    PayoutLedger.order_id.in_(order_ids),
                )
            )
            .order_by(PayoutLedger.id)
        )
    )
    now = audit.now_iso()
    account_ids_by_artisan = {
        artisan_id: [user.id for user in accounts if user.artisan_id == artisan_id]
        for artisan_id in LAKSHMI_ARTISAN_IDS
    }
    try:
        for user in accounts:
            previous_status = user.account_status
            user.account_status = "DISABLED"
            user.disabled_at = now
            audit.append(
                db,
                admin.username,
                "admin",
                "artisan_account_disabled_for_archival",
                "user",
                user.id,
                {
                    "previous_status": previous_status,
                    "artisan_id": user.artisan_id,
                    "reason": body.reason,
                    "operation": ARCHIVE_TARGET_LABEL,
                },
            )

        relationships_to_revoke = list(db.scalars(
            select(ArtisanNGORelationship)
            .where(
                ArtisanNGORelationship.artisan_id.in_(LAKSHMI_ARTISAN_IDS),
                ArtisanNGORelationship.status == "ACTIVE",
            )
            .order_by(ArtisanNGORelationship.artisan_id, ArtisanNGORelationship.ngo_id)
        ))
        for relationship in relationships_to_revoke:
            relationship.status = "REVOKED"
            relationship.revoked_on = now
            audit.append(
                db,
                admin.username,
                "admin",
                "artisan_ngo_access_revoked_for_archival",
                "artisan_ngo_relationship",
                f"{relationship.artisan_id}:{relationship.ngo_id}",
                {
                    "artisan_id": relationship.artisan_id,
                    "ngo_id": relationship.ngo_id,
                    "reason": body.reason,
                    "operation": ARCHIVE_TARGET_LABEL,
                },
            )

        for artisan in profiles:
            previous_status = artisan.status
            artisan.status = "ARCHIVED"
            artisan.archived_at = now
            audit.append(
                db,
                admin.username,
                "admin",
                "artisan_profile_archived",
                "artisan",
                artisan.id,
                {
                    "previous_status": previous_status,
                    "linked_account_ids": account_ids_by_artisan[artisan.id],
                    "consent_status_preserved": artisan.consent_status,
                    "consent_updated_at_preserved": artisan.consent_updated_at,
                    "reason": body.reason,
                    "operation": ARCHIVE_TARGET_LABEL,
                },
            )

        for product in products:
            previous_status = product.status
            old_qr_hash = qr.token_hash(product.qr_token)
            product.status = "REVOKED"
            product.archived_at = now
            product.qr_token = f"archived_{secrets.token_urlsafe(36)}"
            audit.append(
                db,
                admin.username,
                "admin",
                "artisan_product_archived",
                "product",
                product.id,
                {
                    "artisan_id": product.artisan_id,
                    "previous_status": previous_status,
                    "qr_token_invalidated": True,
                    "previous_qr_token_hash": old_qr_hash,
                    "preserved_order_ids": order_ids,
                    "preserved_payout_ids": [payout.id for payout in payouts],
                    "reason": body.reason,
                    "operation": ARCHIVE_TARGET_LABEL,
                },
            )

        audit.append(
            db,
            admin.username,
            "admin",
            "lakshmi_artisan_removal_archived",
            "artisan_removal",
            ARCHIVE_TARGET_LABEL,
            {
                "artisan_ids": list(LAKSHMI_ARTISAN_IDS),
                "account_ids": [user.id for user in accounts],
                "product_ids": [product.id for product in products],
                "preserved_order_ids": order_ids,
                "preserved_payout_ids": [payout.id for payout in payouts],
                "preserved_payment_event_count": len(
                    preview["related_records"]["payment_events"]
                ),
                "preserved_scan_log_count": sum(
                    item["count"] for item in preview["related_records"]["scan_logs"]
                ),
                "reason": body.reason,
            },
        )
        final_audit_ok, final_bad_id = audit.verify_db_chain(db)
        if not final_audit_ok:
            raise HTTPException(
                409, f"Audit chain integrity check failed at row {final_bad_id}."
            )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError:
        db.rollback()
        raise HTTPException(
            409, "Archival transaction failed; no changes were committed."
        ) from None

    return {
        "archived": True,
        "artisan_ids": list(LAKSHMI_ARTISAN_IDS),
        "account_ids": [user.id for user in accounts],
        "product_ids": [product.id for product in products],
        "preserved_order_ids": order_ids,
        "preserved_payout_ids": [payout.id for payout in payouts],
        "audit_chain": {"ok": True},
    }


@router.get("/queue")
def queue(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    pending_products = list(db.scalars(select(Product).where(Product.status == "PENDING")))
    products = list(db.scalars(select(Product).order_by(Product.id)))
    ngo_users = {
        user.ngo_id: {"username": user.username, "role": user.role}
        for user in db.scalars(select(User).where(User.ngo_id.is_not(None)))
    }
    return {
        "ngos": [{"id": n.id, "name": n.name, "region": n.region} for n in db.scalars(select(NGO).where(NGO.status == "PENDING"))],
        "products": [product_out(p, include_internal=True) for p in pending_products],
        "ngo_accounts": [
            {
                "id": n.id,
                "name": n.name,
                "region": n.region,
                "status": n.status,
                "login_account": ngo_users.get(n.id),
            }
            for n in db.scalars(select(NGO).order_by(NGO.name))
        ],
        "products_all": [product_out(p, include_internal=True) for p in products],
        "artisan_accounts": [
            {
                "id": user.id,
                "username": user.username,
                "status": user.account_status,
                "artisan_id": artisan.id if artisan else None,
                "display_name": artisan.display_name if artisan else None,
                "village": artisan.village if artisan else None,
                "craft_id": artisan.craft_id if artisan else None,
                "craft_name": craft_name,
                "profile_status": artisan.status if artisan else None,
                "consent_status": artisan.consent_status if artisan else None,
                "consent_updated_at": artisan.consent_updated_at if artisan else None,
                "ngo_id": artisan.ngo_id if artisan else None,
                "ngo_name": ngo_name,
                "profile_type": (
                    "ngo-managed" if artisan.ngo_id else "independent"
                ) if artisan else None,
            }
            for user, artisan, craft_name, ngo_name in db.execute(
                select(User, Artisan, Craft.name, NGO.name)
                .outerjoin(Artisan, User.artisan_id == Artisan.id)
                .outerjoin(Craft, Artisan.craft_id == Craft.id)
                .outerjoin(NGO, Artisan.ngo_id == NGO.id)
                .where(User.role == "artisan")
                .order_by(User.username)
            )
        ],
        "price_reviews": [
            {"product_id": p.id, "title": p.title, "listed_price": float(p.listed_price), "calculated_total": product_out(p)["price"]["total"]}
            for p in pending_products if p.price_review == "PENDING"
        ],
    }


@router.get("/products")
def products(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(Product).order_by(Product.id.desc()).limit(500))
    return [product_out(product, include_internal=True) for product in rows]


class AdminArtisanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str = Field(min_length=1, max_length=120)
    village: str = Field(min_length=1, max_length=120)
    craft_id: str = Field(min_length=1, max_length=40)
    story: str = Field(default="", max_length=4000)
    years_experience: int | None = Field(default=None, ge=0, le=100)
    ngo_id: str | None = Field(default=None, max_length=40)

    @field_validator("display_name", "village")
    @classmethod
    def require_identity_fields(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field cannot be blank")
        return value

    @field_validator("story")
    @classmethod
    def normalize_story(cls, value: str) -> str:
        return value.strip()


class AdminArtisanPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    village: str | None = Field(default=None, min_length=1, max_length=120)
    craft_id: str | None = Field(default=None, max_length=40)
    story: str | None = Field(default=None, max_length=4000)
    years_experience: int | None = Field(default=None, ge=0, le=100)

    @field_validator("display_name", "village", "craft_id", mode="before")
    @classmethod
    def normalize_required_fields(cls, value):
        if not isinstance(value, str) or not value.strip():
            raise ValueError("This field cannot be blank")
        return value.strip()

    @field_validator("story", mode="before")
    @classmethod
    def normalize_story(cls, value):
        if not isinstance(value, str):
            raise ValueError("Story must be text")
        return value.strip()


@router.post("/artisans", status_code=201)
def create_admin_artisan(
    body: AdminArtisanIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if db.get(Craft, body.craft_id) is None:
        raise HTTPException(422, "Unknown craft_id")
    if body.ngo_id is not None:
        ngo = db.get(NGO, body.ngo_id)
        if ngo is None or ngo.status != "ACTIVE":
            raise HTTPException(422, "An active NGO is required for an NGO-managed Artisan")
    artisan = Artisan(
        id=new_id("art"),
        ngo_id=body.ngo_id,
        display_name=body.display_name,
        village=body.village,
        craft_id=body.craft_id,
        story=body.story,
        years_experience=body.years_experience,
        consent_status="pending",
        story_consent_status="pending",
        photo_consent_status="pending",
        status="ACTIVE",
        sample=False,
    )
    db.add(artisan)
    audit.append(
        db,
        admin.username,
        "admin",
        "artisan_profile_created",
        "artisan",
        artisan.id,
        {
            "ngo_id": artisan.ngo_id,
            "craft_id": artisan.craft_id,
            "consent_status": "pending",
        },
    )
    db.commit()
    return {
        "id": artisan.id,
        "ngo_id": artisan.ngo_id,
        "display_name": artisan.display_name,
        "village": artisan.village,
        "craft_id": artisan.craft_id,
        "story": "",
        "years_experience": artisan.years_experience,
        "consent_status": artisan.consent_status,
        "story_consent_status": artisan.story_consent_status,
        "photo_consent_status": artisan.photo_consent_status,
        "status": artisan.status,
        "sample": artisan.sample,
        "has_account": False,
    }


@router.patch("/artisans/{artisan_id}")
def update_admin_artisan(
    artisan_id: str,
    body: AdminArtisanPatch,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    artisan = db.get(Artisan, artisan_id)
    if artisan is None:
        raise HTTPException(404, "Artisan profile not found")
    if artisan.archived_at is not None or artisan.status == "ARCHIVED":
        raise HTTPException(409, "Archived Artisan profiles cannot be edited")
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one editable Artisan field is required")
    if "craft_id" in changes and changes["craft_id"] != artisan.craft_id:
        if db.get(Craft, changes["craft_id"]) is None:
            raise HTTPException(422, "Unknown craft_id")
        if db.scalar(select(Product.id).where(Product.artisan_id == artisan.id).limit(1)):
            raise HTTPException(
                409,
                "Artisan craft cannot be changed while products are linked. Review product links individually first.",
            )
    changed_fields = [
        field for field, value in changes.items() if getattr(artisan, field) != value
    ]
    if not changed_fields:
        return {"id": artisan.id, "updated": False}
    for field in changed_fields:
        setattr(artisan, field, changes[field])
    if "story" in changed_fields:
        artisan.story_consent_status = "pending"
    audit.append(
        db,
        admin.username,
        "admin",
        "artisan_profile_updated",
        "artisan",
        artisan.id,
        {
            "updated_fields": changed_fields,
            "story_consent_reset": "story" in changed_fields,
        },
    )
    db.commit()
    return {"id": artisan.id, "updated": True}


class AdminNgoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=160)
    region: str = Field(min_length=1, max_length=120)

    @field_validator("name", "region")
    @classmethod
    def require_nonempty_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field cannot be blank")
        return value


class AdminNgoPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=160)
    region: str | None = Field(default=None, min_length=1, max_length=120)

    @field_validator("name", "region", mode="before")
    @classmethod
    def require_nonempty_text(cls, value):
        if not isinstance(value, str) or not value.strip():
            raise ValueError("This field cannot be blank")
        return value.strip()


class AdminNgoAccountIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=3, max_length=60, pattern=r"^[A-Za-z0-9._-]+$")
    temporary_password: SecretStr = Field(min_length=12, max_length=200)

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value):
        if not isinstance(value, str):
            raise ValueError("Username must be text")
        username = value.strip().lower()
        if not username:
            raise ValueError("Username cannot be blank")
        return username


@router.post(
    "/ngos/{ngo_id}/account",
    status_code=201,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {
                    "schema": AdminNgoAccountIn.model_json_schema(),
                }
            },
        }
    },
)
async def create_ngo_login_account(
    ngo_id: str,
    request: Request,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    try:
        body = AdminNgoAccountIn.model_validate(await request.json())
    except (JSONDecodeError, UnicodeDecodeError, ValidationError):
        raise HTTPException(422, "Invalid NGO login account details.") from None

    ngo = db.get(NGO, ngo_id)
    if ngo is None:
        raise HTTPException(404, "NGO profile not found")
    if ngo.status != "ACTIVE":
        raise HTTPException(409, "Only an active NGO profile can receive a login account.")
    if db.scalar(select(User.id).where(User.ngo_id == ngo.id)):
        raise HTTPException(409, "This NGO profile already has a linked login account.")
    if db.scalar(select(User.id).where(func.lower(func.trim(User.username)) == body.username)):
        raise HTTPException(409, "Username is already in use.")

    user = User(
        id=new_id("user"),
        username=body.username,
        password_hash=hash_password(body.temporary_password.get_secret_value()),
        role="ngo",
        ngo_id=ngo.id,
        artisan_id=None,
        must_change_password=True,
        account_status="ACTIVE",
    )
    db.add(user)
    audit.append(
        db,
        admin.username,
        admin.role,
        "ngo_login_account_created",
        "user",
        user.id,
        {"ngo_id": ngo.id, "username": user.username},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Username or NGO profile is already linked.") from None

    return {
        "id": user.id,
        "username": user.username,
        "role": user.role,
        "ngo_id": user.ngo_id,
        "must_change_password": user.must_change_password,
    }


@router.post("/ngos", status_code=201)
def create_admin_ngo(
    body: AdminNgoIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    ngo = NGO(
        id=new_id("ngo"),
        name=body.name,
        region=body.region,
        consent_status="pending",
        status="PENDING",
        sample=False,
    )
    db.add(ngo)
    audit.append(
        db,
        admin.username,
        "admin",
        "ngo_created",
        "ngo",
        ngo.id,
        {"status": "PENDING", "consent_status": "pending"},
    )
    db.commit()
    return {
        "id": ngo.id,
        "name": ngo.name,
        "region": ngo.region,
        "consent_status": ngo.consent_status,
        "status": ngo.status,
    }


@router.patch("/ngos/{ngo_id}")
def update_admin_ngo(
    ngo_id: str,
    body: AdminNgoPatch,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    ngo = db.get(NGO, ngo_id)
    if ngo is None:
        raise HTTPException(404, "NGO not found")
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one editable NGO field is required")
    changed_fields = [
        field for field, value in changes.items() if getattr(ngo, field) != value
    ]
    if not changed_fields:
        return {"id": ngo.id, "updated": False}
    for field in changed_fields:
        setattr(ngo, field, changes[field])
    audit.append(
        db,
        admin.username,
        "admin",
        "ngo_updated",
        "ngo",
        ngo.id,
        {"updated_fields": changed_fields},
    )
    db.commit()
    return {"id": ngo.id, "updated": True}


class AdminProductIn(ProductDetailsIn):
    artisan_id: str = Field(min_length=1, max_length=40)
    craft_id: str = Field(min_length=1, max_length=40)
    owner_ngo_id: str | None = Field(default=None, max_length=40)


@router.post("/products", status_code=201)
def create_admin_product(
    body: AdminProductIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    artisan = db.get(Artisan, body.artisan_id)
    if artisan is None or artisan.status != "ACTIVE" or artisan.archived_at is not None:
        raise HTTPException(404, "Active Artisan profile not found")
    if body.craft_id != artisan.craft_id:
        raise HTTPException(422, "Product craft must match the Artisan profile")
    owner_ngo_id = body.owner_ngo_id or artisan.ngo_id
    if owner_ngo_id is None:
        raise HTTPException(422, "Select an active NGO authorized to manage this Artisan")
    ngo = db.get(NGO, owner_ngo_id)
    if ngo is None or ngo.status != "ACTIVE":
        raise HTTPException(422, "Active NGO not found")
    if not ngo_can_manage_artisan(db, ngo.id, artisan):
        raise HTTPException(403, "The selected NGO is not authorized to manage this Artisan")
    return create_product_record(
        artisan,
        body.craft_id,
        body,
        admin.username,
        "admin",
        db,
        owner_ngo_id=owner_ngo_id,
    )


@router.patch("/products/{product_id}")
def update_admin_product(
    product_id: str,
    body: ProductPatchIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    product = db.get(Product, product_id)
    if product is None:
        raise HTTPException(404, "Product not found")
    if product.status == "REVOKED" or product.archived_at is not None:
        raise HTTPException(409, "Revoked or archived products cannot be edited")
    return update_product_record(
        product,
        body.model_dump(exclude_unset=True),
        admin.username,
        "admin",
        db,
    )


@router.get("/artisans")
def artisans_for_account_setup(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    records = []
    for artisan in db.scalars(select(Artisan).order_by(Artisan.display_name)):
        records.append({
            "id": artisan.id,
            "display_name": artisan.display_name,
            "village": artisan.village,
            "ngo_id": artisan.ngo_id,
            "craft_id": artisan.craft_id,
            "story": artisan.story if artisan.story_consent_status == "consented" else "",
            "years_experience": artisan.years_experience,
            "status": artisan.status,
            "archived_at": artisan.archived_at,
            "consent_status": artisan.consent_status,
            "story_consent_status": artisan.story_consent_status,
            "photo_consent_status": artisan.photo_consent_status,
            "authorized_ngo_ids": list(
                db.scalars(
                    select(ArtisanNGORelationship.ngo_id).where(
                        ArtisanNGORelationship.artisan_id == artisan.id,
                        ArtisanNGORelationship.status == "ACTIVE",
                    )
                )
            ),
            "has_account": db.scalar(
                select(User.id).where(User.artisan_id == artisan.id)
            ) is not None,
        })
    return records


class ArtisanAccountIn(BaseModel):
    username: str = Field(min_length=3, max_length=60, pattern=r"^[A-Za-z0-9._-]+$")
    password: str = Field(min_length=12, max_length=200)


@router.post("/artisans/{artisan_id}/account", status_code=201)
def create_artisan_account(
    artisan_id: str,
    body: ArtisanAccountIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    artisan = db.get(Artisan, artisan_id)
    if not artisan:
        raise HTTPException(404, "Artisan not found")
    if artisan.status != "ACTIVE" or artisan.consent_status != "consented":
        raise HTTPException(422, "Artisan must be active and consented before account setup")
    if db.scalar(select(User.id).where(User.username == body.username)):
        raise HTTPException(409, "Username is already in use")
    if db.scalar(select(User.id).where(User.artisan_id == artisan.id)):
        raise HTTPException(409, "Artisan already has an account")
    user = User(
        id=new_id("usr"),
        username=body.username,
        password_hash=hash_password(body.password),
        role="artisan",
        artisan_id=artisan.id,
        ngo_id=None,
    )
    db.add(user)
    audit.append(db, admin.username, "admin", "artisan_account_created", "artisan", artisan.id, {"username": user.username})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Username or artisan account is already in use") from None
    return {"id": user.id, "username": user.username, "role": user.role}


class ArtisanAccountLinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    artisan_id: str = Field(min_length=1, max_length=40)
    expected_artisan_id: str | None
    artisan_confirmed: Literal[True]
    reason: str = Field(min_length=10, max_length=1000)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 10:
            raise ValueError("reason must contain at least 10 non-whitespace characters")
        return value


@router.post("/artisan-accounts/{account_id}/link")
def link_artisan_account(
    account_id: str,
    body: ArtisanAccountLinkIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = db.get(User, account_id)
    if user is None or user.role != "artisan":
        raise HTTPException(404, "Artisan account not found")
    if user.account_status not in ("PENDING", "ACTIVE"):
        raise HTTPException(409, f"Artisan account is {user.account_status} and cannot be linked")
    if user.artisan_id != body.expected_artisan_id:
        raise HTTPException(409, "Artisan account link changed; refresh and review before retrying")
    if user.artisan_id == body.artisan_id:
        raise HTTPException(409, "Artisan account is already linked to this profile")

    artisan = db.get(Artisan, body.artisan_id)
    if artisan is None or artisan.status != "ACTIVE" or artisan.archived_at is not None:
        raise HTTPException(404, "Active artisan profile not found")
    existing_owner = db.scalar(
        select(User.id).where(User.artisan_id == artisan.id, User.id != user.id)
    )
    if existing_owner is not None:
        raise HTTPException(409, "Artisan profile is already linked to another account")

    previous_artisan_id = user.artisan_id
    user.artisan_id = artisan.id
    audit.append(
        db,
        admin.username,
        "admin",
        "artisan_account_relinked",
        "user",
        user.id,
        {
            "from_artisan_id": previous_artisan_id,
            "to_artisan_id": artisan.id,
            "artisan_confirmed": True,
            "reason": body.reason,
        },
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Artisan profile is already linked to another account") from None
    return {"id": user.id, "artisan_id": artisan.id, "status": user.account_status}


class ProductArtisanLinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_artisan_id: str = Field(min_length=1, max_length=40)
    artisan_id: str = Field(min_length=1, max_length=40)
    original_submission_verified: Literal[True]
    artisan_identity_verified: Literal[True]
    reason: str = Field(min_length=20, max_length=1000)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 20:
            raise ValueError("reason must contain at least 20 non-whitespace characters")
        return value


@router.post("/products/{product_id}/artisan-link")
def reconcile_product_artisan(
    product_id: str,
    body: ProductArtisanLinkIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    product = db.get(Product, product_id)
    if product is None:
        raise HTTPException(404, "Product not found")
    if product.status != "PENDING":
        raise HTTPException(409, "Only pending products can have their Artisan link corrected")
    if product.artisan_id != body.expected_artisan_id:
        raise HTTPException(409, "Product Artisan link changed; refresh and review before retrying")
    if product.artisan_id == body.artisan_id:
        raise HTTPException(409, "Product already references this Artisan profile")
    if db.scalar(select(Order.id).where(Order.product_id == product.id).limit(1)) is not None:
        raise HTTPException(409, "Products with orders cannot have their Artisan link corrected")

    current_artisan = db.get(Artisan, product.artisan_id)
    target_artisan = db.get(Artisan, body.artisan_id)
    if current_artisan is None or target_artisan is None or target_artisan.status != "ACTIVE":
        raise HTTPException(404, "Active Artisan profile not found")

    owner_ngo_id = product.owner_ngo_id or current_artisan.ngo_id
    owner_ngo = db.get(NGO, owner_ngo_id) if owner_ngo_id else None
    if owner_ngo is None or owner_ngo.status != "ACTIVE":
        raise HTTPException(409, "Product has no verifiable NGO owner")
    if product.owner_ngo_id is not None and current_artisan.ngo_id != owner_ngo.id:
        if not ngo_can_manage_artisan(db, owner_ngo.id, current_artisan):
            raise HTTPException(409, "Current Artisan profile is no longer authorized for this NGO")
    if not ngo_can_manage_artisan(db, owner_ngo.id, target_artisan):
        raise HTTPException(409, "Target Artisan has not granted this NGO product-management access")

    creation_record = db.scalar(
        select(AuditLog)
        .where(
            AuditLog.action == "product_created",
            AuditLog.target_type == "product",
            AuditLog.target_id == product.id,
            AuditLog.actor_role == "ngo",
        )
        .order_by(AuditLog.id)
        .limit(1)
    )
    if creation_record is None:
        raise HTTPException(409, "Original NGO product submission cannot be verified")
    try:
        creation_detail = json.loads(creation_record.detail or "{}")
    except json.JSONDecodeError:
        raise HTTPException(409, "Original NGO product submission audit is invalid") from None
    if creation_detail.get("artisan_id") != product.artisan_id:
        raise HTTPException(409, "Original product Artisan does not match its creation audit")
    creator = db.scalar(
        select(User).where(
            User.username == creation_record.actor,
            User.role == "ngo",
            User.ngo_id == owner_ngo.id,
        )
    )
    if creator is None:
        raise HTTPException(409, "Original NGO product submission cannot be verified")
    if not body.original_submission_verified or not body.artisan_identity_verified:
        raise HTTPException(422, "Both NGO submission and Artisan identity must be verified")

    previous_artisan_id = product.artisan_id
    product.artisan_id = target_artisan.id
    product.craft_id = target_artisan.craft_id
    product.owner_ngo_id = owner_ngo.id
    audit.append(
        db,
        admin.username,
        "admin",
        "product_artisan_reconciled",
        "product",
        product.id,
        {
            "from_artisan_id": previous_artisan_id,
            "to_artisan_id": target_artisan.id,
            "owner_ngo_id": owner_ngo.id,
            "original_submission_verified": True,
            "artisan_identity_verified": True,
            "reason": body.reason,
        },
    )
    db.commit()
    db.refresh(product)
    return product_out(product, include_internal=True)


def _status_counts(db: Session, model, status_column, where_clause=None) -> dict[str, int]:
    query = select(status_column, func.count()).select_from(model).group_by(status_column)
    if where_clause is not None:
        query = query.where(where_clause)
    return {str(status): count for status, count in db.execute(query)}


@router.get("/overview")
def overview(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    artisan_status = _status_counts(db, Artisan, Artisan.status)
    ngo_status = _status_counts(db, NGO, NGO.status)
    product_status = _status_counts(db, Product, Product.status)
    account_status = _status_counts(db, User, User.account_status, User.role == "artisan")

    def totals(counts: dict[str, int]) -> dict[str, int]:
        return {"total": sum(counts.values()), **{key.lower(): value for key, value in counts.items()}}

    return {
        "artisans": totals(artisan_status),
        "ngos": totals(ngo_status),
        "products": totals(product_status),
        "artisan_accounts": totals(account_status),
    }
class ApproveIn(BaseModel):
    type: str  # ngo | product | artisan_account
    reason: str | None = Field(default=None, max_length=1000)
    checklist: dict[str, bool] | None = None


@router.post("/approve/{target_id}")
def approve(target_id: str, body: ApproveIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    today = audit.now_iso()[:10]
    if body.type == "artisan_account":
        user = db.get(User, target_id)
        if user is None or user.role != "artisan":
            raise HTTPException(404, "Artisan account request not found")
        if user.account_status != "PENDING":
            raise HTTPException(409, f"Artisan account is {user.account_status}, not PENDING")
        artisan = db.get(Artisan, user.artisan_id) if user.artisan_id else None
        if artisan is None:
            raise HTTPException(409, "Artisan account has no linked profile")
        if artisan.status not in ("ACTIVE", "PENDING"):
            raise HTTPException(409, "Linked artisan profile is not active")
        if artisan.status == "PENDING":
            artisan.status = "ACTIVE"
        user.account_status = "ACTIVE"
        audit.append(
            db, admin.username, "admin", "artisan_account_approved", "user", user.id,
            {"artisan_id": artisan.id, "profile_type": "ngo-managed" if artisan.ngo_id else "independent"},
        )
        db.commit()
        return {"id": user.id, "status": user.account_status}

    if body.type == "ngo":
        ngo = db.get(NGO, target_id)
        if not ngo:
            raise HTTPException(404, "NGO not found")
        if ngo.status != "PENDING":
            raise HTTPException(409, f"NGO is {ngo.status}, not PENDING")
        ngo.status, ngo.verified_on = "ACTIVE", today
        audit.append(db, admin.username, "admin", "ngo_approved", "ngo", ngo.id)
        db.commit()
        return {"id": ngo.id, "status": ngo.status}

    if body.type == "product":
        p = db.get(Product, target_id)
        if not p:
            raise HTTPException(404, "Product not found")
        if p.status != "PENDING":
            raise HTTPException(409, f"Product is {p.status}, not PENDING")
        if not body.checklist or not all(body.checklist.get(k) is True for k in CHECKLIST):
            raise HTTPException(422, f"All checklist items must be true: {', '.join(CHECKLIST)}")
        artisan = db.get(Artisan, p.artisan_id)
        if artisan is None:
            raise HTTPException(422, "Product artisan profile is unavailable")
        owner_ngo_id = p.owner_ngo_id or artisan.ngo_id
        ngo = db.get(NGO, owner_ngo_id) if owner_ngo_id else None
        craft = db.get(Craft, p.craft_id)
        if artisan.consent_status != "consented" or artisan.status != "ACTIVE":
            raise HTTPException(422, "Artisan consent is not recorded as consented")
        if ngo is not None and not ngo_can_manage_artisan(db, ngo.id, artisan):
            raise HTTPException(422, "Artisan has not granted this NGO product-management access")
        if ngo is None or ngo.status != "ACTIVE" or ngo.consent_status != "consented":
            raise HTTPException(422, "The NGO is not active and consented")
        if craft is None or craft.consent_status != "consented":
            raise HTTPException(422, "Craft consent is not recorded as consented")
        unconsented_media = db.scalar(
            select(ProductMedia.id)
            .where(
                ProductMedia.product_id == p.id,
                ProductMedia.status == "ACTIVE",
                ProductMedia.consent_status != "consented",
            )
            .limit(1)
        )
        if unconsented_media is not None:
            raise HTTPException(422, "Product media consent is not recorded as consented")
        detail = {"checklist": body.checklist}
        if p.price_review == "PENDING":
            if not body.reason or len(body.reason.strip()) < 10:
                raise HTTPException(422, "A recorded reason (at least 10 characters) is required for a below-minimum price")
            p.price_review, p.price_reason = "APPROVED", body.reason.strip()
            detail["price_override_reason"] = p.price_reason
            audit.append(db, admin.username, "admin", "price_override_approved", "product", p.id,
                         {"listed_price": str(p.listed_price), "reason": p.price_reason})
        p.status, p.verified_by, p.verified_on = "VERIFIED", admin.username, today
        if "NGO-verified" not in p.labels:
            p.labels = [*p.labels, "NGO-verified"]
        record_provenance_version(db, p, admin.username, "admin_product_approval", "VERIFIED")
        audit.append(db, admin.username, "admin", "product_approved", "product", p.id, detail)
        db.commit()
        return {"id": p.id, "status": p.status}
    raise HTTPException(422, "type must be ngo, product or artisan_account")


class RevokeIn(BaseModel):
    type: str  # product | artisan | ngo | artisan_account
    reason: str = Field(min_length=1, max_length=1000)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 5:
            raise ValueError("reason must contain at least 5 non-whitespace characters")
        return value


@router.post("/revoke/{target_id}")
def revoke(target_id: str, body: RevokeIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Takes effect on /api/verify immediately because verify reads live state."""
    if body.type == "artisan_account":
        user = db.get(User, target_id)
        if user is None or user.role != "artisan":
            raise HTTPException(404, "Artisan account request not found")
        if user.account_status != "PENDING":
            raise HTTPException(409, f"Artisan account is {user.account_status}, not PENDING")
        artisan = db.get(Artisan, user.artisan_id) if user.artisan_id else None
        linked_artisan_id = artisan.id if artisan else None
        if artisan and artisan.ngo_id is None and artisan.status == "PENDING":
            artisan.status = "SUSPENDED"
        user.artisan_id = None
        user.account_status = "REJECTED"
        audit.append(
            db, admin.username, "admin", "artisan_account_rejected", "user", user.id,
            {"artisan_id": linked_artisan_id, "reason": body.reason},
        )
        db.commit()
        return {"id": target_id, "type": body.type, "status": user.account_status}

    if body.type == "product":
        obj, field, new = db.get(Product, target_id), "status", "REVOKED"
    elif body.type == "artisan":
        obj, field, new = db.get(Artisan, target_id), "status", "SUSPENDED"
    elif body.type == "ngo":
        obj, field, new = db.get(NGO, target_id), "status", "REVOKED"
    else:
        raise HTTPException(422, "type must be product, artisan or ngo")
    if obj is None:
        raise HTTPException(404, f"{body.type} not found")
    if getattr(obj, field) == new:
        raise HTTPException(409, f"Already {new}")
    old = getattr(obj, field)
    setattr(obj, field, new)
    if body.type == "product":
        record_provenance_version(db, obj, admin.username, "admin_revoke", "REVOKED")
    elif body.type == "artisan":
        for product in db.scalars(select(Product).where(Product.artisan_id == target_id)):
            record_provenance_version(db, product, admin.username, "artisan_revocation", "REVOKED")
    elif body.type == "ngo":
        for artisan in db.scalars(select(Artisan).where(Artisan.ngo_id == target_id)):
            for product in db.scalars(select(Product).where(Product.artisan_id == artisan.id)):
                record_provenance_version(db, product, admin.username, "ngo_revocation", "REVOKED")
    if body.type in ("artisan", "ngo"):
        latest = db.scalar(
            select(ConsentVersion).where(
                ConsentVersion.target_type == body.type,
                ConsentVersion.target_id == target_id,
            ).order_by(ConsentVersion.version.desc()).limit(1)
        )
        db.add(ConsentVersion(
            id=new_id("cv"),
            target_type=body.type,
            target_id=target_id,
            version=(latest.version + 1) if latest else 1,
            status="withdrawn",
            purpose=f"{body.type}_operations",
            visibility="private",
            effective_from=audit.now_iso(),
            created_by=admin.username,
            source="admin_revocation",
            revoked_at=audit.now_iso(),
        ))
    audit.append(db, admin.username, "admin", f"{body.type}_revoked", body.type, target_id, {"from": old, "to": new, "reason": body.reason})
    decision = "rejected" if old == "PENDING" and body.type in ("product", "ngo") else "revoked"
    audit.append(
        db,
        admin.username,
        "admin",
        f"{body.type}_{decision}",
        body.type,
        target_id,
        {"from": old, "to": new, "reason": body.reason},
    )
    db.commit()
    return {"id": target_id, "type": body.type, "status": new}


@router.get("/audit")
def audit_log(limit: int = Query(100, ge=1, le=1000), offset: int = Query(0, ge=0), _: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(limit).offset(offset))
    return [audit.row_to_dict(r) for r in rows]


@router.get("/audit/verify")
def audit_verify(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    ok, bad_id = audit.verify_db_chain(db)
    return {"ok": ok, "first_bad_id": bad_id}


@router.get("/scan-alerts")
def scan_alerts(hours: int = Query(1, ge=1, le=168), _: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Tokens scanned unusually often (possible copied code)."""
    since = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="seconds")
    threshold = get_settings().scan_alert_threshold * hours
    q = (select(ScanLog.product_id, func.count().label("n")).where(ScanLog.scanned_at >= since, ScanLog.product_id.is_not(None))
         .group_by(ScanLog.product_id).having(func.count() >= threshold).order_by(func.count().desc()))
    return [{"product_id": pid, "scans": n, "window_hours": hours, "threshold": threshold} for pid, n in db.execute(q)]


@router.get("/reports")
def reports(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(Report).order_by(Report.created_at.desc()).limit(500))
    return [
        {
            "id": report.id,
            "product_id": report.product_id,
            "category": report.category,
            "description": report.description,
            "status": report.status,
            "created_at": report.created_at,
        }
        for report in rows
    ]


class ReportDecisionIn(BaseModel):
    status: str


@router.patch("/reports/{report_id}")
def decide_report(
    report_id: str,
    body: ReportDecisionIn,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if body.status not in ("REVIEWED", "CONFIRMED_FAKE", "DISMISSED"):
        raise HTTPException(422, "status must be REVIEWED, CONFIRMED_FAKE or DISMISSED")
    report = db.get(Report, report_id)
    if not report:
        raise HTTPException(404, "Report not found")
    if report.status in ("CONFIRMED_FAKE", "DISMISSED"):
        raise HTTPException(409, f"Report is already {report.status}")
    old_status = report.status
    report.status = body.status
    if body.status == "CONFIRMED_FAKE" and report.product_id:
        product = db.get(Product, report.product_id)
        if product and product.status != "REVOKED":
            product.status = "REVOKED"
            audit.append(
                db, admin.username, "admin", "product_reported_fake", "product", product.id,
                {"report_id": report.id},
            )
    audit.append(
        db, admin.username, "admin", "report_decision", "report", report.id,
        {"from": old_status, "to": body.status, "product_id": report.product_id},
    )
    db.commit()
    return {"id": report.id, "status": report.status}
