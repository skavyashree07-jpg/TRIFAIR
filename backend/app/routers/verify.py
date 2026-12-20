from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import qr
from ..audit import now_iso
from ..config import get_settings
from ..db import get_db
from ..deps import limiter_dependency
from ..models import NGO, Artisan, Product, ScanLog
from ..pricing import calculate_price
from ..ratelimit import SlidingWindowLimiter
from ..relationships import ngo_can_manage_artisan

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


def get_verify_limiter() -> SlidingWindowLimiter:
    global _limiter
    if _limiter is None:
        _limiter = SlidingWindowLimiter(get_settings().verify_rate_limit_per_min, 60)
    return _limiter


def reset_verify_limiter() -> None:  # used by tests
    global _limiter
    _limiter = None


def _empty(state: str, message: str) -> dict:
    return {"state": state, "artisan": None, "village": None, "ngo": None, "verified_on": None, "labels": [], "message": message}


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


@router.get("/verify/{token}", dependencies=[Depends(limiter_dependency(get_verify_limiter, "verify"))])
def verify(token: str, db: Session = Depends(get_db)):
    """Live lookup on every call, so revoking a product changes the result at once."""
    s = get_settings()
    if not qr.has_valid_signature(token, s.qr_secret):
        return _empty("NOT_FOUND", "This code is not recognised.")
    product = db.scalar(select(Product).where(Product.qr_token == token))
    if product is None:
        return _empty("NOT_FOUND", "This code is not recognised.")

    db.add(ScanLog(product_id=product.id, token_hash=qr.token_hash(token), scanned_at=now_iso()))
    db.commit()

    artisan = db.get(Artisan, product.artisan_id)
    owner_ngo_id = product.owner_ngo_id or (artisan.ngo_id if artisan else None)
    ngo = db.get(NGO, owner_ngo_id) if owner_ngo_id else None
    has_management_access = bool(
        artisan and ngo and ngo_can_manage_artisan(db, ngo.id, artisan)
    )
    consented = bool(
        artisan
        and ngo
        and has_management_access
        and artisan.consent_status == "consented"
        and ngo.consent_status == "consented"
    )

    revoked = (
        product.status == "REVOKED"
        or (artisan is not None and artisan.status != "ACTIVE")
        or (ngo is not None and ngo.status in ("SUSPENDED", "REVOKED"))
        or (product.owner_ngo_id is not None and not has_management_access)
    )
    if revoked:
        state = "REVOKED"
    elif product.status == "PENDING" or ngo is None or ngo.status != "ACTIVE" or not consented:
        state = "PENDING"
    else:
        state = "VERIFIED"

    if not revoked and artisan:
        demo_story = _demo_story_payload(product, artisan)
        if demo_story is not None:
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
    return {
        "state": "VERIFIED", "artisan": artisan.display_name, "village": artisan.village, "ngo": ngo.name,
        "verified_on": product.verified_on, "labels": product.labels,
        "message": "Traced to a verified artisan and NGO.",
    }
