from __future__ import annotations

import os
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from vault.router import router as vault_router

from .config import get_settings
from .db import SessionLocal, database_is_reachable, init_db, log_database_diagnostic
from .models import Craft, User
from .security import hash_password
from .routers import (
    admin, ai, artisan, auth, heritage, intelligence, media, ngo, offline,
    operations, orders, passport, price, public, verify, cultural,
)

def reset_demo_account_passwords_if_enabled() -> None:
    """One-time password update for the three seeded demo accounts."""
    if os.environ.get("TRIFAIR_RESET_DEMO_ACCOUNTS", "false").lower() != "true":
        return

    password = os.environ.get("TRIFAIR_DEMO_PASSWORD", "")
    if len(password) < 12:
        print("TRIFAIR password reset skipped: demo password must be at least 12 characters.")
        return

    usernames = ("admin", "ngo_one", "ngo_two")

    with SessionLocal() as db:
        updated = 0
        missing = []

        for username in usernames:
            user = db.scalar(
                select(User).where(User.username == username)
            )
            if user is None:
                missing.append(username)
                continue

            user.password_hash = hash_password(password)
            updated += 1

        db.commit()
        print(f"TRIFAIR demo password reset: updated {updated} accounts; missing: {missing}")
def seed_demo_database_if_empty() -> None:
    """Seed synthetic demo rows only when the host explicitly enables it."""
    if os.environ.get("TRIFAIR_AUTO_SEED", "false").lower() != "true":
        return

    with SessionLocal() as db:
        if db.scalar(select(Craft.id).limit(1)) is not None:
            return

        # Render's free filesystem is temporary, so restore synthetic records
        # after a cold start. This never resets a database containing records.
        import seed

        password = os.environ.get("TRIFAIR_DEMO_PASSWORD") or secrets.token_urlsafe(18)
        seed.seed(db, password)


@asynccontextmanager
async def lifespan(_: FastAPI):
    log_database_diagnostic("before_init")
    init_db()
    log_database_diagnostic("after_init")
    seed_demo_database_if_empty()
    reset_demo_account_passwords_if_enabled()
    yield


app = FastAPI(
    title="TRIFAIR API",
    description="Sample data and demo only. No real payments. Independent student project.",
    version="0.1.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware, allow_origins=get_settings().cors_origins, allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Signature"],
)
for r in (public.router, price.router, verify.router, auth.router, orders.router, ngo.router, admin.router,
          artisan.router, media.router, operations.router, ai.router, passport.router, heritage.router,
          intelligence.router, offline.router, cultural.router, vault_router):
    app.include_router(r)


@app.get("/api/health", tags=["meta"])
def health():
    try:
        database_is_reachable()
    except SQLAlchemyError:
        raise HTTPException(status_code=503, detail="Database is temporarily unavailable.") from None
    return {
        "ok": True,
        "database": "reachable",
        "notice": "Sample data and demo only. No real payments. Independent student project.",
    }
