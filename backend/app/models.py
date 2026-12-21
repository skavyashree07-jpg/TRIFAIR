"""SQLAlchemy models. Field names match the shared data shapes exactly.

Additions beyond the shared brief (flagged for the team):
  NGO (new shape), User, AuditLog, ScanLog, PaymentEvent,
  Product.listed_price / price_review / price_reason,
  Order.quantity / artisan_share / buyer_label / payment_status,
  PayoutLedger.ngo_id / licence_id / kind (order_id and artisan_id nullable),
  Artisan.status, Design.ngo_id, Licence.created_at / decided_by / decided_on.
"""
from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import (
    DDL, JSON, BigInteger, Boolean, ForeignKey, Index, Integer, String, Text,
    UniqueConstraint, event,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import TypeDecorator

from .db import Base


class Money(TypeDecorator):
    """Decimal rounded half-up to cents and stored as integer hundredths."""

    impl = BigInteger
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        return int(
            (Decimal(str(value)) * 100).to_integral_value(rounding=ROUND_HALF_UP)
        )

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return Decimal(value) / 100


class Craft(Base):
    __tablename__ = "crafts"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    tribe: Mapped[str] = mapped_column(String(120))
    region: Mapped[str] = mapped_column(String(120))
    history: Mapped[str] = mapped_column(Text)
    steps: Mapped[list] = mapped_column(JSON, default=list)
    symbols: Mapped[list] = mapped_column(JSON, default=list)
    gi_status: Mapped[dict] = mapped_column(JSON)  # {status, registry_url, verified_on}
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    reviewed_on: Mapped[str | None] = mapped_column(String(10), nullable=True)
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class NGO(Base):
    __tablename__ = "ngos"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    region: Mapped[str] = mapped_column(String(120))
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    status: Mapped[str] = mapped_column(String(20), default="PENDING")  # PENDING|ACTIVE|SUSPENDED|REVOKED
    verified_on: Mapped[str | None] = mapped_column(String(10), nullable=True)
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class Artisan(Base):
    __tablename__ = "artisans"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    ngo_id: Mapped[str | None] = mapped_column(ForeignKey("ngos.id"), nullable=True)
    display_name: Mapped[str] = mapped_column(String(120))
    village: Mapped[str] = mapped_column(String(120))  # village name only, no precise location
    craft_id: Mapped[str] = mapped_column(ForeignKey("crafts.id"))
    story: Mapped[str] = mapped_column(Text, default="")
    years_experience: Mapped[int | None] = mapped_column(Integer, nullable=True)
    story_consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    photo_consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    consent_updated_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    endorsed_by: Mapped[str | None] = mapped_column(String(160), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")  # ACTIVE|SUSPENDED|ARCHIVED
    archived_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class ArtisanNGORelationship(Base):
    __tablename__ = "artisan_ngo_relationships"

    artisan_id: Mapped[str] = mapped_column(
        ForeignKey("artisans.id"), primary_key=True
    )
    ngo_id: Mapped[str] = mapped_column(ForeignKey("ngos.id"), primary_key=True)
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE")
    granted_on: Mapped[str] = mapped_column(String(32))
    revoked_on: Mapped[str | None] = mapped_column(String(32), nullable=True)


class Product(Base):
    __tablename__ = "products"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    artisan_id: Mapped[str] = mapped_column(ForeignKey("artisans.id"))
    owner_ngo_id: Mapped[str | None] = mapped_column(ForeignKey("ngos.id"), nullable=True)
    craft_id: Mapped[str] = mapped_column(ForeignKey("crafts.id"))
    title: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    images: Mapped[list] = mapped_column(JSON, default=list)
    materials: Mapped[Decimal] = mapped_column(Money)
    hours: Mapped[Decimal] = mapped_column(Money)
    rate: Mapped[Decimal] = mapped_column(Money)
    ngo_cost: Mapped[Decimal] = mapped_column(Money)
    shipping: Mapped[Decimal] = mapped_column(Money)
    platform_fee: Mapped[Decimal] = mapped_column(Money)
    listed_price: Mapped[Decimal | None] = mapped_column(Money, nullable=True)
    price_review: Mapped[str] = mapped_column(String(10), default="NONE")  # NONE|PENDING|APPROVED
    price_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    qr_token: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    status: Mapped[str] = mapped_column(String(10), default="PENDING")  # PENDING|VERIFIED|REVOKED|EXPIRED
    labels: Mapped[list] = mapped_column(JSON, default=list)
    verified_by: Mapped[str | None] = mapped_column(String(80), nullable=True)
    verified_on: Mapped[str | None] = mapped_column(String(10), nullable=True)
    made_on: Mapped[str | None] = mapped_column(String(10), nullable=True)
    archived_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    sample: Mapped[bool] = mapped_column(Boolean, default=True)
    media_items: Mapped[list["ProductMedia"]] = relationship(
        back_populates="product",
        order_by="ProductMedia.position",
        lazy="selectin",
    )


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"))
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    total: Mapped[Decimal] = mapped_column(Money)
    artisan_share: Mapped[Decimal] = mapped_column(Money)
    buyer_label: Mapped[str | None] = mapped_column(String(60), nullable=True)  # no real contact data
    status: Mapped[str] = mapped_column(String(20), default="PLACED")
    payment_status: Mapped[str] = mapped_column(String(20), default="UNPAID")  # UNPAID|PAID_SANDBOX|FAILED
    created_at: Mapped[str] = mapped_column(String(32))
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class PayoutLedger(Base):
    __tablename__ = "payout_ledger"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    ngo_id: Mapped[str] = mapped_column(ForeignKey("ngos.id"))
    artisan_id: Mapped[str | None] = mapped_column(ForeignKey("artisans.id"), nullable=True)
    order_id: Mapped[str | None] = mapped_column(ForeignKey("orders.id"), nullable=True)
    licence_id: Mapped[str | None] = mapped_column(ForeignKey("licences.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(10), default="SALE")  # SALE|ROYALTY
    amount: Mapped[Decimal] = mapped_column(Money)
    status: Mapped[str] = mapped_column(String(10), default="PENDING")  # PENDING|READY|PAID
    bank_reference: Mapped[str | None] = mapped_column(String(60), nullable=True)  # a reference only
    paid_on: Mapped[str | None] = mapped_column(String(10), nullable=True)
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class Design(Base):
    __tablename__ = "designs"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    ngo_id: Mapped[str] = mapped_column(ForeignKey("ngos.id"))
    community: Mapped[str] = mapped_column(String(160))
    title: Mapped[str] = mapped_column(String(160))
    meaning: Mapped[str] = mapped_column(Text)
    file_hash: Mapped[str] = mapped_column(String(64), unique=True)
    registered_on: Mapped[str] = mapped_column(String(10))
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    licence_policy: Mapped[str] = mapped_column(String(20), default="NOT_AVAILABLE")
    visibility: Mapped[str] = mapped_column(String(10), default="public")  # public|view_only|private
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class Licence(Base):
    __tablename__ = "licences"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    design_id: Mapped[str] = mapped_column(ForeignKey("designs.id"))
    requester: Mapped[str] = mapped_column(String(120))
    purpose: Mapped[str] = mapped_column(Text)
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(12), default="REQUESTED")
    fee: Mapped[Decimal | None] = mapped_column(Money, nullable=True)
    created_at: Mapped[str] = mapped_column(String(32))
    decided_by: Mapped[str | None] = mapped_column(String(80), nullable=True)
    decided_on: Mapped[str | None] = mapped_column(String(10), nullable=True)
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        Index("uq_users_artisan_id", "artisan_id", unique=True),
        Index("uq_users_ngo_id", "ngo_id", unique=True),
    )

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    username: Mapped[str] = mapped_column(String(60), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(300))
    role: Mapped[str] = mapped_column(String(10))  # admin|ngo|artisan
    ngo_id: Mapped[str | None] = mapped_column(ForeignKey("ngos.id"), nullable=True)
    artisan_id: Mapped[str | None] = mapped_column(ForeignKey("artisans.id"), nullable=True)
    mfa_secret: Mapped[str | None] = mapped_column(String(64), nullable=True)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    mfa_recovery_codes: Mapped[list] = mapped_column(JSON, default=list)
    mfa_last_code: Mapped[str | None] = mapped_column(String(12), nullable=True)
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="false"
    )
    account_status: Mapped[str] = mapped_column(String(12), default="ACTIVE", server_default="ACTIVE")
    disabled_at: Mapped[str | None] = mapped_column(String(32), nullable=True)


class AuditLog(Base):
    """Append-only. UPDATE and DELETE are blocked by ORM hooks and SQLite triggers."""

    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ts: Mapped[str] = mapped_column(String(32))
    actor: Mapped[str] = mapped_column(String(80))
    actor_role: Mapped[str] = mapped_column(String(10))
    action: Mapped[str] = mapped_column(String(60))
    target_type: Mapped[str] = mapped_column(String(30))
    target_id: Mapped[str] = mapped_column(String(60))
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON text
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64))


