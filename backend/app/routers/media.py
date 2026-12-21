from __future__ import annotations

import re
import secrets

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .. import audit, consent
from ..config import get_settings
from ..db import get_db
from ..deps import get_current_user, get_optional_user, require_artisan, require_ngo
from ..media_storage import MediaStorageError, MediaStorageNotConfigured, S3MediaStore
from ..models import Artisan, NGO, Product, ProductMedia, User
from ..relationships import ngo_can_manage_artisan

router = APIRouter(prefix="/api", tags=["product media"])

_UPLOADS = {
    "image/png": ("image", ".png"),
    "image/jpeg": ("image", ".jpg"),
    "image/webp": ("image", ".webp"),
    "video/mp4": ("video", ".mp4"),
    "video/webm": ("video", ".webm"),
}
_RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")


class MediaPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    alt_text: str | None = Field(default=None, min_length=1, max_length=300)
    position: int | None = Field(default=None, ge=0, le=10000)
    is_primary: bool | None = None

    @field_validator("alt_text", mode="before")
    @classmethod
    def require_alt_text(cls, value):
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Alt text cannot be blank")
        return value.strip()


def get_media_store() -> S3MediaStore:
    return S3MediaStore()


def _product_for_management(product_id: str, user: User, db: Session) -> tuple[Product, Artisan]:
    product = db.get(Product, product_id)
    if product is None:
        raise HTTPException(404, "Product not found")
    artisan = db.get(Artisan, product.artisan_id)
    if artisan is None:
        raise HTTPException(404, "Product Artisan profile not found")

    if user.role == "admin":
        return product, artisan
    if user.role == "ngo":
        require_ngo(user, db)
        owner_ngo_id = product.owner_ngo_id or artisan.ngo_id
        ngo = db.get(NGO, user.ngo_id) if user.ngo_id else None
        if (
            owner_ngo_id != user.ngo_id
            or ngo is None
            or not ngo_can_manage_artisan(db, ngo.id, artisan)
        ):
            raise HTTPException(404, "Product not found")
        return product, artisan
    if user.role == "artisan":
        require_artisan(user, db)
        if user.artisan_id != artisan.id:
            raise HTTPException(404, "Product not found")
        return product, artisan
    raise HTTPException(403, "This account cannot manage product media")


def _active_media(db: Session, product_id: str) -> list[ProductMedia]:
    return list(
        db.scalars(
            select(ProductMedia)
            .where(
                ProductMedia.product_id == product_id,
                ProductMedia.status == "ACTIVE",
            )
            .order_by(ProductMedia.position, ProductMedia.id)
        )
    )


def _media_out(media: ProductMedia) -> dict:
    return {
        "id": media.id,
        "product_id": media.product_id,
        "media_type": media.media_type,
        "url": media.url,
        "content_type": media.content_type,
        "alt_text": media.alt_text,
        "is_primary": media.is_primary,
        "consent_status": media.consent_status,
        "position": media.position,
        "status": media.status,
        "size_bytes": media.size_bytes,
    }


