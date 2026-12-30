
// Relational SQLite Store Adapter for ORIGINATE 2.0.
// Reads and writes DIRECTLY to normalized SQLite tables in database/originate.db
// with prepared statements, foreign keys, WAL mode, and ACID transactions.
const fs = require("fs");
const path = require("path");
const { getDb, transaction } = require("../../database/database");
const auth = require("./auth");

const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const toJson = v => JSON.stringify(v ?? null);
const nowIso = () => new Date().toISOString();

function filesDir() {
  const base = process.env.LOCAL_DATA_DIR
    ? path.resolve(process.env.LOCAL_DATA_DIR)
    : process.env.VERCEL ? path.join("/tmp", "originate-data")
      : path.join(__dirname, "..", "..", ".localdata");
  const dir = path.join(base, "abstracts");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/* ---------------- Team hydration & relational persistence ---------------- */
function hydrateTeam(db, row) {
  if (!row) return null;
  const membersRows = db.prepare("SELECT * FROM participants WHERE team_id = ? ORDER BY member_index").all(row.id);
  const abs = db.prepare("SELECT * FROM abstracts WHERE team_id = ?").get(row.id);
  const reg = db.prepare("SELECT * FROM registrations WHERE team_id = ?").get(row.id);
  const va = db.prepare("SELECT * FROM venue_allocations WHERE team_id = ?").get(row.id);
  const rsvpRow = db.prepare("SELECT * FROM rsvp WHERE team_id = ?").get(row.id);
  const subRow = db.prepare("SELECT * FROM project_submissions WHERE team_id = ?").get(row.id);
  const accRows = db.prepare(`SELECT aa.*, p.member_index, ar.room_number
    FROM accommodation_allocations aa
    JOIN participants p ON p.id = aa.participant_id
    LEFT JOIN accommodation_rooms ar ON ar.id = aa.room_id
    WHERE aa.team_id = ?`).all(row.id);
  const attRows = db.prepare(`SELECT a.*, p.member_index
    FROM attendance a JOIN participants p ON p.id = a.participant_id WHERE a.team_id = ?`).all(row.id);

  const meta = parseJson(row.meta_json, {});
  const members = membersRows.map(m => ({
    role: m.is_team_leader ? "leader" : "member",
    name: m.full_name,
    email: m.email,
    mobile: m.phone || "",
    rollNo: m.roll_no || "",
    year: m.year_of_study || "",
    college: m.college || "",
  }));

  const payment = parseJson(row.payment_json, { status: row.payment_status || "none" });
  if (reg && reg.payment_reference && !payment.txnId) payment.txnId = reg.payment_reference;
  if (!payment.status) payment.status = row.payment_status || "none";

  const doc = {
    ...meta,
    id: row.id,
    type: "team",
    ref: row.ref_code,
    teamName: row.team_name,
    teamNameKey: row.team_name_key,
    teamSize: row.team_size,
    leaderEmail: row.leader_email,
    domain: row.domain || "",
    ideaTitle: row.idea_title || "",
    members,
    round1: row.abstract_status || "under_review",
    waitlisted: row.shortlist_status === "waitlisted",
    payment,
    teamId: row.team_id || null,
    terms: parseJson(row.terms_json, undefined),
    manualEntry: parseJson(row.manual_entry_json, undefined),
    evaluation: parseJson(row.evaluation_json, undefined),
    abstract: abs ? {
      blobName: abs.document_url,
      fileName: abs.file_name || abs.document_url,
      size: abs.file_size || 0,
      uploadedAt: abs.submitted_at,
    } : undefined,
    venueId: va ? va.venue_id : (meta.venueId ?? null),
    venueEntry: va
      ? { status: va.entry_status || "not_entered", at: va.entry_time || null, venueId: va.venue_id }
      : parseJson(row.venue_entry_json, { status: "not_entered", at: null }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewedAt: row.reviewed_at || null,
    reviewedBy: row.reviewed_by || null,
  };

  if (doc.terms === null) delete doc.terms;
  if (doc.manualEntry === null) delete doc.manualEntry;
  if (doc.evaluation === null) delete doc.evaluation;

  if (rsvpRow) {
    doc.rsvp = {
      status: rsvpRow.attendance_confirmation || "pending",
      at: rsvpRow.submitted_at || null,
      members: parseJson(rsvpRow.food_requirements, []),
    };
  }

  if (accRows.length) {
    doc.accommodation = { members: {} };
    for (const a of accRows) {
      doc.accommodation.members[a.member_index] = {
        required: a.allocation_status !== "not_required",
        status: a.allocation_status,
        roomId: a.room_id || null,
        roomNumber: a.room_number || null,
      };
    }
  } else if (meta.accommodation) {
    doc.accommodation = meta.accommodation;
  }

  if (attRows.length) {
    doc.attendance = {};
    for (const a of attRows) {
      doc.attendance[a.member_index] ||= {};
      doc.attendance[a.member_index][a.attendance_type] = a.entry_time;
    }
  } else if (meta.attendance) {
    doc.attendance = meta.attendance;
  }

  if (subRow) {
    doc.submission = {
      repoUrl: subRow.github_url || "",
      demoUrl: subRow.demo_url || "",
      deckUrl: subRow.presentation_url || "",
      description: subRow.description || "",
      submittedAt: subRow.submitted_at || null,
      reopenedUntil: subRow.reopened_until || null,
      reopenedBy: subRow.reopened_by || null,
      reopenReason: subRow.reopen_reason || null,
      history: parseJson(subRow.history_json, []),
    };
  }

  return doc;
}

function persistTeamTx(db, doc, isCreate) {
  const now = nowIso();
  const teamNameKey = String(doc.teamNameKey || doc.teamName || "").toLowerCase();
  const leaderEmail = String(doc.leaderEmail || doc.members?.[0]?.email || "").toLowerCase();
  const shortlistStatus = doc.waitlisted ? "waitlisted"
    : doc.round1 === "approved" ? "approved"
      : doc.round1 === "rejected" ? "rejected" : "pending";
  const payStatus = doc.payment?.status || "none";
  const meta = {
    ...(doc.accommodation ? { accommodation: doc.accommodation } : {}),
    ...(doc.attendance ? { attendance: doc.attendance } : {}),
    ...(doc.memberPasses ? { memberPasses: doc.memberPasses } : {}),
    ...(doc.venueAssignedAt ? { venueAssignedAt: doc.venueAssignedAt } : {}),
    ...(doc.venueAssignedBy ? { venueAssignedBy: doc.venueAssignedBy } : {}),
  };

  if (isCreate) {
    db.prepare(`INSERT INTO teams (
      id, team_id, ref_code, team_name, team_name_key, team_size, team_leader_id, leader_email,
      domain, idea_title, registration_status, abstract_status, payment_status, shortlist_status,
      terms_json, manual_entry_json, payment_json, evaluation_json, venue_entry_json, meta_json,
      reviewed_at, reviewed_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      doc.id, doc.teamId || null, doc.ref, doc.teamName, teamNameKey, doc.teamSize || (doc.members?.length || 0),
      `${doc.id}-m0`, leaderEmail, doc.domain || "", doc.ideaTitle || "",
      payStatus === "verified" ? "confirmed" : "registered",
      doc.round1 || "under_review", payStatus, shortlistStatus,
      doc.terms ? toJson(doc.terms) : null,
      doc.manualEntry ? toJson(doc.manualEntry) : null,
      toJson(doc.payment || { status: "none" }),
      doc.evaluation ? toJson(doc.evaluation) : null,
      doc.venueEntry ? toJson(doc.venueEntry) : null,
      toJson(meta),
      doc.reviewedAt || null, doc.reviewedBy || null,
      doc.createdAt || now, now
    );
  } else {
    db.prepare(`UPDATE teams SET
      team_id = ?, ref_code = ?, team_name = ?, team_name_key = ?, team_size = ?, leader_email = ?,
      domain = ?, idea_title = ?, registration_status = ?, abstract_status = ?, payment_status = ?,
      shortlist_status = ?, terms_json = ?, manual_entry_json = ?, payment_json = ?, evaluation_json = ?,
      venue_entry_json = ?, meta_json = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ?
      WHERE id = ?`).run(
      doc.teamId || null, doc.ref, doc.teamName, teamNameKey, doc.teamSize || (doc.members?.length || 0),
      leaderEmail, doc.domain || "", doc.ideaTitle || "",
      payStatus === "verified" ? "confirmed" : "registered",
      doc.round1 || "under_review", payStatus, shortlistStatus,
      doc.terms ? toJson(doc.terms) : null,
      doc.manualEntry ? toJson(doc.manualEntry) : null,
      toJson(doc.payment || { status: "none" }),
      doc.evaluation ? toJson(doc.evaluation) : null,
      doc.venueEntry ? toJson(doc.venueEntry) : null,
      toJson(meta),
      doc.reviewedAt || null, doc.reviewedBy || null, now, doc.id
    );
  }

  // Upsert participants safely (preserving IDs so FKs stay valid)
  const members = doc.members || [];
  const upPart = db.prepare(`INSERT INTO participants (
    id, team_id, member_index, full_name, email, phone, roll_no, year_of_study, college,
    is_team_leader, qr_token, dietary, notes, attendance_status, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    full_name = excluded.full_name, email = excluded.email, phone = excluded.phone,
    roll_no = excluded.roll_no, year_of_study = excluded.year_of_study, college = excluded.college,
    is_team_leader = excluded.is_team_leader, dietary = excluded.dietary, notes = excluded.notes`);

  const keepIds = [];
  members.forEach((m, i) => {
    const pid = `${doc.id}-m${i}`;
    keepIds.push(pid);
    const qrToken = doc.memberPasses?.[i] || auth.makePassToken(doc.id, i);
    const rsvpM = doc.rsvp?.members?.[i] || {};
    upPart.run(
      pid, doc.id, i, m.name || "", String(m.email || "").toLowerCase(), m.mobile || "",
      m.rollNo || "", m.year || "", m.college || "", i === 0 ? 1 : 0, qrToken,
      rsvpM.dietary || "veg", rsvpM.notes || "", "absent", doc.createdAt || now
    );
  });
  if (!isCreate) {
    const existingP = db.prepare("SELECT id FROM participants WHERE team_id = ?").all(doc.id);
    for (const ep of existingP) {
      if (!keepIds.includes(ep.id)) db.prepare("DELETE FROM participants WHERE id = ?").run(ep.id);
    }
  }

  // Upsert registration row
  db.prepare(`INSERT INTO registrations (
    id, team_id, registration_date, registration_status, payment_status, payment_reference,
    amount_inr, proof_blob_name, proof_type, proof_file_name, proof_size, payment_note,
    submitted_at, verified_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(team_id) DO UPDATE SET
    registration_status = excluded.registration_status, payment_status = excluded.payment_status,
    payment_reference = excluded.payment_reference, amount_inr = excluded.amount_inr,
    proof_blob_name = excluded.proof_blob_name, proof_type = excluded.proof_type,
    proof_file_name = excluded.proof_file_name, proof_size = excluded.proof_size,
    payment_note = excluded.payment_note, submitted_at = excluded.submitted_at,
    verified_at = excluded.verified_at, updated_at = excluded.updated_at`).run(
    `reg-${doc.id}`, doc.id, doc.createdAt || now, doc.round1 || "under_review", payStatus,
    doc.payment?.txnId || null, Number(doc.payment?.amount) || 0,
    doc.payment?.proof?.blobName || null, doc.payment?.proof?.type || null,
    doc.payment?.proof?.fileName || null, Number(doc.payment?.proof?.size) || 0,
    doc.payment?.note || null, doc.payment?.submittedAt || null, doc.payment?.verifiedAt || null,
    doc.createdAt || now, now
  );

  // Upsert abstract row
  if (doc.abstract?.blobName) {
    db.prepare(`INSERT INTO abstracts (
      id, team_id, title, description, domain, document_url, file_name, file_size, submission_status, submitted_at, updated_at
    ) VALUES (?, ?, ?, '', ?, ?, ?, ?, 'submitted', ?, ?)
    ON CONFLICT(team_id) DO UPDATE SET
      title = excluded.title, domain = excluded.domain, document_url = excluded.document_url,
      file_name = excluded.file_name, file_size = excluded.file_size, updated_at = excluded.updated_at`).run(
      `abs-${doc.id}`, doc.id, doc.ideaTitle || "", doc.domain || "", doc.abstract.blobName,
      doc.abstract.fileName || doc.abstract.blobName, Number(doc.abstract.size) || 0,
      doc.abstract.uploadedAt || doc.createdAt || now, now
    );
  }

  // Upsert shortlist row
  db.prepare(`INSERT INTO shortlists (id, team_id, round_name, shortlist_status, approved_by, approved_at)
    VALUES (?, ?, 'round1', ?, ?, ?)
    ON CONFLICT(team_id, round_name) DO UPDATE SET
      shortlist_status = excluded.shortlist_status, approved_by = excluded.approved_by, approved_at = excluded.approved_at`).run(
    `sl-${doc.id}`, doc.id, shortlistStatus, doc.reviewedBy || null, doc.reviewedAt || null
  );

  // Sync venue allocation if set on team object
  if (doc.venueId) {
    const venExists = db.prepare("SELECT id FROM venues WHERE id = ?").get(doc.venueId);
    if (venExists) {
      db.prepare(`INSERT INTO venue_allocations (id, team_id, venue_id, allocation_status, entry_status, entry_time, allocated_by, allocated_at)
        VALUES (?, ?, ?, 'allocated', ?, ?, ?, ?)
        ON CONFLICT(team_id) DO UPDATE SET
          venue_id = excluded.venue_id, entry_status = excluded.entry_status, entry_time = excluded.entry_time`).run(
        `va-${doc.id}`, doc.id, doc.venueId,
        doc.venueEntry?.status || "not_entered", doc.venueEntry?.at || null,
        doc.venueAssignedBy || null, doc.venueAssignedAt || now
      );
    }
  } else {
    db.prepare("DELETE FROM venue_allocations WHERE team_id = ?").run(doc.id);
  }

  // Sync RSVP row
  if (doc.rsvp) {
    const accReq = (doc.rsvp.members || []).some(m => m?.needsAccommodation) ? 1 : 0;
    db.prepare(`INSERT INTO rsvp (id, team_id, attendance_confirmation, accommodation_required, food_requirements, response_status, submitted_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(team_id) DO UPDATE SET
        attendance_confirmation = excluded.attendance_confirmation, accommodation_required = excluded.accommodation_required,
        food_requirements = excluded.food_requirements, response_status = excluded.response_status,
        submitted_at = excluded.submitted_at, updated_at = excluded.updated_at`).run(
      `rsvp-${doc.id}`, doc.id, doc.rsvp.status || "pending", accReq,
      toJson(doc.rsvp.members || []), doc.rsvp.status || "pending", doc.rsvp.at || now, now
    );
  }

  // Sync accommodation status rows (without overwriting room allocations handled by room updates)
  if (doc.accommodation?.members) {
    for (const [idxStr, info] of Object.entries(doc.accommodation.members)) {
      const pid = `${doc.id}-m${Number(idxStr)}`;
      const existsP = db.prepare("SELECT id FROM participants WHERE id = ?").get(pid);
      if (!existsP) continue;
      const roomOk = info.roomId && db.prepare("SELECT id FROM accommodation_rooms WHERE id = ?").get(info.roomId);
      db.prepare(`INSERT INTO accommodation_allocations (id, participant_id, team_id, room_id, allocation_status, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(participant_id) DO UPDATE SET
          allocation_status = excluded.allocation_status,
          room_id = COALESCE(excluded.room_id, accommodation_allocations.room_id),
          updated_at = excluded.updated_at`).run(
        `aa-${pid}`, pid, doc.id, roomOk ? info.roomId : null, info.status || "pending", now
      );
      if (info.roomId === null) {
        db.prepare("UPDATE accommodation_allocations SET room_id = NULL WHERE participant_id = ?").run(pid);
      }
    }
  }

  // Sync project submission
  if (doc.submission) {
    const s = doc.submission;
    db.prepare(`INSERT INTO project_submissions (
      id, team_id, github_url, demo_url, presentation_url, description, submission_status,
      reopened_until, reopened_by, reopen_reason, history_json, submitted_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(team_id) DO UPDATE SET
      github_url = excluded.github_url, demo_url = excluded.demo_url, presentation_url = excluded.presentation_url,
      description = excluded.description, reopened_until = excluded.reopened_until, reopened_by = excluded.reopened_by,
      reopen_reason = excluded.reopen_reason, history_json = excluded.history_json, submitted_at = excluded.submitted_at,
      updated_at = excluded.updated_at`).run(
      `sub-${doc.id}`, doc.id, s.repoUrl || "", s.demoUrl || "", s.deckUrl || "", s.description || "",
      s.submittedAt ? "submitted" : "draft", s.reopenedUntil || null, s.reopenedBy || null, s.reopenReason || null,
      toJson(s.history || []), s.submittedAt || null, now
    );
  }
}

/* ---------------- Generic relational document mapping ---------------- */
const DOC_HANDLERS = {
  config: {
    list: db => db.prepare("SELECT * FROM system_config").all().map(r => parseJson(r.value_json, { id: r.key })),
    get: (db, id) => { const r = db.prepare("SELECT * FROM system_config WHERE key = ?").get(id); return r ? parseJson(r.value_json, { id: r.key }) : null; },
    save: (db, d) => { const id = d.id || "event_config"; db.prepare("INSERT INTO system_config (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at").run(id, toJson(d), nowIso()); return d; },
    del: (db, id) => db.prepare("DELETE FROM system_config WHERE key = ?").run(id).changes > 0,
  },
  user: {
    map: r => r && ({ id: r.id, type: "user", name: r.full_name, email: r.email, passwordHash: r.password_hash, phone: r.phone || "", role: r.role, venueIds: parseJson(r.venue_ids, []), judgeId: r.judge_id || null, active: !!r.is_active, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
    list: db => db.prepare("SELECT * FROM users ORDER BY created_at DESC").all().map(DOC_HANDLERS.user.map),
    get: (db, id) => DOC_HANDLERS.user.map(db.prepare("SELECT * FROM users WHERE id = ?").get(id)),
    save: (db, d) => {
      db.prepare(`INSERT INTO users (id, full_name, email, password_hash, phone, role, venue_ids, judge_id, is_active, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET full_name=excluded.full_name, email=excluded.email, password_hash=excluded.password_hash,
          phone=excluded.phone, role=excluded.role, venue_ids=excluded.venue_ids, judge_id=excluded.judge_id,
          is_active=excluded.is_active, updated_at=excluded.updated_at`).run(
        d.id, d.name || "", String(d.email || "").toLowerCase(), d.passwordHash || "", d.phone || "",
        d.role || "organizer", toJson(d.venueIds || []), d.judgeId || null, d.active === false ? 0 : 1,
        d.createdBy || null, d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM users WHERE id = ?").run(id).changes > 0,
  },
  venue: {
    map: r => r && ({ id: r.id, type: "venue", name: r.venue_name, building: r.venue_location || "", floor: r.floor || "", capacity: r.capacity, notes: r.notes || "", active: !!r.is_active, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
    list: db => db.prepare("SELECT * FROM venues ORDER BY created_at DESC").all().map(DOC_HANDLERS.venue.map),
    get: (db, id) => DOC_HANDLERS.venue.map(db.prepare("SELECT * FROM venues WHERE id = ?").get(id)),
    save: (db, d) => {
      db.prepare(`INSERT INTO venues (id, venue_name, venue_location, floor, capacity, notes, is_active, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET venue_name=excluded.venue_name, venue_location=excluded.venue_location,
          floor=excluded.floor, capacity=excluded.capacity, notes=excluded.notes, updated_at=excluded.updated_at`).run(
        d.id, d.name, d.building || "", d.floor || "", Number(d.capacity) || 1, d.notes || "", 1,
        d.createdBy || null, d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM venues WHERE id = ?").run(id).changes > 0,
  },
  room: {
    map: (r, db) => {
      if (!r) return null;
      const allocs = db.prepare(`SELECT aa.*, p.member_index, p.full_name FROM accommodation_allocations aa
        JOIN participants p ON p.id = aa.participant_id WHERE aa.room_id = ?`).all(r.id).map(a => ({
        teamDocId: a.team_id, memberIndex: a.member_index, participantName: a.full_name,
        allocatedAt: a.created_at, allocatedBy: a.allocated_by || "", checkInAt: a.check_in_time || null, checkOutAt: a.check_out_time || null,
      }));
      return { id: r.id, type: "room", roomNumber: r.room_number, block: r.building || "", category: r.category || "mixed", capacity: r.capacity, notes: r.notes || "", allocations: allocs, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at };
    },
    list: db => db.prepare("SELECT * FROM accommodation_rooms ORDER BY created_at DESC").all().map(r => DOC_HANDLERS.room.map(r, db)),
    get: (db, id) => DOC_HANDLERS.room.map(db.prepare("SELECT * FROM accommodation_rooms WHERE id = ?").get(id), db),
    save: (db, d) => {
      db.prepare(`INSERT INTO accommodation_rooms (id, room_number, building, category, capacity, notes, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET room_number=excluded.room_number, building=excluded.building,
          category=excluded.category, capacity=excluded.capacity, notes=excluded.notes, updated_at=excluded.updated_at`).run(
        d.id, d.roomNumber, d.block || "", d.category || "mixed", Number(d.capacity) || 1, d.notes || "",
        d.createdBy || null, d.createdAt || nowIso(), nowIso()
      );
      if (Array.isArray(d.allocations)) {
        // Clear old links to this room and re-apply current allocations transactionally
        db.prepare("UPDATE accommodation_allocations SET room_id = NULL, allocation_status = CASE WHEN allocation_status='confirmed' THEN 'pending' ELSE allocation_status END WHERE room_id = ?").run(d.id);
        for (const a of d.allocations) {
          const pid = `${a.teamDocId}-m${Number(a.memberIndex)}`;
          if (!db.prepare("SELECT id FROM participants WHERE id = ?").get(pid)) continue;
          db.prepare(`INSERT INTO accommodation_allocations (id, participant_id, team_id, room_id, allocation_status, check_in_status, check_out_status, check_in_time, check_out_time, allocated_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(participant_id) DO UPDATE SET room_id=excluded.room_id, allocation_status='confirmed',
              check_in_status=excluded.check_in_status, check_out_status=excluded.check_out_status,
              check_in_time=excluded.check_in_time, check_out_time=excluded.check_out_time,
              allocated_by=excluded.allocated_by, updated_at=excluded.updated_at`).run(
            `aa-${pid}`, pid, a.teamDocId, d.id,
            a.checkInAt ? "checked_in" : "pending", a.checkOutAt ? "checked_out" : "pending",
            a.checkInAt || null, a.checkOutAt || null, a.allocatedBy || null, a.allocatedAt || nowIso(), nowIso()
          );
        }
      }
      return DOC_HANDLERS.room.get(db, d.id);
    },
    del: (db, id) => db.prepare("DELETE FROM accommodation_rooms WHERE id = ?").run(id).changes > 0,
  },
  task: {
    map: r => r && ({ id: r.id, type: "task", title: r.title, description: r.description || "", assignee: r.assigned_to || "", priority: r.priority, status: r.status, dueDate: r.due_date || "", history: parseJson(r.history_json, []), createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
    list: db => db.prepare("SELECT * FROM organizer_tasks ORDER BY created_at DESC").all().map(DOC_HANDLERS.task.map),
    get: (db, id) => DOC_HANDLERS.task.map(db.prepare("SELECT * FROM organizer_tasks WHERE id = ?").get(id)),
    save: (db, d) => {
      db.prepare(`INSERT INTO organizer_tasks (id, title, description, assigned_to, priority, status, due_date, history_json, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, assigned_to=excluded.assigned_to,
          priority=excluded.priority, status=excluded.status, due_date=excluded.due_date, history_json=excluded.history_json, updated_at=excluded.updated_at`).run(
        d.id, d.title, d.description || "", d.assignee || "", d.priority || "medium", d.status || "pending",
        d.dueDate || null, toJson(d.history || []), d.createdBy || null, d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM organizer_tasks WHERE id = ?").run(id).changes > 0,
  },
  announcement: {
    map: r => r && ({ id: r.id, type: "announcement", title: r.title, body: r.message, audience: r.target_type, targetVenueId: r.target_id || null, targetTeamIds: parseJson(r.target_team_ids, []), priority: r.priority, scheduleChange: !!r.schedule_change, status: r.publication_status, publishAt: r.publish_at || null, publishedAt: r.published_at || null, delivery: parseJson(r.delivery_json, {}), createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
    list: db => db.prepare("SELECT * FROM announcements ORDER BY created_at DESC").all().map(DOC_HANDLERS.announcement.map),
    get: (db, id) => DOC_HANDLERS.announcement.map(db.prepare("SELECT * FROM announcements WHERE id = ?").get(id)),
    save: (db, d) => {
      db.prepare(`INSERT INTO announcements (id, title, message, target_type, target_id, target_team_ids, priority, schedule_change, publication_status, publish_at, published_at, delivery_json, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, message=excluded.message, target_type=excluded.target_type,
          target_id=excluded.target_id, target_team_ids=excluded.target_team_ids, priority=excluded.priority,
          schedule_change=excluded.schedule_change, publication_status=excluded.publication_status, publish_at=excluded.publish_at,
          published_at=excluded.published_at, delivery_json=excluded.delivery_json, updated_at=excluded.updated_at`).run(
        d.id, d.title, d.body || "", d.audience || "all", d.targetVenueId || null, toJson(d.targetTeamIds || []),
        d.priority || "normal", d.scheduleChange ? 1 : 0, d.status || "published", d.publishAt || null,
        d.publishedAt || null, toJson(d.delivery || {}), d.createdBy || null, d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM announcements WHERE id = ?").run(id).changes > 0,
  },
  ticket: {
    map: r => r && ({ id: r.id, type: "ticket", ticketId: r.ticket_number, teamDocId: r.team_id || null, teamId: r.team_code || null, teamName: r.team_name || "Organizer", venueId: r.venue_id || null, category: r.category, description: r.description, priority: r.priority, escalated: !!r.escalated, assignee: r.assigned_to || null, status: r.status, resolutionNote: r.resolution_note || "", history: parseJson(r.history_json, []), createdBy: r.created_by, resolvedAt: r.resolved_at || null, createdAt: r.created_at, updatedAt: r.updated_at }),
    list: db => db.prepare("SELECT * FROM helpdesk_tickets ORDER BY created_at DESC").all().map(DOC_HANDLERS.ticket.map),
    get: (db, id) => DOC_HANDLERS.ticket.map(db.prepare("SELECT * FROM helpdesk_tickets WHERE id = ?").get(id)),
    save: (db, d) => {
      const teamOk = d.teamDocId && db.prepare("SELECT id FROM teams WHERE id = ?").get(d.teamDocId);
      const venOk = d.venueId && db.prepare("SELECT id FROM venues WHERE id = ?").get(d.venueId);
      db.prepare(`INSERT INTO helpdesk_tickets (id, ticket_number, team_id, team_code, team_name, venue_id, category, description, priority, escalated, assigned_to, status, resolution_note, history_json, created_by, resolved_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET priority=excluded.priority, escalated=excluded.escalated, assigned_to=excluded.assigned_to,
          status=excluded.status, resolution_note=excluded.resolution_note, history_json=excluded.history_json, resolved_at=excluded.resolved_at, updated_at=excluded.updated_at`).run(
        d.id, d.ticketId, teamOk ? d.teamDocId : null, d.teamId || null, d.teamName || "Organizer",
        venOk ? d.venueId : null, d.category || "general", d.description || "", d.priority || "medium",
        d.escalated ? 1 : 0, d.assignee || null, d.status || "open", d.resolutionNote || "",
        toJson(d.history || []), d.createdBy || null, d.resolvedAt || null, d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM helpdesk_tickets WHERE id = ?").run(id).changes > 0,
  },
  judge: {
    map: (r, db) => {
      if (!r) return null;
      const allocs = db.prepare("SELECT * FROM judge_allocations WHERE judge_id = ?").all(r.id);
      return {
        id: r.id, type: "judge", name: r.name, email: r.email || "", kind: r.kind || "judge",
        expertise: r.specialization || "", venueIds: parseJson(r.venue_ids_json, []),
        assignedTeamIds: allocs.map(a => a.team_id),
        conflicts: allocs.filter(a => a.conflict_declared).map(a => a.team_id),
        createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
      };
    },
    list: db => db.prepare("SELECT * FROM judges ORDER BY created_at DESC").all().map(r => DOC_HANDLERS.judge.map(r, db)),
    get: (db, id) => DOC_HANDLERS.judge.map(db.prepare("SELECT * FROM judges WHERE id = ?").get(id), db),
    save: (db, d) => {
      db.prepare(`INSERT INTO judges (id, name, email, kind, specialization, venue_ids_json, is_active, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email, kind=excluded.kind,
          specialization=excluded.specialization, venue_ids_json=excluded.venue_ids_json, updated_at=excluded.updated_at`).run(
        d.id, d.name, d.email || "", d.kind || "judge", d.expertise || "", toJson(d.venueIds || []),
        d.createdBy || null, d.createdAt || nowIso(), nowIso()
      );
      const assigned = new Set(d.assignedTeamIds || []);
      const conflicts = new Set(d.conflicts || []);
      const allTeamIds = new Set([...assigned, ...conflicts]);
      db.prepare("DELETE FROM judge_allocations WHERE judge_id = ?").run(d.id);
      for (const tid of allTeamIds) {
        if (!db.prepare("SELECT id FROM teams WHERE id = ?").get(tid)) continue;
        db.prepare("INSERT INTO judge_allocations (id, judge_id, team_id, conflict_declared, created_at) VALUES (?, ?, ?, ?, ?)").run(
          `ja-${d.id}-${tid}`, d.id, tid, conflicts.has(tid) ? 1 : 0, nowIso()
        );
      }
      return DOC_HANDLERS.judge.get(db, d.id);
    },
    del: (db, id) => db.prepare("DELETE FROM judges WHERE id = ?").run(id).changes > 0,
  },
  score: {
    map: (r, db) => {
      if (!r) return null;
      const crits = db.prepare("SELECT * FROM criterion_scores WHERE evaluation_id = ?").all(r.id);
      const scores = {};
      for (const c of crits) scores[c.criterion_id] = c.marks;
      return {
        id: r.id, type: "score", teamDocId: r.team_id, teamId: r.team_code || "", teamName: r.team_name || "",
        judgeId: r.judge_id, judgeEmail: r.judge_email || "", judgeName: r.judge_name || "",
        scores, total: r.total_score, comments: r.comments || "", status: r.evaluation_status,
        submittedAt: r.submitted_at || null, history: parseJson(r.history_json, []),
        createdAt: r.created_at, updatedAt: r.updated_at,
      };
    },
    list: db => db.prepare("SELECT * FROM hackathon_evaluations ORDER BY created_at DESC").all().map(r => DOC_HANDLERS.score.map(r, db)),
    get: (db, id) => DOC_HANDLERS.score.map(db.prepare("SELECT * FROM hackathon_evaluations WHERE id = ?").get(id), db),
    save: (db, d) => {
      const prev = db.prepare("SELECT total_score, evaluation_status FROM hackathon_evaluations WHERE id = ?").get(d.id);
      db.prepare(`INSERT INTO hackathon_evaluations (id, team_id, team_code, team_name, judge_id, judge_email, judge_name, total_score, comments, evaluation_status, history_json, submitted_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET total_score=excluded.total_score, comments=excluded.comments,
          evaluation_status=excluded.evaluation_status, history_json=excluded.history_json,
          submitted_at=excluded.submitted_at, updated_at=excluded.updated_at`).run(
        d.id, d.teamDocId, d.teamId || "", d.teamName || "", d.judgeId, d.judgeEmail || "", d.judgeName || "",
        Number(d.total) || 0, d.comments || "", d.status || "draft", toJson(d.history || []),
        d.submittedAt || null, d.createdAt || nowIso(), nowIso()
      );
      db.prepare("DELETE FROM criterion_scores WHERE evaluation_id = ?").run(d.id);
      const insC = db.prepare("INSERT INTO criterion_scores (id, evaluation_id, criterion_id, marks) VALUES (?, ?, ?, ?)");
      for (const [k, v] of Object.entries(d.scores || {})) insC.run(`cs-${d.id}-${k}`, d.id, k, Number(v) || 0);
      // Immutable score_audit entry when a submitted score is edited
      if (prev && prev.evaluation_status === "submitted" && Array.isArray(d.history) && d.history.length) {
        const last = d.history[d.history.length - 1];
        db.prepare(`INSERT INTO score_audit (id, evaluation_id, old_score, new_score, old_json, new_json, reason, modified_by, modified_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          `sa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, d.id,
          prev.total_score, Number(d.total) || 0, toJson(last.scores || {}), toJson(d.scores || {}),
          last.reason || "Score updated", last.editedBy || d.judgeEmail || "admin", last.editedAt || nowIso()
        );
      }
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM hackathon_evaluations WHERE id = ?").run(id).changes > 0,
  },
  abstract_eval: {
    map: r => r && ({ id: r.id, type: "abstract_eval", teamDocId: r.team_id, evaluatorId: r.evaluator_id, evaluatorEmail: r.evaluator_email, evaluatorName: r.evaluator_name, scores: parseJson(r.scores_json, {}), total: r.score, comments: r.comments || "", status: r.evaluation_status, history: parseJson(r.history_json, []), submittedAt: r.submitted_at, createdAt: r.created_at, updatedAt: r.updated_at }),
    list: db => db.prepare("SELECT * FROM abstract_evaluations ORDER BY created_at DESC").all().map(DOC_HANDLERS.abstract_eval.map),
    get: (db, id) => DOC_HANDLERS.abstract_eval.map(db.prepare("SELECT * FROM abstract_evaluations WHERE id = ?").get(id)),
    save: (db, d) => {
      db.prepare(`INSERT INTO abstract_evaluations (id, team_id, evaluator_id, evaluator_email, evaluator_name, scores_json, score, comments, evaluation_status, history_json, submitted_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET scores_json=excluded.scores_json, score=excluded.score, comments=excluded.comments,
          evaluation_status=excluded.evaluation_status, history_json=excluded.history_json, updated_at=excluded.updated_at`).run(
        d.id, d.teamDocId, d.evaluatorId, d.evaluatorEmail || "", d.evaluatorName || "", toJson(d.scores || {}),
        Number(d.total) || 0, d.comments || "", d.status || "submitted", toJson(d.history || []),
        d.submittedAt || nowIso(), d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM abstract_evaluations WHERE id = ?").run(id).changes > 0,
  },
  attendance: {
    map: r => r && ({ id: r.id, type: "attendance", teamDocId: r.team_id, teamId: r.team_code || "", teamName: r.team_name || "", memberIndex: r.member_index ?? 0, memberName: r.member_name || "", token: r.qr_token || "", checkpoint: r.attendance_type, venueId: r.venue_id || null, at: r.entry_time, scannedBy: r.verified_by || "", offlineSyncId: r.offline_sync_id || null, createdAt: r.created_at }),
    list: db => db.prepare(`SELECT a.*, p.member_index, p.full_name AS member_name, p.qr_token, t.team_id AS team_code, t.ref_code, t.team_name
      FROM attendance a JOIN participants p ON p.id = a.participant_id JOIN teams t ON t.id = a.team_id
      ORDER BY a.entry_time DESC`).all().map(r => DOC_HANDLERS.attendance.map({ ...r, team_code: r.team_code || r.ref_code })),
    get: (db, id) => DOC_HANDLERS.attendance.map(db.prepare(`SELECT a.*, p.member_index, p.full_name AS member_name, p.qr_token, t.team_id AS team_code, t.team_name
      FROM attendance a JOIN participants p ON p.id = a.participant_id JOIN teams t ON t.id = a.team_id WHERE a.id = ?`).get(id)),
    save: (db, d) => {
      const pid = `${d.teamDocId}-m${Number(d.memberIndex)}`;
      const venOk = d.venueId && db.prepare("SELECT id FROM venues WHERE id = ?").get(d.venueId);
      db.prepare(`INSERT INTO attendance (id, participant_id, team_id, venue_id, attendance_type, entry_status, entry_time, verified_by, offline_sync_id, created_at)
        VALUES (?, ?, ?, ?, ?, 'present', ?, ?, ?, ?)`).run(
        d.id, pid, d.teamDocId, venOk ? d.venueId : null, d.checkpoint || "gate",
        d.at || nowIso(), d.scannedBy || "", d.offlineSyncId || null, d.createdAt || nowIso()
      );
      db.prepare("UPDATE participants SET attendance_status = ? WHERE id = ?").run(d.checkpoint === "venue" ? "venue" : "gate", pid);
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM attendance WHERE id = ?").run(id).changes > 0,
  },
  dist_category: {
    map: r => r && ({ id: r.id, type: "dist_category", name: r.item_name, kind: r.kind, schedule: r.schedule || "", totalStock: r.total_quantity, active: !!r.is_active, createdAt: r.created_at }),
    list: db => db.prepare("SELECT * FROM inventory ORDER BY created_at ASC").all().map(DOC_HANDLERS.dist_category.map),
    get: (db, id) => DOC_HANDLERS.dist_category.map(db.prepare("SELECT * FROM inventory WHERE id = ?").get(id)),
    save: (db, d) => {
      const used = db.prepare("SELECT COUNT(*) AS c FROM food_distribution WHERE category_id = ?").get(d.id)?.c || 0;
      const tot = Number(d.totalStock) || 0;
      db.prepare(`INSERT INTO inventory (id, item_name, kind, schedule, total_quantity, remaining_quantity, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET item_name=excluded.item_name, kind=excluded.kind, schedule=excluded.schedule,
          total_quantity=excluded.total_quantity, remaining_quantity=excluded.remaining_quantity, is_active=excluded.is_active, updated_at=excluded.updated_at`).run(
        d.id, d.name, d.kind === "kit" ? "kit" : "meal", d.schedule || "", tot, Math.max(0, tot - used),
        d.active === false ? 0 : 1, d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM inventory WHERE id = ?").run(id).changes > 0,
  },
  dist_record: {
    map: r => r && ({ id: r.id, type: "dist_record", categoryId: r.category_id, categoryName: r.meal_type, teamDocId: r.team_id, teamId: r.team_code || "", teamName: r.team_name || "", memberIndex: r.member_index ?? 0, memberName: r.member_name || "", dietary: r.dietary || "unspecified", at: r.distributed_at, by: r.distributed_by || "", createdAt: r.distributed_at }),
    list: db => db.prepare(`SELECT fd.*, p.team_id, p.member_index, p.full_name AS member_name, t.team_id AS team_code, t.ref_code, t.team_name
      FROM food_distribution fd JOIN participants p ON p.id = fd.participant_id JOIN teams t ON t.id = p.team_id
      ORDER BY fd.distributed_at DESC`).all().map(r => DOC_HANDLERS.dist_record.map({ ...r, team_code: r.team_code || r.ref_code })),
    get: (db, id) => DOC_HANDLERS.dist_record.map(db.prepare(`SELECT fd.*, p.team_id, p.member_index, p.full_name AS member_name, t.team_id AS team_code, t.team_name
      FROM food_distribution fd JOIN participants p ON p.id = fd.participant_id JOIN teams t ON t.id = p.team_id WHERE fd.id = ?`).get(id)),
    save: (db, d) => {
      const pid = `${d.teamDocId}-m${Number(d.memberIndex)}`;
      const ts = d.at || nowIso();
      db.prepare(`INSERT INTO food_distribution (id, participant_id, category_id, meal_type, distribution_date, dietary, distributed_by, distribution_status, distributed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'issued', ?)`).run(
        d.id, pid, d.categoryId, d.categoryName || "", ts.slice(0, 10), d.dietary || "unspecified", d.by || "", ts
      );
      db.prepare("UPDATE inventory SET remaining_quantity = MAX(0, remaining_quantity - 1), updated_at = ? WHERE id = ?").run(ts, d.categoryId);
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM food_distribution WHERE id = ?").run(id).changes > 0,
  },
  volunteer: {
    map: r => r && ({ id: r.id, type: "volunteer", name: r.name, email: r.email || "", phone: r.phone || "", venueId: r.assigned_venue || null, shift: r.shift_label || "", responsibilities: r.responsibilities || "", attendanceStatus: r.attendance_status || "scheduled", checkInAt: r.check_in_at || null, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at }),
    list: db => db.prepare("SELECT * FROM volunteers ORDER BY created_at DESC").all().map(DOC_HANDLERS.volunteer.map),
    get: (db, id) => DOC_HANDLERS.volunteer.map(db.prepare("SELECT * FROM volunteers WHERE id = ?").get(id)),
    save: (db, d) => {
      const venOk = d.venueId && db.prepare("SELECT id FROM venues WHERE id = ?").get(d.venueId);
      db.prepare(`INSERT INTO volunteers (id, volunteer_id, name, email, phone, assigned_venue, shift_label, responsibilities, attendance_status, check_in_at, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email, phone=excluded.phone, assigned_venue=excluded.assigned_venue,
          shift_label=excluded.shift_label, responsibilities=excluded.responsibilities, attendance_status=excluded.attendance_status,
          check_in_at=excluded.check_in_at, updated_at=excluded.updated_at`).run(
        d.id, d.id.toUpperCase(), d.name, d.email || "", d.phone || "", venOk ? d.venueId : null,
        d.shift || "", d.responsibilities || "", d.attendanceStatus || "scheduled", d.checkInAt || null,
        d.createdBy || null, d.createdAt || nowIso(), nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM volunteers WHERE id = ?").run(id).changes > 0,
  },
  certificate: {
    map: r => r && ({ id: r.id, type: "certificate", verificationId: r.verification_code, certType: r.certificate_type, dedupeKey: r.dedupe_key, recipientName: r.recipient_name, email: r.email || "", college: r.college || "", domain: r.domain || "", roleLabel: r.role_label || "", teamDocId: r.team_id || null, teamId: r.team_code || null, teamName: r.team_name || null, memberIndex: r.member_index, issuedBy: r.issued_by, issuedAt: r.issued_at, createdAt: r.created_at }),
    list: db => db.prepare("SELECT * FROM certificates ORDER BY issued_at DESC").all().map(DOC_HANDLERS.certificate.map),
    get: (db, id) => DOC_HANDLERS.certificate.map(db.prepare("SELECT * FROM certificates WHERE id = ?").get(id)),
    save: (db, d) => {
      const teamOk = d.teamDocId && db.prepare("SELECT id FROM teams WHERE id = ?").get(d.teamDocId);
      const pid = (teamOk && d.memberIndex != null) ? `${d.teamDocId}-m${Number(d.memberIndex)}` : null;
      const partOk = pid && db.prepare("SELECT id FROM participants WHERE id = ?").get(pid);
      db.prepare(`INSERT INTO certificates (id, participant_id, team_id, team_code, team_name, member_index, recipient_name, email, college, domain, role_label, certificate_type, certificate_number, verification_code, dedupe_key, issue_status, issued_by, issued_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?, ?)`).run(
        d.id, partOk ? pid : null, teamOk ? d.teamDocId : null, d.teamId || null, d.teamName || null,
        d.memberIndex ?? null, d.recipientName, d.email || "", d.college || "", d.domain || "", d.roleLabel || "",
        d.certType || "participant", d.verificationId, d.verificationId, d.dedupeKey || `${d.certType}:${d.verificationId}`,
        d.issuedBy || null, d.issuedAt || nowIso(), d.createdAt || nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM certificates WHERE id = ?").run(id).changes > 0,
  },
  audit: {
    map: r => r && ({ id: r.id, type: "audit", at: r.created_at, actorId: r.user_id || "system", actorEmail: r.actor_email || "", actorRole: r.actor_role || "", action: r.action, entityType: r.entity_type, entityId: r.entity_id, summary: r.summary, reason: r.reason || null, before: parseJson(r.old_values, null), after: parseJson(r.new_values, null) }),
    list: db => db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500").all().map(DOC_HANDLERS.audit.map),
    get: (db, id) => DOC_HANDLERS.audit.map(db.prepare("SELECT * FROM audit_logs WHERE id = ?").get(id)),
    save: (db, d) => {
      db.prepare(`INSERT INTO audit_logs (id, user_id, actor_email, actor_role, action, entity_type, entity_id, summary, reason, old_values, new_values, ip_address, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        d.id, d.actorId || null, d.actorEmail || "", d.actorRole || "", d.action, d.entityType,
        String(d.entityId || ""), d.summary || "", d.reason || null,
        d.before != null ? toJson(d.before) : null, d.after != null ? toJson(d.after) : null,
        d.ipAddress || "", d.at || d.createdAt || nowIso()
      );
      return d;
    },
    del: (db, id) => db.prepare("DELETE FROM audit_logs WHERE id = ?").run(id).changes > 0,
  },
};

function getHandler(type) {
  const h = DOC_HANDLERS[type];
  if (!h) throw new Error(`Unsupported SQLite collection type: ${type}`);
  return h;
}

module.exports = {
  mode: "sqlite",
  async findDuplicate(teamNameKey, leaderEmail, excludeId) {
    const db = getDb();
    const row = db.prepare("SELECT id, team_name_key, leader_email FROM teams WHERE id != ? AND (team_name_key = ? OR leader_email = ?) LIMIT 1")
      .get(excludeId || "", teamNameKey, leaderEmail);
    return row ? { id: row.id, teamNameKey: row.team_name_key, leaderEmail: row.leader_email } : null;
  },
  async findByTeamNameKey(teamNameKey) {
    const db = getDb();
    const row = db.prepare("SELECT * FROM teams WHERE team_name_key = ? LIMIT 1").get(teamNameKey);
    return hydrateTeam(db, row);
  },
  async createTeam(doc) {
    transaction(db => persistTeamTx(db, doc, true));
    return doc;
  },
  async listTeams() {
    const db = getDb();
    return db.prepare("SELECT * FROM teams ORDER BY created_at DESC").all().map(r => hydrateTeam(db, r));
  },
  async getTeam(id) {
    const db = getDb();
    return hydrateTeam(db, db.prepare("SELECT * FROM teams WHERE id = ?").get(id));
  },
  async updateTeam(doc) {
    transaction(db => persistTeamTx(db, doc, false));
    return doc;
  },
  async deleteTeam(team) {
    const dir = filesDir();
    if (fs.existsSync(dir)) {
      const names = fs.readdirSync(dir).filter(n => n === team.abstract?.blobName || n.startsWith(`${team.id}-payment-`));
      for (const n of names) { try { fs.unlinkSync(path.join(dir, n)); } catch { } }
    }
    transaction(db => db.prepare("DELETE FROM teams WHERE id = ?").run(team.id));
  },
  async nextNumber(counterId = "counter") {
    return transaction(db => {
      const row = db.prepare("SELECT next_val FROM sequences WHERE name = ?").get(counterId);
      if (!row) {
        db.prepare("INSERT INTO sequences (name, next_val, updated_at) VALUES (?, 2, ?)").run(counterId, nowIso());
        return 1;
      }
      const n = Number(row.next_val);
      db.prepare("UPDATE sequences SET next_val = ?, updated_at = ? WHERE name = ?").run(n + 1, nowIso(), counterId);
      return n;
    });
  },
  async nextTeamNumber() { return this.nextNumber("counter"); },
  async findByTxn(txnId) {
    const db = getDb();
    const row = db.prepare("SELECT team_id AS id FROM registrations WHERE payment_reference = ? LIMIT 1").get(txnId);
    return row || null;
  },
  async saveFile(name, buffer) {
    fs.writeFileSync(path.join(filesDir(), name), buffer);
  },
  async readFile(name) {
    return fs.readFileSync(path.join(filesDir(), name));
  },
  async listDocs(type) { return getHandler(type).list(getDb()); },
  async getDoc(type, id) { return getHandler(type).get(getDb(), id); },
  async createDoc(type, doc) { return transaction(db => getHandler(type).save(db, { ...doc, type })); },
  async upsertDoc(type, doc) { return transaction(db => getHandler(type).save(db, { ...doc, type })); },
  async updateDoc(type, doc) { return transaction(db => getHandler(type).save(db, { ...doc, type })); },
  async deleteDoc(type, id) { return transaction(db => getHandler(type).del(db, id)); },
  async atomicUpdate(id, mutator) {
    // Check teams table first, then relational doc tables, inside one atomic SQLite transaction
    return transaction(db => {
      const tRow = db.prepare("SELECT * FROM teams WHERE id = ?").get(id);
      if (tRow) {
        const cur = hydrateTeam(db, tRow);
        const res = mutator(cur);
        if (res && typeof res.then === "function") throw new Error("Sync mutator required inside SQLite transaction");
        if (res == null) return res;
        persistTeamTx(db, res, false);
        return res;
      }
      for (const [type, h] of Object.entries(DOC_HANDLERS)) {
        const cur = h.get(db, id);
        if (cur) {
          const res = mutator(cur);
          if (res && typeof res.then === "function") throw new Error("Sync mutator required inside SQLite transaction");
          if (res == null) return res;
          return h.save(db, res);
        }
      }
      return null;
    });
  },
  async exportSnapshot() {
    const db = getDb();
    const out = { exportedAt: nowIso(), mode: "sqlite", teams: db.prepare("SELECT * FROM teams ORDER BY created_at DESC").all().map(r => hydrateTeam(db, r)), collections: {} };
    for (const type of Object.keys(DOC_HANDLERS)) out.collections[type] = DOC_HANDLERS[type].list(db);
    out.sequences = db.prepare("SELECT * FROM sequences").all();
    return out;
  },
};
