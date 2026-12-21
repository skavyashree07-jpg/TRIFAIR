# TRIFAIR backend (Person 2)

FastAPI + SQLAlchemy 2 + SQLite. Sample data and demo only. No real payments. Independent student project.

## Run locally (Windows PowerShell)
```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
py -c "import secrets; print(secrets.token_urlsafe(48))"
```
Put three different generated values into the three secret variables in `.env`. Existing `trifair.db` is preserved; missing tables are created compatibly. To seed only an empty database, run `py seed.py` without `--reset`. Do not use `--reset` on data you need to keep.

Start the API at the default port 8001 with `python -m app`; set `TRIFAIR_PORT` in `.env` to change it. OpenAPI is at http://127.0.0.1:8001/docs. The equivalent fixed-port command is `python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload`. Run `pytest` for the backend suite. Demo users: `admin`, `ngo_one` (ngo_s1), and `ngo_two` (ngo_s2); the password is printed only when seeding an empty database.

The staff and admin console is available at `http://localhost:8080/operations`. If the local demo admin password was lost, run `py seed.py --reset-demo-admin-password` from this directory. The command prompts for a new password without echoing it, requires at least 12 characters, updates only the `admin` account, and preserves marketplace data. Confirm `TRIFAIR_DB_URL` points to your local database before running it. Do not use this local recovery command against a production database.

## Gemini AI assistance

Install backend dependencies from `requirements.txt`, then optionally set `GEMINI_API_KEY` and `GEMINI_MODEL` in the backend environment. The default model is the stable `gemini-3.8-flash`. The key is used only by the backend and must never be placed in a `VITE_` variable. Without a key, the API still starts normally and AI endpoints return an explicit unavailable response.

Authenticated Artisan and NGO users can request craft image recognition and editable listing drafts. Images and submitted listing facts are sent to Google Gemini for processing. NGO summaries require an active NGO account and include only that NGO's status counts and up to five recent order statuses and product titles; buyer contact data is excluded. Fair-price explanations require an authenticated platform account; calculated component amounts are sent to Gemini, but the deterministic TRIFAIR price remains authoritative. AI output is suggestions for review, not verification, publication, or approval. Existing story narration uses browser speech synthesis and is not Gemini voice AI.

AI endpoints use the existing in-process rate-limiting approach and have bounded input sizes and request timeouts. Automated tests mock the Gemini client and do not consume API quota.

## PostgreSQL integration tests

The PostgreSQL suite is separate from the SQLite regression suite. It requires `TEST_DATABASE_URL` to be supplied at runtime and accepts only PostgreSQL/psycopg at host `172.17.160.1`, port `5432`, database `trifair_test`, and user `trifair_test_user`. The password must be present in that runtime URL; the fixture does not contain or print it. The fixture never falls back to `TRIFAIR_DB_URL` or `.env`. Do not point it at a shared, staging, or production database.

From Ubuntu WSL, run the tests from the `backend` directory. Enter the complete URL at the hidden prompt; do not put the password in a command or shell-history entry. URL-encode reserved characters in the password, do not enable shell tracing, and pass the variable only to the pytest process:

```bash
set +x
read -rsp 'Dedicated PostgreSQL test URL (input hidden): ' TEST_DATABASE_URL
printf '\n'
TEST_DATABASE_URL="$TEST_DATABASE_URL" python -m pytest -c pytest.postgresql.ini
status=$?
unset TEST_DATABASE_URL
exit "$status"
```

For safe test discovery without connecting to PostgreSQL, run `python -m pytest -c pytest.postgresql.ini --collect-only`.

Before any integration test cleanup, the fixture verifies the engine configuration and the connected database, user, and `public` schema. It refuses to proceed if `app.db` was imported before the test configuration. Setup and teardown remove only the dedicated test database's mapped tables and audit trigger function. Review and verify that exact database identity before running the destructive integration suite. If the runtime URL is absent, invalid, or the database is unavailable, the suite fails closed before cleanup.

## Fictional QR story demos

