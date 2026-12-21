from __future__ import annotations

import base64
import binascii
import re
from datetime import date

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.orm import Session

from . import audit, qr
from .config import get_settings
from .deps import new_id
from .models import Artisan, Product
from .pricing import PricingError, calculate_price, check_listing, platform_fee_for, to_decimal
from .serializers import product_out

_IMAGE_DATA_URI = re.compile(r"^data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$")
_MAX_IMAGE_BYTES = 1_048_576
_MAX_PRODUCT_IMAGE_BYTES = 4 * _MAX_IMAGE_BYTES


class ProductDetailsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=4000)
    images: list[str] = Field(default_factory=list, max_length=12)
    made_on: date | None = None
    materials: float = Field(ge=0)
    hours: float = Field(ge=0)
    rate: float = Field(ge=0)
    ngo_cost: float = Field(ge=0)
    shipping: float = Field(ge=0)
    listed_price: float | None = Field(default=None, ge=0)
    save_as_draft: bool = False

    @field_validator("images")
    @classmethod
    def validate_images(cls, images: list[str]) -> list[str]:
        return validate_product_images(images)


class ProductPatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    images: list[str] | None = Field(default=None, max_length=12)
    made_on: date | None = None
    materials: float | None = Field(default=None, ge=0)
    hours: float | None = Field(default=None, ge=0)
    rate: float | None = Field(default=None, ge=0)
    ngo_cost: float | None = Field(default=None, ge=0)
    shipping: float | None = Field(default=None, ge=0)
    listed_price: float | None = Field(default=None, ge=0)
    save_as_draft: bool | None = None

    @field_validator(
        "title",
        "description",
        "images",
        "materials",
        "hours",
        "rate",
        "ngo_cost",
        "shipping",
        "save_as_draft",
    )
    @classmethod
    def reject_null_values(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title must not be blank")
        return value

    @field_validator("images")
    @classmethod
    def validate_images(cls, images: list[str] | None) -> list[str] | None:
        return validate_product_images(images) if images is not None else images


def validate_product_images(images: list[str]) -> list[str]:
    stored_bytes = 0
    for image in images:
        if not image.startswith("data:"):
            continue
        match = _IMAGE_DATA_URI.fullmatch(image)
        if not match:
            raise ValueError("Uploaded images must be PNG, JPEG or WebP data URLs")
        image_type, encoded = match.groups()
        if len(encoded) > ((_MAX_IMAGE_BYTES + 2) // 3) * 4:
            raise ValueError("Each uploaded image must be 1 MiB or smaller")
        try:
            content = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError):
            raise ValueError("Uploaded image data is invalid") from None
        if len(content) > _MAX_IMAGE_BYTES:
            raise ValueError("Each uploaded image must be 1 MiB or smaller")
        signatures = {
            "png": content.startswith(b"\x89PNG\r\n\x1a\n"),
            "jpeg": content.startswith(b"\xff\xd8\xff"),
            "webp": len(content) >= 12 and content.startswith(b"RIFF") and content[8:12] == b"WEBP",
        }
        if not signatures[image_type]:
            raise ValueError("Uploaded image content does not match its file type")
        stored_bytes += len(content)
    if stored_bytes > _MAX_PRODUCT_IMAGE_BYTES:
        raise ValueError("Product images may contain at most 4 MiB of uploaded image data")
    return images


def create_product_record(
    artisan: Artisan,
    craft_id: str,
    body: ProductDetailsIn,
    actor: str,
    actor_role: str,
    db: Session,
    owner_ngo_id: str | None = None,
) -> dict:
    if craft_id != artisan.craft_id:
        raise HTTPException(422, "Product craft must match the artisan profile craft")
    try:
        labour = calculate_price(body.materials, body.hours, body.rate, 0, 0, 0)
        fee = platform_fee_for(
            labour.artisan_share,
            body.ngo_cost,
            body.shipping,
            get_settings().platform_fee_pct,
        )
        result = calculate_price(
            body.materials,
            body.hours,
            body.rate,
            body.ngo_cost,
            body.shipping,
            fee,
        )
        listing = check_listing(result, body.listed_price)
    except PricingError as error:
        raise HTTPException(422, str(error)) from None

    product = Product(
        id=new_id("prod"),
        artisan_id=artisan.id,
        owner_ngo_id=owner_ngo_id,
        craft_id=craft_id,
        title=body.title,
        description=body.description,
        images=body.images,
        materials=result.materials,
        hours=to_decimal(body.hours, "hours"),
        rate=to_decimal(body.rate, "rate"),
        ngo_cost=result.ngo,
        shipping=result.shipping,
        platform_fee=result.fee,
        made_on=body.made_on.isoformat() if body.made_on else None,
        listed_price=listing.effective_price if listing.below_minimum else None,
        price_review="PENDING" if listing.below_minimum else "NONE",
        qr_token=qr.generate_token(get_settings().qr_secret),
        status="DRAFT" if body.save_as_draft else "PENDING",
        labels=[],
        sample=False,
    )
    db.add(product)
    audit.append(
        db,
        actor,
        actor_role,
        "product_created",
        "product",
        product.id,
        {
            "artisan_id": artisan.id,
            "below_minimum": listing.below_minimum,
            "total": str(result.total),
            "status": product.status,
        },
    )
    db.commit()
    return product_out(product, include_internal=True)


def update_product_record(
    product: Product,
    changes: dict,
    actor: str,
    actor_role: str,
    db: Session,
) -> dict:
    if not changes:
        return product_out(product, include_internal=True)

    def current_value(name: str):
        if name == "save_as_draft":
            return product.status == "DRAFT"
        value = getattr(product, name)
        if name == "made_on" and value is not None:
            return date.fromisoformat(value)
        return value

    changed_fields = [
        name for name, value in changes.items() if current_value(name) != value
    ]
    if not changed_fields:
        return product_out(product, include_internal=True)

    changes = dict(changes)
    save_as_draft = changes.pop("save_as_draft", False)
    pricing_fields = {"materials", "hours", "rate", "ngo_cost", "shipping", "listed_price"}
    price_changed = bool(pricing_fields.intersection(changed_fields))
    for name in changed_fields:
        if name in pricing_fields or name == "save_as_draft":
            continue
        value = changes[name]
        setattr(product, name, value.isoformat() if name == "made_on" and value else value)

    if price_changed:
        materials = changes.get("materials", product.materials)
        hours = changes.get("hours", product.hours)
        rate = changes.get("rate", product.rate)
        ngo_cost = changes.get("ngo_cost", product.ngo_cost)
        shipping = changes.get("shipping", product.shipping)
        listed_price = changes.get(
            "listed_price",
            float(product.listed_price) if product.listed_price is not None else None,
        )
        try:
            labour = calculate_price(materials, hours, rate, 0, 0, 0)
            fee = platform_fee_for(
                labour.artisan_share,
                ngo_cost,
                shipping,
                get_settings().platform_fee_pct,
            )
            result = calculate_price(materials, hours, rate, ngo_cost, shipping, fee)
            listing = check_listing(result, listed_price)
        except PricingError as error:
            raise HTTPException(422, str(error)) from None
        product.materials = result.materials
        product.hours = to_decimal(hours, "hours")
        product.rate = to_decimal(rate, "rate")
        product.ngo_cost = result.ngo
        product.shipping = result.shipping
        product.platform_fee = result.fee
        product.listed_price = listing.effective_price if listing.below_minimum else None
        product.price_review = "PENDING" if listing.below_minimum else "NONE"
        product.price_reason = None

    was_verified = product.status == "VERIFIED"
    product.status = "DRAFT" if save_as_draft else "PENDING"
    product.verified_by = None
    product.verified_on = None
    product.labels = [label for label in product.labels if label != "NGO-verified"]
    audit.append(
        db,
        actor,
        actor_role,
        "product_updated",
        "product",
        product.id,
        {
            "updated_fields": changed_fields,
            "verification_reset": was_verified,
            "status": product.status,
        },
    )
    db.commit()
    db.refresh(product)
    return product_out(product, include_internal=True)
