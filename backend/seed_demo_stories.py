"""Seed the two fictional QR story records into a local SQLite database only."""
from __future__ import annotations

import argparse
import os
from decimal import Decimal
from pathlib import Path

from sqlalchemy import inspect
from sqlalchemy.orm import Session

from app import qr
from app.config import get_settings
from app.db import SessionLocal, engine
from app.models import Artisan, Craft, Product
from app.pricing import MAX_HOURS, calculate_price, platform_fee_for, to_decimal
from app.removal_targets import LAKSHMI_ARTISAN_IDS, LAKSHMI_PRODUCT_ID

BACKEND_DIR = Path(__file__).resolve().parent

STORIES = {
    "dokra": {
        "artisan_id": "art_lakshmi_dokra_demo",
        "product_id": "prod_lakshmi_dokra_demo",
        "craft_id": "craft_dokra",
        "video_label": "demo_story_video:dokra",
        "video_id": "dokra",
        "name": "Lakshmi Aunty",
        "craft_name": "Dokra",
        "region": "Chhattisgarh",
        "title": "Traditional Dokra Brass Horse Figurine",
        "materials": ["Brass"],
        "techniques": ["Traditional lost-wax casting"],
    },
    "mysore-silk": {
        "artisan_id": "art_lakshmi_mysore_silk_demo",
        "product_id": "prod_lakshmi_mysore_silk_demo",
        "craft_id": "craft_mysore_silk_demo",
        "video_label": "demo_story_video:mysore-silk",
        "video_id": "mysore-silk",
        "name": "Lakshmi Devi",
        "craft_name": "Mysore Silk",
        "region": "Mysuru, Karnataka",
        "title": "Traditional Purple Mysore Silk Saree with Golden Zari Border",
        "materials": ["Mysore silk", "Golden zari"],
        "techniques": [],
    },
}


def _arguments() -> tuple[argparse.ArgumentParser, argparse.Namespace]:
    parser = argparse.ArgumentParser(
        description=(
            "Create fictional pending demo records in an existing local SQLite database. "
            "Actual pricing inputs and approved demo copy are required."
        )
    )
    parser.add_argument("--apply", action="store_true", help="Write records (requires explicit opt-in).")
    for key in STORIES:
        parser.add_argument(f"--{key}-description", required=True)
        parser.add_argument(f"--{key}-story", required=True)
        for component in ("materials", "hours", "rate", "ngo-cost", "shipping"):
            parser.add_argument(f"--{key}-{component}", type=Decimal, required=True)
    return parser, parser.parse_args()


def _require_safe_local_database(parser: argparse.ArgumentParser) -> None:
    if engine.dialect.name != "sqlite":
        parser.error("Demo story seeding is restricted to SQLite.")
    database = engine.url.database
    if not database or database == ":memory:":
        parser.error("Use an existing SQLite database file inside the backend directory.")
    resolved_database = Path(database).resolve()
    try:
        resolved_database.relative_to(BACKEND_DIR)
    except ValueError:
        parser.error("Refusing to seed a database outside the backend directory.")
    if not resolved_database.is_file():
        parser.error("The configured local SQLite database file does not exist.")
    if not {"artisans", "crafts", "products"}.issubset(inspect(engine).get_table_names()):
        parser.error("Initialize the local database with the existing demo seed first.")
    if os.environ.get("TRIFAIR_DEMO_STORY_SEED") != "YES":
        parser.error("Set TRIFAIR_DEMO_STORY_SEED=YES for this local demo-only operation.")


def _require_matching_record(db: Session, model, record_id: str, expected: dict):
    record = db.get(model, record_id)
    if record is None:
        record = model(id=record_id, **expected)
        db.add(record)
        db.flush()
        return record, True
    mismatches = [
        name for name, value in expected.items() if getattr(record, name) != value
    ]
    if mismatches:
        raise RuntimeError(
            f"Refusing to overwrite existing {model.__name__} {record_id}; "
            f"fields differ: {', '.join(mismatches)}"
        )
    return record, False