The public `/verify/{token}` endpoint supports only the two fixed story labels `demo_story_video:dokra` and `demo_story_video:mysore-silk`, paired with their fixed product and artisan IDs. It maps those IDs to the frontend assets `/videos/lakshmi-dokra.mp4` and `/videos/lakshmi-mysore-silk.mp4`; it never accepts a video URL from a record. The Mysore Silk video's embedded English captions are served through a WebVTT sidecar; no caption track was found in the Dokra video. Demo passports always remain `PENDING` and explicitly state that identity and origin are not verified. Withdrawing artisan consent suppresses the demo story.

No Lakshmi artisan or product records were created as part of this implementation. When real, approved descriptions and pricing inputs are available, `seed_demo_stories.py` can create the fictional records in an existing local SQLite database. It refuses PostgreSQL, database files outside `backend/`, uninitialized databases, mismatched existing IDs, and writes without both the `TRIFAIR_DEMO_STORY_SEED=YES` opt-in and `--apply`. The product records remain pending, artisan consent remains pending, no NGO is attached, and the Mysore Silk craft is marked unverified. The script requires the source-backed cost inputs, descriptions, and prepared demo stories; it calculates the platform fee using the existing pricing rule. It is not called by normal startup or `seed.py`.

From `backend/`, replace every placeholder below with actual, approved text and pricing values before running. Do not execute it against a deployed or shared database:

```powershell
$env:TRIFAIR_DEMO_STORY_SEED = "YES"
python seed_demo_stories.py --apply `
  --dokra-description "approved description" --dokra-story "approved fictional demo story" `
  --dokra-materials "actual amount" --dokra-hours "actual hours" --dokra-rate "actual rate" `
  --dokra-ngo-cost "actual cost" --dokra-shipping "actual cost" `
  --mysore-silk-description "approved description" --mysore-silk-story "approved fictional demo story" `
  --mysore-silk-materials "actual amount" --mysore-silk-hours "actual hours" `
  --mysore-silk-rate "actual rate" --mysore-silk-ngo-cost "actual cost" `
  --mysore-silk-shipping "actual cost"
