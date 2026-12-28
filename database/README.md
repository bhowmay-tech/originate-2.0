# ORIGINATE 2.0 — SQLite Database Directory

- `originate.db` — Primary local SQLite database (WAL mode, Foreign Keys ON, gitignored).
- `database.js` — Centralized connection manager, PRAGMAs, transaction helper, and automatic migration runner.
- `schema/001_full_schema.sql` — Complete normalized relational schema (34 tables across auth, teams, evaluations, venues, accommodation, attendance, RSVP, help desk, judging, scoreboards, checklist, volunteers, certificates, and audit logs).
- `migrations/` — Versioned, repeatable migration modules (`npm.cmd run db:migrate`).
- `seeds/` — Secure env-driven Super Admin creation (`setup-admin.js`) and legacy `.localdata/db.json` migrator (`migrate-localdata.js`).
- `scripts/` — Hot backup (`backup.js` via `VACUUM INTO`) and verified restore (`restore.js`).
- `backups/` — Timestamped database backups (gitignored).

See [DATABASE_SETUP.md](../DATABASE_SETUP.md) in the repo root for full setup and deployment instructions.