class ScanLog(Base):
    """Time and token hash only. No IP address or personal data."""

    __tablename__ = "scan_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    token_hash: Mapped[str] = mapped_column(String(64))
    scanned_at: Mapped[str] = mapped_column(String(32), index=True)


class Report(Base):
    __tablename__ = "reports"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    product_id: Mapped[str | None] = mapped_column(ForeignKey("products.id"), nullable=True, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), index=True)
    category: Mapped[str] = mapped_column(String(24))
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="NEW")  # NEW|REVIEWED|CONFIRMED_FAKE|DISMISSED
    created_at: Mapped[str] = mapped_column(String(32))


class PaymentEvent(Base):
    __tablename__ = "payment_events"
    idempotency_key: Mapped[str] = mapped_column(String(80), primary_key=True)
    order_id: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(10))
    processed_at: Mapped[str] = mapped_column(String(32))


class AIInteraction(Base):
    """Audit metadata for AI assistance. Raw prompts and private prompt data are not stored."""
    __tablename__ = "ai_interactions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    role: Mapped[str] = mapped_column(String(20), index=True)
    audience: Mapped[str] = mapped_column(String(20), index=True)  # artisan|ngo|staff|public
    feature: Mapped[str] = mapped_column(String(40), index=True)
    input_summary: Mapped[str] = mapped_column(String(500))
    output_json: Mapped[dict] = mapped_column(JSON)
    provider: Mapped[str] = mapped_column(String(40))
    fallback_used: Mapped[bool] = mapped_column(Boolean, default=False)
    human_approved: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[str] = mapped_column(String(32), index=True)