def _upload_details(file: UploadFile, db: Session, product: Product) -> tuple[str, str, int]:
    content_type = (file.content_type or "").lower()
    media_type, extension = _UPLOADS.get(content_type, (None, None))
    if media_type is None or extension is None:
        raise HTTPException(422, "Use PNG, JPEG, or WebP images, or MP4/WebM video.")
    file.file.seek(0, 2)
    size = file.file.tell()
    file.file.seek(0)
    settings = get_settings()
    limit = settings.media_max_image_bytes if media_type == "image" else settings.media_max_video_bytes
    if size <= 0:
        raise HTTPException(422, "The selected file is empty.")
    if size > limit:
        limit_mib = limit // (1024 * 1024)
        raise HTTPException(413, f"This {media_type} exceeds the {limit_mib} MiB upload limit.")
    signature = file.file.read(16)
    file.file.seek(0)
    valid = {
        "image/png": signature.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg": signature.startswith(b"\xff\xd8\xff"),
        "image/webp": len(signature) >= 12 and signature.startswith(b"RIFF") and signature[8:12] == b"WEBP",
        "video/mp4": len(signature) >= 8 and signature[4:8] == b"ftyp",
        "video/webm": signature.startswith(b"\x1aE\xdf\xa3"),
    }[content_type]
    if not valid:
        raise HTTPException(422, "File content does not match the selected media type.")
    if media_type == "image":
        try:
            with Image.open(file.file) as image:
                image.verify()
        except (
            Image.DecompressionBombError,
            OSError,
            SyntaxError,
            UnidentifiedImageError,
            ValueError,
        ) as error:
            raise HTTPException(422, "The uploaded image could not be decoded.") from error
        finally:
            file.file.seek(0)
    active = _active_media(db, product.id)
    if len([item for item in active if item.media_type == "image"]) >= 12 and media_type == "image":
        raise HTTPException(409, "A product can have up to 12 active images.")
    if media_type == "video" and any(item.media_type == "video" for item in active):
        raise HTTPException(409, "Remove the current video before uploading its replacement.")
    if len(active) >= 13:
        raise HTTPException(409, "A product can have up to 12 images and one video.")
    return media_type, extension, size


