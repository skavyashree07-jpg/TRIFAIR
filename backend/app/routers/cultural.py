from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import get_optional_user, new_id, require_admin, require_staff
from ..models import Artisan, CulturalKnowledgeSubmission, User

router = APIRouter(prefix="/api/cultural", tags=["community-knowledge"])


class CulturalSubmissionIn(BaseModel):
    craft_id: str | None = None
    title: str = Field(min_length=3, max_length=160)
    content: str = Field(min_length=10, max_length=10000)
    language: str = Field(pattern="^(en|hi|kn)$")
    region: str = Field(min_length=1, max_length=120)
    source_attribution: str = Field(min_length=3, max_length=4000)
    contributor_consent: str = Field(pattern="^(pending|consented|withdrawn)$")


def cultural_out(row: CulturalKnowledgeSubmission) -> dict:
    return {
        "id": row.id,
        "submitter_id": row.submitter_id,
        "reviewer_id": row.reviewer_id,
        "ngo_id": row.ngo_id,
        "craft_id": row.craft_id,
        "title": row.title,
        "content": row.content,
        "language": row.language,
        "region": row.region,
        "source_attribution": row.source_attribution,
        "contributor_consent": row.contributor_consent,
        "status": row.status,
        "revision_history": row.revision_history,
        "review_comment": row.review_comment,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


@router.get("/approved")
def approved_knowledge(db: Session = Depends(get_db)):
    rows = db.scalars(
        select(CulturalKnowledgeSubmission)
        .where(
            CulturalKnowledgeSubmission.status == "approved",
            CulturalKnowledgeSubmission.contributor_consent == "consented",
        )
        .order_by(CulturalKnowledgeSubmission.updated_at.desc())
    )
    return [cultural_out(row) for row in rows]


@router.post("/submissions", status_code=201)
def submit_knowledge(body: CulturalSubmissionIn,
                     user: User = Depends(require_staff),
                     db: Session = Depends(get_db)):
    ngo_id = user.ngo_id
    if user.role == "artisan":
        artisan = db.get(Artisan, user.artisan_id)
        ngo_id = artisan.ngo_id if artisan else None
    now = audit.now_iso()
    row = CulturalKnowledgeSubmission(
        id=new_id("cul"),
        submitter_id=user.id,
        ngo_id=ngo_id,
        craft_id=body.craft_id,
        title=body.title,
        content=body.content,
        language=body.language,
        region=body.region,
        source_attribution=body.source_attribution,
        contributor_consent=body.contributor_consent,
        status="draft",
        revision_history=[{"status": "draft", "at": now, "actor": user.username}],
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    audit.append(db, user.username, user.role, "cultural_knowledge_submitted",
                 "cultural_knowledge", row.id, {"craft_id": body.craft_id, "language": body.language})
    db.commit()
    db.refresh(row)
    return cultural_out(row)


@router.get("/submissions")
def submission_history(user: User = Depends(require_staff), db: Session = Depends(get_db)):
    q = select(CulturalKnowledgeSubmission).order_by(CulturalKnowledgeSubmission.updated_at.desc())
    if user.role == "ngo":
        q = q.where(CulturalKnowledgeSubmission.ngo_id == user.ngo_id)
    elif user.role == "artisan":
        q = q.where(CulturalKnowledgeSubmission.submitter_id == user.id)
    return [cultural_out(row) for row in db.scalars(q)]


class CulturalDecision(BaseModel):
    status: str = Field(pattern="^(under_review|approved|rejected|withdrawn)$")
    review_comment: str | None = Field(default=None, max_length=2000)


@router.patch("/submissions/{submission_id}")
def review_knowledge(submission_id: str, body: CulturalDecision,
                     user: User = Depends(require_admin), db: Session = Depends(get_db)):
    row = db.get(CulturalKnowledgeSubmission, submission_id)
    if not row:
        raise HTTPException(404, "Cultural knowledge submission not found")
    now = audit.now_iso()
    row.status = body.status
    row.reviewer_id = user.id
    row.review_comment = body.review_comment
    row.updated_at = now
    history = list(row.revision_history or [])
    history.append({"status": body.status, "at": now, "actor": user.username, "comment": body.review_comment})
    row.revision_history = history
    audit.append(db, user.username, "admin", f"cultural_knowledge_{body.status}",
                 "cultural_knowledge", row.id, {"comment": body.review_comment})
    db.commit()
    db.refresh(row)
    return cultural_out(row)
