from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit, consent, qr
from ..audit import now_iso
from ..config import get_settings
from ..db import get_db
from ..deps import limiter_dependency, new_id
from ..models import NGO, Artisan, ArtisanNGORelationship, Product, Report, ScanLog
from ..pricing import calculate_price
from ..ratelimit import SlidingWindowLimiter
from ..relationships import ngo_can_manage_artisan
from ..serializers import product_out

router = APIRouter(prefix="/api", tags=["verify"])

DEMO_STORY_METADATA = {
    "demo_story_video:dokra": {
        "video_id": "dokra",
        "product_id": "prod_lakshmi_dokra_demo",
        "artisan_id": "art_lakshmi_dokra_demo",
        "craft_id": "craft_dokra",
        "craft_name": "Dokra",
        "origin": "Chhattisgarh",
        "artisan_location": "Chhattisgarh",
        "artisan_name": "Lakshmi Aunty",
        "materials": ["Brass"],
        "techniques": ["Traditional lost-wax casting"],
    },
    "demo_story_video:mysore-silk": {
        "video_id": "mysore-silk",
        "product_id": "prod_lakshmi_mysore_silk_demo",
        "artisan_id": "art_lakshmi_mysore_silk_demo",
        "craft_id": "craft_mysore_silk_demo",
        "craft_name": "Mysore Silk",
        "origin": "Mysuru, Karnataka",
        "artisan_location": "Mysuru, Karnataka",
        "artisan_name": "Lakshmi Devi",
        "materials": ["Mysore silk", "Golden zari"],
        "techniques": [],
    },
}

_limiter: SlidingWindowLimiter | None = None
_report_limiter: SlidingWindowLimiter | None = None


def get_verify_limiter() -> SlidingWindowLimiter:
    global _limiter
    if _limiter is None:
        _limiter = SlidingWindowLimiter(get_settings().verify_rate_limit_per_min, 60)
    return _limiter


def reset_verify_limiter() -> None:  # used by tests
    global _limiter, _report_limiter
    _limiter = None
    _report_limiter = None


def get_report_limiter() -> SlidingWindowLimiter:
    global _report_limiter
    if _report_limiter is None:
        _report_limiter = SlidingWindowLimiter(5, 60)
    return _report_limiter


class ReportIn(BaseModel):
    token: str = Field(min_length=1, max_length=100)
    category: str = Field(pattern=r"^(counterfeit|inaccuracy|consent|other)$")
    description: str = Field(min_length=10, max_length=2000)


@router.post("/reports", status_code=201, dependencies=[Depends(limiter_dependency(get_report_limiter, "reports"))])
def submit_report(body: ReportIn, db: Session = Depends(get_db)):
    token = body.token.strip()
    if not token:
        raise HTTPException(422, "A token or product reference is required")
    product = db.scalar(select(Product).where(Product.qr_token == token))
    report = Report(
        id=new_id("report"),
        product_id=product.id if product else None,
        token_hash=qr.token_hash(token),
        category=body.category,
        description=body.description.strip(),
        status="NEW",
        created_at=now_iso(),
    )
    db.add(report)
    db.commit()
    return {"id": report.id, "status": report.status, "message": "Report received for review."}


def _empty(state: str, message: str) -> dict:
    return {"state": state, "artisan": None, "village": None, "ngo": None, "verified_on": None, "labels": [], "message": message}


def _resolve_product_ngo(db: Session, product: Product, artisan: Artisan) -> NGO | None:
    if product.owner_ngo_id:
        return db.get(NGO, product.owner_ngo_id)
    if artisan.ngo_id:
        return db.get(NGO, artisan.ngo_id)

    relationship_ngo_ids = list(
        db.scalars(
            select(ArtisanNGORelationship.ngo_id)
            .where(
                ArtisanNGORelationship.artisan_id == artisan.id,
                ArtisanNGORelationship.status == "ACTIVE",
            )
            .order_by(ArtisanNGORelationship.ngo_id)
        )
    )
    if len(relationship_ngo_ids) != 1:
        return None
    return db.get(NGO, relationship_ngo_ids[0])


def _demo_story_payload(product: Product, artisan: Artisan) -> dict | None:
    if (
        artisan.status != "ACTIVE"
        or artisan.consent_status == "withdrawn"
        or not product.sample
        or not artisan.sample
    ):
        return None

    metadata = next(
        (
            entry
            for label, entry in DEMO_STORY_METADATA.items()
            if label in product.labels
            and product.id == entry["product_id"]
            and artisan.id == entry["artisan_id"]
            and product.craft_id == entry["craft_id"]
            and artisan.craft_id == entry["craft_id"]
            and artisan.display_name == entry["artisan_name"]
        ),
        None,
    )
    if metadata is None:
        return None

    calculation = calculate_price(
        product.materials,
        product.hours,
        product.rate,
        product.ngo_cost,
        product.shipping,
        product.platform_fee,
    )
    return {
        "demo": True,
        "video_id": metadata["video_id"],
        "product": {
            "title": product.title,
            "description": product.description,
            "image": product.images[0] if product.images else None,
            "craft_name": metadata["craft_name"],
            "origin": metadata["origin"],
            "materials": metadata["materials"],
            "techniques": metadata["techniques"],
            "pricing_inputs": {
                "materials": float(product.materials),
                "hours": float(product.hours),
                "rate": float(product.rate),
                "ngo": float(product.ngo_cost),
                "shipping": float(product.shipping),
                "fee": float(product.platform_fee),
            },
            "calculation": calculation.as_json(),
        },
        "artisan": {
            "name": artisan.display_name,
            "location": metadata["artisan_location"],
            "story": artisan.story,
        },
    }