def _seed_one(db: Session, key: str, args: argparse.Namespace, settings) -> tuple[str, bool]:
    story = STORIES[key]
    if (
        story["artisan_id"] in LAKSHMI_ARTISAN_IDS
        or story["product_id"] == LAKSHMI_PRODUCT_ID
    ):
        raise RuntimeError("Refusing to recreate an archived Lakshmi Artisan or product.")
    for field in ("description", "story"):
        if not getattr(args, f"{key}_{field}").strip():
            raise ValueError(f"{key} {field} must contain the approved demo text.")
    pricing = {
        "materials": to_decimal(getattr(args, f"{key}_materials"), "materials"),
        "hours": to_decimal(getattr(args, f"{key}_hours"), "hours", MAX_HOURS),
        "rate": to_decimal(getattr(args, f"{key}_rate"), "rate"),
        "ngo-cost": to_decimal(getattr(args, f"{key}_ngo_cost"), "ngo"),
        "shipping": to_decimal(getattr(args, f"{key}_shipping"), "shipping"),
    }
    inputs = {
        "materials": pricing["materials"],
        "hours": pricing["hours"],
        "rate": pricing["rate"],
        "ngo": pricing["ngo-cost"],
        "shipping": pricing["shipping"],
    }
    base = calculate_price(**inputs, fee=Decimal("0"))
    fee = platform_fee_for(
        base.artisan_share,
        inputs["ngo"],
        inputs["shipping"],
        settings.platform_fee_pct,
    )
    amounts = calculate_price(**inputs, fee=fee)

    craft = db.get(Craft, story["craft_id"])
    craft_created = False
    if craft is None:
        if key == "dokra":
            raise RuntimeError("The existing Dokra craft record is missing; no record was changed.")
        craft = Craft(
            id=story["craft_id"],
            name=story["craft_name"],
            tribe="Not specified",
            region=story["region"],
            history="",
            steps=[],
            symbols=[],
            gi_status={"status": "unverified", "registry_url": None, "verified_on": None},
            consent_status="pending",
            reviewed_on=None,
            sample=True,
        )
        db.add(craft)
        db.flush()
        craft_created = True
    elif key == "mysore-silk" and (
        craft.name != story["craft_name"] or not craft.sample or craft.consent_status == "withdrawn"
    ):
        raise RuntimeError("Refusing to reuse a non-demo or incompatible Mysore Silk craft record.")

    artisan_expected = {
        "ngo_id": None,
        "display_name": story["name"],
        "village": "Not specified",
        "craft_id": story["craft_id"],
        "story": getattr(args, f"{key}_story"),
        "consent_status": "pending",
        "status": "ACTIVE",
        "sample": True,
    }
    _, artisan_created = _require_matching_record(
        db, Artisan, story["artisan_id"], artisan_expected
    )

    product_expected = {
        "artisan_id": story["artisan_id"],
        "craft_id": story["craft_id"],
        "title": story["title"],
        "description": getattr(args, f"{key}_description"),
        "images": [],
        "materials": amounts.materials,
        "hours": inputs["hours"],
        "rate": inputs["rate"],
        "ngo_cost": amounts.ngo,
        "shipping": amounts.shipping,
        "platform_fee": amounts.fee,
        "status": "PENDING",
        "labels": [story["video_label"]],
        "sample": True,
    }
    product = db.get(Product, story["product_id"])
    product_created = False
    if product is None:
        product = Product(
            id=story["product_id"],
            qr_token=qr.generate_token(settings.qr_secret),
            **product_expected,
        )
        db.add(product)
        db.flush()
        product_created = True
    else:
        mismatches = [
            name for name, value in product_expected.items() if getattr(product, name) != value
        ]
        if mismatches or not qr.has_valid_signature(product.qr_token, settings.qr_secret):
            raise RuntimeError(
                f"Refusing to overwrite existing Product {story['product_id']}; "
                f"fields differ or its QR signature is invalid."
            )

    return product.qr_token, craft_created or artisan_created or product_created


def main() -> None:
    parser, args = _arguments()
    _require_safe_local_database(parser)
    settings = get_settings()

    with SessionLocal() as db:
        results = [_seed_one(db, key, args, settings) for key in STORIES]
        if args.apply:
            db.commit()
        else:
            db.rollback()

    if not args.apply:
        print("Dry run complete. No database rows were written. Re-run with --apply to seed.")
        return
    print("Local fictional demo records are pending and do not represent verified identities.")
    for key, (token, created) in zip(STORIES, results):
        state = "created" if created else "already present"
        print(f"{key}: {state}; verify at /verify/{token}")


if __name__ == "__main__":
    main()