Remove-Item Env:TRIFAIR_DEMO_STORY_SEED
```

The command is a template, not ready-to-run data. Do not substitute invented prices, consent, artisan details, or stories.

## Layout
- `app/pricing.py` fair-price function (Decimal), `app/qr.py` HMAC tokens, `app/audit_chain.py` hash chain, `app/ratelimit.py`: pure, no framework.
- `app/consent.py` the one place that defines what is public. Every public query is built from it.
- `app/routers/` public, price, verify, auth, orders (+ sandbox payment callback), ngo, artisan, admin, and AI assistance.
- `vault/router.py` Design Vault endpoints. Public passport listing is consent-filtered; authorized NGOs see only their own managed records, while Admin access follows the staff policy.

## Contract additions (tell Persons 1, 3, 4)
The shared contract is unchanged; these are additive. Please confirm.
- **New NGO shape:** `id, name, region, consent_status, status (PENDING|ACTIVE|SUSPENDED|REVOKED), verified_on`.
- **Artisan:** `+ status (ACTIVE|SUSPENDED)`, nullable `consent_updated_at`, and `declined` as a recorded consent decision.
- **Product:** `+ listed_price, price_review (NONE|PENDING|APPROVED), price_reason`; API also returns a `price` object (components, total, artisan_share, artisan_pct, charged_total). `platform_fee` is computed by the server (TRIFAIR_PLATFORM_FEE_PCT, default 5%) on product creation; the browser cannot set it.
- **Order:** `+ quantity, artisan_share, buyer_label, payment_status`. No buyer contact data is stored.
- **PayoutLedger:** `+ ngo_id, licence_id, kind (SALE|ROYALTY)`; `order_id` and `artisan_id` are nullable so licence royalties fit.
- **Licence:** `+ created_at, decided_by, decided_on`. **Design:** `+ ngo_id`; `visibility` values are `public|view_only|private`.
- **Extra endpoints:** `GET /api/ngo/{artisans,products,orders}`, `GET /api/artisan/{me,products,orders,payouts}`, `GET /api/vault/designs` (public passports), `GET /api/vault/designs/manage` (Admin all, NGO-owned records only), `GET /api/vault/licences` (Admin all, NGO-owned requests only), `POST /api/payments/callback`, `GET /api/admin/audit/verify`, `GET /api/admin/scan-alerts`, `GET /api/health`.
- `POST /api/admin/approve/{id}` takes `{type: "ngo"|"product"|"artisan_account", checklist{craft_claim,evidence,price,consent}, reason}`; `POST /api/admin/revoke/{id}` takes `{type: "product"|"artisan"|"ngo"|"artisan_account", reason}`.
- Errors use FastAPI's standard `{"detail": ...}`.

### Artisan accounts
- `POST /api/auth/artisan/register` creates a pending account request. A new applicant gets one pending Artisan profile; a claim using `existing_artisan_id` links to the existing profile and never creates a duplicate.
- Public registration cannot select a role. Passwords use the same scrypt hash as existing users. Login is denied until an Admin approves the request with `type: "artisan_account"`.
- An Artisan profile can be linked to at most one login account. Duplicate profile claims return `409`, and a unique database index enforces the rule.
- `GET/PATCH /api/artisan/me` uses the linked account identity. Only display name, village and story are editable. `GET/POST /api/artisan/consent` lets the linked active artisan accept, decline, or withdraw consent; each change stores the current decision timestamp and appends an audit record. NGOs cannot submit consent on an artisan's behalf, and new NGO-created profiles always start pending.
- Independent Artisans can grant or revoke NGO management access using `GET /api/artisan/eligible-ngos`, `GET /api/artisan/ngo-relationships` and `POST /api/artisan/ngo-relationships` (`grant`/`revoke`). This is a separate, Artisan-authorized relationship: it does not change profile ownership or consent. NGO access covers that NGO's product, order and payout workflows; revocation blocks further management and removes the NGO's products from public listing/QR verification while preserving records and audit history.
- `POST /api/artisan/products` creates a pending product under the authenticated account's linked profile and craft; clients cannot choose ownership. Artisan product, order and payout lists/details filter on the account's linked artisan ID. Order responses omit buyer labels; payout responses omit bank references. Artisans cannot change order or payout status.
- Claims against NGO-managed profiles require Admin review. The platform has no email, invitation-token or identity-proof service; Admins must verify a claim with the artisan and NGO out of band. Account approval does not grant consent for public display.
- Admins can inspect the actual account/profile ID and recorded consent in `GET /api/admin/queue`. For a confirmed mismatch, verify the exact profile ID directly with the Artisan (and the managing NGO, where applicable), then use `POST /api/admin/artisan-accounts/{account_id}/link` with the current `expected_artisan_id`, confirmed target ID, `artisan_confirmed: true`, and a reason. The endpoint is Admin-only, only links to an active, unclaimed profile, rejects stale links, and appends an audit event. It changes only the account link: it does not transfer or modify consent, products, or audit history. After linking, the Artisan must explicitly record consent on the now-linked profile before its products can be approved. Never infer ownership from a username or display name; do not reconcile a record without independent confirmation.
- A pending NGO-created product with a demonstrably incorrect profile link can be corrected only through the Admin product review UI or `POST /api/admin/products/{product_id}/artisan-link`. First verify the original NGO creation audit and original submission, confirm the Artisan identity out of band, and have the active Artisan grant the creating NGO management access. The endpoint requires the expected current profile ID, explicit verification flags, a reason, an active target profile, no existing orders, and the original NGO creation audit. It updates only the product's Artisan/craft link and owning NGO, preserves all consent states, leaves the product pending, and appends an audit event. It does not create consent or grant NGO access. Never repair existing ownership automatically.
- The fixed duplicate-Lakshmi archival workflow is preview-only until an Admin explicitly confirms it: `GET /api/admin/artisan-removal/preview` reports linked accounts by `User.artisan_id`, exact affected IDs, dependencies, and audit-chain integrity; `POST /api/admin/artisan-removal/archive` requires the reviewed fingerprint, exact IDs, confirmation phrase, and a reason. It disables only verified linked user rows, archives the two exact profiles and their associated products, revokes their active NGO grants, and invalidates QR tokens. It performs no hard deletes and preserves consent values, products, orders, payouts, payment events, scan logs, and prior audit rows. Disabled-account JWTs are rejected on every request by rechecking `disabled_at` in the database. The current schema has no dispute table; the preview calls that out and archival remains soft-only. Exact targets are defined in `app/removal_targets.py` and excluded by both seed paths.

## Rules implemented
- **Price:** server recomputes everything. A listing above the breakdown total or below the artisan share is rejected; between the two it needs admin approval with a reason of 10+ characters (audited).
- **NGO products:** Creation accepts the exact active Artisan profile ID for which the authenticated NGO has direct ownership or an active Artisan-granted management relationship, and requires the submitted craft to match that profile; the client must not resolve identity from display names or silently select a default profile. New products retain the creating NGO ID, preventing other NGOs that have access to the same Artisan from managing them. Product approval checks consent on the product's persisted `artisan_id` and requires the owning NGO's active management relationship. `PATCH /api/ngo/products/{id}` only updates products accessible to the active NGO. Artisan and craft IDs, status, and signed QR token are not editable. Editing a verified product returns it to PENDING for Admin review; public listings and QR verification reflect consent and relationship revocation without deleting history.
- Product image uploads accept PNG, JPEG, or WebP data, limited to 1 MiB per file and 4 MiB total. The bytes are base64-encoded into the existing `Product.images` JSON column and returned through the existing product APIs. This is persistent database storage, not object storage; use an object store before scaling image volume.
- **Verify:** unsigned/unknown codes return NOT_FOUND; state is read live, so revoking a product, suspending its artisan, or revoking its NGO changes the result at once. Rate limited (default 30/min per client). Scans log time and a token hash only; `scan-alerts` flags busy tokens.
- **Payouts:** PENDING to READY (automatic on DELIVERED) to PAID (NGO enters a reference; letters/digits only, never account numbers). Repeats are idempotent. Royalties from approved licences with a fee above 0 are added as `ROYALTY` entries.
- **Audit:** append-only (SQLite triggers + ORM guard), each row hashes the previous one; verify with `GET /api/admin/audit/verify`.
- **Payment callback:** HMAC `X-Signature`, idempotent on `idempotency_key`.

## AI and offline workflows
- Artisan listing suggestions are persisted as interactions and remain drafts until the artisan submits them; NGO review creates a pending product, which still needs the existing admin product approval before publication.
- AI output review is a separate, audited workflow at `/api/ai/approvals`; it does not publish listings or change price, authenticity, or consent records.
- NGO summaries and demand forecasts are scoped to the authenticated NGO. Forecasts exclude demonstration orders, require at least 30 recorded orders spanning 3 months, and accept a `months` horizon from 1 to 12.
- Craft image uploads accept JPEG, PNG, or WebP, are re-encoded and stored privately, and are sent to a vision provider only when configured. Without one, the API reports that no image analysis was performed.
- AI text and translation providers use the optional environment variables in `.env.example`; deterministic fallback responses are explicitly labeled. Voice input/output currently uses browser speech APIs only; server-side STT/TTS provider configuration is not integrated.
- Artisan listing drafts queued while offline are stored in browser IndexedDB, then submitted through the normal authenticated listing endpoint when connectivity returns. Authentication tokens are not copied into the offline store.

## Known limits (prototype)
- Rate limiter is in memory (per process). Use a shared store if you run several workers.
- The audit chain assumes a single writer (fine for SQLite). Behind multiple workers, serialize appends.
- There is no versioned migration framework. Startup creates missing tables and applies idempotent additive schema upgrades for account/profile links, consent timestamps, product owner IDs, and archival timestamps on SQLite and PostgreSQL while preserving existing rows.
- JWTs are stateless and last 8 hours; there is no logout or refresh.
- Heritage discovery is currently a source-backed searchable guide; a public conversational AI question-answer interface is not yet available.

## Environment

Copy `.env.example` to `.env`. Set unique random values for `TRIFAIR_QR_SECRET`, `TRIFAIR_JWT_SECRET`, and `TRIFAIR_PAYMENT_SECRET`. Gemini is optional: set `GEMINI_API_KEY` only in the backend environment to enable AI assistance, and optionally set `GEMINI_MODEL` (defaults to `gemini-3.8-flash`). `TRIFAIR_PORT` defaults to 8001. `TRIFAIR_CORS_ORIGINS` includes the current Vite development origin (8080), the standard Vite port (5173), and preview (4173) on localhost and 127.0.0.1. Set exact HTTPS origins on deployment. Never commit `.env` or put secrets in frontend variables.
