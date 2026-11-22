from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from .. import consent
from ..models import Artisan, NGO, Product, ProductProvenanceVersion
from .. import audit
from ..deps import new_id

router = APIRouter(prefix="/api/passport", tags=["digital-passport"])


def _snapshot(product: Product, artisan: Artisan | None, ngo: NGO | None) -> dict:
    return {
        "product_id": product.id,
        "product_name": product.title,
        "status": product.status,
        "artisan": artisan.display_name if artisan else None,
        "artisan_status": artisan.status if artisan else None,
        "artisan_consent": artisan.consent_status if artisan else None,
        "village": artisan.village if artisan else None,
        "ngo": ngo.name if ngo else None,
        "ngo_status": ngo.status if ngo else None,
        "ngo_consent": ngo.consent_status if ngo else None,
        "verified_on": product.verified_on,
        "materials": float(product.materials),
        "hours_worked": float(product.hours),
        "sample": product.sample,
    }


def record_provenance_version(db: Session, product: Product, created_by: str, source: str,
                             status: str | None = None) -> ProductProvenanceVersion:
    latest = db.scalar(
        select(ProductProvenanceVersion).where(
            ProductProvenanceVersion.product_id == product.id
        ).order_by(ProductProvenanceVersion.version.desc()).limit(1)
    )
    artisan = db.get(Artisan, product.artisan_id)
    ngo = db.get(NGO, artisan.ngo_id) if artisan else None
    new_status = status or product.status
    if latest and latest.status == new_status:
        return latest
    version = (latest.version + 1) if latest else 1
    row = ProductProvenanceVersion(
        id=new_id("pv"), product_id=product.id, version=version,
        status=new_status, snapshot=_snapshot(product, artisan, ngo),
        source=source, created_by=created_by, created_at=audit.now_iso(),
        revoked_at=audit.now_iso() if new_status == "REVOKED" else None,
    )
    db.add(row)
    db.flush()
    return row


@router.get("/{product_id}")
def passport(product_id: str, db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product or product.status not in ("PENDING", "VERIFIED", "REVOKED", "EXPIRED"):
        raise HTTPException(404, "Passport not found")
    if product.status == "REVOKED":
        raise HTTPException(404, "Passport is revoked")
    artisan = db.get(Artisan, product.artisan_id)
    ngo = db.get(NGO, artisan.ngo_id) if artisan else None
    if not (
        artisan and ngo and artisan.consent_status == "consented"
        and artisan.status == "ACTIVE" and ngo.status == "ACTIVE"
        and ngo.consent_status == "consented"
    ):
        raise HTTPException(404, "Passport not available")
    artisan_consent = consent.latest_consent(db, "artisan", artisan.id)
    ngo_consent = consent.latest_consent(db, "ngo", ngo.id)
    artisan_expired = bool(artisan_consent and not consent.consent_is_current(
        artisan_consent.status, artisan_consent.effective_until, artisan_consent.revoked_at
    ))
    ngo_expired = bool(ngo_consent and not consent.consent_is_current(
        ngo_consent.status, ngo_consent.effective_until, ngo_consent.revoked_at
    ))
    if artisan_expired or ngo_expired:
        raise HTTPException(404, "Passport not available")
    latest = db.scalar(
        select(ProductProvenanceVersion).where(
            ProductProvenanceVersion.product_id == product.id
        ).order_by(ProductProvenanceVersion.version.desc()).limit(1)
    )
    return {
        "product_id": product.id,
        "passport_status": product.status,
        "passport_version": latest.version if latest else None,
        "snapshot": _snapshot(product, artisan, ngo),
        "disclaimer": "Digital provenance does not provide absolute proof of authenticity or legal ownership.",
    }


@router.get("/{product_id}/versions")
def passport_versions(product_id: str, db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product or product.status in ("REVOKED", "EXPIRED"):
        raise HTTPException(404, "Passport not found")
    artisan = db.get(Artisan, product.artisan_id)
    ngo = db.get(NGO, artisan.ngo_id) if artisan else None
    if not (artisan and ngo and artisan.status == "ACTIVE" and ngo.status == "ACTIVE"
            and artisan.consent_status == "consented" and ngo.consent_status == "consented"):
        raise HTTPException(404, "Passport not found")
    versions = db.scalars(
        select(ProductProvenanceVersion).where(
            ProductProvenanceVersion.product_id == product_id
        ).order_by(ProductProvenanceVersion.version.desc())
    )
    return [
        {
            "id": row.id, "version": row.version, "status": row.status,
            "snapshot": row.snapshot, "source": row.source,
            "created_by": row.created_by, "created_at": row.created_at,
            "revoked_at": row.revoked_at,
        }
        for row in versions
    ]
