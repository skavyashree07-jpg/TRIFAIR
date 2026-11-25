from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit, consent
from ..db import get_db
from ..deps import new_id, require_artisan
from ..models import (
    ArtisanLearningProgress, Craft, CraftKnowledge,
    KnowledgeRelationship, User,
)

router = APIRouter(prefix="/api/heritage", tags=["heritage"])


@router.get("/crafts")
def heritage_crafts(db: Session = Depends(get_db)):
    rows = db.scalars(consent.public_crafts().order_by(Craft.name))
    result = []
    for craft in rows:
        knowledge = db.scalar(select(CraftKnowledge).where(CraftKnowledge.craft_id == craft.id))
        result.append({
            "id": craft.id,
            "name": craft.name,
            "tribe": craft.tribe,
            "region": craft.region,
            "history": craft.history,
            "steps": craft.steps,
            "symbols": craft.symbols,
            "care_instructions": knowledge.care_instructions if knowledge else [],
            "source_references": knowledge.source_references if knowledge else [],
            "sample": craft.sample,
        })
    return result


@router.get("/crafts/{craft_id}")
def heritage_craft(craft_id: str, db: Session = Depends(get_db)):
    craft = db.scalar(consent.public_crafts().where(Craft.id == craft_id))
    if not craft:
        raise HTTPException(404, "Heritage record not found")
    knowledge = db.scalar(select(CraftKnowledge).where(CraftKnowledge.craft_id == craft_id))
    relationships = db.scalars(
        select(KnowledgeRelationship).where(
            KnowledgeRelationship.consent_status == "consented",
            KnowledgeRelationship.source_type == "craft",
            KnowledgeRelationship.source_id == craft_id,
        )
    )
    return {
        "craft": {
            "id": craft.id, "name": craft.name, "tribe": craft.tribe,
            "region": craft.region, "history": craft.history,
            "steps": craft.steps, "symbols": craft.symbols,
            "gi_status": craft.gi_status,
        },
        "knowledge": {
            "summary": knowledge.summary if knowledge else craft.history,
            "production_steps": knowledge.production_steps if knowledge else craft.steps,
            "care_instructions": knowledge.care_instructions if knowledge else [],
            "source_references": knowledge.source_references if knowledge else [],
            "consent_status": knowledge.consent_status if knowledge else "pending",
            "sensitivity": knowledge.sensitivity if knowledge else "PUBLIC",
        } if knowledge or craft else None,
        "related": [
            {
                "target_type": row.target_type,
                "target_id": row.target_id,
                "relationship": row.relationship,
                "source_reference": row.source_reference,
            }
            for row in relationships
        ],
        "sample": craft.sample,
    }


class LearningProgressIn(BaseModel):
    module_key: str = Field(min_length=2, max_length=80)
    progress_pct: int = Field(ge=0, le=100)
    language: str = Field(default="en", pattern="^(en|hi|kn)$")
    status: str = Field(default="IN_PROGRESS")


@router.get("/learning")
def learning_catalogue():
    return [
        {"key": "selling-basics", "title": "Basic digital selling", "language": "en", "minutes": 8},
        {"key": "product-photography", "title": "Product photography", "language": "en", "minutes": 6},
        {"key": "packaging-care", "title": "Packaging and customer communication", "language": "en", "minutes": 7},
        {"key": "pricing-basics", "title": "Simple costing and fair pricing", "language": "en", "minutes": 10},
    ]


@router.get("/learning/progress")
def learning_progress(user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    return [
        {
            "module_key": row.module_key,
            "status": row.status,
            "progress_pct": row.progress_pct,
            "language": row.language,
            "updated_at": row.updated_at,
        }
        for row in db.scalars(
            select(ArtisanLearningProgress)
            .where(ArtisanLearningProgress.artisan_id == user.artisan_id)
            .order_by(ArtisanLearningProgress.updated_at.desc())
        )
    ]


@router.put("/learning/progress")
def update_learning_progress(body: LearningProgressIn, user: User = Depends(require_artisan), db: Session = Depends(get_db)):
    if body.status not in ("NOT_STARTED", "IN_PROGRESS", "COMPLETED"):
        raise HTTPException(422, "status must be NOT_STARTED, IN_PROGRESS or COMPLETED")
    row = db.scalar(
        select(ArtisanLearningProgress).where(
            ArtisanLearningProgress.artisan_id == user.artisan_id,
            ArtisanLearningProgress.module_key == body.module_key,
        )
    )
    now = audit.now_iso()
    if row is None:
        row = ArtisanLearningProgress(
            id=new_id("learn"), artisan_id=user.artisan_id,
            module_key=body.module_key, status=body.status,
            progress_pct=100 if body.status == "COMPLETED" else body.progress_pct,
            language=body.language, updated_at=now,
        )
        db.add(row)
    else:
        row.status = body.status
        row.progress_pct = 100 if body.status == "COMPLETED" else body.progress_pct
        row.language = body.language
        row.updated_at = now
    db.commit()
    return {
        "module_key": row.module_key,
        "status": row.status,
        "progress_pct": row.progress_pct,
        "language": row.language,
        "updated_at": row.updated_at,
    }
