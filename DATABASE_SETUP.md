# ORIGINATE 2.0 — SQLite Database Setup Guide

ORIGINATE 2.0 uses a normalized relational **SQLite** database (`database/originate.db`) as its primary persistent data layer for local development and persistent Node.js servers, connected directly to every API route and frontend dashboard.

---

## 1. How SQLite Is Configured

- **Driver:** Uses Node.js built-in `node:sqlite` (`DatabaseSync`, zero native compilation required on Windows/Linux) and automatically prefers `better-sqlite3` if installed.
- **Database File:** `database/originate.db` (configurable via `SQLITE_DB_PATH` or `DATABASE_PATH`).
- **PRAGMAs enabled automatically on every connection:**
  - `PRAGMA journal_mode = WAL;` (concurrent reads alongside writes)
  - `PRAGMA synchronous = NORMAL;`
  - `PRAGMA foreign_keys = ON;` (strict referential integrity)
  - `PRAGMA busy_timeout = 5000;` (avoids transient lock errors)
- **Centralized manager:** [database/database.js](database/database.js)
- **Relational store adapter:** [api/_lib/sqliteStore.js](api/_lib/sqliteStore.js)
- **Schema:** [database/schema/001_full_schema.sql](database/schema/001_full_schema.sql) (34 normalized tables with primary keys, foreign keys, unique constraints, CHECK constraints, and indexes).

---

## 2. Initialize Database & Run Migrations

Migrations run **automatically** whenever the server starts, and you can also run them manually at any time:

```powershell
npm.cmd run db:migrate
```

Migrations are versioned inside `database/migrations/` and tracked in the `schema_migrations` table. Running them repeatedly is completely safe and never resets or drops existing data.

### Migrate existing `.localdata/db.json` records (if upgrading)
```powershell
npm.cmd run db:migrate-legacy
```
This creates a timestamped JSON backup in `database/backups/` first, migrates all teams, participants, registrations, abstracts, and sequence counters into SQLite, and prints verified counts. It never deletes `.localdata/db.json`.

---

## 3. Create the Initial Super Admin Account

Never hardcode credentials. Set environment variables and run the setup script:

```powershell
$env:ADMIN_NAME="Super Admin"
$env:ADMIN_EMAIL="origin@stpetershyd.com"
$env:ADMIN_PASSWORD="<strong-password-8+-chars>"
npm.cmd run db:setup-admin
```

- Passwords are hashed with `scrypt` + per-user random salt.
- Re-running the script for the same email skips creation safely (no duplicates).
- The primary env-based `ADMIN_EMAIL` / `ADMIN_PASSWORD_HASH` login also continues to authenticate as `super_admin`.

---

## 4. Run the Complete Platform

```powershell
npm.cmd install
npm.cmd run db:migrate
npm.cmd run dev
```

On startup you will see:
```
[SQLite] node:sqlite · .../database/originate.db · 36 tables · WAL=wal · FK=ON
http://localhost:3000/originate2.0/   admin: /originate2.0/admindash.html   team: /originate2.0/dashboard.html
```

---

## 5. Run Automated Tests

Tests use isolated temporary SQLite databases so they never touch your live `database/originate.db`:

```powershell
npm.cmd test
```

Runs:
1. `tests/api.test.js` — Registration, auth, payments, Team IDs, manual entry, deletions (SQLite)
2. `tests/eval.test.js` — Abstract evaluation & OCR checks
3. `tests/ops.test.js` — RBAC, PII redaction, venue/room capacity transactions, QR attendance, offline sync, RSVPs, help desk, judging conflicts, private drafts, score audit trail, freeze/publish, PDF certificates, Excel/CSV exports, backup & live KPIs (SQLite)

---

## 6. Backup & Restore

### Hot Backup (safe while server is running)
```powershell
npm.cmd run db:backup
```
Uses SQLite's atomic `VACUUM INTO` to write a consistent timestamped snapshot to `database/backups/originate-<timestamp>.db`.

### Verified Restore
```powershell
npm.cmd run db:restore -- database/backups/originate-<timestamp>.db
```
1. Closes the live connection.
2. Runs `PRAGMA integrity_check` on the backup file (aborts if corrupted).
3. Saves a safety copy of your current database (`pre-restore-*.db`).
4. Removes stale `-wal`/`-shm` sidecars and restores the verified backup.

---

## 7. Production Deployment Notes

| Environment | Recommended Database |
|---|---|
| Local development / persistent VM / Docker | SQLite (`database/originate.db` on a persistent mounted volume) |
| **Vercel / Serverless (Permanent SQLite)** | Set **`TURSO_DATABASE_URL`** + **`TURSO_AUTH_TOKEN`** from a free [Turso](https://turso.tech) cloud SQLite database in **Vercel → Settings → Environment Variables**. Uses [api/_lib/tursoStore.js](api/_lib/tursoStore.js) with the exact same 39-table schema plus `file_blobs` so registrations, PDFs, payment proofs, venues, attendance, scores, and certificates are **100% permanent** across refreshes, cold starts, and redeploys. |
| **Vercel / Serverless (Azure Alternative)** | Set `COSMOS_CONNECTION` + `STORAGE_CONNECTION` in Vercel → Settings → Environment Variables. |

### Environment Variables Reference

| Variable | Purpose |
|---|---|
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | **Recommended for Vercel:** Permanent serverless cloud SQLite (Turso / libSQL) |
| `SQLITE_DB_PATH` | Optional custom path for local SQLite file (default `database/originate.db`) |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Used by `npm.cmd run db:setup-admin` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD_HASH` / `SESSION_SECRET` | Primary env-backed Super Admin session auth |
| `PAYMENT_UPI_ID` / `PAYMENT_PAYEE_NAME` / `FEE_PER_MEMBER` | Payment QR configuration |
| `GROQ_API_KEYS` | Optional AI abstract evaluation |
| `RESEND_API_KEY` / `EMAIL_FROM` | Optional announcement email delivery |
| `COSMOS_CONNECTION` / `STORAGE_CONNECTION` | Optional Azure storage alternative |
| `ALLOW_PREVIEW_SQLITE=1` | Temporary demo-only `/tmp` SQLite on Vercel (NOT permanent — remove before live event!) |