class ProductProvenanceVersion(Base):
    __tablename__ = "product_provenance_versions"
    __table_args__ = (UniqueConstraint("product_id", "version", name="uq_product_provenance_version"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), index=True)
    snapshot: Mapped[dict] = mapped_column(JSON)
    source: Mapped[str] = mapped_column(String(80))
    created_by: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[str] = mapped_column(String(32), index=True)
    revoked_at: Mapped[str | None] = mapped_column(String(32), nullable=True)


class ConsentVersion(Base):
    __tablename__ = "consent_versions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    target_type: Mapped[str] = mapped_column(String(30), index=True)
    target_id: Mapped[str] = mapped_column(String(40), index=True)
    version: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), index=True)
    purpose: Mapped[str] = mapped_column(String(120))
    visibility: Mapped[str] = mapped_column(String(20), default="public")
    effective_from: Mapped[str] = mapped_column(String(32), index=True)
    effective_until: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_by: Mapped[str] = mapped_column(String(80))
    source: Mapped[str] = mapped_column(String(80))
    revoked_at: Mapped[str | None] = mapped_column(String(32), nullable=True)


class OfflineSyncRecord(Base):
    __tablename__ = "offline_sync_records"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    entity_type: Mapped[str] = mapped_column(String(30), index=True)
    entity_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    client_record_id: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    operation: Mapped[str] = mapped_column(String(20))
    payload: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default="PENDING", index=True)
    conflict: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), index=True)
    synced_at: Mapped[str | None] = mapped_column(String(32), nullable=True)


class CraftKnowledge(Base):
    __tablename__ = "craft_knowledge"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    craft_id: Mapped[str] = mapped_column(ForeignKey("crafts.id"), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(160))
    summary: Mapped[str] = mapped_column(Text)
    production_steps: Mapped[list] = mapped_column(JSON, default=list)
    care_instructions: Mapped[list] = mapped_column(JSON, default=list)
    source_references: Mapped[list] = mapped_column(JSON, default=list)
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    sensitivity: Mapped[str] = mapped_column(String(20), default="PUBLIC")
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class KnowledgeRelationship(Base):
    __tablename__ = "knowledge_relationships"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    source_type: Mapped[str] = mapped_column(String(30), index=True)
    source_id: Mapped[str] = mapped_column(String(40), index=True)
    target_type: Mapped[str] = mapped_column(String(30), index=True)
    target_id: Mapped[str] = mapped_column(String(40), index=True)
    relationship: Mapped[str] = mapped_column(String(40), index=True)
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)


