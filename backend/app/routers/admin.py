from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import audit
from ..config import get_settings
from ..db import get_db
from ..deps import new_id, require_admin
from ..models import NGO, Artisan, AuditLog, ConsentVersion, Product, Report, ScanLog, User
from ..security import hash_password
from ..serializers import product_out
from .passport import record_provenance_version

router = APIRouter(prefix="/api/admin", tags=["admin"])

CHECKLIST = ("craft_claim", "evidence", "price", "consent")


@router.get("/queue")
def queue(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    pending_products = list(db.scalars(select(Product).where(Product.status == "PENDING")))
    return {
        "ngos": [{"id": n.id, "name": n.name, "region": n.region} for n in db.scalars(select(NGO).where(NGO.status == "PENDING"))],
        "products": [product_out(p, include_internal=True) for p in pending_products],
        "price_reviews": [
            {"product_id": p.id, "title": p.title, "listed_price": float(p.listed_price), "calculated_total": product_out(p)["price"]["total"]}
            for p in pending_products if p.price_review == "PENDING"
        ],
    }


@router.get("/products")
def products(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(Product).order_by(Product.id.desc()).limit(500))
    return [product_out(product, include_internal=True) for product in rows]


@router.get("/artisans")
def artisans_for_account_setup(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [
        {"id": a.id, "display_name": a.display_name, "ngo_id": a.ngo_id, "craft_id": a.craft_id, "consent_status": a.consent_status,
         "has_account": db.scalar(select(User.id).where(User.artisan_id == a.id)) is not None}
        for a in db.scalars(select(Artisan).order_by(Artisan.display_name))
    ]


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


class ApproveIn(BaseModel):
    type: str  # ngo | product
    reason: str | None = Field(default=None, max_length=1000)
    checklist: dict[str, bool] | None = None


@router.post("/approve/{target_id}")
def approve(target_id: str, body: ApproveIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    today = audit.now_iso()[:10]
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
        ngo = db.get(NGO, artisan.ngo_id)
        if artisan.consent_status != "consented" or artisan.status != "ACTIVE":
            raise HTTPException(422, "Artisan consent is not recorded as consented")
        if ngo.status != "ACTIVE":
            raise HTTPException(422, "The NGO is not active")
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
    raise HTTPException(422, "type must be ngo or product")


class RevokeIn(BaseModel):
    type: str  # product | artisan | ngo
    reason: str = Field(min_length=5, max_length=1000)


@router.post("/revoke/{target_id}")
def revoke(target_id: str, body: RevokeIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Takes effect on /api/verify immediately because verify reads live state."""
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
