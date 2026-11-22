from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require_staff
from ..models import Artisan, NGO, Order, PayoutLedger, Product, ScanLog, User

router = APIRouter(prefix="/api/operations", tags=["operations"])


@router.get("/dashboard")
def dashboard(user: User = Depends(require_staff), db: Session = Depends(get_db)):
    ngo_filter = NGO.id == user.ngo_id if user.role == "ngo" else True
    artisan_filter = Artisan.id == user.artisan_id if user.role == "artisan" else True
    artisan_scope = select(Artisan.id).join(NGO, Artisan.ngo_id == NGO.id).where(ngo_filter, artisan_filter)
    product_scope = select(Product.id).where(Product.artisan_id.in_(artisan_scope))
    order_scope = select(Order.id).where(Order.product_id.in_(product_scope))

    artisans_supported = db.scalar(
        select(func.count()).select_from(Artisan).where(Artisan.id.in_(artisan_scope), Artisan.consent_status == "consented")
    ) or 0
    products_listed = db.scalar(select(func.count()).select_from(Product).where(Product.id.in_(product_scope))) or 0
    products_sold = db.scalar(
        select(func.coalesce(func.sum(Order.quantity), 0)).where(
            Order.id.in_(order_scope), Order.payment_status == "PAID_SANDBOX"
        )
    ) or 0
    payout_filters = [ngo_filter, PayoutLedger.status == "PAID"]
    if user.role == "artisan":
        payout_filters.append(PayoutLedger.artisan_id == user.artisan_id)
    earnings_paid = db.scalar(
        select(func.coalesce(func.sum(PayoutLedger.amount), 0))
        .join(NGO, PayoutLedger.ngo_id == NGO.id)
        .where(*payout_filters, PayoutLedger.kind == "SALE")
    )
    verifications = db.execute(
        select(NGO.region, func.count(ScanLog.id))
        .join(Artisan, Artisan.ngo_id == NGO.id)
        .join(Product, Product.artisan_id == Artisan.id)
        .join(ScanLog, ScanLog.product_id == Product.id)
        .where(ngo_filter, artisan_filter)
        .group_by(NGO.region)
        .order_by(NGO.region)
    )
    return {
        "artisan_earnings_paid": float(earnings_paid or 0),
        "products_sold": int(products_sold),
        "artisans_supported": int(artisans_supported),
        "products_listed": int(products_listed),
        "verifications_by_region": [
            {"region": region, "verifications": count} for region, count in verifications
        ],
    }
