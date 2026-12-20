"""Central consent filter. Public queries MUST be built from these helpers."""
from __future__ import annotations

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
            (Artisan.ngo_id == NGO.id) | authorized,
        )
    )


def public_designs():
    return select(Design).where(Design.consent_status == CONSENTED, Design.visibility != "private")
