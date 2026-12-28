-- ORIGINATE 2.0 — Complete Normalized SQLite Relational Schema
-- Engine: SQLite 3 (WAL mode, Foreign Keys ON, Busy Timeout 5000ms)
-- All timestamps are ISO-8601 UTC strings.

PRAGMA foreign_keys = ON;

/* =====================================================================
 * META: Migrations, System Config & Atomic Sequence Counters
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS system_config (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sequences (
  name        TEXT PRIMARY KEY,
  next_val    INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

/* =====================================================================
 * A. AUTHENTICATION & USERS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS roles (
  id          TEXT PRIMARY KEY,
  role_name   TEXT NOT NULL UNIQUE,
  permissions TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  full_name     TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  phone         TEXT DEFAULT '',
  role          TEXT NOT NULL REFERENCES roles(role_name) ON UPDATE CASCADE,
  venue_ids     TEXT NOT NULL DEFAULT '[]',
  judge_id      TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active);

/* =====================================================================
 * B. TEAMS & PARTICIPANTS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS teams (
  id                  TEXT PRIMARY KEY,
  team_id             TEXT UNIQUE,                 -- HACK2-001 once payment verified
  ref_code            TEXT NOT NULL UNIQUE,        -- 8-char registration ref
  team_name           TEXT NOT NULL,
  team_name_key       TEXT NOT NULL UNIQUE,        -- lowercase unique check
  team_size           INTEGER NOT NULL CHECK (team_size BETWEEN 1 AND 10),
  team_leader_id      TEXT,
  leader_email        TEXT NOT NULL UNIQUE,
  domain              TEXT NOT NULL DEFAULT '',
  idea_title          TEXT NOT NULL DEFAULT '',
  registration_status TEXT NOT NULL DEFAULT 'registered',
  abstract_status     TEXT NOT NULL DEFAULT 'under_review' CHECK (abstract_status IN ('under_review','approved','rejected')),
  payment_status      TEXT NOT NULL DEFAULT 'none' CHECK (payment_status IN ('none','submitted','verified','rejected')),
  shortlist_status    TEXT NOT NULL DEFAULT 'pending' CHECK (shortlist_status IN ('pending','approved','waitlisted','rejected')),
  terms_json          TEXT,
  manual_entry_json   TEXT,
  payment_json        TEXT,
  evaluation_json     TEXT,
  venue_entry_json    TEXT,
  meta_json           TEXT,                        -- preserves any future/extended fields losslessly
  reviewed_at         TEXT,
  reviewed_by         TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_teams_abstract_status ON teams(abstract_status);
CREATE INDEX IF NOT EXISTS idx_teams_payment_status ON teams(payment_status);
CREATE INDEX IF NOT EXISTS idx_teams_shortlist_status ON teams(shortlist_status);
CREATE INDEX IF NOT EXISTS idx_teams_domain ON teams(domain);
CREATE INDEX IF NOT EXISTS idx_teams_created_at ON teams(created_at DESC);

CREATE TABLE IF NOT EXISTS participants (
  id                TEXT PRIMARY KEY,
  team_id           TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  member_index      INTEGER NOT NULL,
  full_name         TEXT NOT NULL,
  email             TEXT NOT NULL,
  phone             TEXT DEFAULT '',
  roll_no           TEXT DEFAULT '',
  year_of_study     TEXT DEFAULT '',
  college           TEXT DEFAULT '',
  is_team_leader    INTEGER NOT NULL DEFAULT 0 CHECK (is_team_leader IN (0,1)),
  qr_token          TEXT NOT NULL UNIQUE,
  dietary           TEXT DEFAULT 'veg',
  notes             TEXT DEFAULT '',
  attendance_status TEXT NOT NULL DEFAULT 'absent' CHECK (attendance_status IN ('absent','gate','venue','complete')),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(team_id, member_index)
);
CREATE INDEX IF NOT EXISTS idx_participants_team ON participants(team_id);
CREATE INDEX IF NOT EXISTS idx_participants_email ON participants(email);
CREATE INDEX IF NOT EXISTS idx_participants_qr ON participants(qr_token);

/* =====================================================================
 * C. REGISTRATIONS & ABSTRACTS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS registrations (
  id                  TEXT PRIMARY KEY,
  team_id             TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  registration_date   TEXT NOT NULL,
  registration_status TEXT NOT NULL DEFAULT 'under_review',
  payment_status      TEXT NOT NULL DEFAULT 'none',
  payment_reference   TEXT,                        -- UPI UTR / txnId (unique when non-null)
  amount_inr          INTEGER DEFAULT 0,
  proof_blob_name     TEXT,
  proof_type          TEXT,
  proof_file_name     TEXT,
  proof_size          INTEGER DEFAULT 0,
  payment_note        TEXT,
  submitted_at        TEXT,
  verified_at         TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_txn ON registrations(payment_reference) WHERE payment_reference IS NOT NULL AND payment_reference != '';

CREATE TABLE IF NOT EXISTS abstracts (
  id                TEXT PRIMARY KEY,
  team_id           TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  description       TEXT DEFAULT '',
  domain            TEXT NOT NULL DEFAULT '',
  document_url      TEXT NOT NULL,                 -- blobName / file key
  file_name         TEXT DEFAULT '',
  file_size         INTEGER DEFAULT 0,
  submission_status TEXT NOT NULL DEFAULT 'submitted',
  submitted_at      TEXT NOT NULL,
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

/* =====================================================================
 * D. ABSTRACT EVALUATIONS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS evaluators (
  id              TEXT PRIMARY KEY,
  user_id         TEXT REFERENCES users(id) ON DELETE SET NULL,
  evaluator_name  TEXT NOT NULL,
  evaluator_email TEXT UNIQUE,
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS abstract_evaluations (
  id                TEXT PRIMARY KEY,
  team_id           TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  evaluator_id      TEXT NOT NULL,
  evaluator_email   TEXT DEFAULT '',
  evaluator_name    TEXT DEFAULT '',
  scores_json       TEXT NOT NULL DEFAULT '{}',
  score             REAL NOT NULL DEFAULT 0,
  comments          TEXT DEFAULT '',
  evaluation_status TEXT NOT NULL DEFAULT 'submitted' CHECK (evaluation_status IN ('draft','submitted')),
  history_json      TEXT NOT NULL DEFAULT '[]',
  submitted_at      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_abseval_team ON abstract_evaluations(team_id);

/* =====================================================================
 * E. ACCOMMODATION
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS accommodation_rooms (
  id          TEXT PRIMARY KEY,
  room_number TEXT NOT NULL UNIQUE,
  building    TEXT DEFAULT '',
  category    TEXT NOT NULL DEFAULT 'mixed',
  capacity    INTEGER NOT NULL CHECK (capacity >= 1),
  notes       TEXT DEFAULT '',
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS accommodation_allocations (
  id                TEXT PRIMARY KEY,
  participant_id    TEXT NOT NULL UNIQUE REFERENCES participants(id) ON DELETE CASCADE,
  team_id           TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  room_id           TEXT REFERENCES accommodation_rooms(id) ON DELETE RESTRICT,
  allocation_status TEXT NOT NULL DEFAULT 'pending' CHECK (allocation_status IN ('pending','confirmed','not_required')),
  check_in_status   TEXT NOT NULL DEFAULT 'pending' CHECK (check_in_status IN ('pending','checked_in')),
  check_out_status  TEXT NOT NULL DEFAULT 'pending' CHECK (check_out_status IN ('pending','checked_out')),
  check_in_time     TEXT,
  check_out_time    TEXT,
  allocated_by      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_acc_alloc_room ON accommodation_allocations(room_id);
CREATE INDEX IF NOT EXISTS idx_acc_alloc_team ON accommodation_allocations(team_id);

/* =====================================================================
 * F. VENUE MANAGEMENT & ATTENDANCE
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS venues (
  id             TEXT PRIMARY KEY,
  venue_name     TEXT NOT NULL UNIQUE,
  venue_location TEXT DEFAULT '',
  floor          TEXT DEFAULT '',
  capacity       INTEGER NOT NULL CHECK (capacity >= 1),
  notes          TEXT DEFAULT '',
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS venue_allocations (
  id                TEXT PRIMARY KEY,
  team_id           TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  venue_id          TEXT NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  allocation_status TEXT NOT NULL DEFAULT 'allocated',
  entry_status      TEXT NOT NULL DEFAULT 'not_entered' CHECK (entry_status IN ('not_entered','entered')),
  entry_time        TEXT,
  allocated_by      TEXT,
  allocated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_venue_alloc_venue ON venue_allocations(venue_id);

CREATE TABLE IF NOT EXISTS attendance (
  id              TEXT PRIMARY KEY,
  participant_id  TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  team_id         TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  venue_id        TEXT REFERENCES venues(id) ON DELETE SET NULL,
  attendance_type TEXT NOT NULL DEFAULT 'gate' CHECK (attendance_type IN ('gate','venue')),
  entry_status    TEXT NOT NULL DEFAULT 'present',
  entry_time      TEXT NOT NULL,
  verified_by     TEXT DEFAULT '',
  offline_sync_id TEXT UNIQUE,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(participant_id, attendance_type)
);
CREATE INDEX IF NOT EXISTS idx_attendance_team ON attendance(team_id);
CREATE INDEX IF NOT EXISTS idx_attendance_venue ON attendance(venue_id);

/* =====================================================================
 * G. SHORTLISTING & RSVP
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS shortlists (
  id               TEXT PRIMARY KEY,
  team_id          TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  round_name       TEXT NOT NULL DEFAULT 'round1',
  shortlist_status TEXT NOT NULL CHECK (shortlist_status IN ('pending','approved','waitlisted','rejected')),
  approved_by      TEXT,
  approved_at      TEXT,
  UNIQUE(team_id, round_name)
);

CREATE TABLE IF NOT EXISTS rsvp (
  id                      TEXT PRIMARY KEY,
  team_id                 TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  attendance_confirmation TEXT NOT NULL DEFAULT 'pending' CHECK (attendance_confirmation IN ('pending','confirmed','declined')),
  accommodation_required  INTEGER NOT NULL DEFAULT 0,
  food_requirements       TEXT NOT NULL DEFAULT '[]',
  response_deadline       TEXT,
  response_status         TEXT NOT NULL DEFAULT 'pending',
  submitted_at            TEXT,
  updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

/* =====================================================================
 * H. ANNOUNCEMENTS & NOTIFICATIONS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS announcements (
  id                 TEXT PRIMARY KEY,
  title              TEXT NOT NULL,
  message            TEXT NOT NULL,
  target_type        TEXT NOT NULL DEFAULT 'all' CHECK (target_type IN ('all','venue','teams')),
  target_id          TEXT,
  target_team_ids    TEXT DEFAULT '[]',
  priority           TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','urgent','emergency')),
  schedule_change    INTEGER NOT NULL DEFAULT 0,
  publication_status TEXT NOT NULL DEFAULT 'published' CHECK (publication_status IN ('draft','scheduled','published')),
  publish_at         TEXT,
  published_at       TEXT,
  delivery_json      TEXT DEFAULT '{}',
  created_by         TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_announcements_status ON announcements(publication_status, published_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id              TEXT PRIMARY KEY,
  user_id         TEXT REFERENCES users(id) ON DELETE CASCADE,
  announcement_id TEXT REFERENCES announcements(id) ON DELETE CASCADE,
  read_status     INTEGER NOT NULL DEFAULT 0 CHECK (read_status IN (0,1)),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

/* =====================================================================
 * I. HELP DESK
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS helpdesk_tickets (
  id              TEXT PRIMARY KEY,
  ticket_number   TEXT NOT NULL UNIQUE,
  team_id         TEXT REFERENCES teams(id) ON DELETE SET NULL,
  team_code       TEXT,
  team_name       TEXT DEFAULT 'Organizer',
  participant_id  TEXT REFERENCES participants(id) ON DELETE SET NULL,
  venue_id        TEXT REFERENCES venues(id) ON DELETE SET NULL,
  category        TEXT NOT NULL DEFAULT 'general',
  description     TEXT NOT NULL,
  priority        TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  escalated       INTEGER NOT NULL DEFAULT 0,
  assigned_to     TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  resolution_note TEXT DEFAULT '',
  history_json    TEXT NOT NULL DEFAULT '[]',
  created_by      TEXT,
  resolved_at     TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON helpdesk_tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_team ON helpdesk_tickets(team_id);

/* =====================================================================
 * J. PROJECT SUBMISSIONS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS project_submissions (
  id                TEXT PRIMARY KEY,
  team_id           TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  github_url        TEXT DEFAULT '',
  demo_url          TEXT DEFAULT '',
  presentation_url  TEXT DEFAULT '',
  description       TEXT DEFAULT '',
  submission_status TEXT NOT NULL DEFAULT 'submitted',
  reopened_until    TEXT,
  reopened_by       TEXT,
  reopen_reason     TEXT,
  history_json      TEXT NOT NULL DEFAULT '[]',
  submitted_at      TEXT,
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS submission_audit (
  id            TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES project_submissions(id) ON DELETE CASCADE,
  action        TEXT NOT NULL,
  reason        TEXT,
  performed_by  TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

/* =====================================================================
 * K. JUDGES & MENTORS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS judges (
  id                TEXT PRIMARY KEY,
  user_id           TEXT REFERENCES users(id) ON DELETE SET NULL,
  name              TEXT NOT NULL,
  email             TEXT DEFAULT '',
  kind              TEXT NOT NULL DEFAULT 'judge' CHECK (kind IN ('judge','mentor')),
  specialization    TEXT DEFAULT '',
  venue_ids_json    TEXT NOT NULL DEFAULT '[]',
  is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by        TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS mentors (
  id             TEXT PRIMARY KEY,
  user_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
  name           TEXT NOT NULL,
  email          TEXT DEFAULT '',
  specialization TEXT DEFAULT '',
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS judge_allocations (
  id                TEXT PRIMARY KEY,
  judge_id          TEXT NOT NULL REFERENCES judges(id) ON DELETE CASCADE,
  team_id           TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  venue_id          TEXT REFERENCES venues(id) ON DELETE SET NULL,
  conflict_declared INTEGER NOT NULL DEFAULT 0 CHECK (conflict_declared IN (0,1)),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(judge_id, team_id)
);

CREATE TABLE IF NOT EXISTS mentor_allocations (
  id         TEXT PRIMARY KEY,
  mentor_id  TEXT NOT NULL REFERENCES mentors(id) ON DELETE CASCADE,
  team_id    TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(mentor_id, team_id)
);

/* =====================================================================
 * L. HACKATHON EVALUATION & SCORING AUDIT
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS evaluation_criteria (
  id             TEXT PRIMARY KEY,
  round_type     TEXT NOT NULL DEFAULT 'hackathon' CHECK (round_type IN ('abstract','hackathon')),
  criterion_key  TEXT NOT NULL,
  criterion_name TEXT NOT NULL,
  description    TEXT DEFAULT '',
  maximum_marks  REAL NOT NULL CHECK (maximum_marks > 0),
  weightage      REAL NOT NULL DEFAULT 1,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  UNIQUE(round_type, criterion_key)
);

CREATE TABLE IF NOT EXISTS hackathon_evaluations (
  id                TEXT PRIMARY KEY,
  team_id           TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  team_code         TEXT,
  team_name         TEXT,
  judge_id          TEXT NOT NULL,
  judge_email       TEXT DEFAULT '',
  judge_name        TEXT DEFAULT '',
  total_score       REAL NOT NULL DEFAULT 0,
  comments          TEXT DEFAULT '',
  evaluation_status TEXT NOT NULL DEFAULT 'draft' CHECK (evaluation_status IN ('draft','submitted')),
  history_json      TEXT NOT NULL DEFAULT '[]',
  submitted_at      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(team_id, judge_id)
);
CREATE INDEX IF NOT EXISTS idx_hackeval_status ON hackathon_evaluations(evaluation_status);

CREATE TABLE IF NOT EXISTS criterion_scores (
  id            TEXT PRIMARY KEY,
  evaluation_id TEXT NOT NULL REFERENCES hackathon_evaluations(id) ON DELETE CASCADE,
  criterion_id  TEXT NOT NULL,
  marks         REAL NOT NULL DEFAULT 0,
  UNIQUE(evaluation_id, criterion_id)
);

CREATE TABLE IF NOT EXISTS score_audit (
  id            TEXT PRIMARY KEY,
  evaluation_id TEXT NOT NULL REFERENCES hackathon_evaluations(id) ON DELETE CASCADE,
  old_score     REAL,
  new_score     REAL,
  old_json      TEXT,
  new_json      TEXT,
  reason        TEXT NOT NULL,
  modified_by   TEXT NOT NULL,
  modified_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

/* =====================================================================
 * M. ORGANIZER CHECKLIST
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS organizer_tasks (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT DEFAULT '',
  assigned_to  TEXT DEFAULT '',
  priority     TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','completed')),
  due_date     TEXT,
  history_json TEXT NOT NULL DEFAULT '[]',
  created_by   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON organizer_tasks(status);

/* =====================================================================
 * N. FOOD & INVENTORY (Schema retained for relational completeness)
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS inventory (
  id                 TEXT PRIMARY KEY,
  item_name          TEXT NOT NULL,
  kind               TEXT NOT NULL DEFAULT 'meal' CHECK (kind IN ('meal','kit')),
  schedule           TEXT DEFAULT '',
  total_quantity     INTEGER NOT NULL DEFAULT 0 CHECK (total_quantity >= 0),
  remaining_quantity INTEGER NOT NULL DEFAULT 0 CHECK (remaining_quantity >= 0),
  is_active          INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS food_distribution (
  id                  TEXT PRIMARY KEY,
  participant_id      TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  category_id         TEXT NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  meal_type           TEXT NOT NULL,
  distribution_date   TEXT NOT NULL,
  dietary             TEXT DEFAULT 'unspecified',
  distributed_by      TEXT,
  distribution_status TEXT NOT NULL DEFAULT 'issued',
  distributed_at      TEXT NOT NULL,
  UNIQUE(participant_id, category_id)
);

CREATE TABLE IF NOT EXISTS kit_distribution (
  id             TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  item_id        TEXT NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  distributed_at TEXT NOT NULL,
  distributed_by TEXT,
  UNIQUE(participant_id, item_id)
);

/* =====================================================================
 * O. VOLUNTEERS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS volunteers (
  id               TEXT PRIMARY KEY,
  user_id          TEXT REFERENCES users(id) ON DELETE SET NULL,
  volunteer_id     TEXT UNIQUE,
  name             TEXT NOT NULL,
  email            TEXT DEFAULT '',
  phone            TEXT DEFAULT '',
  assigned_venue   TEXT REFERENCES venues(id) ON DELETE SET NULL,
  shift_label      TEXT DEFAULT '',
  responsibilities TEXT DEFAULT '',
  attendance_status TEXT NOT NULL DEFAULT 'scheduled',
  check_in_at      TEXT,
  created_by       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS volunteer_shifts (
  id                TEXT PRIMARY KEY,
  volunteer_id      TEXT NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  shift_date        TEXT NOT NULL,
  start_time        TEXT DEFAULT '',
  end_time          TEXT DEFAULT '',
  attendance_status TEXT NOT NULL DEFAULT 'scheduled'
);

/* =====================================================================
 * P. CERTIFICATES
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS certificates (
  id                 TEXT PRIMARY KEY,
  participant_id     TEXT REFERENCES participants(id) ON DELETE SET NULL,
  team_id            TEXT REFERENCES teams(id) ON DELETE SET NULL,
  team_code          TEXT,
  team_name          TEXT,
  member_index       INTEGER,
  recipient_name     TEXT NOT NULL,
  email              TEXT DEFAULT '',
  college            TEXT DEFAULT '',
  domain             TEXT DEFAULT '',
  role_label         TEXT DEFAULT '',
  certificate_type   TEXT NOT NULL,
  certificate_number TEXT NOT NULL UNIQUE,
  verification_code  TEXT NOT NULL UNIQUE,
  dedupe_key         TEXT NOT NULL UNIQUE,
  issue_status       TEXT NOT NULL DEFAULT 'issued',
  issued_by          TEXT,
  issued_at          TEXT NOT NULL,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_certs_code ON certificates(verification_code);

/* =====================================================================
 * Q. AUDIT LOGS
 * ===================================================================== */
CREATE TABLE IF NOT EXISTS audit_logs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT,
  actor_email TEXT DEFAULT '',
  actor_role  TEXT DEFAULT '',
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT DEFAULT '',
  summary     TEXT NOT NULL DEFAULT '',
  reason      TEXT,
  old_values  TEXT,
  new_values  TEXT,
  ip_address  TEXT DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