@router.post("/products/{product_id}/media", status_code=201)
def upload_product_media(
    product_id: str,
    request: Request,
    file: UploadFile = File(...),
    alt_text: str = Form(..., min_length=1, max_length=300),
    position: int = Form(default=0, ge=0, le=10000),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    product, artisan = _product_for_management(product_id, user, db)
    if product.status == "REVOKED" or product.archived_at is not None:
        raise HTTPException(409, "Revoked or archived products cannot accept media.")
    media_type, extension, size = _upload_details(file, db, product)
    if not alt_text.strip():
        raise HTTPException(422, "Alt text is required.")

    media_id = f"med_{secrets.token_hex(5)}"
    key = f"products/{product.id}/{media_id}{extension}"
    try:
        store = get_media_store()
    except MediaStorageNotConfigured as error:
        raise HTTPException(503, str(error)) from error
    try:
        store.put(key, file.file, file.content_type or "", size)
    except MediaStorageError as error:
        raise HTTPException(503, str(error)) from error

    active = _active_media(db, product.id)
    media = ProductMedia(
        id=media_id,
        product_id=product.id,
        media_type=media_type,
        url=(
            f"{(get_settings().public_api_url or str(request.base_url)).rstrip('/')}"
            f"/api/media/{media_id}"
        ),
        content_type=file.content_type or "",
        alt_text=alt_text.strip(),
        is_primary=media_type == "image" and not any(
            item.media_type == "image" and item.is_primary for item in active
        ),
        consent_status=artisan.consent_status,
        source=key,
        position=position if position else (max((item.position for item in active), default=-1) + 1),
        status="ACTIVE",
        size_bytes=size,
    )
    db.add(media)
    if product.status == "VERIFIED":
        product.status = "PENDING"
        product.verified_by = None
        product.verified_on = None
        product.labels = [label for label in product.labels if label != "NGO-verified"]
    audit.append(
        db,
        user.username,
        user.role,
        "product_media_uploaded",
        "product_media",
        media.id,
        {"product_id": product.id, "media_type": media.media_type, "size_bytes": size},
    )
    try:
        db.commit()
    except SQLAlchemyError as error:
        db.rollback()
        try:
            store.delete(key)
        except MediaStorageError as cleanup_error:
            raise HTTPException(
                503,
                "Media metadata could not be saved and the uploaded object could not be cleaned up.",
            ) from cleanup_error
        raise HTTPException(500, "Media metadata could not be saved.") from error
    db.refresh(media)
    return _media_out(media)


@router.patch("/products/{product_id}/media/{media_id}")
def update_product_media(
    product_id: str,
    media_id: str,
    body: MediaPatch,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    product, _ = _product_for_management(product_id, user, db)
    media = db.get(ProductMedia, media_id)
    if media is None or media.product_id != product.id or media.status != "ACTIVE":
        raise HTTPException(404, "Active product media not found")
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one media field is required.")
    if changes.get("is_primary") and media.media_type != "image":
        raise HTTPException(422, "Only an image can be the primary product image.")
    if changes.get("is_primary"):
        for item in _active_media(db, product.id):
            if item.media_type == "image":
                item.is_primary = item.id == media.id
    for field, value in changes.items():
        setattr(media, field, value)
    audit.append(
        db,
        user.username,
        user.role,
        "product_media_updated",
        "product_media",
        media.id,
        {"product_id": product.id, "updated_fields": sorted(changes)},
    )
    db.commit()
    db.refresh(media)
    return _media_out(media)


@router.delete("/products/{product_id}/media/{media_id}")
def archive_product_media(
    product_id: str,
    media_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    product, _ = _product_for_management(product_id, user, db)
    media = db.get(ProductMedia, media_id)
    if media is None or media.product_id != product.id:
        raise HTTPException(404, "Product media not found")
    if media.status != "ARCHIVED":
        media.status = "ARCHIVED"
        if media.is_primary:
            replacement = next(
                (
                    item
                    for item in _active_media(db, product.id)
                    if item.id != media.id and item.media_type == "image"
                ),
                None,
            )
            if replacement is not None:
                replacement.is_primary = True
        audit.append(
            db,
            user.username,
            user.role,
            "product_media_archived",
            "product_media",
            media.id,
            {"product_id": product.id},
        )
        db.commit()
    if media.source:
        try:
            get_media_store().delete(media.source)
        except MediaStorageNotConfigured as error:
            raise HTTPException(503, str(error)) from error
        except MediaStorageError as error:
            raise HTTPException(503, str(error)) from error
    return {"id": media.id, "archived": True}


@router.get("/media/{media_id}")
def get_product_media(
    media_id: str,
    request: Request,
    user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    media = db.get(ProductMedia, media_id)
    if media is None or media.status != "ACTIVE" or not media.source:
        raise HTTPException(404, "Media not found")
    product = db.get(Product, media.product_id)
    if product is None:
        raise HTTPException(404, "Media not found")

    publicly_visible = media.consent_status == "consented" and db.scalar(
        consent.public_products(db).where(Product.id == product.id).limit(1)
    ) is not None
    if not publicly_visible:
        if user is None:
            raise HTTPException(404, "Media not found")
        product, artisan = _product_for_management(product.id, user, db)
        if consent.product_consent_blocks_private_media(db, product, artisan):
            raise HTTPException(404, "Media not found")
    status_code = 200
    headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
    }
    byte_range = request.headers.get("range")
    if byte_range:
        match = _RANGE.fullmatch(byte_range.strip())
        if match is None:
            raise HTTPException(416, "Requested media range is invalid.")
        start_text, end_text = match.groups()
        if not start_text and not end_text:
            raise HTTPException(416, "Requested media range is invalid.")
        if start_text:
            start = int(start_text)
            end = min(int(end_text), media.size_bytes - 1) if end_text else media.size_bytes - 1
        else:
            suffix_length = int(end_text)
            if suffix_length <= 0:
                raise HTTPException(416, "Requested media range is invalid.")
            start = max(0, media.size_bytes - suffix_length)
            end = media.size_bytes - 1
        if start >= media.size_bytes or start > end:
            raise HTTPException(
                416,
                "Requested media range is not satisfiable.",
                headers={"Content-Range": f"bytes */{media.size_bytes}"},
            )
        status_code = 206
        storage_range = f"bytes={start}-{end}"
        headers["Content-Range"] = f"bytes {start}-{end}/{media.size_bytes}"
        headers["Content-Length"] = str(end - start + 1)
    else:
        storage_range = None
        headers["Content-Length"] = str(media.size_bytes)

    try:
        store = get_media_store()
        stored = store.get(media.source, storage_range)
    except MediaStorageNotConfigured as error:
        raise HTTPException(503, str(error)) from error
    except MediaStorageError as error:
        raise HTTPException(503, str(error)) from error
    if stored is None:
        raise HTTPException(404, "Media not found")

    return StreamingResponse(
        stored["Body"],
        status_code=status_code,
        media_type=media.content_type,
        headers=headers,
    )
