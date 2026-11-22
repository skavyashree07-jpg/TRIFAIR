from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require_artisan
from ..models import Artisan, Order, Product, User
from ..serializers import artisan_out, order_out, payout_out, product_out
from ..models import PayoutLedger

router = APIRouter(prefix="/api/artisan", tags=["artisan"])


@router.get("/portal")
def artisan_portal(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    artisan = db.get(Artisan, user.artisan_id)
    if artisan is None:
        raise HTTPException(404, "Artisan profile not found")
    products = list(db.scalars(select(Product).where(Product.artisan_id == artisan.id).order_by(Product.title)))
    product_ids = [product.id for product in products]
    orders = db.scalars(select(Order).where(Order.product_id.in_(product_ids)).order_by(Order.created_at.desc())) if product_ids else []
    payouts = db.scalars(select(PayoutLedger).where(PayoutLedger.artisan_id == artisan.id).order_by(PayoutLedger.id.desc()))
    return {
        "artisan": artisan_out(artisan),
        "products": [product_out(product) for product in products],
        "orders": [order_out(order) for order in orders],
        "payouts": [payout_out(payout) for payout in payouts],
    }