class ArtisanStory(Base):
    __tablename__ = "artisan_stories"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    artisan_id: Mapped[str] = mapped_column(ForeignKey("artisans.id"), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(160))
    story: Mapped[str] = mapped_column(Text)
    challenges: Mapped[list] = mapped_column(JSON, default=list)
    ngo_support: Mapped[str] = mapped_column(Text)
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class ProductMedia(Base):
    __tablename__ = "product_media"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"), index=True)
    media_type: Mapped[str] = mapped_column(String(20), default="image")
    url: Mapped[str] = mapped_column(String(500))
    content_type: Mapped[str] = mapped_column(String(100), default="image/jpeg")
    alt_text: Mapped[str] = mapped_column(String(300))
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_status: Mapped[str] = mapped_column(String(20), default="pending")
    source: Mapped[str] = mapped_column(String(300), default="")
    position: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    product: Mapped[Product] = relationship(back_populates="media_items")


class ArtisanLearningProgress(Base):
    __tablename__ = "artisan_learning_progress"
    __table_args__ = (UniqueConstraint("artisan_id", "module_key", name="uq_artisan_learning_module"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    artisan_id: Mapped[str] = mapped_column(ForeignKey("artisans.id"), index=True)
    module_key: Mapped[str] = mapped_column(String(80), index=True)
    status: Mapped[str] = mapped_column(String(20), default="NOT_STARTED")
    progress_pct: Mapped[int] = mapped_column(Integer, default=0)
    language: Mapped[str] = mapped_column(String(10), default="en")
    updated_at: Mapped[str] = mapped_column(String(32), index=True)


class DemandInsight(Base):
    __tablename__ = "demand_insights"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    scope: Mapped[str] = mapped_column(String(30), index=True)
    scope_id: Mapped[str] = mapped_column(String(40), index=True)
    period: Mapped[str] = mapped_column(String(20))
    dataset_size: Mapped[int] = mapped_column(Integer)
    method: Mapped[str] = mapped_column(String(80))
    confidence: Mapped[dict] = mapped_column(JSON)
    insights: Mapped[dict] = mapped_column(JSON)
    generated_at: Mapped[str] = mapped_column(String(32), index=True)
    sample: Mapped[bool] = mapped_column(Boolean, default=True)


class ProductSimilarityAlert(Base):
    __tablename__ = "product_similarity_alerts"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id"), index=True)
    candidate_product_id: Mapped[str] = mapped_column(ForeignKey("products.id"), index=True)
    similarity_score: Mapped[Decimal] = mapped_column(Money)
    reason: Mapped[str] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(20), default="OPEN", index=True)
    created_at: Mapped[str] = mapped_column(String(32), index=True)


class CulturalKnowledgeSubmission(Base):
    __tablename__ = "cultural_knowledge_submissions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    submitter_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    reviewer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    ngo_id: Mapped[str | None] = mapped_column(ForeignKey("ngos.id"), nullable=True, index=True)
    craft_id: Mapped[str | None] = mapped_column(ForeignKey("crafts.id"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(160))
    content: Mapped[str] = mapped_column(Text)
    language: Mapped[str] = mapped_column(String(10), index=True)
    region: Mapped[str] = mapped_column(String(120))
    source_attribution: Mapped[str] = mapped_column(Text)
    contributor_consent: Mapped[str] = mapped_column(String(20), default="pending")
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    revision_history: Mapped[list] = mapped_column(JSON, default=list)
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), index=True)
    updated_at: Mapped[str] = mapped_column(String(32), index=True)


class AIApproval(Base):
    __tablename__ = "ai_approvals"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    interaction_id: Mapped[str] = mapped_column(ForeignKey("ai_interactions.id"), index=True)
    output_type: Mapped[str] = mapped_column(String(40), index=True)
    submitter_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    reviewer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    ngo_id: Mapped[str | None] = mapped_column(ForeignKey("ngos.id"), nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(20), default="PENDING", index=True)
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    submitted_at: Mapped[str] = mapped_column(String(32), index=True)
    reviewed_at: Mapped[str | None] = mapped_column(String(32), nullable=True)


