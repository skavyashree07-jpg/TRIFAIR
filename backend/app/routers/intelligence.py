from __future__ import annotations

from collections import Counter
from decimal import Decimal
from statistics import pstdev

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import new_id, require_admin, require_ngo
from ..models import (
    Artisan, DemandInsight, Order, Product,
    ProductSimilarityAlert, User,
)

router = APIRouter(prefix="/api/intelligence", tags=["intelligence"])


def _ngo_orders(db: Session, ngo_id: str) -> list[Order]:
    return list(
        db.scalars(
            select(Order)
            .join(Product, Order.product_id == Product.id)
            .join(Artisan, Product.artisan_id == Artisan.id)
            .where(Artisan.ngo_id == ngo_id)
        )
    )


@router.get("/demand/ngo")
def ngo_demand(user: User = Depends(require_ngo), db: Session = Depends(get_db)):
    products = list(db.scalars(
        select(Product).join(Artisan, Product.artisan_id == Artisan.id)
        .where(Artisan.ngo_id == user.ngo_id)
    ))
    all_orders = _ngo_orders(db, user.ngo_id)
    orders = [order for order in all_orders if not order.sample]
    craft_counts = Counter(product.craft_id for product in products)
    sold_counts = Counter(
        next((product.craft_id for product in products if product.id == order.product_id), "unknown")
        for order in orders
    )
    period_start = min((order.created_at for order in orders), default="No orders")
    period_end = max((order.created_at for order in orders), default="No orders")
    insight = {
        "catalogue_size": len(products),
        "order_count": len(orders),
        "craft_catalogue_counts": dict(craft_counts),
        "craft_order_counts": dict(sold_counts),
        "popular_crafts": [
            {"craft_id": craft_id, "order_count": count}
            for craft_id, count in sold_counts.most_common(5)
        ],
        "demonstration_order_count": sum(1 for order in all_orders if order.sample),
        "note": (
            "Calculated from recorded non-sample orders; demonstration orders are excluded."
            if any(order.sample for order in all_orders)
            else "Calculated from recorded non-sample orders."
        ),
    }
    confidence = {
        "level": "low" if len(orders) < 10 else "medium",
        "sample_size": len(orders),
        "real_world_market_claim": False,
    }
    return {
        "scope": "ngo",
        "scope_id": user.ngo_id,
        "period": {"start": period_start, "end": period_end},
        "dataset_size": len(orders),
        "method": "historical_order_counts",
        "confidence": confidence,
        "insights": insight,
        "generated_at": audit.now_iso(),
    }


@router.get("/forecast/ngo")
def ngo_forecast(
    months: int = Query(default=3, ge=1, le=12),
    user: User = Depends(require_ngo),
    db: Session = Depends(get_db),
):
    all_orders = _ngo_orders(db, user.ngo_id)
    orders = [order for order in all_orders if not order.sample]
    monthly = {}
    for order in orders:
        month = str(order.created_at)[:7]
        monthly[month] = monthly.get(month, 0) + order.quantity
    sorted_months = sorted(monthly)
    observed = [monthly[month] for month in sorted_months]
    sufficient = len(orders) >= 30 and len(observed) >= 3
    forecast = []
    if sufficient:
        recent = observed[-3:]
        trend = (recent[-1] - recent[0]) / max(len(recent) - 1, 1)
        base = recent[-1]
        spread = max(1, round(pstdev(observed)))
        for horizon in range(1, months + 1):
            predicted = max(0, round(base + trend * horizon))
            forecast.append({
                "horizon": horizon,
                "month_offset": horizon,
                "predicted_order_quantity": predicted,
                "expected_demand_range": {
                    "minimum": max(0, predicted - spread),
                    "maximum": predicted + spread,
                },
                "uncertainty": "low" if len(orders) >= 100 else "medium",
            })
    return {
        "scope": "ngo",
        "scope_id": user.ngo_id,
        "sufficient_data": sufficient,
        "dataset_size": len(orders),
        "demonstration_order_count": sum(1 for order in all_orders if order.sample),
        "forecast_months": months,
        "observed_months": len(observed),
        "minimum_required_orders": 30,
        "minimum_required_months": 3,
        "observed": [
            {"month": month, "order_quantity": quantity}
            for month, quantity in zip(sorted_months, observed)
        ],
        "forecast": forecast,
        "method": "simple_recent_trend",
        "evaluation": "Holdout evaluation unavailable until sufficient historical observations exist.",
        "sample_data": any(order.sample for order in all_orders),
        "note": (
            "Demonstration orders were excluded; this forecast only uses recorded non-sample orders."
            if any(order.sample for order in all_orders)
            else "This forecast only uses recorded non-sample orders."
        ),
    }


@router.post("/similarity/scan")
def generate_similarity_alerts(user: User = Depends(require_admin), db: Session = Depends(get_db)):
    products = list(db.scalars(select(Product).order_by(Product.title)))
    created = 0
    for index, product in enumerate(products):
        for candidate in products[index + 1:]:
            if product.craft_id != candidate.craft_id:
                continue
            title_similarity = len(set(product.title.lower().split()) & set(candidate.title.lower().split()))
            if title_similarity >= 3:
                existing = db.scalar(
                    select(ProductSimilarityAlert).where(
                        ProductSimilarityAlert.product_id == product.id,
                        ProductSimilarityAlert.candidate_product_id == candidate.id,
                    )
                )
                if existing:
                    continue
                score = Decimal(str(min(95, 50 + title_similarity * 10))).quantize(Decimal("0.01"))
                db.add(ProductSimilarityAlert(
                    id=new_id("sim"), product_id=product.id,
                    candidate_product_id=candidate.id,
                    similarity_score=score,
                    reason="Shared craft and highly similar title words; human review required.",
                    status="OPEN", created_at=audit.now_iso(),
                ))
                created += 1
    db.commit()
    return {"generated": created, "note": "Alerts require human investigation, not an automatic fraud finding."}


@router.get("/similarity")
def similarity_alerts(user: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(ProductSimilarityAlert).order_by(ProductSimilarityAlert.created_at.desc()))
    return [
        {
            "id": row.id,
            "product_id": row.product_id,
            "candidate_product_id": row.candidate_product_id,
            "similarity_score": float(row.similarity_score),
            "reason": row.reason,
            "status": row.status,
            "created_at": row.created_at,
        }
        for row in rows
    ]


class SimilarityDecision(BaseModel):
    status: str = Field(pattern="^(OPEN|REVIEWED|DISMISSED)$")


@router.patch("/similarity/{alert_id}")
def decide_similarity(alert_id: str, body: SimilarityDecision,
                      user: User = Depends(require_admin), db: Session = Depends(get_db)):
    alert = db.get(ProductSimilarityAlert, alert_id)
    if not alert:
        raise HTTPException(404, "Similarity alert not found")
    alert.status = body.status
    audit.append(db, user.username, "admin", "similarity_alert_review",
                 "similarity_alert", alert.id, {"status": body.status})
    db.commit()
    return {
        "id": alert.id, "status": alert.status,
        "note": "Status represents human review only.",
    }
