from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit, qr
from ..audit import now_iso
from ..config import get_settings
from ..db import get_db
from ..deps import limiter_dependency, new_id
from ..models import NGO, Artisan, Product, Report, ScanLog
from ..ratelimit import SlidingWindowLimiter

router = APIRouter(prefix="/api", tags=["verify"])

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
    ngo = db.get(NGO, artisan.ngo_id) if artisan else None
    consented = bool(artisan and ngo and artisan.consent_status == "consented" and ngo.consent_status == "consented")

    revoked = (
        product.status == "REVOKED"
        or (artisan is not None and artisan.status != "ACTIVE")
        or (ngo is not None and ngo.status in ("SUSPENDED", "REVOKED"))
    )
    if revoked:
        state = "REVOKED"
    elif product.status == "PENDING" or ngo is None or ngo.status != "ACTIVE" or not consented:
        state = "PENDING"
    else:
        state = "VERIFIED"

    if state == "PENDING":
        return _empty("PENDING", "This item has not finished verification yet.")
    if state == "REVOKED":
        out = _empty("REVOKED", "This verification has been withdrawn. Do not rely on this code.")
        if consented:
            out.update(artisan=artisan.display_name, village=artisan.village, ngo=ngo.name)
        return out
    audit.append(db, "public", "public", "token_verified", "product", product.id)
    db.commit()
    return {
        "state": "VERIFIED", "artisan": artisan.display_name, "village": artisan.village, "ngo": ngo.name,
        "verified_on": product.verified_on, "labels": product.labels,
        "product_id": product.id, "product_name": product.title, "product_images": product.images,
        "product_craft_id": product.craft_id, "made_on": product.made_on,
        "hours_worked": float(product.hours),
        "message": "Traced to a verified artisan and NGO.",
    }
