from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from .. import consent
from ..models import Artisan, NGO, Product, ProductProvenanceVersion
from .. import audit
from ..deps import new_id
from ..relationships import ngo_can_manage_artisan

router = APIRouter(prefix="/api/passport", tags=["digital-passport"])

def _consented_subjects(db: Session, product: Product) -> tuple[Artisan, NGO] | None:
    artisan = db.get(Artisan, product.artisan_id)
    ngo_id = product.owner_ngo_id or (artisan.ngo_id if artisan else None)
    ngo = db.get(NGO, ngo_id) if ngo_id else None
    if not (
        artisan
        and ngo
        and artisan.status == "ACTIVE"
        and artisan.archived_at is None
        and artisan.consent_status == "consented"
        and ngo.status == "ACTIVE"
        and ngo.consent_status == "consented"
        and ngo_can_manage_artisan(db, ngo.id, artisan)
        and consent.product_consent_is_current(db, product, artisan, ngo)
    ):
        return None
    return artisan, ngo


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
    if (
        not product
        or product.archived_at is not None
        or product.status not in ("PENDING", "VERIFIED", "REVOKED", "EXPIRED")
    ):
        raise HTTPException(404, "Passport not found")
    if product.status == "REVOKED":
        raise HTTPException(404, "Passport is revoked")
    subjects = _consented_subjects(db, product)
    if subjects is None:
        raise HTTPException(404, "Passport not available")
    artisan, ngo = subjects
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
    if (
        not product
        or product.archived_at is not None
        or product.status in ("REVOKED", "EXPIRED")
    ):
        raise HTTPException(404, "Passport not found")
    if _consented_subjects(db, product) is None:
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
