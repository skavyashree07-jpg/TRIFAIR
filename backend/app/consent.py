"""Central consent filter. Public queries MUST be built from these helpers."""
from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import exists, func, select

from .models import ArtisanNGORelationship, NGO, Artisan, Craft, Design, Product

CONSENTED = "consented"


def public_crafts():
    return select(Craft).where(Craft.consent_status == CONSENTED)


def public_artisans():
    ngo_managed = exists(
        select(1).where(
            NGO.id == Artisan.ngo_id,
            NGO.status == "ACTIVE",
            NGO.consent_status == CONSENTED,
        )
    )
    authorized = exists(
        select(1)
        .select_from(ArtisanNGORelationship)
        .join(NGO, NGO.id == ArtisanNGORelationship.ngo_id)
        .where(
            ArtisanNGORelationship.artisan_id == Artisan.id,
            ArtisanNGORelationship.status == "ACTIVE",
            NGO.status == "ACTIVE",
            NGO.consent_status == CONSENTED,
        )
    )
    return (
        select(Artisan)
        .join(Craft, Artisan.craft_id == Craft.id)
        .where(
            Artisan.consent_status == CONSENTED,
            Artisan.status == "ACTIVE",
            Artisan.archived_at.is_(None),
            Craft.consent_status == CONSENTED,
            ngo_managed | authorized,
        )
    )


def public_products():
    """Shop listing: verified, with consented artisan, craft and NGO, all active."""
    authorized = exists(
        select(1).where(
            ArtisanNGORelationship.artisan_id == Artisan.id,
            ArtisanNGORelationship.ngo_id == NGO.id,
            ArtisanNGORelationship.status == "ACTIVE",
        )
    )
    return (
        select(Product)
        .join(Artisan, Product.artisan_id == Artisan.id)
        .join(NGO, NGO.id == func.coalesce(Product.owner_ngo_id, Artisan.ngo_id))
        .join(Craft, Product.craft_id == Craft.id)
        .where(
            Product.status == "VERIFIED",
            Artisan.consent_status == CONSENTED,
            Artisan.status == "ACTIVE",
            Artisan.archived_at.is_(None),
            NGO.status == "ACTIVE",
            NGO.consent_status == CONSENTED,
            Craft.consent_status == CONSENTED,
            Product.archived_at.is_(None),
            Product.status != "REVOKED",
            (Artisan.ngo_id == NGO.id) | authorized,
        )
    )


def consent_is_current(status: str, effective_until: str | None, revoked_at: str | None) -> bool:
    if status != CONSENTED or revoked_at:
        return False
    if not effective_until:
        return True
    try:
        cutoff = effective_until[:10]
        until = date.fromisoformat(cutoff)
        return until >= date.today()
    except (TypeError, ValueError):
        return False


def latest_consent(db, target_type: str, target_id: str):
    from .models import ConsentVersion
    return db.scalar(
        select(ConsentVersion).where(
            ConsentVersion.target_type == target_type,
            ConsentVersion.target_id == target_id,
        ).order_by(ConsentVersion.version.desc()).limit(1)
    )


def public_designs(db=None):
    query = select(Design).where(Design.consent_status == CONSENTED, Design.visibility != "private")
    if db is None:
        return query
    rows = list(db.scalars(query))
    public_ids = []
    for design in rows:
        consent = latest_consent(db, "design", design.id)
        if consent is None:
            public_ids.append(design.id)
        elif consent_is_current(consent.status, consent.effective_until, consent.revoked_at):
            public_ids.append(design.id)
    if not public_ids:
        return select(Design).where(Design.id == "")
    return select(Design).where(Design.id.in_(public_ids))
