from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import new_id, require_staff
from ..models import OfflineSyncRecord, User

router = APIRouter(prefix="/api/offline", tags=["offline-sync"])


class SyncIn(BaseModel):
    client_record_id: str = Field(min_length=4, max_length=80)
    entity_type: str = Field(min_length=2, max_length=30)
    entity_id: str | None = Field(default=None, max_length=40)
    operation: str = Field(pattern="^(CREATE|UPDATE|DELETE)$")
    payload: dict


def sync_out(row: OfflineSyncRecord) -> dict:
    return {
        "id": row.id,
        "client_record_id": row.client_record_id,
        "entity_type": row.entity_type,
        "entity_id": row.entity_id,
        "operation": row.operation,
        "status": row.status,
        "conflict": row.conflict,
        "created_at": row.created_at,
        "synced_at": row.synced_at,
    }


@router.post("/sync")
def queue_sync(body: SyncIn, user: User = Depends(require_staff), db: Session = Depends(get_db)):
    existing = db.scalar(
        select(OfflineSyncRecord).where(
            OfflineSyncRecord.user_id == user.id,
            OfflineSyncRecord.client_record_id == body.client_record_id,
        )
    )
    if existing:
        return {"duplicate": True, "record": sync_out(existing)}

    row = OfflineSyncRecord(
        id=new_id("sync"),
        user_id=user.id,
        entity_type=body.entity_type,
        entity_id=body.entity_id,
        client_record_id=body.client_record_id,
        operation=body.operation,
        payload=body.payload,
        status="QUEUED",
        created_at=audit.now_iso(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"duplicate": False, "record": sync_out(row)}


@router.get("/sync")
def sync_queue(user: User = Depends(require_staff), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(OfflineSyncRecord)
        .where(OfflineSyncRecord.user_id == user.id)
        .order_by(OfflineSyncRecord.created_at.desc())
        .limit(200)
    )
    return [sync_out(row) for row in rows]


class SyncResolve(BaseModel):
    status: str = Field(pattern="^(SYNCED|CONFLICT|FAILED)$")
    conflict: dict | None = None


@router.patch("/sync/{sync_id}")
def resolve_sync(sync_id: str, body: SyncResolve,
                 user: User = Depends(require_staff), db: Session = Depends(get_db)):
    row = db.scalar(
        select(OfflineSyncRecord).where(
            OfflineSyncRecord.id == sync_id,
            OfflineSyncRecord.user_id == user.id,
        )
    )
    if not row:
        raise HTTPException(404, "Sync record not found")
    if body.status == "CONFLICT" and body.conflict is None:
        raise HTTPException(422, "Conflict details are required")
    row.status = body.status
    row.conflict = body.conflict
    row.synced_at = audit.now_iso() if body.status == "SYNCED" else None
    db.commit()
    return sync_out(row)
