"""Load /data into the database: python seed.py [--reset]

Creates demo users (admin, ngo_one, ngo_two) with a password from
TRIFAIR_DEMO_PASSWORD, or a random one that is printed once.
"""
from __future__ import annotations

import json
import os
import secrets
import sys
from decimal import Decimal
from getpass import getpass

from sqlalchemy import select

from app import audit, qr
from app.config import get_settings
from app.db import Base, SessionLocal, engine, init_db
from app.models import (
    NGO, Artisan, ArtisanStory, Craft, CraftKnowledge, ConsentVersion,
    Design, KnowledgeRelationship, Licence, Order, PayoutLedger, Product,
    ProductMedia, ProductProvenanceVersion, User,
)
from app.pricing import calculate_price, q2
from app.removal_targets import LAKSHMI_ARTISAN_IDS, LAKSHMI_PRODUCT_ID
from app.security import hash_password


def load(name: str) -> list[dict]:
    path = get_settings().data_dir / name
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []


def cols(model, rec: dict) -> dict:
    names = {c.name for c in model.__table__.columns}
    return {k: v for k, v in rec.items() if k in names}


def seed(db, demo_password: str) -> dict:
    if db.scalar(select(Craft.id).limit(1)) is not None:
        return {
            "products": db.query(Product).count(),
            "crafts": db.query(Craft).count(),
        }
    s = get_settings()
    for rec in load("crafts.json"):
        db.add(Craft(**cols(Craft, rec)))
    db.flush()
    for craft in db.scalars(select(Craft)):
        existing = db.scalar(select(CraftKnowledge.id).where(CraftKnowledge.craft_id == craft.id))
        if existing:
            continue
        db.add(CraftKnowledge(
            id=f"knowledge_{craft.id}",
            craft_id=craft.id,
            title=f"{craft.name} heritage note",
            summary=f"Demonstration heritage summary for {craft.name}. Community review and sourced references are required.",
            production_steps=list(craft.steps),
            care_instructions=["Store away from moisture.", "Clean gently according to material.", "Avoid direct heat or prolonged sunlight."],
            source_references=["Community-reviewed source required"],
            consent_status=craft.consent_status,
            sensitivity="PUBLIC",
            sample=True,
        ))
        db.add(KnowledgeRelationship(
            id=f"relationship_{craft.id}",
            source_type="craft",
            source_id=craft.id,
            target_type="region",
            target_id=craft.region,
            relationship="originates_from",
            consent_status=craft.consent_status,
            source_reference="Synthetic seed record",
        ))
    for rec in load("ngos.json"):
        db.add(NGO(**cols(NGO, rec)))
    db.flush()
    retired_artisan_ids = set(LAKSHMI_ARTISAN_IDS)
    for rec in load("artisans.json"):
        if rec.get("id") in retired_artisan_ids:
            continue
        db.add(Artisan(**cols(Artisan, rec)))
    db.flush()
    for artisan in db.scalars(select(Artisan)):
        if db.scalar(select(ArtisanStory.id).where(ArtisanStory.artisan_id == artisan.id)):
            continue
        db.add(ArtisanStory(
            id=f"story_{artisan.id}",
            artisan_id=artisan.id,
            title=f"Demonstration journey for {artisan.display_name}",
            story=f"{artisan.display_name} is a fictional sample artisan. This story illustrates how NGO support can improve digital access, pricing clarity and craft documentation.",
            challenges=["Digital listing creation", "Transparent costing", "Marketplace visibility"],
            ngo_support="The linked NGO provides onboarding, listing review and fulfilment coordination.",
            consent_status=artisan.story_consent_status,
            sample=True,
        ))
    product_records = load("products.json")
    retired_product_ids = {
        rec.get("id")
        for rec in product_records
        if rec.get("id") == LAKSHMI_PRODUCT_ID
        or rec.get("artisan_id") in retired_artisan_ids
    }
    retired_product_ids.add(LAKSHMI_PRODUCT_ID)
    for rec in product_records:
        if rec.get("id") in retired_product_ids:
            continue
        rec = dict(rec)
        if not qr.has_valid_signature(rec.get("qr_token", ""), s.qr_secret):
            rec["qr_token"] = qr.generate_token(s.qr_secret)  # never trust placeholder tokens
        db.add(Product(**cols(Product, rec)))
    db.flush()
    for product in db.scalars(select(Product)):
        if db.scalar(select(ProductProvenanceVersion.id).where(
            ProductProvenanceVersion.product_id == product.id
        ).limit(1)):
            continue
        artisan = db.get(Artisan, product.artisan_id)
        ngo = db.get(NGO, artisan.ngo_id) if artisan else None
        db.add(ProductProvenanceVersion(
            id=f"pv_{product.id}",
            product_id=product.id,
            version=1,
            status=product.status,
            snapshot={
                "product_name": product.title,
                "artisan_id": product.artisan_id,
                "ngo_id": ngo.id if ngo else None,
                "product_status": product.status,
                "artisan_status": artisan.status if artisan else None,
                "ngo_status": ngo.status if ngo else None,
                "consent_status": artisan.consent_status if artisan else None,
                "sample": product.sample,
            },
            source="seed",
            created_by="system",
            created_at=audit.now_iso(),
        ))
    for artisan in db.scalars(select(Artisan)):
        if db.scalar(select(ConsentVersion.id).where(
            ConsentVersion.target_type == "artisan",
            ConsentVersion.target_id == artisan.id,
        ).limit(1)):
            continue
        db.add(ConsentVersion(
            id=f"cv_artisan_{artisan.id}", target_type="artisan", target_id=artisan.id,
            version=1, status=artisan.consent_status, purpose="artisan_profile",
            visibility="public", effective_from=audit.now_iso(),
            created_by="system", source="seed",
        ))
    for ngo in db.scalars(select(NGO)):
        if db.scalar(select(ConsentVersion.id).where(
            ConsentVersion.target_type == "ngo",
            ConsentVersion.target_id == ngo.id,
        ).limit(1)):
            continue
        db.add(ConsentVersion(
            id=f"cv_ngo_{ngo.id}", target_type="ngo", target_id=ngo.id,
            version=1, status=ngo.consent_status, purpose="ngo_operations",
            visibility="public", effective_from=audit.now_iso(),
            created_by="system", source="seed",
        ))
    shares: dict[str, Decimal] = {}
    order_records = load("orders.json")
    retired_order_ids = {
        rec.get("id")
        for rec in order_records
        if rec.get("product_id") in retired_product_ids
    }
    for rec in order_records:
        if rec.get("product_id") in retired_product_ids:
            continue
        p = db.get(Product, rec["product_id"])
        res = calculate_price(p.materials, p.hours, p.rate, p.ngo_cost, p.shipping, p.platform_fee)
        qty = rec.get("quantity", 1)
        rec = {**rec, "quantity": qty, "total": q2(res.total * qty), "artisan_share": q2(res.artisan_share * qty)}
        shares[rec["id"]] = rec["artisan_share"]
        db.add(Order(**cols(Order, rec)))
    db.flush()
    for rec in load("payouts.json"):
        if rec.get("artisan_id") in retired_artisan_ids or rec.get("order_id") in retired_order_ids:
            continue
        art = db.get(Artisan, rec["artisan_id"])
        rec = {**rec, "ngo_id": art.ngo_id, "kind": "SALE", "amount": rec.get("amount", shares.get(rec.get("order_id"), 0))}
        db.add(PayoutLedger(**cols(PayoutLedger, rec)))
    for rec in load("designs.json"):
        db.add(Design(**cols(Design, rec)))
    db.flush()
    for rec in load("licences.json"):
        rec = {**rec, "created_at": audit.now_iso()}
        db.add(Licence(**cols(Licence, rec)))
    users = [("admin", "admin", None), ("ngo_one", "ngo", "ngo_s1"), ("ngo_two", "ngo", "ngo_s2")]
    for name, role, ngo_id in users:
        db.add(User(id=f"user_{name}", username=name, password_hash=hash_password(demo_password), role=role, ngo_id=ngo_id))
    audit.append(db, "seed", "admin", "seed_loaded", "database", "all", {"source": "data/"})
    db.commit()
    return {"products": db.query(Product).count(), "crafts": db.query(Craft).count()}