class ListingSubmission(Base):
    __tablename__ = "listing_submissions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    client_submission_id: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    artisan_id: Mapped[str] = mapped_column(ForeignKey("artisans.id"), index=True)
    ngo_id: Mapped[str] = mapped_column(ForeignKey("ngos.id"), index=True)
    submitter_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    reviewer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    ai_interaction_id: Mapped[str | None] = mapped_column(ForeignKey("ai_interactions.id"), nullable=True)
    images: Mapped[list] = mapped_column(JSON, default=list)
    title: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text)
    craft_id: Mapped[str] = mapped_column(ForeignKey("crafts.id"))
    tags: Mapped[list] = mapped_column(JSON, default=list)
    materials: Mapped[Decimal] = mapped_column(Money)
    hours: Mapped[Decimal] = mapped_column(Money)
    rate: Mapped[Decimal] = mapped_column(Money)
    ngo_cost: Mapped[Decimal] = mapped_column(Money)
    shipping: Mapped[Decimal] = mapped_column(Money)
    listed_price: Mapped[Decimal | None] = mapped_column(Money, nullable=True)
    made_on: Mapped[str | None] = mapped_column(String(10), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="PENDING", index=True)
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    product_id: Mapped[str | None] = mapped_column(ForeignKey("products.id"), nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), index=True)
    reviewed_at: Mapped[str | None] = mapped_column(String(32), nullable=True)


# ---- append-only enforcement for the audit log --------------------------------
for _op in ("UPDATE", "DELETE"):
    event.listen(
        AuditLog.__table__,
        "after_create",
        DDL(
            f"CREATE TRIGGER IF NOT EXISTS audit_log_no_{_op.lower()} BEFORE {_op} ON audit_log "
            "BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;"
        ).execute_if(dialect="sqlite"),
    )


POSTGRESQL_AUDIT_PROTECTION_FUNCTION = """
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only';
END;
$$
"""

POSTGRESQL_AUDIT_PROTECTION_TRIGGERS = (
    """
    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1
            FROM pg_trigger
            WHERE tgname = 'audit_log_no_update'
              AND tgrelid = 'audit_log'::regclass
              AND NOT tgisinternal
        ) THEN
            CREATE TRIGGER audit_log_no_update
            BEFORE UPDATE ON audit_log
            FOR EACH ROW
            EXECUTE FUNCTION prevent_audit_log_mutation();
        END IF;
    END;
    $$;
    """,
    """
    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1
            FROM pg_trigger
            WHERE tgname = 'audit_log_no_delete'
              AND tgrelid = 'audit_log'::regclass
              AND NOT tgisinternal
        ) THEN
            CREATE TRIGGER audit_log_no_delete
            BEFORE DELETE ON audit_log
            FOR EACH ROW
            EXECUTE FUNCTION prevent_audit_log_mutation();
        END IF;
    END;
    $$;
    """,
)


def install_postgresql_audit_protection(engine) -> None:
    """Create direct-SQL append-only protection for PostgreSQL databases."""
    if engine.dialect.name != "postgresql":
        return

    with engine.begin() as connection:
        connection.exec_driver_sql(POSTGRESQL_AUDIT_PROTECTION_FUNCTION)
        for trigger_sql in POSTGRESQL_AUDIT_PROTECTION_TRIGGERS:
            connection.exec_driver_sql(trigger_sql)


# Create the PostgreSQL trigger function and triggers on fresh PostgreSQL tables.
event.listen(
    AuditLog.__table__,
    "after_create",
    DDL(POSTGRESQL_AUDIT_PROTECTION_FUNCTION).execute_if(dialect="postgresql"),
)
for trigger_sql in POSTGRESQL_AUDIT_PROTECTION_TRIGGERS:
    event.listen(
        AuditLog.__table__,
        "after_create",
        DDL(trigger_sql).execute_if(dialect="postgresql"),
    )


@event.listens_for(AuditLog, "before_update")
@event.listens_for(AuditLog, "before_delete")
def _audit_immutable(mapper, connection, target):
    raise RuntimeError("audit_log is append-only")


@event.listens_for(ProductProvenanceVersion, "before_update")
@event.listens_for(ProductProvenanceVersion, "before_delete")
def _provenance_immutable(mapper, connection, target):
    raise RuntimeError("product provenance history is append-only")


@event.listens_for(ConsentVersion, "before_update")
@event.listens_for(ConsentVersion, "before_delete")
def _consent_history_immutable(mapper, connection, target):
    raise RuntimeError("consent history is append-only")


for _model, _table_name in (
    (ProductProvenanceVersion, "product_provenance_versions"),
    (ConsentVersion, "consent_versions"),
):
    for _op in ("UPDATE", "DELETE"):
        event.listen(
            _model.__table__,
            "after_create",
            DDL(
                f"CREATE TRIGGER IF NOT EXISTS {_table_name}_no_{_op.lower()} "
                f"BEFORE {_op} ON {_table_name} "
                f"BEGIN SELECT RAISE(ABORT, '{_table_name} is append-only'); END;"
            ).execute_if(dialect="sqlite"),
        )