def _demo_story_consent_is_current(db, artisan: Artisan, ngo: NGO | None) -> bool:
    if ngo is None or not consent.target_consent_is_current(db, "ngo", ngo.id):
        return False
    artisan_record = consent.latest_consent(db, "artisan", artisan.id)
    if artisan_record is None:
        # This allowlisted payload is synthetic; it does not publish an artisan-provided profile.
        return (
            not consent.consent_history_exists(db, "artisan", artisan.id)
            and artisan.sample
            and artisan.consent_status == "pending"
        )
    return consent.consent_is_current(
        artisan_record.status,
        artisan_record.effective_until,
        artisan_record.revoked_at,
    )


@router.get("/verify/{token}", dependencies=[Depends(limiter_dependency(get_verify_limiter, "verify"))])
def verify(token: str, db: Session = Depends(get_db)):
    """Live lookup on every call, so revoking a product changes the result at once."""
    s = get_settings()
    if not qr.has_valid_signature(token, s.qr_secret):
        return _empty("NOT_FOUND", "This code is not recognised.")
    product = db.scalar(select(Product).where(Product.qr_token == token))
    if product is None:
        return _empty("NOT_FOUND", "This code is not recognised.")

    if product.status == "EXPIRED":
        return _empty("EXPIRED", "This verification code has expired.")

    report = db.scalar(
        select(Report).where(
            Report.product_id == product.id,
            Report.status.in_(("NEW", "REVIEWED", "CONFIRMED_FAKE")),
        ).limit(1)
    )
    if report:
        if report.status == "CONFIRMED_FAKE":
            out = _empty("REVOKED", "This item was reported as counterfeit and its verification was revoked.")
            out["reported_fake"] = True
            return out
        out = _empty("REPORTED", "A counterfeit or accuracy report is under review for this item.")
        return out
    if product.status == "REVOKED":
        return _empty("REVOKED", "This verification has been withdrawn. Do not rely on this code.")

    db.add(ScanLog(product_id=product.id, token_hash=qr.token_hash(token), scanned_at=now_iso()))
    db.commit()

    artisan = db.get(Artisan, product.artisan_id)
    ngo = _resolve_product_ngo(db, product, artisan) if artisan else None
    has_management_access = bool(
        artisan and ngo and ngo_can_manage_artisan(db, ngo.id, artisan)
    )
    consented = bool(
        artisan
        and ngo
        and has_management_access
        and artisan.consent_status == "consented"
        and ngo.consent_status == "consented"
        and consent.product_consent_is_current(db, product, artisan, ngo)
    )

    revoked = (
        product.status == "REVOKED"
        or product.archived_at is not None
        or (artisan is not None and artisan.status != "ACTIVE")
        or (artisan is not None and artisan.archived_at is not None)
        or (ngo is not None and ngo.status in ("SUSPENDED", "REVOKED"))
        or (product.owner_ngo_id is not None and not has_management_access)
    )
    if revoked:
        state = "REVOKED"
    elif product.status != "VERIFIED" or ngo is None or ngo.status != "ACTIVE" or not consented:
        state = "PENDING"
    else:
        state = "VERIFIED"

    if not revoked and artisan:
        demo_story = _demo_story_payload(product, artisan)
        if demo_story is not None and _demo_story_consent_is_current(db, artisan, ngo):
            out = _empty(
                "PENDING",
                "Fictional demo story. This artisan identity and product origin are not verified.",
            )
            out["demo_story"] = demo_story
            return out

    if state == "PENDING":
        return _empty("PENDING", "This item has not finished verification yet.")
    if state == "REVOKED":
        out = _empty("REVOKED", "This verification has been withdrawn. Do not rely on this code.")
        if consented:
            out.update(artisan=artisan.display_name, village=artisan.village, ngo=ngo.name)
        return out
    audit.append(db, "public", "public", "token_verified", "product", product.id)
    db.commit()
    public_product = product_out(product)
    return {
        "state": "VERIFIED", "artisan": artisan.display_name, "village": artisan.village, "ngo": ngo.name,
        "verified_on": product.verified_on, "labels": product.labels,
        "product_id": product.id, "product_name": product.title,
        "product_images": public_product["images"], "product_media": public_product["media"],
        "product_craft_id": product.craft_id, "made_on": product.made_on,
        "hours_worked": float(product.hours),
        "message": "Traced to a verified artisan and NGO.",
    }
