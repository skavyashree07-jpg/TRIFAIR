from __future__ import annotations

from sqlalchemy import and_, exists, or_, select
from sqlalchemy.orm import Session

from .models import Artisan, ArtisanNGORelationship, Product


def ngo_artisan_access(ngo_id: str):
    authorized = exists(
        select(1).where(
            ArtisanNGORelationship.artisan_id == Artisan.id,
            ArtisanNGORelationship.ngo_id == ngo_id,
            ArtisanNGORelationship.status == "ACTIVE",
        )
    )
    active = and_(Artisan.status == "ACTIVE", Artisan.archived_at.is_(None))
    return and_(active, or_(Artisan.ngo_id == ngo_id, authorized))


def ngo_product_access(ngo_id: str):
    authorized = exists(
        select(1).where(
            ArtisanNGORelationship.artisan_id == Product.artisan_id,
            ArtisanNGORelationship.ngo_id == ngo_id,
            ArtisanNGORelationship.status == "ACTIVE",
        )
    )
    return or_(
        and_(
            Artisan.status == "ACTIVE",
            Artisan.archived_at.is_(None),
            Product.owner_ngo_id == ngo_id,
            or_(Artisan.ngo_id == ngo_id, authorized),
        ),
        and_(
            Artisan.status == "ACTIVE",
            Artisan.archived_at.is_(None),
            Product.owner_ngo_id.is_(None),
            Artisan.ngo_id == ngo_id,
        ),
    )


def ngo_can_manage_artisan(db: Session, ngo_id: str, artisan: Artisan) -> bool:
    if artisan.status != "ACTIVE" or artisan.archived_at is not None:
        return False
    return ngo_has_artisan_relationship(db, ngo_id, artisan)


def ngo_has_artisan_relationship(db: Session, ngo_id: str, artisan: Artisan) -> bool:
    if artisan.ngo_id == ngo_id:
        return True
    return db.scalar(
        select(ArtisanNGORelationship.artisan_id).where(
            ArtisanNGORelationship.artisan_id == artisan.id,
            ArtisanNGORelationship.ngo_id == ngo_id,
            ArtisanNGORelationship.status == "ACTIVE",
        )
    ) is not None


def ngo_can_manage_product(db: Session, ngo_id: str, product: Product) -> bool:
    artisan = db.get(Artisan, product.artisan_id)
    if artisan is None:
        return False
    if product.owner_ngo_id is None:
        return artisan.ngo_id == ngo_id
    if product.owner_ngo_id != ngo_id:
        return False
    return ngo_can_manage_artisan(db, ngo_id, artisan)
