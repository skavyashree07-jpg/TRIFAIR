"""Central consent filter. Public queries MUST be built from these helpers."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timezone

from sqlalchemy import and_, exists, func, select

from .models import (
    ArtisanNGORelationship,
    ConsentVersion,
    NGO,
    Artisan,
    Craft,
    Design,
    Product,
)

CONSENTED = "consented"


def public_crafts():
    return select(Craft).where(Craft.consent_status == CONSENTED)


def public_artisans(db):
    current_consent_ids = current_consent_target_ids(db, ("artisan", "ngo"))
    current_artisans = current_consent_ids.get("artisan", set())
    current_ngos = current_consent_ids.get("ngo", set())
    ngo_managed = exists(
        select(1).where(
            NGO.id == Artisan.ngo_id,
            NGO.status == "ACTIVE",
            NGO.consent_status == CONSENTED,
            NGO.id.in_(current_ngos),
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
            NGO.id.in_(current_ngos),
        )
    )
    return (
        select(Artisan)
        .join(Craft, Artisan.craft_id == Craft.id)
        .where(
            Artisan.consent_status == CONSENTED,
            Artisan.id.in_(current_artisans),
            Artisan.status == "ACTIVE",
            Artisan.archived_at.is_(None),
            Craft.consent_status == CONSENTED,
            ngo_managed | authorized,
        )
    )


def public_products(db):
    """Shop listing: verified, with consented artisan, craft and NGO, all active."""
    current_consent_ids = current_consent_target_ids(db, ("artisan", "ngo"))
    current_artisans = current_consent_ids.get("artisan", set())
    current_ngos = current_consent_ids.get("ngo", set())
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
            Artisan.id.in_(current_artisans),
            Artisan.status == "ACTIVE",
            Artisan.archived_at.is_(None),
            NGO.status == "ACTIVE",
            NGO.consent_status == CONSENTED,
            NGO.id.in_(current_ngos),
            Craft.consent_status == CONSENTED,
            Product.archived_at.is_(None),
            Product.status != "REVOKED",
            (Artisan.ngo_id == NGO.id) | authorized,
        )
    )


def consent_is_current(status: str, effective_until: str | None, revoked_at: str | None) -> bool:
    if status != CONSENTED or revoked_at:
        return False
    if effective_until is None:
        return True
    if not isinstance(effective_until, str):
        return False
    value = effective_until.strip()
    if not value:
        return False
    try:
        if len(value) == 10:
            return date.fromisoformat(value) >= datetime.now(timezone.utc).date()
        until = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if until.tzinfo is None:
            until = until.replace(tzinfo=timezone.utc)
        return until.astimezone(timezone.utc) >= datetime.now(timezone.utc)
    except ValueError:
        return False


def latest_consent(db, target_type: str, target_id: str):
    records = list(
        db.scalars(
            select(ConsentVersion)
            .where(
                ConsentVersion.target_type == target_type,
                ConsentVersion.target_id == target_id,
            )
            .order_by(ConsentVersion.version.desc())
            .limit(2)
        )
    )
    if len(records) > 1 and records[0].version == records[1].version:
        return None
    return records[0] if records else None


def consent_history_exists(db, target_type: str, target_id: str) -> bool:
    return db.scalar(
        select(ConsentVersion.id)
        .where(
            ConsentVersion.target_type == target_type,
            ConsentVersion.target_id == target_id,
        )
        .limit(1)
    ) is not None


def target_consent_is_current(db, target_type: str, target_id: str) -> bool:
    """Return whether the latest persisted consent version authorizes this target."""
    record = latest_consent(db, target_type, target_id)
    return bool(
        record
        and consent_is_current(record.status, record.effective_until, record.revoked_at)
    )


def current_consent_target_ids(db, target_types: tuple[str, ...]) -> dict[str, set[str]]:
    """Load each target's latest consent once, then validate expiry without N+1 queries."""
    latest_versions = (
        select(
            ConsentVersion.target_type.label("target_type"),
            ConsentVersion.target_id.label("target_id"),
            func.max(ConsentVersion.version).label("latest_version"),
        )
        .where(ConsentVersion.target_type.in_(target_types))
        .group_by(ConsentVersion.target_type, ConsentVersion.target_id)
        .subquery()
    )
    latest_records = list(
        db.scalars(
            select(ConsentVersion).join(
                latest_versions,
                and_(
                    ConsentVersion.target_type == latest_versions.c.target_type,
                    ConsentVersion.target_id == latest_versions.c.target_id,
                    ConsentVersion.version == latest_versions.c.latest_version,
                ),
            )
        )
    )
    records_by_target = defaultdict(list)
    for record in latest_records:
        records_by_target[(record.target_type, record.target_id)].append(record)

    current_ids = {target_type: set() for target_type in target_types}
    for (target_type, target_id), records in records_by_target.items():
        if len(records) == 1 and consent_is_current(
            records[0].status,
            records[0].effective_until,
            records[0].revoked_at,
        ):
            current_ids[target_type].add(target_id)
    return current_ids


def product_consent_is_current(db, product, artisan=None, ngo=None) -> bool:
    artisan = artisan or db.get(Artisan, product.artisan_id)
    if artisan is None:
        return False
    ngo_id = product.owner_ngo_id or artisan.ngo_id
    ngo = ngo or (db.get(NGO, ngo_id) if ngo_id else None)
    return bool(
        ngo
        and target_consent_is_current(db, "artisan", artisan.id)
        and target_consent_is_current(db, "ngo", ngo.id)
    )


def product_consent_blocks_private_media(db, product, artisan=None, ngo=None) -> bool:
    artisan = artisan or db.get(Artisan, product.artisan_id)
    if artisan is None:
        return True
    ngo_id = product.owner_ngo_id or artisan.ngo_id
    ngo = ngo or (db.get(NGO, ngo_id) if ngo_id else None)
    targets = [("artisan", artisan.id)]
    if ngo is not None:
        targets.append(("ngo", ngo.id))
    for target_type, target_id in targets:
        record = latest_consent(db, target_type, target_id)
        if record is None:
            if consent_history_exists(db, target_type, target_id):
                return True
            continue
        if record.status != "pending" and not consent_is_current(
            record.status, record.effective_until, record.revoked_at
        ):
            return True
    return False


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