def reset_demo_admin_password(password: str) -> None:
    if len(password) < 12:
        raise ValueError("The password must contain at least 12 characters.")

    init_db()
    with SessionLocal() as db:
        admin = db.scalar(select(User).where(User.username == "admin", User.role == "admin"))
        if admin is None:
            raise ValueError("No demo admin account exists in the configured database. Seed it first.")
        admin.password_hash = hash_password(password)
        audit.append(db, "local_cli", "admin", "admin_password_reset", "user", admin.id)
        db.commit()


def main() -> None:
    if "--reset-demo-admin-password" in sys.argv:
        password = getpass("New demo admin password (12+ characters): ")
        confirmation = getpass("Confirm new demo admin password: ")
        if password != confirmation:
            raise SystemExit("Passwords do not match.")
        try:
            reset_demo_admin_password(password)
        except ValueError as error:
            raise SystemExit(str(error)) from error
        print("Demo admin password updated. Existing marketplace data was not changed.")
        return

    if "--reset" in sys.argv:
        Base.metadata.drop_all(engine)
    init_db()
    with SessionLocal() as db:
        if db.scalar(select(Craft).limit(1)):
            print("Database already seeded. Use --reset to start over.")
            return
        pw = os.environ.get("TRIFAIR_DEMO_PASSWORD") or secrets.token_urlsafe(9)
        counts = seed(db, pw)
        print(f"Seeded {counts}")
        print("Demo logins: admin / ngo_one / ngo_two, password:", pw if not os.environ.get("TRIFAIR_DEMO_PASSWORD") else "(from TRIFAIR_DEMO_PASSWORD)")
        s = get_settings()
        forged = qr.generate_token("not-the-real-secret-xxxxxxxx")
        print("NOT_FOUND demo code:", forged)
        for p in db.scalars(select(Product).order_by(Product.id)):
            print(f"  {p.id:10} {p.status:9} {p.qr_token}")


if __name__ == "__main__":
    main()
