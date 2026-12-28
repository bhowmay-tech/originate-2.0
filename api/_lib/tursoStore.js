// Permanent Cloud SQLite Adapter (Turso / libSQL) for Vercel & Serverless deployments.
// Works seamlessly over HTTPS (libsql://... or https://...) AND local file: URLs.
// Uses the exact same normalized 39-table schema as database/schema/001_full_schema.sql,
// plus `file_blobs` so uploaded PDF abstracts & payment screenshots are also permanently stored.
const fs = require("fs");
const path = require("path");
const { createClient } = require("@libsql/client");
const auth = require("./auth");
const scoring = require("./scoring");

const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const toJson = v => JSON.stringify(v ?? null);
const nowIso = () => new Date().toISOString();

function createTursoStore() {
  const url = String(process.env.TURSO_DATABASE_URL || "").trim();
  const authToken = String(process.env.TURSO_AUTH_TOKEN || "").trim() || undefined;
  const client = createClient({ url, authToken });

  let ready;
  const exec = async (sql, args = []) => client.execute({ sql, args });
  const getOne = async (sql, args = []) => (await client.execute({ sql, args })).rows[0] || null;
  const getAll = async (sql, args = []) => (await client.execute({ sql, args })).rows;

  const init = () => ready ??= (async () => {
    const sqlPath = path.join(__dirname, "..", "..", "database", "schema", "001_full_schema.sql");
    const raw = fs.readFileSync(sqlPath, "utf8");
    // Strip comments and split into individual statements for executeMultiple
    await client.executeMultiple(raw);
    await client.execute(`CREATE TABLE IF NOT EXISTS file_blobs (
      name TEXT PRIMARY KEY,
      content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      data BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );`);

    // Idempotent seed: roles, sequences, event_config, criteria, inventory
    const roles = [
      ["role-super-admin", "super_admin", ["*"]],
      ["role-organizer", "organizer", ["registrations", "evaluations", "shortlist", "venues", "accommodation", "attendance", "announcements", "helpdesk", "checklist", "scores", "judges", "scoreboards", "volunteers", "certificates", "reports", "audit"]],
      ["role-volunteer", "venue_volunteer", ["venues:assigned", "attendance:scan", "helpdesk:assigned", "reports:venues"]],
      ["role-evaluator", "evaluator", ["judge:assigned", "scores:own", "conflict:declare"]],
      ["role-participant", "participant", ["team:own", "rsvp:own", "tickets:own", "certificates:own"]],
    ];
    for (const [id, name, perms] of roles) {
      await exec("INSERT OR IGNORE INTO roles (id, role_name, permissions) VALUES (?, ?, ?)", [id, name, toJson(perms)]);
    }
    for (const s of ["counter", "ticket_counter", "cert_counter"]) {
      await exec("INSERT OR IGNORE INTO sequences (name, next_val) VALUES (?, 1)", [s]);
    }
    await exec("INSERT OR IGNORE INTO system_config (key, value_json) VALUES ('event_config', ?)", [toJson(scoring.defaultConfig())]);
    for (let i = 0; i < scoring.DEFAULT_ABSTRACT_CRITERIA.length; i++) {
      const c = scoring.DEFAULT_ABSTRACT_CRITERIA[i];
      await exec("INSERT OR IGNORE INTO evaluation_criteria (id, round_type, criterion_key, criterion_name, description, maximum_marks, weightage, sort_order, is_active) VALUES (?, 'abstract', ?, ?, ?, ?, ?, ?, 1)",
        [`abs-${c.key}`, c.key, c.name, c.desc || "", c.max, c.weight || 1, i + 1]);
    }
    for (let i = 0; i < scoring.DEFAULT_HACKATHON_CRITERIA.length; i++) {
      const c = scoring.DEFAULT_HACKATHON_CRITERIA[i];
      await exec("INSERT OR IGNORE INTO evaluation_criteria (id, round_type, criterion_key, criterion_name, description, maximum_marks, weightage, sort_order, is_active) VALUES (?, 'hackathon', ?, ?, ?, ?, ?, ?, 1)",
        [`hk-${c.key}`, c.key, c.name, c.desc || "", c.max, c.weight || c.max, i + 1]);
    }
    return true;
  })();

  /* ---------------- Team hydration & relational persistence ---------------- */
  async function hydrateTeam(row) {
    if (!row) return null;
    const [membersRows, abs, reg, va, rsvpRow, subRow, accRows, attRows] = await Promise.all([
      getAll("SELECT * FROM participants WHERE team_id = ? ORDER BY member_index", [row.id]),
      getOne("SELECT * FROM abstracts WHERE team_id = ?", [row.id]),
      getOne("SELECT * FROM registrations WHERE team_id = ?", [row.id]),
      getOne("SELECT * FROM venue_allocations WHERE team_id = ?", [row.id]),
      getOne("SELECT * FROM rsvp WHERE team_id = ?", [row.id]),
      getOne("SELECT * FROM project_submissions WHERE team_id = ?", [row.id]),
      getAll(`SELECT aa.*, p.member_index, ar.room_number FROM accommodation_allocations aa
        JOIN participants p ON p.id = aa.participant_id LEFT JOIN accommodation_rooms ar ON ar.id = aa.room_id WHERE aa.team_id = ?`, [row.id]),
      getAll(`SELECT a.*, p.member_index FROM attendance a JOIN participants p ON p.id = a.participant_id WHERE a.team_id = ?`, [row.id]),
    ]);
    const meta = parseJson(row.meta_json, {});
    const payment = parseJson(row.payment_json, { status: row.payment_status || "none" });
    if (reg?.payment_reference && !payment.txnId) payment.txnId = reg.payment_reference;
    if (!payment.status) payment.status = row.payment_status || "none";
    const doc = {
      ...meta, id: row.id, type: "team", ref: row.ref_code, teamName: row.team_name, teamNameKey: row.team_name_key,
      teamSize: Number(row.team_size), leaderEmail: row.leader_email, domain: row.domain || "", ideaTitle: row.idea_title || "",
      members: membersRows.map(m => ({ role: m.is_team_leader ? "leader" : "member", name: m.full_name, email: m.email, mobile: m.phone || "", rollNo: m.roll_no || "", year: m.year_of_study || "", college: m.college || "" })),
      round1: row.abstract_status || "under_review", waitlisted: row.shortlist_status === "waitlisted",
      payment, teamId: row.team_id || null,
      terms: parseJson(row.terms_json, undefined), manualEntry: parseJson(row.manual_entry_json, undefined), evaluation: parseJson(row.evaluation_json, undefined),
      abstract: abs ? { blobName: abs.document_url, fileName: abs.file_name || abs.document_url, size: Number(abs.file_size) || 0, uploadedAt: abs.submitted_at } : undefined,
      venueId: va ? va.venue_id : (meta.venueId ?? null),
      venueEntry: va ? { status: va.entry_status || "not_entered", at: va.entry_time || null, venueId: va.venue_id } : parseJson(row.venue_entry_json, { status: "not_entered", at: null }),
      createdAt: row.created_at, updatedAt: row.updated_at, reviewedAt: row.reviewed_at || null, reviewedBy: row.reviewed_by || null,
    };
    if (doc.terms === null) delete doc.terms;
    if (doc.manualEntry === null) delete doc.manualEntry;
    if (doc.evaluation === null) delete doc.evaluation;
    if (rsvpRow) doc.rsvp = { status: rsvpRow.attendance_confirmation || "pending", at: rsvpRow.submitted_at || null, members: parseJson(rsvpRow.food_requirements, []) };
    if (accRows.length) {
      doc.accommodation = { members: {} };
      for (const a of accRows) doc.accommodation.members[a.member_index] = { required: a.allocation_status !== "not_required", status: a.allocation_status, roomId: a.room_id || null, roomNumber: a.room_number || null };
    }
    if (attRows.length) {
      doc.attendance = {};
      for (const a of attRows) { doc.attendance[a.member_index] ||= {}; doc.attendance[a.member_index][a.attendance_type] = a.entry_time; }
    }
    if (subRow) doc.submission = { repoUrl: subRow.github_url || "", demoUrl: subRow.demo_url || "", deckUrl: subRow.presentation_url || "", description: subRow.description || "", submittedAt: subRow.submitted_at || null, reopenedUntil: subRow.reopened_until || null, reopenedBy: subRow.reopened_by || null, reopenReason: subRow.reopen_reason || null, history: parseJson(subRow.history_json, []) };
    return doc;
  }

  async function persistTeam(doc, isCreate) {
    await init();
    const now = nowIso();
    const teamNameKey = String(doc.teamNameKey || doc.teamName || "").toLowerCase();
    const leaderEmail = String(doc.leaderEmail || doc.members?.[0]?.email || "").toLowerCase();
    const shortlistStatus = doc.waitlisted ? "waitlisted" : doc.round1 === "approved" ? "approved" : doc.round1 === "rejected" ? "rejected" : "pending";
    const payStatus = doc.payment?.status || "none";
    const meta = {
      ...(doc.accommodation ? { accommodation: doc.accommodation } : {}),
      ...(doc.attendance ? { attendance: doc.attendance } : {}),
      ...(doc.memberPasses ? { memberPasses: doc.memberPasses } : {}),
      ...(doc.venueAssignedAt ? { venueAssignedAt: doc.venueAssignedAt } : {}),
      ...(doc.venueAssignedBy ? { venueAssignedBy: doc.venueAssignedBy } : {}),
    };
    if (isCreate) {
      await exec(`INSERT INTO teams (id, team_id, ref_code, team_name, team_name_key, team_size, team_leader_id, leader_email, domain, idea_title, registration_status, abstract_status, payment_status, shortlist_status, terms_json, manual_entry_json, payment_json, evaluation_json, venue_entry_json, meta_json, reviewed_at, reviewed_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [doc.id, doc.teamId || null, doc.ref, doc.teamName, teamNameKey, doc.teamSize || (doc.members?.length || 0), `${doc.id}-m0`, leaderEmail, doc.domain || "", doc.ideaTitle || "", payStatus === "verified" ? "confirmed" : "registered", doc.round1 || "under_review", payStatus, shortlistStatus, doc.terms ? toJson(doc.terms) : null, doc.manualEntry ? toJson(doc.manualEntry) : null, toJson(doc.payment || { status: "none" }), doc.evaluation ? toJson(doc.evaluation) : null, doc.venueEntry ? toJson(doc.venueEntry) : null, toJson(meta), doc.reviewedAt || null, doc.reviewedBy || null, doc.createdAt || now, now]);
    } else {
      await exec(`UPDATE teams SET team_id=?, ref_code=?, team_name=?, team_name_key=?, team_size=?, leader_email=?, domain=?, idea_title=?, registration_status=?, abstract_status=?, payment_status=?, shortlist_status=?, terms_json=?, manual_entry_json=?, payment_json=?, evaluation_json=?, venue_entry_json=?, meta_json=?, reviewed_at=?, reviewed_by=?, updated_at=? WHERE id=?`,
        [doc.teamId || null, doc.ref, doc.teamName, teamNameKey, doc.teamSize || (doc.members?.length || 0), leaderEmail, doc.domain || "", doc.ideaTitle || "", payStatus === "verified" ? "confirmed" : "registered", doc.round1 || "under_review", payStatus, shortlistStatus, doc.terms ? toJson(doc.terms) : null, doc.manualEntry ? toJson(doc.manualEntry) : null, toJson(doc.payment || { status: "none" }), doc.evaluation ? toJson(doc.evaluation) : null, doc.venueEntry ? toJson(doc.venueEntry) : null, toJson(meta), doc.reviewedAt || null, doc.reviewedBy || null, now, doc.id]);
    }
    const members = doc.members || [];
    for (let i = 0; i < members.length; i++) {
      const m = members[i], pid = `${doc.id}-m${i}`;
      const qrToken = doc.memberPasses?.[i] || auth.makePassToken(doc.id, i);
      const rsvpM = doc.rsvp?.members?.[i] || {};
      await exec(`INSERT INTO participants (id, team_id, member_index, full_name, email, phone, roll_no, year_of_study, college, is_team_leader, qr_token, dietary, notes, attendance_status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'absent', ?)
        ON CONFLICT(id) DO UPDATE SET full_name=excluded.full_name, email=excluded.email, phone=excluded.phone, roll_no=excluded.roll_no, year_of_study=excluded.year_of_study, college=excluded.college, is_team_leader=excluded.is_team_leader, dietary=excluded.dietary, notes=excluded.notes`,
        [pid, doc.id, i, m.name || "", String(m.email || "").toLowerCase(), m.mobile || "", m.rollNo || "", m.year || "", m.college || "", i === 0 ? 1 : 0, qrToken, rsvpM.dietary || "veg", rsvpM.notes || "", doc.createdAt || now]);
    }
    await exec(`INSERT INTO registrations (id, team_id, registration_date, registration_status, payment_status, payment_reference, amount_inr, proof_blob_name, proof_type, proof_file_name, proof_size, payment_note, submitted_at, verified_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(team_id) DO UPDATE SET registration_status=excluded.registration_status, payment_status=excluded.payment_status, payment_reference=excluded.payment_reference, amount_inr=excluded.amount_inr, proof_blob_name=excluded.proof_blob_name, proof_type=excluded.proof_type, proof_file_name=excluded.proof_file_name, proof_size=excluded.proof_size, payment_note=excluded.payment_note, submitted_at=excluded.submitted_at, verified_at=excluded.verified_at, updated_at=excluded.updated_at`,
      [`reg-${doc.id}`, doc.id, doc.createdAt || now, doc.round1 || "under_review", payStatus, doc.payment?.txnId || null, Number(doc.payment?.amount) || 0, doc.payment?.proof?.blobName || null, doc.payment?.proof?.type || null, doc.payment?.proof?.fileName || null, Number(doc.payment?.proof?.size) || 0, doc.payment?.note || null, doc.payment?.submittedAt || null, doc.payment?.verifiedAt || null, doc.createdAt || now, now]);
    if (doc.abstract?.blobName) {
      await exec(`INSERT INTO abstracts (id, team_id, title, description, domain, document_url, file_name, file_size, submission_status, submitted_at, updated_at)
        VALUES (?, ?, ?, '', ?, ?, ?, ?, 'submitted', ?, ?)
        ON CONFLICT(team_id) DO UPDATE SET title=excluded.title, domain=excluded.domain, document_url=excluded.document_url, file_name=excluded.file_name, file_size=excluded.file_size, updated_at=excluded.updated_at`,
        [`abs-${doc.id}`, doc.id, doc.ideaTitle || "", doc.domain || "", doc.abstract.blobName, doc.abstract.fileName || doc.abstract.blobName, Number(doc.abstract.size) || 0, doc.abstract.uploadedAt || doc.createdAt || now, now]);
    }
    await exec(`INSERT INTO shortlists (id, team_id, round_name, shortlist_status, approved_by, approved_at) VALUES (?, ?, 'round1', ?, ?, ?)
      ON CONFLICT(team_id, round_name) DO UPDATE SET shortlist_status=excluded.shortlist_status, approved_by=excluded.approved_by, approved_at=excluded.approved_at`,
      [`sl-${doc.id}`, doc.id, shortlistStatus, doc.reviewedBy || null, doc.reviewedAt || null]);
    if (doc.venueId) {
      if (await getOne("SELECT id FROM venues WHERE id = ?", [doc.venueId])) {
        await exec(`INSERT INTO venue_allocations (id, team_id, venue_id, allocation_status, entry_status, entry_time, allocated_by, allocated_at) VALUES (?, ?, ?, 'allocated', ?, ?, ?, ?)
          ON CONFLICT(team_id) DO UPDATE SET venue_id=excluded.venue_id, entry_status=excluded.entry_status, entry_time=excluded.entry_time`,
          [`va-${doc.id}`, doc.id, doc.venueId, doc.venueEntry?.status || "not_entered", doc.venueEntry?.at || null, doc.venueAssignedBy || null, doc.venueAssignedAt || now]);
      }
    } else {
      await exec("DELETE FROM venue_allocations WHERE team_id = ?", [doc.id]);
    }
    if (doc.rsvp) {
      const accReq = (doc.rsvp.members || []).some(m => m?.needsAccommodation) ? 1 : 0;
      await exec(`INSERT INTO rsvp (id, team_id, attendance_confirmation, accommodation_required, food_requirements, response_status, submitted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(team_id) DO UPDATE SET attendance_confirmation=excluded.attendance_confirmation, accommodation_required=excluded.accommodation_required, food_requirements=excluded.food_requirements, response_status=excluded.response_status, submitted_at=excluded.submitted_at, updated_at=excluded.updated_at`,
        [`rsvp-${doc.id}`, doc.id, doc.rsvp.status || "pending", accReq, toJson(doc.rsvp.members || []), doc.rsvp.status || "pending", doc.rsvp.at || now, now]);
    }
    if (doc.submission) {
      const s = doc.submission;
      await exec(`INSERT INTO project_submissions (id, team_id, github_url, demo_url, presentation_url, description, submission_status, reopened_until, reopened_by, reopen_reason, history_json, submitted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(team_id) DO UPDATE SET github_url=excluded.github_url, demo_url=excluded.demo_url, presentation_url=excluded.presentation_url, description=excluded.description, reopened_until=excluded.reopened_until, reopened_by=excluded.reopened_by, reopen_reason=excluded.reopen_reason, history_json=excluded.history_json, submitted_at=excluded.submitted_at, updated_at=excluded.updated_at`,
        [`sub-${doc.id}`, doc.id, s.repoUrl || "", s.demoUrl || "", s.deckUrl || "", s.description || "", s.submittedAt ? "submitted" : "draft", s.reopenedUntil || null, s.reopenedBy || null, s.reopenReason || null, toJson(s.history || []), s.submittedAt || null, now]);
    }
  }

  /* ---------------- Generic doc collection mapping ---------------- */
  const DOCS = {
    config: {
      list: async () => (await getAll("SELECT * FROM system_config")).map(r => parseJson(r.value_json, { id: r.key })),
      get: async id => { const r = await getOne("SELECT * FROM system_config WHERE key = ?", [id]); return r ? parseJson(r.value_json, { id: r.key }) : null; },
      save: async d => { const id = d.id || "event_config"; await exec("INSERT INTO system_config (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at", [id, toJson(d), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM system_config WHERE key = ?", [id])).rowsAffected > 0,
    },
    user: {
      map: r => r && ({ id: r.id, type: "user", name: r.full_name, email: r.email, passwordHash: r.password_hash, phone: r.phone || "", role: r.role, venueIds: parseJson(r.venue_ids, []), judgeId: r.judge_id || null, active: !!r.is_active, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
      list: async () => (await getAll("SELECT * FROM users ORDER BY created_at DESC")).map(DOCS.user.map),
      get: async id => DOCS.user.map(await getOne("SELECT * FROM users WHERE id = ?", [id])),
      save: async d => { await exec("INSERT INTO users (id, full_name, email, password_hash, phone, role, venue_ids, judge_id, is_active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET full_name=excluded.full_name, email=excluded.email, password_hash=excluded.password_hash, role=excluded.role, venue_ids=excluded.venue_ids, judge_id=excluded.judge_id, is_active=excluded.is_active, updated_at=excluded.updated_at", [d.id, d.name || "", String(d.email || "").toLowerCase(), d.passwordHash || "", d.phone || "", d.role || "organizer", toJson(d.venueIds || []), d.judgeId || null, d.active === false ? 0 : 1, d.createdBy || null, d.createdAt || nowIso(), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM users WHERE id = ?", [id])).rowsAffected > 0,
    },
    venue: {
      map: r => r && ({ id: r.id, type: "venue", name: r.venue_name, building: r.venue_location || "", floor: r.floor || "", capacity: Number(r.capacity), notes: r.notes || "", active: !!r.is_active, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
      list: async () => (await getAll("SELECT * FROM venues ORDER BY created_at DESC")).map(DOCS.venue.map),
      get: async id => DOCS.venue.map(await getOne("SELECT * FROM venues WHERE id = ?", [id])),
      save: async d => { await exec("INSERT INTO venues (id, venue_name, venue_location, floor, capacity, notes, is_active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET venue_name=excluded.venue_name, venue_location=excluded.venue_location, floor=excluded.floor, capacity=excluded.capacity, notes=excluded.notes, updated_at=excluded.updated_at", [d.id, d.name, d.building || "", d.floor || "", Number(d.capacity) || 1, d.notes || "", d.createdBy || null, d.createdAt || nowIso(), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM venues WHERE id = ?", [id])).rowsAffected > 0,
    },
    room: {
      hydrate: async r => {
        if (!r) return null;
        const allocs = await getAll("SELECT aa.*, p.member_index, p.full_name FROM accommodation_allocations aa JOIN participants p ON p.id = aa.participant_id WHERE aa.room_id = ?", [r.id]);
        return { id: r.id, type: "room", roomNumber: r.room_number, block: r.building || "", category: r.category || "mixed", capacity: Number(r.capacity), notes: r.notes || "", allocations: allocs.map(a => ({ teamDocId: a.team_id, memberIndex: Number(a.member_index), participantName: a.full_name, allocatedAt: a.created_at, allocatedBy: a.allocated_by || "", checkInAt: a.check_in_time || null, checkOutAt: a.check_out_time || null })), createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at };
      },
      list: async () => Promise.all((await getAll("SELECT * FROM accommodation_rooms ORDER BY created_at DESC")).map(DOCS.room.hydrate)),
      get: async id => DOCS.room.hydrate(await getOne("SELECT * FROM accommodation_rooms WHERE id = ?", [id])),
      save: async d => {
        await exec("INSERT INTO accommodation_rooms (id, room_number, building, category, capacity, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET room_number=excluded.room_number, building=excluded.building, category=excluded.category, capacity=excluded.capacity, notes=excluded.notes, updated_at=excluded.updated_at", [d.id, d.roomNumber, d.block || "", d.category || "mixed", Number(d.capacity) || 1, d.notes || "", d.createdBy || null, d.createdAt || nowIso(), nowIso()]);
        if (Array.isArray(d.allocations)) {
          await exec("UPDATE accommodation_allocations SET room_id = NULL, allocation_status = CASE WHEN allocation_status='confirmed' THEN 'pending' ELSE allocation_status END WHERE room_id = ?", [d.id]);
          for (const a of d.allocations) {
            const pid = `${a.teamDocId}-m${Number(a.memberIndex)}`;
            if (!(await getOne("SELECT id FROM participants WHERE id = ?", [pid]))) continue;
            await exec(`INSERT INTO accommodation_allocations (id, participant_id, team_id, room_id, allocation_status, check_in_status, check_out_status, check_in_time, check_out_time, allocated_by, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(participant_id) DO UPDATE SET room_id=excluded.room_id, allocation_status='confirmed', check_in_status=excluded.check_in_status, check_out_status=excluded.check_out_status, check_in_time=excluded.check_in_time, check_out_time=excluded.check_out_time, updated_at=excluded.updated_at`,
              [`aa-${pid}`, pid, a.teamDocId, d.id, a.checkInAt ? "checked_in" : "pending", a.checkOutAt ? "checked_out" : "pending", a.checkInAt || null, a.checkOutAt || null, a.allocatedBy || null, a.allocatedAt || nowIso(), nowIso()]);
          }
        }
        return DOCS.room.get(d.id);
      },
      del: async id => (await exec("DELETE FROM accommodation_rooms WHERE id = ?", [id])).rowsAffected > 0,
    },
    task: {
      map: r => r && ({ id: r.id, type: "task", title: r.title, description: r.description || "", assignee: r.assigned_to || "", priority: r.priority, status: r.status, dueDate: r.due_date || "", history: parseJson(r.history_json, []), createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
      list: async () => (await getAll("SELECT * FROM organizer_tasks ORDER BY created_at DESC")).map(DOCS.task.map),
      get: async id => DOCS.task.map(await getOne("SELECT * FROM organizer_tasks WHERE id = ?", [id])),
      save: async d => { await exec("INSERT INTO organizer_tasks (id, title, description, assigned_to, priority, status, due_date, history_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, assigned_to=excluded.assigned_to, priority=excluded.priority, status=excluded.status, due_date=excluded.due_date, history_json=excluded.history_json, updated_at=excluded.updated_at", [d.id, d.title, d.description || "", d.assignee || "", d.priority || "medium", d.status || "pending", d.dueDate || null, toJson(d.history || []), d.createdBy || null, d.createdAt || nowIso(), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM organizer_tasks WHERE id = ?", [id])).rowsAffected > 0,
    },
    announcement: {
      map: r => r && ({ id: r.id, type: "announcement", title: r.title, body: r.message, audience: r.target_type, targetVenueId: r.target_id || null, targetTeamIds: parseJson(r.target_team_ids, []), priority: r.priority, scheduleChange: !!r.schedule_change, status: r.publication_status, publishAt: r.publish_at || null, publishedAt: r.published_at || null, delivery: parseJson(r.delivery_json, {}), createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
      list: async () => (await getAll("SELECT * FROM announcements ORDER BY created_at DESC")).map(DOCS.announcement.map),
      get: async id => DOCS.announcement.map(await getOne("SELECT * FROM announcements WHERE id = ?", [id])),
      save: async d => { await exec("INSERT INTO announcements (id, title, message, target_type, target_id, target_team_ids, priority, schedule_change, publication_status, publish_at, published_at, delivery_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, message=excluded.message, target_type=excluded.target_type, target_id=excluded.target_id, target_team_ids=excluded.target_team_ids, priority=excluded.priority, schedule_change=excluded.schedule_change, publication_status=excluded.publication_status, publish_at=excluded.publish_at, published_at=excluded.published_at, delivery_json=excluded.delivery_json, updated_at=excluded.updated_at", [d.id, d.title, d.body || "", d.audience || "all", d.targetVenueId || null, toJson(d.targetTeamIds || []), d.priority || "normal", d.scheduleChange ? 1 : 0, d.status || "published", d.publishAt || null, d.publishedAt || null, toJson(d.delivery || {}), d.createdBy || null, d.createdAt || nowIso(), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM announcements WHERE id = ?", [id])).rowsAffected > 0,
    },
    ticket: {
      map: r => r && ({ id: r.id, type: "ticket", ticketId: r.ticket_number, teamDocId: r.team_id || null, teamId: r.team_code || null, teamName: r.team_name || "Organizer", venueId: r.venue_id || null, category: r.category, description: r.description, priority: r.priority, escalated: !!r.escalated, assignee: r.assigned_to || null, status: r.status, resolutionNote: r.resolution_note || "", history: parseJson(r.history_json, []), createdBy: r.created_by, resolvedAt: r.resolved_at || null, createdAt: r.created_at, updatedAt: r.updated_at }),
      list: async () => (await getAll("SELECT * FROM helpdesk_tickets ORDER BY created_at DESC")).map(DOCS.ticket.map),
      get: async id => DOCS.ticket.map(await getOne("SELECT * FROM helpdesk_tickets WHERE id = ?", [id])),
      save: async d => {
        const teamOk = d.teamDocId && await getOne("SELECT id FROM teams WHERE id = ?", [d.teamDocId]);
        const venOk = d.venueId && await getOne("SELECT id FROM venues WHERE id = ?", [d.venueId]);
        await exec("INSERT INTO helpdesk_tickets (id, ticket_number, team_id, team_code, team_name, venue_id, category, description, priority, escalated, assigned_to, status, resolution_note, history_json, created_by, resolved_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET priority=excluded.priority, escalated=excluded.escalated, assigned_to=excluded.assigned_to, status=excluded.status, resolution_note=excluded.resolution_note, history_json=excluded.history_json, resolved_at=excluded.resolved_at, updated_at=excluded.updated_at", [d.id, d.ticketId, teamOk ? d.teamDocId : null, d.teamId || null, d.teamName || "Organizer", venOk ? d.venueId : null, d.category || "general", d.description || "", d.priority || "medium", d.escalated ? 1 : 0, d.assignee || null, d.status || "open", d.resolutionNote || "", toJson(d.history || []), d.createdBy || null, d.resolvedAt || null, d.createdAt || nowIso(), nowIso()]);
        return d;
      },
      del: async id => (await exec("DELETE FROM helpdesk_tickets WHERE id = ?", [id])).rowsAffected > 0,
    },
    judge: {
      hydrate: async r => {
        if (!r) return null;
        const allocs = await getAll("SELECT * FROM judge_allocations WHERE judge_id = ?", [r.id]);
        return { id: r.id, type: "judge", name: r.name, email: r.email || "", kind: r.kind || "judge", expertise: r.specialization || "", venueIds: parseJson(r.venue_ids_json, []), assignedTeamIds: allocs.map(a => a.team_id), conflicts: allocs.filter(a => a.conflict_declared).map(a => a.team_id), createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at };
      },
      list: async () => Promise.all((await getAll("SELECT * FROM judges ORDER BY created_at DESC")).map(DOCS.judge.hydrate)),
      get: async id => DOCS.judge.hydrate(await getOne("SELECT * FROM judges WHERE id = ?", [id])),
      save: async d => {
        await exec("INSERT INTO judges (id, name, email, kind, specialization, venue_ids_json, is_active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email, kind=excluded.kind, specialization=excluded.specialization, venue_ids_json=excluded.venue_ids_json, updated_at=excluded.updated_at", [d.id, d.name, d.email || "", d.kind || "judge", d.expertise || "", toJson(d.venueIds || []), d.createdBy || null, d.createdAt || nowIso(), nowIso()]);
        const assigned = new Set(d.assignedTeamIds || []), conflicts = new Set(d.conflicts || []), allIds = new Set([...assigned, ...conflicts]);
        await exec("DELETE FROM judge_allocations WHERE judge_id = ?", [d.id]);
        for (const tid of allIds) {
          if (await getOne("SELECT id FROM teams WHERE id = ?", [tid])) {
            await exec("INSERT INTO judge_allocations (id, judge_id, team_id, conflict_declared, created_at) VALUES (?, ?, ?, ?, ?)", [`ja-${d.id}-${tid}`, d.id, tid, conflicts.has(tid) ? 1 : 0, nowIso()]);
          }
        }
        return DOCS.judge.get(d.id);
      },
      del: async id => (await exec("DELETE FROM judges WHERE id = ?", [id])).rowsAffected > 0,
    },
    score: {
      hydrate: async r => {
        if (!r) return null;
        const crits = await getAll("SELECT * FROM criterion_scores WHERE evaluation_id = ?", [r.id]);
        const scores = {}; for (const c of crits) scores[c.criterion_id] = Number(c.marks);
        return { id: r.id, type: "score", teamDocId: r.team_id, teamId: r.team_code || "", teamName: r.team_name || "", judgeId: r.judge_id, judgeEmail: r.judge_email || "", judgeName: r.judge_name || "", scores, total: Number(r.total_score), comments: r.comments || "", status: r.evaluation_status, submittedAt: r.submitted_at || null, history: parseJson(r.history_json, []), createdAt: r.created_at, updatedAt: r.updated_at };
      },
      list: async () => Promise.all((await getAll("SELECT * FROM hackathon_evaluations ORDER BY created_at DESC")).map(DOCS.score.hydrate)),
      get: async id => DOCS.score.hydrate(await getOne("SELECT * FROM hackathon_evaluations WHERE id = ?", [id])),
      save: async d => {
        const prev = await getOne("SELECT total_score, evaluation_status FROM hackathon_evaluations WHERE id = ?", [d.id]);
        await exec("INSERT INTO hackathon_evaluations (id, team_id, team_code, team_name, judge_id, judge_email, judge_name, total_score, comments, evaluation_status, history_json, submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET total_score=excluded.total_score, comments=excluded.comments, evaluation_status=excluded.evaluation_status, history_json=excluded.history_json, submitted_at=excluded.submitted_at, updated_at=excluded.updated_at", [d.id, d.teamDocId, d.teamId || "", d.teamName || "", d.judgeId, d.judgeEmail || "", d.judgeName || "", Number(d.total) || 0, d.comments || "", d.status || "draft", toJson(d.history || []), d.submittedAt || null, d.createdAt || nowIso(), nowIso()]);
        await exec("DELETE FROM criterion_scores WHERE evaluation_id = ?", [d.id]);
        for (const [k, v] of Object.entries(d.scores || {})) await exec("INSERT INTO criterion_scores (id, evaluation_id, criterion_id, marks) VALUES (?, ?, ?, ?)", [`cs-${d.id}-${k}`, d.id, k, Number(v) || 0]);
        if (prev && prev.evaluation_status === "submitted" && Array.isArray(d.history) && d.history.length) {
          const last = d.history[d.history.length - 1];
          await exec("INSERT INTO score_audit (id, evaluation_id, old_score, new_score, old_json, new_json, reason, modified_by, modified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [`sa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, d.id, Number(prev.total_score), Number(d.total) || 0, toJson(last.scores || {}), toJson(d.scores || {}), last.reason || "Score updated", last.editedBy || d.judgeEmail || "admin", last.editedAt || nowIso()]);
        }
        return d;
      },
      del: async id => (await exec("DELETE FROM hackathon_evaluations WHERE id = ?", [id])).rowsAffected > 0,
    },
    abstract_eval: {
      map: r => r && ({ id: r.id, type: "abstract_eval", teamDocId: r.team_id, evaluatorId: r.evaluator_id, evaluatorEmail: r.evaluator_email, evaluatorName: r.evaluator_name, scores: parseJson(r.scores_json, {}), total: Number(r.score), comments: r.comments || "", status: r.evaluation_status, history: parseJson(r.history_json, []), submittedAt: r.submitted_at, createdAt: r.created_at, updatedAt: r.updated_at }),
      list: async () => (await getAll("SELECT * FROM abstract_evaluations ORDER BY created_at DESC")).map(DOCS.abstract_eval.map),
      get: async id => DOCS.abstract_eval.map(await getOne("SELECT * FROM abstract_evaluations WHERE id = ?", [id])),
      save: async d => { await exec("INSERT INTO abstract_evaluations (id, team_id, evaluator_id, evaluator_email, evaluator_name, scores_json, score, comments, evaluation_status, history_json, submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET scores_json=excluded.scores_json, score=excluded.score, comments=excluded.comments, evaluation_status=excluded.evaluation_status, history_json=excluded.history_json, updated_at=excluded.updated_at", [d.id, d.teamDocId, d.evaluatorId, d.evaluatorEmail || "", d.evaluatorName || "", toJson(d.scores || {}), Number(d.total) || 0, d.comments || "", d.status || "submitted", toJson(d.history || []), d.submittedAt || nowIso(), d.createdAt || nowIso(), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM abstract_evaluations WHERE id = ?", [id])).rowsAffected > 0,
    },
    attendance: {
      map: r => r && ({ id: r.id, type: "attendance", teamDocId: r.team_id, teamId: r.team_code || r.ref_code || "", teamName: r.team_name || "", memberIndex: Number(r.member_index ?? 0), memberName: r.member_name || "", token: r.qr_token || "", checkpoint: r.attendance_type, venueId: r.venue_id || null, at: r.entry_time, scannedBy: r.verified_by || "", offlineSyncId: r.offline_sync_id || null, createdAt: r.created_at }),
      list: async () => (await getAll("SELECT a.*, p.member_index, p.full_name AS member_name, p.qr_token, t.team_id AS team_code, t.ref_code, t.team_name FROM attendance a JOIN participants p ON p.id = a.participant_id JOIN teams t ON t.id = a.team_id ORDER BY a.entry_time DESC")).map(DOCS.attendance.map),
      get: async id => DOCS.attendance.map(await getOne("SELECT a.*, p.member_index, p.full_name AS member_name, p.qr_token, t.team_id AS team_code, t.ref_code, t.team_name FROM attendance a JOIN participants p ON p.id = a.participant_id JOIN teams t ON t.id = a.team_id WHERE a.id = ?", [id])),
      save: async d => {
        const pid = `${d.teamDocId}-m${Number(d.memberIndex)}`;
        const venOk = d.venueId && await getOne("SELECT id FROM venues WHERE id = ?", [d.venueId]);
        await exec("INSERT INTO attendance (id, participant_id, team_id, venue_id, attendance_type, entry_status, entry_time, verified_by, offline_sync_id, created_at) VALUES (?, ?, ?, ?, ?, 'present', ?, ?, ?, ?)", [d.id, pid, d.teamDocId, venOk ? d.venueId : null, d.checkpoint || "gate", d.at || nowIso(), d.scannedBy || "", d.offlineSyncId || null, d.createdAt || nowIso()]);
        await exec("UPDATE participants SET attendance_status = ? WHERE id = ?", [d.checkpoint === "venue" ? "venue" : "gate", pid]);
        return d;
      },
      del: async id => (await exec("DELETE FROM attendance WHERE id = ?", [id])).rowsAffected > 0,
    },
    dist_category: {
      map: r => r && ({ id: r.id, type: "dist_category", name: r.item_name, kind: r.kind, schedule: r.schedule || "", totalStock: Number(r.total_quantity), active: !!r.is_active, createdAt: r.created_at }),
      list: async () => (await getAll("SELECT * FROM inventory ORDER BY created_at ASC")).map(DOCS.dist_category.map),
      get: async id => DOCS.dist_category.map(await getOne("SELECT * FROM inventory WHERE id = ?", [id])),
      save: async d => { const used = Number((await getOne("SELECT COUNT(*) AS c FROM food_distribution WHERE category_id = ?", [d.id]))?.c || 0); const tot = Number(d.totalStock) || 0; await exec("INSERT INTO inventory (id, item_name, kind, schedule, total_quantity, remaining_quantity, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET item_name=excluded.item_name, kind=excluded.kind, schedule=excluded.schedule, total_quantity=excluded.total_quantity, remaining_quantity=excluded.remaining_quantity, is_active=excluded.is_active, updated_at=excluded.updated_at", [d.id, d.name, d.kind === "kit" ? "kit" : "meal", d.schedule || "", tot, Math.max(0, tot - used), d.active === false ? 0 : 1, d.createdAt || nowIso(), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM inventory WHERE id = ?", [id])).rowsAffected > 0,
    },
    dist_record: {
      map: r => r && ({ id: r.id, type: "dist_record", categoryId: r.category_id, categoryName: r.meal_type, teamDocId: r.team_id, teamId: r.team_code || r.ref_code || "", teamName: r.team_name || "", memberIndex: Number(r.member_index ?? 0), memberName: r.member_name || "", dietary: r.dietary || "unspecified", at: r.distributed_at, by: r.distributed_by || "", createdAt: r.distributed_at }),
      list: async () => (await getAll("SELECT fd.*, p.team_id, p.member_index, p.full_name AS member_name, t.team_id AS team_code, t.ref_code, t.team_name FROM food_distribution fd JOIN participants p ON p.id = fd.participant_id JOIN teams t ON t.id = p.team_id ORDER BY fd.distributed_at DESC")).map(DOCS.dist_record.map),
      get: async id => DOCS.dist_record.map(await getOne("SELECT fd.*, p.team_id, p.member_index, p.full_name AS member_name, t.team_id AS team_code, t.ref_code, t.team_name FROM food_distribution fd JOIN participants p ON p.id = fd.participant_id JOIN teams t ON t.id = p.team_id WHERE fd.id = ?", [id])),
      save: async d => { const pid = `${d.teamDocId}-m${Number(d.memberIndex)}`, ts = d.at || nowIso(); await exec("INSERT INTO food_distribution (id, participant_id, category_id, meal_type, distribution_date, dietary, distributed_by, distribution_status, distributed_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'issued', ?)", [d.id, pid, d.categoryId, d.categoryName || "", ts.slice(0, 10), d.dietary || "unspecified", d.by || "", ts]); await exec("UPDATE inventory SET remaining_quantity = MAX(0, remaining_quantity - 1), updated_at = ? WHERE id = ?", [ts, d.categoryId]); return d; },
      del: async id => (await exec("DELETE FROM food_distribution WHERE id = ?", [id])).rowsAffected > 0,
    },
    volunteer: {
      map: r => r && ({ id: r.id, type: "volunteer", name: r.name, email: r.email || "", phone: r.phone || "", venueId: r.assigned_venue || null, shift: r.shift_label || "", responsibilities: r.responsibilities || "", attendanceStatus: r.attendance_status || "scheduled", checkInAt: r.check_in_at || null, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
      list: async () => (await getAll("SELECT * FROM volunteers ORDER BY created_at DESC")).map(DOCS.volunteer.map),
      get: async id => DOCS.volunteer.map(await getOne("SELECT * FROM volunteers WHERE id = ?", [id])),
      save: async d => { const venOk = d.venueId && await getOne("SELECT id FROM venues WHERE id = ?", [d.venueId]); await exec("INSERT INTO volunteers (id, volunteer_id, name, email, phone, assigned_venue, shift_label, responsibilities, attendance_status, check_in_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email, phone=excluded.phone, assigned_venue=excluded.assigned_venue, shift_label=excluded.shift_label, responsibilities=excluded.responsibilities, attendance_status=excluded.attendance_status, check_in_at=excluded.check_in_at, updated_at=excluded.updated_at", [d.id, d.id.toUpperCase(), d.name, d.email || "", d.phone || "", venOk ? d.venueId : null, d.shift || "", d.responsibilities || "", d.attendanceStatus || "scheduled", d.checkInAt || null, d.createdBy || null, d.createdAt || nowIso(), nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM volunteers WHERE id = ?", [id])).rowsAffected > 0,
    },
    certificate: {
      map: r => r && ({ id: r.id, type: "certificate", verificationId: r.verification_code, certType: r.certificate_type, dedupeKey: r.dedupe_key, recipientName: r.recipient_name, email: r.email || "", college: r.college || "", domain: r.domain || "", roleLabel: r.role_label || "", teamDocId: r.team_id || null, teamId: r.team_code || null, teamName: r.team_name || null, memberIndex: r.member_index, issuedBy: r.issued_by, issuedAt: r.issued_at, createdAt: r.created_at }),
      list: async () => (await getAll("SELECT * FROM certificates ORDER BY issued_at DESC")).map(DOCS.certificate.map),
      get: async id => DOCS.certificate.map(await getOne("SELECT * FROM certificates WHERE id = ?", [id])),
      save: async d => { const teamOk = d.teamDocId && await getOne("SELECT id FROM teams WHERE id = ?", [d.teamDocId]); const pid = teamOk && d.memberIndex != null ? `${d.teamDocId}-m${Number(d.memberIndex)}` : null; const partOk = pid && await getOne("SELECT id FROM participants WHERE id = ?", [pid]); await exec("INSERT INTO certificates (id, participant_id, team_id, team_code, team_name, member_index, recipient_name, email, college, domain, role_label, certificate_type, certificate_number, verification_code, dedupe_key, issue_status, issued_by, issued_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?, ?)", [d.id, partOk ? pid : null, teamOk ? d.teamDocId : null, d.teamId || null, d.teamName || null, d.memberIndex ?? null, d.recipientName, d.email || "", d.college || "", d.domain || "", d.roleLabel || "", d.certType || "participant", d.verificationId, d.verificationId, d.dedupeKey || `${d.certType}:${d.verificationId}`, d.issuedBy || null, d.issuedAt || nowIso(), d.createdAt || nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM certificates WHERE id = ?", [id])).rowsAffected > 0,
    },
    audit: {
      map: r => r && ({ id: r.id, type: "audit", at: r.created_at, actorId: r.user_id || "system", actorEmail: r.actor_email || "", actorRole: r.actor_role || "", action: r.action, entityType: r.entity_type, entityId: r.entity_id, summary: r.summary, reason: r.reason || null, before: parseJson(r.old_values, null), after: parseJson(r.new_values, null) }),
      list: async () => (await getAll("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500")).map(DOCS.audit.map),
      get: async id => DOCS.audit.map(await getOne("SELECT * FROM audit_logs WHERE id = ?", [id])),
      save: async d => { await exec("INSERT INTO audit_logs (id, user_id, actor_email, actor_role, action, entity_type, entity_id, summary, reason, old_values, new_values, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [d.id, d.actorId || null, d.actorEmail || "", d.actorRole || "", d.action, d.entityType, String(d.entityId || ""), d.summary || "", d.reason || null, d.before != null ? toJson(d.before) : null, d.after != null ? toJson(d.after) : null, d.ipAddress || "", d.at || d.createdAt || nowIso()]); return d; },
      del: async id => (await exec("DELETE FROM audit_logs WHERE id = ?", [id])).rowsAffected > 0,
    },
  };

  return {
    mode: "turso",
    async findDuplicate(teamNameKey, leaderEmail, excludeId) {
      await init();
      const row = await getOne("SELECT id, team_name_key, leader_email FROM teams WHERE id != ? AND (team_name_key = ? OR leader_email = ?) LIMIT 1", [excludeId || "", teamNameKey, leaderEmail]);
      return row ? { id: row.id, teamNameKey: row.team_name_key, leaderEmail: row.leader_email } : null;
    },
    async findByTeamNameKey(teamNameKey) { await init(); return hydrateTeam(await getOne("SELECT * FROM teams WHERE team_name_key = ? LIMIT 1", [teamNameKey])); },
    async createTeam(doc) { await persistTeam(doc, true); return doc; },
    async listTeams() { await init(); return Promise.all((await getAll("SELECT * FROM teams ORDER BY created_at DESC")).map(hydrateTeam)); },
    async getTeam(id) { await init(); return hydrateTeam(await getOne("SELECT * FROM teams WHERE id = ?", [id])); },
    async updateTeam(doc) { await persistTeam(doc, false); return doc; },
    async deleteTeam(team) {
      await init();
      if (team.abstract?.blobName) await exec("DELETE FROM file_blobs WHERE name = ?", [team.abstract.blobName]);
      await exec("DELETE FROM file_blobs WHERE name LIKE ?", [`${team.id}-payment-%`]);
      await exec("DELETE FROM teams WHERE id = ?", [team.id]);
    },
    async nextNumber(counterId = "counter") {
      await init();
      const row = await getOne("SELECT next_val FROM sequences WHERE name = ?", [counterId]);
      if (!row) { await exec("INSERT INTO sequences (name, next_val, updated_at) VALUES (?, 2, ?)", [counterId, nowIso()]); return 1; }
      const n = Number(row.next_val);
      await exec("UPDATE sequences SET next_val = ?, updated_at = ? WHERE name = ?", [n + 1, nowIso(), counterId]);
      return n;
    },
    async nextTeamNumber() { return this.nextNumber("counter"); },
    async findByTxn(txnId) { await init(); return await getOne("SELECT team_id AS id FROM registrations WHERE payment_reference = ? LIMIT 1", [txnId]); },
    async saveFile(name, buffer, contentType = "application/pdf") {
      await init();
      await exec("INSERT INTO file_blobs (name, content_type, data, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET content_type=excluded.content_type, data=excluded.data", [name, contentType, new Uint8Array(buffer), nowIso()]);
    },
    async readFile(name) {
      await init();
      const row = await getOne("SELECT data FROM file_blobs WHERE name = ?", [name]);
      if (!row) { const e = new Error("File not found"); e.status = 404; throw e; }
      return Buffer.from(row.data);
    },
    async listDocs(type) { await init(); return DOCS[type].list(); },
    async getDoc(type, id) { await init(); return DOCS[type].get(id); },
    async createDoc(type, doc) { await init(); return DOCS[type].save({ ...doc, type }); },
    async upsertDoc(type, doc) { await init(); return DOCS[type].save({ ...doc, type }); },
    async updateDoc(type, doc) { await init(); return DOCS[type].save({ ...doc, type }); },
    async deleteDoc(type, id) { await init(); return DOCS[type].del(id); },
    async atomicUpdate(id, mutator) {
      await init();
      const tRow = await getOne("SELECT * FROM teams WHERE id = ?", [id]);
      if (tRow) {
        const res = await mutator(await hydrateTeam(tRow));
        if (res == null) return res;
        await persistTeam(res, false);
        return res;
      }
      for (const h of Object.values(DOCS)) {
        const cur = await h.get(id);
        if (cur) {
          const res = await mutator(cur);
          if (res == null) return res;
          return h.save(res);
        }
      }
      return null;
    },
    async exportSnapshot() {
      await init();
      const out = { exportedAt: nowIso(), mode: "turso", teams: await this.listTeams(), collections: {} };
      for (const [k, h] of Object.entries(DOCS)) out.collections[k] = await h.list();
      return out;
    },
    close() { try { client.close(); } catch {} },
  };
}

module.exports = createTursoStore;
