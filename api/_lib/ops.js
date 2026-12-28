// ORIGINATE 2.0 Complete Event Operations API
// Enforces 4-role RBAC server-side, atomic capacity limits, audit trails,
// conflict-of-interest blocking, private judge drafts, deadline locks, and offline sync.
const crypto = require("crypto");
const QRCode = require("qrcode");
const store = require("./store");
const auth = require("./auth");
const scoring = require("./scoring");
const { generateCertificatePdf } = require("./certificates");
const { buildCsv, buildXlsx } = require("./exports");

const json = (status, body) => ({ status, jsonBody: body, headers: { "Cache-Control": "no-store" } });
const clean = (v, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const cleanMulti = (v, max = 2000) => String(v ?? "").trim().slice(0, max);
const safeUrl = v => {
  const s = clean(v, 500);
  if (!s) return "";
  try {
    const u = new URL(s);
    return ["http:", "https:"].includes(u.protocol) ? u.href : null;
  } catch { return null; }
};
const stripMeta = d => { if (!d) return null; const { _rid, _self, _etag, _attachments, _ts, ...rest } = d; return rest; };
const pad3 = n => String(n).padStart(3, "0");

/* ---------------- Helpers: config, audit, roles ---------------- */
async function getConfig() {
  let cfg = await store.getDoc("config", "event_config");
  const def = scoring.defaultConfig();
  if (!cfg) {
    cfg = await store.upsertDoc("config", def);
  } else {
    cfg = {
      ...def,
      ...cfg,
      abstractScoring: { ...def.abstractScoring, ...(cfg.abstractScoring || {}) },
      hackathonScoring: { ...def.hackathonScoring, ...(cfg.hackathonScoring || {}) },
      timeline: Array.isArray(cfg.timeline) && cfg.timeline.length ? cfg.timeline : def.timeline,
    };
  }
  return cfg;
}

async function ensureDefaultCategories() {
  const cats = await store.listDocs("dist_category");
  if (cats.length) return cats;
  const defaults = [
    { id: "cat-kit", name: "Welcome Kit & Badge", kind: "kit", totalStock: 250, schedule: "Day 1 · 08:00–10:00", active: true },
    { id: "cat-d1-lunch", name: "Day 1 Lunch", kind: "meal", totalStock: 300, schedule: "Day 1 · 13:00–14:00", active: true },
    { id: "cat-d1-snack", name: "Day 1 Evening Snacks", kind: "meal", totalStock: 300, schedule: "Day 1 · 17:00–18:00", active: true },
    { id: "cat-d1-dinner", name: "Day 1 Dinner", kind: "meal", totalStock: 300, schedule: "Day 1 · 20:00–21:00", active: true },
    { id: "cat-d2-night", name: "Night Refreshments", kind: "meal", totalStock: 300, schedule: "Day 2 · 01:00–03:00", active: true },
    { id: "cat-d2-bfast", name: "Day 2 Breakfast", kind: "meal", totalStock: 300, schedule: "Day 2 · 08:00–09:00", active: true },
    { id: "cat-d2-lunch", name: "Day 2 Lunch", kind: "meal", totalStock: 300, schedule: "Day 2 · 13:00–14:00", active: true },
  ];
  const out = [];
  for (const d of defaults) out.push(await store.upsertDoc("dist_category", d));
  return out;
}

async function auditLog(session, action, entityType, entityId, summary, extra = {}) {
  try {
    await store.createDoc("audit", {
      id: `aud-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
      at: new Date().toISOString(),
      actorId: session?.id || "system",
      actorEmail: session?.e || "system",
      actorRole: session?.r || "system",
      action,
      entityType,
      entityId: String(entityId || ""),
      summary: clean(summary, 300),
      reason: extra.reason ? clean(extra.reason, 300) : null,
      before: extra.before ?? null,
      after: extra.after ?? null,
    });
  } catch (e) { console.error("Audit log error:", e.message); }
}

function needRole(req, roles) {
  const s = auth.getSession(req);
  if (!s) return { err: json(401, { error: "Please sign in." }) };
  if (!roles.includes(s.r)) return { err: json(403, { error: "You do not have permission for this action." }) };
  return { session: s };
}

function passTokenFor(team, memberIndex) {
  return team.memberPasses?.[memberIndex] || auth.makePassToken(team.id, memberIndex);
}

// Resolve a QR token or manual Team ID + memberIndex into { team, memberIndex, member, token }
async function resolveParticipantToken(tokenOrCode, teams) {
  const code = clean(tokenOrCode, 80).toUpperCase();
  for (const t of teams) {
    for (let i = 0; i < (t.members || []).length; i++) {
      const tok = passTokenFor(t, i);
      if (tok === code) return { team: t, memberIndex: i, member: t.members[i], token: tok };
    }
  }
  return null;
}

// Count total verified/gate check-ins for a team member
function memberAttendanceState(team, idx, attRecords) {
  const hits = attRecords.filter(a => a.teamDocId === team.id && Number(a.memberIndex) === Number(idx));
  const gate = hits.find(h => h.checkpoint === "gate");
  const venue = hits.find(h => h.checkpoint === "venue");
  return {
    checkedIn: hits.length > 0,
    gateAt: gate?.at || null,
    venueAt: venue?.at || null,
    count: hits.length,
    records: hits.map(h => ({ id: h.id, checkpoint: h.checkpoint, venueId: h.venueId || null, at: h.at, by: h.scannedBy })),
  };
}

// Optional email dispatch hook (gracefully skips if SMTP/RESEND env not configured)
async function dispatchEmailNotification(toList, subject, text) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || "ORIGINATE 2.0 <noreply@origin-dac.in>";
  if (!apiKey || !toList.length) return { sent: 0, configured: !!apiKey, reason: apiKey ? "no_recipients" : "RESEND_API_KEY not configured" };
  let sent = 0, failed = 0;
  for (const to of toList.slice(0, 100)) {
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, subject, text }),
      });
      if (r.ok) sent++; else failed++;
    } catch { failed++; }
  }
  return { sent, failed, configured: true };
}

/* ---------------- 1. PUBLIC EVENT FEED ---------------- */
async function publicEvent() {
  const [cfg, teams, anns, venues] = await Promise.all([
    getConfig(), store.listTeams(), store.listDocs("announcement"), store.listDocs("venue"),
  ]);
  const now = new Date().toISOString();
  const publishedAnns = anns
    .filter(a => a.status === "published" && (!a.publishAt || a.publishAt <= now) && a.audience === "all")
    .sort((a, b) => (b.priority === "emergency" ? 1 : 0) - (a.priority === "emergency" ? 1 : 0) || String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt)))
    .slice(0, 10)
    .map(a => ({ id: a.id, title: a.title, body: a.body, priority: a.priority, scheduleChange: !!a.scheduleChange, at: a.publishedAt || a.createdAt }));

  const shortlist = cfg.shortlistPublished
    ? teams.filter(t => t.round1 === "approved" && !t.waitlisted).map(t => ({ teamId: t.teamId || t.ref, teamName: t.teamName, domain: t.domain, college: t.members?.[0]?.college || "" }))
    : [];

  return json(200, {
    eventName: cfg.eventName,
    eventStatus: cfg.eventStatus,
    registrationOpen: cfg.registrationOpen !== false,
    rsvpDeadline: cfg.rsvpDeadline,
    submissionDeadline: cfg.submissionDeadline,
    stats: {
      teamsRegistered: teams.length,
      participants: teams.reduce((s, t) => s + (t.teamSize || t.members?.length || 0), 0),
      teamsConfirmed: teams.filter(t => t.payment?.status === "verified").length,
      venuesCount: venues.length,
    },
    announcements: publishedAnns,
    timeline: cfg.timeline,
    shortlistPublished: !!cfg.shortlistPublished,
    shortlist,
    hackathonRankingsPublished: !!cfg.hackathonScoring?.published,
  });
}

/* ---------------- 2. LIVE COMMAND CENTER OVERVIEW ---------------- */
async function overview(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer", "evaluator"]);
  if (err) return err;

  const [teams, venues, rooms, tasks, tickets, attendance, judges, scores, certs, anns, cats, dists, vols, cfg] = await Promise.all([
    store.listTeams(), store.listDocs("venue"), store.listDocs("room"), store.listDocs("task"),
    store.listDocs("ticket"), store.listDocs("attendance"), store.listDocs("judge"),
    store.listDocs("score"), store.listDocs("certificate"), store.listDocs("announcement"),
    ensureDefaultCategories(), store.listDocs("dist_record"), store.listDocs("volunteer"), getConfig(),
  ]);

  const now = new Date().toISOString().slice(0, 10);
  const enteredTeams = teams.filter(t => t.venueEntry?.status === "entered").length;
  const allocatedTeams = teams.filter(t => t.venueId);
  const pendingEntryTeams = Math.max(0, teams.filter(t => t.round1 === "approved").length - enteredTeams);
  const openTickets = tickets.filter(t => t.status !== "resolved");
  const urgentTickets = openTickets.filter(t => t.priority === "urgent" || t.escalated);
  const overdueTasks = tasks.filter(t => t.status !== "completed" && t.dueDate && t.dueDate.slice(0, 10) < now);
  const pendingTasks = tasks.filter(t => t.status !== "completed");
  const completedTasks = tasks.filter(t => t.status === "completed");
  const totalRoomCap = rooms.reduce((s, r) => s + (Number(r.capacity) || 0), 0);
  const usedRoomSlots = rooms.reduce((s, r) => s + (r.allocations?.length || 0), 0);
  const freeRoomSlots = Math.max(0, totalRoomCap - usedRoomSlots);
  const unevaluatedAbstracts = teams.filter(t => !t.evaluation).length;
  const submittedProjects = teams.filter(t => t.submission?.submittedAt).length;
  const approvedTeams = teams.filter(t => t.round1 === "approved");
  const rsvpConfirmed = approvedTeams.filter(t => t.rsvp?.status === "confirmed").length;
  const rsvpPending = approvedTeams.filter(t => !t.rsvp?.status || t.rsvp.status === "pending").length;
  const rsvpDeclined = approvedTeams.filter(t => t.rsvp?.status === "declined").length;
  const waitlistedCount = teams.filter(t => t.waitlisted).length;
  const totalParticipants = teams.reduce((s, t) => s + (t.teamSize || t.members?.length || 0), 0);
  const uniqueCheckedIn = new Set(attendance.map(a => `${a.teamDocId}:${a.memberIndex}`)).size;

  // Judge assignment completion
  const assignedPairs = judges.reduce((s, j) => s + (j.assignedTeamIds?.length || 0), 0);
  const submittedScorecards = scores.filter(s => s.status === "submitted").length;
  const pendingEvaluations = Math.max(0, assignedPairs - submittedScorecards);

  // Domain breakdown chart
  const byDomain = {};
  for (const t of teams) { const d = t.domain || "Other"; byDomain[d] = (byDomain[d] || 0) + 1; }

  // Venue occupancy chart
  const venueStats = venues.map(v => {
    const vTeams = teams.filter(t => t.venueId === v.id);
    const vEntered = vTeams.filter(t => t.venueEntry?.status === "entered").length;
    return {
      id: v.id, name: v.name, capacity: Number(v.capacity) || 0,
      allocated: vTeams.length, available: Math.max(0, (Number(v.capacity) || 0) - vTeams.length),
      entered: vEntered, pending: vTeams.length - vEntered,
    };
  });

  // Registration timeline (last 14 days / grouped by date)
  const byDay = {};
  for (const t of teams) {
    const day = String(t.createdAt || "").slice(0, 10);
    if (day) byDay[day] = (byDay[day] || 0) + 1;
  }
  const regTrend = Object.entries(byDay).sort((a, b) => a[0].localeCompare(b[0])).slice(-14).map(([date, count]) => ({ date, count }));

  return json(200, {
    role: session.r,
    eventStatus: cfg.eventStatus,
    emailConfigured: !!process.env.RESEND_API_KEY,
    kpis: {
      totalTeams: teams.length,
      totalParticipants,
      underReview: teams.filter(t => t.round1 === "under_review").length,
      approvedTeams: approvedTeams.length,
      confirmedTeams: teams.filter(t => t.payment?.status === "verified").length,
      toVerifyPayments: teams.filter(t => t.round1 === "approved" && t.payment?.status === "submitted").length,
      enteredTeams,
      pendingEntryTeams,
      allocatedTeams: allocatedTeams.length,
      uniqueCheckedIn,
      openTickets: openTickets.length,
      urgentTickets: urgentTickets.length,
      overdueTasks: overdueTasks.length,
      pendingTasks: pendingTasks.length,
      completedTasks: completedTasks.length,
      taskPct: tasks.length ? Math.round((completedTasks.length / tasks.length) * 100) : 0,
      unevaluatedAbstracts,
      pendingEvaluations,
      submittedScorecards,
      totalRoomCap,
      usedRoomSlots,
      freeRoomSlots,
      rsvpConfirmed,
      rsvpPending,
      rsvpDeclined,
      waitlistedCount,
      submittedProjects,
      announcementsCount: anns.filter(a => a.status === "published").length,
      judgesCount: judges.length,
      volunteersCount: vols.length,
      certificatesIssued: certs.length,
      distributionsDone: dists.length,
      categoriesCount: cats.length,
    },
    charts: {
      domains: Object.entries(byDomain).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      venues: venueStats,
      regTrend,
      ticketsByCat: ["wifi", "power", "medical", "venue", "accommodation", "general"].map(cat => ({
        category: cat,
        open: openTickets.filter(t => t.category === cat).length,
        resolved: tickets.filter(t => t.category === cat && t.status === "resolved").length,
      })),
    },
  });
}

/* ---------------- 3. USERS & ROLES (SUPER ADMIN ONLY) ---------------- */
async function listUsers(req) {
  const { err } = needRole(req, ["super_admin"]);
  if (err) return err;
  const users = await store.listDocs("user");
  const envAdmin = {
    id: "env-super-admin", email: process.env.ADMIN_EMAIL || "admin", name: "Primary Super Admin (Env)",
    role: "super_admin", venueIds: [], judgeId: null, active: true, managedByEnv: true, createdAt: null,
  };
  return json(200, { users: [envAdmin, ...users.map(u => { const { passwordHash, ...safe } = u; return safe; })] });
}

async function createUser(req) {
  const { session, err } = needRole(req, ["super_admin"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const email = clean(b.email, 120).toLowerCase();
  const name = clean(b.name, 80);
  const role = clean(b.role, 30);
  const password = String(b.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(400, { error: "Valid email required." });
  if (name.length < 2) return json(400, { error: "Name is required." });
  if (!auth.ROLES.includes(role)) return json(400, { error: "Invalid role." });
  if (password.length < 6) return json(400, { error: "Password must be at least 6 characters." });
  if (email === String(process.env.ADMIN_EMAIL || "").toLowerCase()) return json(409, { error: "That email is reserved for the primary Super Admin." });
  const existing = (await store.listDocs("user")).find(u => u.email === email);
  if (existing) return json(409, { error: "A user with that email already exists." });

  const doc = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    email, name, role,
    passwordHash: auth.hashPassword(password),
    venueIds: Array.isArray(b.venueIds) ? b.venueIds.map(String) : [],
    judgeId: b.judgeId ? String(b.judgeId) : null,
    active: true,
    createdBy: session.e,
  };
  await store.createDoc("user", doc);
  await auditLog(session, "user.create", "user", doc.id, `Created ${role} user ${email}`);
  const { passwordHash, ...safe } = doc;
  return json(201, { user: safe });
}

async function updateUser(req) {
  const { session, err } = needRole(req, ["super_admin"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const doc = b.id && await store.getDoc("user", b.id);
  if (!doc) return json(404, { error: "User not found." });
  if (b.role && auth.ROLES.includes(b.role)) doc.role = b.role;
  if (b.name) doc.name = clean(b.name, 80);
  if (Array.isArray(b.venueIds)) doc.venueIds = b.venueIds.map(String);
  if (b.judgeId !== undefined) doc.judgeId = b.judgeId ? String(b.judgeId) : null;
  if (typeof b.active === "boolean") doc.active = b.active;
  if (b.password && String(b.password).length >= 6) doc.passwordHash = auth.hashPassword(String(b.password));
  await store.updateDoc("user", doc);
  await auditLog(session, "user.update", "user", doc.id, `Updated user ${doc.email} (${doc.role}, active=${doc.active})`);
  const { passwordHash, ...safe } = doc;
  return json(200, { user: safe });
}

async function deleteUser(req) {
  const { session, err } = needRole(req, ["super_admin"]);
  if (err) return err;
  const id = new URL(req.url).searchParams.get("id");
  const doc = id && await store.getDoc("user", id);
  if (!doc) return json(404, { error: "User not found." });
  await store.deleteDoc("user", id);
  await auditLog(session, "user.delete", "user", id, `Deleted user ${doc.email}`);
  return json(200, { ok: true, id });
}

/* ---------------- 4. VENUES & TEAM ALLOCATION ---------------- */
async function listVenues(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let [venues, teams] = await Promise.all([store.listDocs("venue"), store.listTeams()]);
  if (session.r === "venue_volunteer" && session.v?.length) {
    venues = venues.filter(v => session.v.includes(v.id));
  }
  const enriched = venues.map(v => {
    const vTeams = teams.filter(t => t.venueId === v.id).map(t => auth.redactTeamForRole(t, session));
    const entered = vTeams.filter(t => t.venueEntry?.status === "entered").length;
    return {
      ...v,
      allocated: vTeams.length,
      available: Math.max(0, (Number(v.capacity) || 0) - vTeams.length),
      entered,
      pending: vTeams.length - entered,
      teams: vTeams,
    };
  });
  return json(200, { venues: enriched, unallocated: session.r === "venue_volunteer" ? [] : teams.filter(t => !t.venueId).map(t => ({ id: t.id, teamId: t.teamId, ref: t.ref, teamName: t.teamName, teamSize: t.teamSize, domain: t.domain, round1: t.round1 || "under_review", rsvpStatus: t.rsvp?.status || "pending", leaderName: t.members?.[0]?.name || "" })) });
}

async function saveVenue(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const name = clean(b.name, 80);
  const capacity = Number(b.capacity);
  if (name.length < 2) return json(400, { error: "Venue name is required." });
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) return json(400, { error: "Capacity must be a whole number between 1 and 500." });

  if (b.id) {
    const existing = await store.getDoc("venue", b.id);
    if (!existing) return json(404, { error: "Venue not found." });
    const teams = await store.listTeams();
    const currentlyAllocated = teams.filter(t => t.venueId === b.id).length;
    if (capacity < currentlyAllocated) {
      return json(409, { error: `Cannot reduce capacity below currently allocated teams (${currentlyAllocated}).` });
    }
    const updated = await store.updateDoc("venue", { ...existing, name, capacity, building: clean(b.building, 80), floor: clean(b.floor, 40), notes: clean(b.notes, 300) });
    await auditLog(session, "venue.update", "venue", b.id, `Updated venue ${name} (capacity ${capacity})`);
    return json(200, { venue: updated });
  }
  const doc = {
    id: `ven-${crypto.randomUUID().slice(0, 8)}`,
    name, capacity, building: clean(b.building, 80), floor: clean(b.floor, 40), notes: clean(b.notes, 300),
    createdBy: session.e,
  };
  await store.createDoc("venue", doc);
  await auditLog(session, "venue.create", "venue", doc.id, `Created venue ${name} (capacity ${capacity})`);
  return json(201, { venue: doc });
}

async function deleteVenue(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const id = new URL(req.url).searchParams.get("id");
  const teams = await store.listTeams();
  if (teams.some(t => t.venueId === id)) return json(409, { error: "Unallocate all teams from this venue before deleting it." });
  const ok = await store.deleteDoc("venue", id);
  if (!ok) return json(404, { error: "Venue not found." });
  await auditLog(session, "venue.delete", "venue", id, `Deleted venue ${id}`);
  return json(200, { ok: true });
}

async function allocateVenue(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { teamDocId, venueId } = b;
  const team = teamDocId && await store.getTeam(teamDocId);
  if (!team) return json(404, { error: "Team not found." });
  const prevVenue = team.venueId || null;

  if (!venueId) {
    team.venueId = null;
    await store.updateTeam(team);
    await auditLog(session, "venue.unallocate", "team", team.id, `Removed ${team.teamName} from venue ${prevVenue}`);
    return json(200, { ok: true, teamId: team.id, venueId: null });
  }

  // Atomic capacity check: count allocated teams then update inside transaction
  const allTeams = await store.listTeams();
  const allocatedCount = allTeams.filter(t => t.venueId === venueId && t.id !== team.id).length;
  const updated = await store.atomicUpdate(venueId, v => {
    if (allocatedCount >= (Number(v.capacity) || 0)) {
      const e = new Error(`Venue "${v.name}" is at full capacity (${v.capacity}/${v.capacity}). Cannot allocate more teams.`);
      e.status = 409;
      throw e;
    }
    return { ...v, lastAllocatedAt: new Date().toISOString() };
  });
  if (!updated) return json(404, { error: "Venue not found." });

  team.venueId = venueId;
  team.venueAssignedAt = new Date().toISOString();
  team.venueAssignedBy = session.e;
  await store.updateTeam(team);
  await auditLog(session, "venue.allocate", "team", team.id, `Allocated ${team.teamName} (${team.teamId || team.ref}) to venue ${updated.name}`, { before: prevVenue, after: venueId });
  return json(200, { ok: true, teamId: team.id, venueId, venueName: updated.name });
}

async function markVenueEntry(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const team = b.teamDocId && await store.getTeam(b.teamDocId);
  if (!team) return json(404, { error: "Team not found." });
  if (session.r === "venue_volunteer" && session.v?.length && !session.v.includes(team.venueId)) {
    return json(403, { error: "You can only manage entry for your assigned venue." });
  }
  const status = b.status === "not_entered" ? "not_entered" : "entered";
  const prev = team.venueEntry || { status: "not_entered" };
  team.venueEntry = {
    status,
    at: status === "entered" ? (prev.at || new Date().toISOString()) : null,
    by: session.e,
    venueId: team.venueId || null,
  };
  await store.updateTeam(team);
  await auditLog(session, "venue.entry", "team", team.id, `Marked ${team.teamName} as ${status}`, { before: prev.status, after: status });
  return json(200, { ok: true, team: auth.redactTeamForRole(team, session) });
}

/* ---------------- 5. ACCOMMODATION ROOMS (RESTRICTED TO ORGANIZERS) ---------------- */
async function listRooms(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const [rooms, teams] = await Promise.all([store.listDocs("room"), store.listTeams()]);
  const teamMap = new Map(teams.map(t => [t.id, t]));
  const enrichedRooms = rooms.map(r => {
    const allocs = (r.allocations || []).map(a => {
      const t = teamMap.get(a.teamDocId);
      const m = t?.members?.[a.memberIndex];
      return { ...a, teamId: t?.teamId || t?.ref || "", teamName: t?.teamName || "", participantName: a.participantName || m?.name || "" };
    });
    return { ...r, allocations: allocs, occupied: allocs.length, available: Math.max(0, (Number(r.capacity) || 0) - allocs.length) };
  });

  // Build participant-wise accommodation needs list AND flat requests queue (separated for Girls & Boys)
  const needs = [];
  const requests = [];
  for (const t of teams) {
    const acc = t.accommodation || {};
    const rsvpMembers = t.rsvp?.members || [];
    const members = (t.members || []).map((m, idx) => {
      const room = enrichedRooms.find(r => r.allocations.some(a => a.teamDocId === t.id && Number(a.memberIndex) === idx));
      const alloc = room?.allocations.find(a => a.teamDocId === t.id && Number(a.memberIndex) === idx);
      const required = rsvpMembers[idx]?.needsAccommodation ?? acc.members?.[idx]?.required ?? acc.required ?? false;
      const status = alloc ? "confirmed" : (acc.members?.[idx]?.status || (required ? "pending" : "not_required"));
      const rawGender = rsvpMembers[idx]?.gender || acc.members?.[idx]?.gender || m.gender || (room?.category === "girls" ? "girls" : room?.category === "boys" ? "boys" : "unspecified");
      const gender = rawGender === "female" || rawGender === "girls" ? "girls" : rawGender === "male" || rawGender === "boys" ? "boys" : "unspecified";
      const rec = {
        memberIndex: idx,
        name: m.name,
        email: m.email,
        mobile: m.mobile,
        college: m.college,
        gender,
        required: !!required,
        status,
        notes: rsvpMembers[idx]?.notes || acc.members?.[idx]?.notes || "",
        requestedAt: t.rsvp?.at || acc.members?.[idx]?.updatedAt || null,
        roomId: room?.id || null,
        roomNumber: room?.roomNumber || null,
        roomCategory: room?.category || null,
        checkInAt: alloc?.checkInAt || null,
        checkOutAt: alloc?.checkOutAt || null,
      };
      if (rec.required || rec.status === "pending" || rec.status === "confirmed") {
        requests.push({ teamDocId: t.id, teamId: t.teamId || t.ref, teamName: t.teamName, leaderMobile: t.members?.[0]?.mobile || "", ...rec });
      }
      return rec;
    });
    if (t.round1 === "approved" || members.some(m => m.required || m.roomId)) {
      needs.push({
        teamDocId: t.id, teamId: t.teamId || t.ref, teamName: t.teamName, teamSize: t.teamSize,
        leaderMobile: t.members?.[0]?.mobile || "", members,
      });
    }
  }
  const sectionStats = cat => {
    const rList = enrichedRooms.filter(r => r.category === cat);
    const reqList = requests.filter(r => r.gender === cat);
    const cap = rList.reduce((s, r) => s + (Number(r.capacity) || 0), 0);
    const occ = rList.reduce((s, r) => s + r.occupied, 0);
    return {
      roomCount: rList.length, roomCap: cap, roomOcc: occ, availableSlots: Math.max(0, cap - occ),
      requested: reqList.length,
      pending: reqList.filter(r => r.status === "pending").length,
      confirmed: reqList.filter(r => r.status === "confirmed").length,
    };
  };
  const totalReq = requests.length;
  const totalPending = requests.filter(r => r.status === "pending").length;
  const totalConfirmed = requests.filter(r => r.status === "confirmed").length;
  const totalCap = enrichedRooms.reduce((s, r) => s + (Number(r.capacity) || 0), 0);
  const totalOcc = enrichedRooms.reduce((s, r) => s + r.occupied, 0);
  return json(200, {
    rooms: enrichedRooms,
    teams: needs,
    requests,
    summary: {
      totalReq, totalPending, totalConfirmed, totalCap, totalOcc,
      availableSlots: Math.max(0, totalCap - totalOcc),
      girls: sectionStats("girls"),
      boys: sectionStats("boys"),
      unassignedGender: requests.filter(r => r.gender === "unspecified").length,
    },
  });
}

async function saveRoom(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const roomNumber = clean(b.roomNumber, 40);
  const capacity = Number(b.capacity);
  if (!roomNumber) return json(400, { error: "Room number/name is required." });
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) return json(400, { error: "Room capacity must be between 1 and 100." });
  const rawCat = clean(b.category, 30).toLowerCase();
  if (!["girls", "boys"].includes(rawCat)) {
    return json(400, { error: "Accommodation room category must be either 'girls' or 'boys'. No other category is allowed." });
  }
  if (b.id) {
    const existing = await store.getDoc("room", b.id);
    if (!existing) return json(404, { error: "Room not found." });
    const occ = (existing.allocations || []).length;
    if (capacity < occ) return json(409, { error: `Cannot reduce room capacity below current occupants (${occ}).` });
    const updated = await store.updateDoc("room", { ...existing, roomNumber, block: clean(b.block, 60), category: rawCat, capacity, notes: clean(b.notes, 300) });
    await auditLog(session, "room.update", "room", b.id, `Updated room ${roomNumber} (${rawCat}, capacity ${capacity})`);
    return json(200, { room: updated });
  }
  const doc = {
    id: `rm-${crypto.randomUUID().slice(0, 8)}`,
    roomNumber, block: clean(b.block, 60), category: rawCat,
    capacity, notes: clean(b.notes, 300), allocations: [],
    createdBy: session.e,
  };
  await store.createDoc("room", doc);
  await auditLog(session, "room.create", "room", doc.id, `Created room ${roomNumber} (${rawCat}, capacity ${capacity})`);
  return json(201, { room: doc });
}

async function deleteRoom(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const id = new URL(req.url).searchParams.get("id");
  const room = id && await store.getDoc("room", id);
  if (!room) return json(404, { error: "Room not found." });
  if ((room.allocations || []).length > 0) return json(409, { error: "Remove all occupants before deleting this room." });
  await store.deleteDoc("room", id);
  await auditLog(session, "room.delete", "room", id, `Deleted room ${room.roomNumber}`);
  return json(200, { ok: true });
}

async function allocateRoom(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { roomId, teamDocId, memberIndices, action } = b;
  const team = teamDocId && await store.getTeam(teamDocId);
  if (!team) return json(404, { error: "Team not found." });

  const indices = Array.isArray(memberIndices) && memberIndices.length
    ? memberIndices.map(Number).filter(i => i >= 0 && i < (team.members || []).length)
    : (team.members || []).map((_, i) => i);
  if (!indices.length) return json(400, { error: "Select at least one participant." });

  if (action === "unallocate") {
    const rooms = await store.listDocs("room");
    for (const r of rooms) {
      const nextAllocs = (r.allocations || []).filter(a => !(a.teamDocId === teamDocId && indices.includes(Number(a.memberIndex))));
      if (nextAllocs.length !== (r.allocations || []).length) {
        await store.updateDoc("room", { ...r, allocations: nextAllocs });
      }
    }
    team.accommodation ||= {};
    team.accommodation.members ||= {};
    indices.forEach(i => { team.accommodation.members[i] = { ...(team.accommodation.members[i] || {}), required: true, status: "pending", roomId: null, roomNumber: null }; });
    await store.updateTeam(team);
    await auditLog(session, "room.unallocate", "team", team.id, `Unallocated ${indices.length} member(s) of ${team.teamName}`);
    return json(200, { ok: true });
  }

  if (!roomId) return json(400, { error: "Select a room." });

  // Validate Girls/Boys hostel separation before modifying allocations
  const targetRoom = await store.getDoc("room", roomId);
  if (!targetRoom) return json(404, { error: "Room not found." });
  if (!["girls", "boys"].includes(targetRoom.category)) {
    return json(409, { error: "Only 'girls' and 'boys' accommodation rooms are allowed." });
  }
  for (const i of indices) {
    const g = team.rsvp?.members?.[i]?.gender || team.accommodation?.members?.[i]?.gender || "unspecified";
    const normG = g === "female" || g === "girls" ? "girls" : g === "male" || g === "boys" ? "boys" : "unspecified";
    if (normG !== "unspecified" && normG !== targetRoom.category) {
      return json(409, { error: `Cannot allocate ${team.members[i]?.name || "participant"} (${normG}) to ${targetRoom.category} room ${targetRoom.roomNumber}.` });
    }
  }

  // Remove from any previous rooms first to prevent double-booking
  const allRooms = await store.listDocs("room");
  for (const r of allRooms) {
    if (r.id === roomId) continue;
    const filtered = (r.allocations || []).filter(a => !(a.teamDocId === teamDocId && indices.includes(Number(a.memberIndex))));
    if (filtered.length !== (r.allocations || []).length) await store.updateDoc("room", { ...r, allocations: filtered });
  }

  // Atomic room capacity validation
  const savedRoom = await store.atomicUpdate(roomId, r => {
    const existing = (r.allocations || []).filter(a => !(a.teamDocId === teamDocId && indices.includes(Number(a.memberIndex))));
    const needed = existing.length + indices.length;
    if (needed > (Number(r.capacity) || 0)) {
      const e = new Error(`Room ${r.roomNumber} capacity exceeded! Available slots: ${Math.max(0, r.capacity - existing.length)}, requested: ${indices.length}.`);
      e.status = 409;
      throw e;
    }
    const now = new Date().toISOString();
    const newAllocs = indices.map(i => ({
      teamDocId, memberIndex: i, participantName: team.members[i]?.name || "",
      allocatedAt: now, allocatedBy: session.e, checkInAt: null, checkOutAt: null,
    }));
    return { ...r, allocations: [...existing, ...newAllocs] };
  });
  if (!savedRoom) return json(404, { error: "Room not found." });

  team.accommodation ||= {};
  team.accommodation.members ||= {};
  indices.forEach(i => {
    const prevG = team.accommodation.members[i]?.gender || team.rsvp?.members?.[i]?.gender || (savedRoom.category === "girls" || savedRoom.category === "boys" ? savedRoom.category : "unspecified");
    team.accommodation.members[i] = { required: true, status: "confirmed", gender: prevG, roomId: savedRoom.id, roomNumber: savedRoom.roomNumber };
  });
  await store.updateTeam(team);
  await auditLog(session, "room.allocate", "room", savedRoom.id, `Allocated ${indices.length} member(s) of ${team.teamName} to room ${savedRoom.roomNumber}`);
  return json(200, { ok: true, room: savedRoom });
}

async function roomCheckInOut(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { roomId, teamDocId, memberIndex, action } = b;
  const saved = await store.atomicUpdate(roomId, r => {
    const now = new Date().toISOString();
    const allocs = (r.allocations || []).map(a => {
      if (a.teamDocId === teamDocId && Number(a.memberIndex) === Number(memberIndex)) {
        if (action === "checkin") return { ...a, checkInAt: now, checkInBy: session.e };
        if (action === "checkout") return { ...a, checkOutAt: now, checkOutBy: session.e };
      }
      return a;
    });
    return { ...r, allocations: allocs };
  });
  if (!saved) return json(404, { error: "Room not found." });
  await auditLog(session, `room.${action}`, "room", roomId, `${action} for team ${teamDocId} member #${Number(memberIndex) + 1}`);
  return json(200, { ok: true, room: saved });
}

async function updateAccommodationStatus(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const team = b.teamDocId && await store.getTeam(b.teamDocId);
  if (!team) return json(404, { error: "Team not found." });
  const idx = Number(b.memberIndex);
  const existing = team.accommodation?.members?.[idx] || {};
  const status = b.status ? (["pending", "confirmed", "not_required"].includes(b.status) ? b.status : "pending") : (existing.status || "pending");
  const rawG = b.gender ?? existing.gender ?? team.rsvp?.members?.[idx]?.gender;
  let gender;
  if (b.gender !== undefined) {
    const lowerG = String(b.gender || "").toLowerCase();
    if (lowerG === "female" || lowerG === "girls") gender = "girls";
    else if (lowerG === "male" || lowerG === "boys") gender = "boys";
    else return json(400, { error: "Hostel section must be either 'girls' or 'boys'." });
  } else {
    gender = rawG === "female" || rawG === "girls" ? "girls" : rawG === "male" || rawG === "boys" ? "boys" : "unspecified";
  }
  team.accommodation ||= {};
  team.accommodation.members ||= {};
  team.accommodation.members[idx] = {
    ...existing,
    required: status !== "not_required",
    status,
    gender,
    notes: b.notes !== undefined ? clean(b.notes, 200) : (existing.notes || ""),
    updatedAt: new Date().toISOString(),
  };
  if (team.rsvp?.members?.[idx] && b.gender !== undefined) {
    team.rsvp.members[idx].gender = gender;
  }
  await store.updateTeam(team);
  await auditLog(session, "accommodation.status", "team", team.id, `Updated accommodation for ${team.teamName} member #${idx + 1} (${gender}, ${status})`);
  return json(200, { ok: true });
}

/* ---------------- 6. QR CHECK-IN & ATTENDANCE (+ OFFLINE SYNC) ---------------- */
async function recordAttendanceHit({ team, memberIndex, checkpoint, venueId, session, offlineSyncId, at }) {
  const all = await store.listDocs("attendance");
  const dup = all.find(a =>
    (offlineSyncId && a.offlineSyncId === offlineSyncId) ||
    (a.teamDocId === team.id && Number(a.memberIndex) === Number(memberIndex) && a.checkpoint === checkpoint)
  );
  if (dup) {
    const memberHits = all.filter(a => a.teamDocId === team.id && a.checkpoint === checkpoint);
    const presentSet = new Set(memberHits.map(a => Number(a.memberIndex)));
    return {
      duplicate: true,
      existing: dup,
      incompleteTeam: presentSet.size < (team.members?.length || team.teamSize || 0),
      presentCount: presentSet.size,
      totalMembers: team.members?.length || team.teamSize || 0,
    };
  }
  const now = at || new Date().toISOString();
  const doc = {
    id: `att-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    teamDocId: team.id,
    teamId: team.teamId || team.ref,
    teamName: team.teamName,
    memberIndex: Number(memberIndex),
    memberName: team.members?.[memberIndex]?.name || "Member",
    token: passTokenFor(team, memberIndex),
    checkpoint: checkpoint === "venue" ? "venue" : "gate",
    venueId: venueId || team.venueId || null,
    at: now,
    scannedBy: session?.e || "scanner",
    offlineSyncId: offlineSyncId || null,
  };
  await store.createDoc("attendance", doc);

  // Also sync team-level entry status on venue scan
  const updatedTeam = await store.getTeam(team.id);
  if (updatedTeam) {
    updatedTeam.attendance ||= {};
    updatedTeam.attendance[memberIndex] = {
      ...(updatedTeam.attendance[memberIndex] || {}),
      [doc.checkpoint]: now,
    };
    if (doc.checkpoint === "venue" || !updatedTeam.venueEntry?.status || updatedTeam.venueEntry.status !== "entered") {
      if (doc.checkpoint === "venue") {
        updatedTeam.venueEntry = { status: "entered", at: updatedTeam.venueEntry?.at || now, by: doc.scannedBy, venueId: doc.venueId };
      }
    }
    await store.updateTeam(updatedTeam);
  }

  const memberHits = [...all, doc].filter(a => a.teamDocId === team.id && a.checkpoint === doc.checkpoint);
  const presentSet = new Set(memberHits.map(a => Number(a.memberIndex)));
  return {
    duplicate: false,
    record: doc,
    incompleteTeam: presentSet.size < (team.members?.length || team.teamSize || 0),
    presentCount: presentSet.size,
    totalMembers: team.members?.length || team.teamSize || 0,
  };
}

async function scanAttendance(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const checkpoint = b.checkpoint === "venue" ? "venue" : "gate";
  const teams = await store.listTeams();
  const resolved = await resolveParticipantToken(b.token, teams);
  if (!resolved) return json(404, { error: "Invalid or unrecognized QR code." });
  const { team, memberIndex, member } = resolved;
  if (session.r === "venue_volunteer" && session.v?.length && team.venueId && !session.v.includes(team.venueId)) {
    return json(403, { error: `Wrong venue! This team is assigned to another venue.`, teamId: team.teamId || team.ref, teamName: team.teamName });
  }
  const res = await recordAttendanceHit({ team, memberIndex, checkpoint, venueId: b.venueId || team.venueId, session });
  return json(200, {
    ok: true,
    ...res,
    participant: { name: member.name, role: member.role, memberIndex, teamId: team.teamId || team.ref, teamName: team.teamName, venueId: team.venueId || null },
  });
}

async function manualAttendance(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const teams = await store.listTeams();
  const team = teams.find(t => t.id === b.teamDocId || (t.teamId && t.teamId.toUpperCase() === clean(b.teamId).toUpperCase()) || (t.ref && t.ref.toUpperCase() === clean(b.teamId).toUpperCase()));
  if (!team) return json(404, { error: "Team not found." });
  if (session.r === "venue_volunteer" && session.v?.length && team.venueId && !session.v.includes(team.venueId)) {
    return json(403, { error: "This team belongs to another venue." });
  }
  const idx = Number(b.memberIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= (team.members || []).length) return json(400, { error: "Invalid member." });
  const res = await recordAttendanceHit({ team, memberIndex: idx, checkpoint: b.checkpoint || "gate", venueId: b.venueId || team.venueId, session });
  return json(200, {
    ok: true,
    ...res,
    participant: { name: team.members[idx].name, role: team.members[idx].role, memberIndex: idx, teamId: team.teamId || team.ref, teamName: team.teamName },
  });
}

async function syncOfflineAttendance(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const entries = Array.isArray(b.entries) ? b.entries.slice(0, 200) : [];
  const teams = await store.listTeams();
  let synced = 0, duplicates = 0, errors = [];
  for (const e of entries) {
    let resolved = e.token ? await resolveParticipantToken(e.token, teams) : null;
    if (!resolved && e.teamDocId != null && e.memberIndex != null) {
      const t = teams.find(x => x.id === e.teamDocId || x.teamId === e.teamDocId || x.ref === e.teamDocId);
      if (t && t.members?.[e.memberIndex]) resolved = { team: t, memberIndex: Number(e.memberIndex), member: t.members[e.memberIndex] };
    }
    if (!resolved) { errors.push({ offlineSyncId: e.offlineSyncId, error: "Unrecognized token/team" }); continue; }
    if (session.r === "venue_volunteer" && session.v?.length && resolved.team.venueId && !session.v.includes(resolved.team.venueId)) {
      errors.push({ offlineSyncId: e.offlineSyncId, error: "Wrong venue" }); continue;
    }
    const r = await recordAttendanceHit({
      team: resolved.team, memberIndex: resolved.memberIndex, checkpoint: e.checkpoint || "gate",
      venueId: e.venueId || resolved.team.venueId, session, offlineSyncId: e.offlineSyncId || null, at: e.at,
    });
    if (r.duplicate) duplicates++; else synced++;
  }
  await auditLog(session, "attendance.sync", "attendance", "batch", `Synced ${synced} offline scan(s), ${duplicates} duplicate(s), ${errors.length} error(s)`);
  return json(200, { ok: true, synced, duplicates, errors });
}

async function listAttendance(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let [teams, records, venues] = await Promise.all([store.listTeams(), store.listDocs("attendance"), store.listDocs("venue")]);
  if (session.r === "venue_volunteer" && session.v?.length) {
    teams = teams.filter(t => session.v.includes(t.venueId));
    const allowedIds = new Set(teams.map(t => t.id));
    records = records.filter(r => allowedIds.has(r.teamDocId));
  }
  const venueMap = new Map(venues.map(v => [v.id, v.name]));
  const teamStatus = teams.map(t => {
    const members = (t.members || []).map((m, i) => ({
      memberIndex: i, name: m.name, role: m.role,
      ...memberAttendanceState(t, i, records),
    }));
    const gateCount = members.filter(m => m.gateAt).length;
    const venueCount = members.filter(m => m.venueAt).length;
    return {
      id: t.id, teamId: t.teamId || t.ref, teamName: t.teamName, teamSize: members.length,
      venueId: t.venueId || null, venueName: venueMap.get(t.venueId) || "Unassigned",
      gateCount, venueCount,
      incomplete: gateCount > 0 && gateCount < members.length,
      members,
    };
  });
  return json(200, {
    records: records.slice(0, 200),
    teams: teamStatus,
    summary: {
      totalTeams: teamStatus.length,
      completeTeams: teamStatus.filter(t => t.gateCount === t.teamSize && t.teamSize > 0).length,
      incompleteTeams: teamStatus.filter(t => t.incomplete).length,
      totalScans: records.length,
    },
  });
}

/* ---------------- 7. SHORTLISTING & RSVP ---------------- */
async function getShortlist(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const [cfg, teams, extraEvals] = await Promise.all([getConfig(), store.listTeams(), store.listDocs("abstract_eval")]);
  const sb = scoring.buildAbstractScoreboard(teams, extraEvals, cfg.abstractScoring);
  const teamMap = new Map(teams.map(t => [t.id, t]));
  const rows = sb.rows.map(r => {
    const t = teamMap.get(r.id);
    return {
      ...r,
      paymentStatus: t?.payment?.status || "none",
      waitlisted: !!t?.waitlisted,
      rsvpStatus: t?.rsvp?.status || "pending",
      rsvpAt: t?.rsvp?.at || null,
      needsAccommodation: (t?.rsvp?.members || []).filter(m => m?.needsAccommodation).length,
      dietarySummary: (t?.rsvp?.members || []).reduce((acc, m) => { const d = m?.dietary || "unspecified"; acc[d] = (acc[d] || 0) + 1; return acc; }, {}),
    };
  });
  return json(200, { shortlistPublished: !!cfg.shortlistPublished, rsvpDeadline: cfg.rsvpDeadline, rows });
}

async function updateShortlist(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  if (b.action === "publish" || b.action === "unpublish") {
    if (session.r !== "super_admin") return json(403, { error: "Only Super Admin can publish or unpublish the shortlist." });
    const cfg = await getConfig();
    cfg.shortlistPublished = b.action === "publish";
    cfg.shortlistPublishedAt = cfg.shortlistPublished ? new Date().toISOString() : null;
    await store.upsertDoc("config", cfg);
    await auditLog(session, `shortlist.${b.action}`, "config", "event_config", `${cfg.shortlistPublished ? "Published" : "Unpublished"} official shortlist`);
    return json(200, { ok: true, shortlistPublished: cfg.shortlistPublished });
  }
  if (b.action === "deadline") {
    const cfg = await getConfig();
    cfg.rsvpDeadline = clean(b.rsvpDeadline, 40);
    await store.upsertDoc("config", cfg);
    await auditLog(session, "rsvp.deadline", "config", "event_config", `Updated RSVP deadline to ${cfg.rsvpDeadline}`);
    return json(200, { ok: true, rsvpDeadline: cfg.rsvpDeadline });
  }
  const team = b.teamDocId && await store.getTeam(b.teamDocId);
  if (!team) return json(404, { error: "Team not found." });
  if (b.action === "approve") { team.round1 = "approved"; team.waitlisted = false; }
  else if (b.action === "waitlist") { team.round1 = "under_review"; team.waitlisted = true; }
  else if (b.action === "reject") {
    if (team.payment?.status === "verified") return json(409, { error: "Cannot reject a team whose payment is already verified." });
    team.round1 = "rejected"; team.waitlisted = false;
  } else return json(400, { error: "Unknown action." });
  team.reviewedAt = new Date().toISOString();
  team.reviewedBy = session.e;
  await store.updateTeam(team);
  await auditLog(session, `shortlist.${b.action}`, "team", team.id, `Shortlist action "${b.action}" on ${team.teamName}`);
  return json(200, { ok: true, team: stripMeta(team) });
}

/* ---------------- 8. ANNOUNCEMENTS ---------------- */
async function listAnnouncements(req) {
  const { err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  return json(200, { announcements: await store.listDocs("announcement"), emailConfigured: !!process.env.RESEND_API_KEY });
}

async function saveAnnouncement(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const title = clean(b.title, 120);
  const body = cleanMulti(b.body, 2000);
  if (title.length < 3 || body.length < 3) return json(400, { error: "Title and message body are required." });
  const audience = ["all", "venue", "teams"].includes(b.audience) ? b.audience : "all";
  const priority = ["normal", "urgent", "emergency"].includes(b.priority) ? b.priority : "normal";
  const status = ["draft", "scheduled", "published"].includes(b.status) ? b.status : "published";

  let doc = b.id ? await store.getDoc("announcement", b.id) : null;
  if (doc) {
    Object.assign(doc, { title, body, audience, targetVenueId: b.targetVenueId || null, targetTeamIds: Array.isArray(b.targetTeamIds) ? b.targetTeamIds : [], priority, status, scheduleChange: !!b.scheduleChange, publishAt: b.publishAt || null });
    if (status === "published" && !doc.publishedAt) doc.publishedAt = new Date().toISOString();
    await store.updateDoc("announcement", doc);
  } else {
    doc = {
      id: `ann-${crypto.randomUUID().slice(0, 8)}`,
      title, body, audience,
      targetVenueId: b.targetVenueId || null,
      targetTeamIds: Array.isArray(b.targetTeamIds) ? b.targetTeamIds : [],
      priority, status, scheduleChange: !!b.scheduleChange,
      publishAt: b.publishAt || null,
      publishedAt: status === "published" ? new Date().toISOString() : null,
      createdBy: session.e,
      delivery: { portal: status === "published", email: null },
    };
    await store.createDoc("announcement", doc);
  }

  if (status === "published" && b.sendEmail) {
    const teams = await store.listTeams();
    let targets = teams;
    if (audience === "venue" && doc.targetVenueId) targets = teams.filter(t => t.venueId === doc.targetVenueId);
    else if (audience === "teams" && doc.targetTeamIds?.length) targets = teams.filter(t => doc.targetTeamIds.includes(t.id) || doc.targetTeamIds.includes(t.teamId));
    const emails = [...new Set(targets.map(t => t.leaderEmail).filter(Boolean))];
    doc.delivery.email = await dispatchEmailNotification(emails, `[ORIGINATE 2.0] ${title}`, body);
    await store.updateDoc("announcement", doc);
  }

  await auditLog(session, `announcement.${status}`, "announcement", doc.id, `${status} announcement "${title}" (${priority}, ${audience})`);
  return json(200, { announcement: doc });
}

async function deleteAnnouncement(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const id = new URL(req.url).searchParams.get("id");
  const ok = await store.deleteDoc("announcement", id);
  if (!ok) return json(404, { error: "Announcement not found." });
  await auditLog(session, "announcement.delete", "announcement", id, `Deleted announcement ${id}`);
  return json(200, { ok: true });
}

/* ---------------- 9. HELP DESK & INCIDENTS ---------------- */
async function listTickets(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let tickets = await store.listDocs("ticket");
  if (session.r === "venue_volunteer" && session.v?.length) {
    tickets = tickets.filter(t => session.v.includes(t.venueId));
  }
  return json(200, { tickets });
}

async function createTicketInternal(payload, actorLabel) {
  const category = ["wifi", "power", "medical", "venue", "accommodation", "general"].includes(payload.category) ? payload.category : "general";
  const priority = ["low", "medium", "high", "urgent"].includes(payload.priority) ? payload.priority : (category === "medical" ? "urgent" : "medium");
  const description = cleanMulti(payload.description, 1000);
  if (description.length < 5) return { err: json(400, { error: "Describe the issue (at least 5 characters)." }) };
  const n = await store.nextNumber("ticket_counter");
  const now = new Date().toISOString();
  const doc = {
    id: `tkt-${crypto.randomUUID().slice(0, 8)}`,
    ticketId: `TKT-${pad3(n)}`,
    teamDocId: payload.teamDocId || null,
    teamId: clean(payload.teamId, 30) || null,
    teamName: clean(payload.teamName, 80) || "Organizer",
    venueId: payload.venueId || null,
    category,
    priority,
    description,
    status: "open",
    escalated: priority === "urgent" || category === "medical",
    assignee: clean(payload.assignee, 80) || null,
    resolutionNote: "",
    createdBy: actorLabel,
    history: [{ at: now, by: actorLabel, action: "created", note: `Ticket opened (${category}, ${priority})` }],
  };
  await store.createDoc("ticket", doc);
  return { ticket: doc };
}

async function createTicketAdmin(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { ticket, err: terr } = await createTicketInternal(b, session.e);
  if (terr) return terr;
  await auditLog(session, "ticket.create", "ticket", ticket.id, `Opened ${ticket.ticketId} (${ticket.category})`);
  return json(201, { ticket });
}

async function updateTicket(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const doc = b.id && await store.getDoc("ticket", b.id);
  if (!doc) return json(404, { error: "Ticket not found." });
  const now = new Date().toISOString();
  const changes = [];
  if (b.status && ["open", "in_progress", "resolved"].includes(b.status) && b.status !== doc.status) {
    changes.push(`status ${doc.status} → ${b.status}`);
    doc.status = b.status;
    if (b.status === "resolved") doc.resolvedAt = now;
  }
  if (b.priority && ["low", "medium", "high", "urgent"].includes(b.priority) && b.priority !== doc.priority) {
    changes.push(`priority ${doc.priority} → ${b.priority}`);
    doc.priority = b.priority;
  }
  if (b.assignee !== undefined && clean(b.assignee, 80) !== doc.assignee) {
    doc.assignee = clean(b.assignee, 80) || null;
    changes.push(`assigned to ${doc.assignee || "unassigned"}`);
  }
  if (typeof b.escalated === "boolean" && b.escalated !== doc.escalated) {
    doc.escalated = b.escalated;
    changes.push(b.escalated ? "escalated" : "de-escalated");
  }
  if (b.resolutionNote !== undefined) doc.resolutionNote = cleanMulti(b.resolutionNote, 500);
  if (changes.length || b.note) {
    doc.history ||= [];
    doc.history.push({ at: now, by: session.e, action: changes.join(", ") || "note", note: clean(b.note || b.resolutionNote, 300) });
  }
  await store.updateDoc("ticket", doc);
  await auditLog(session, "ticket.update", "ticket", doc.id, `Updated ${doc.ticketId}: ${changes.join(", ") || "note added"}`);
  return json(200, { ticket: doc });
}

/* ---------------- 10. PROJECT SUBMISSIONS ---------------- */
async function listSubmissions(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const [cfg, teams] = await Promise.all([getConfig(), store.listTeams()]);
  const rows = teams.filter(t => t.round1 === "approved" || t.submission).map(t => ({
    id: t.id, teamId: t.teamId || t.ref, teamName: t.teamName, domain: t.domain,
    venueId: t.venueId || null, submission: t.submission || null,
  }));
  return json(200, { submissionDeadline: cfg.submissionDeadline, submissions: rows });
}

async function reopenSubmission(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const team = b.teamDocId && await store.getTeam(b.teamDocId);
  if (!team) return json(404, { error: "Team not found." });
  const reason = clean(b.reason, 300);
  if (reason.length < 3) return json(400, { error: "A reason is required to reopen a submission." });
  team.submission ||= {};
  team.submission.reopenedUntil = b.reopenedUntil || new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  team.submission.reopenedBy = session.e;
  team.submission.reopenReason = reason;
  team.submission.history ||= [];
  team.submission.history.push({ at: new Date().toISOString(), by: session.e, action: "reopened", reason, until: team.submission.reopenedUntil });
  await store.updateTeam(team);
  await auditLog(session, "submission.reopen", "team", team.id, `Reopened submission for ${team.teamName} until ${team.submission.reopenedUntil}`, { reason });
  return json(200, { ok: true, submission: team.submission });
}

/* ---------------- 11. JUDGES & MENTORS + MOBILE SCORING ---------------- */
async function listJudges(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const [judges, teams, scores] = await Promise.all([store.listDocs("judge"), store.listTeams(), store.listDocs("score")]);
  const teamMap = new Map(teams.map(t => [t.id, t]));
  const enriched = judges.map(j => {
    const jScores = scores.filter(s => s.judgeId === j.id && s.status === "submitted");
    return {
      ...j,
      assignedTeams: (j.assignedTeamIds || []).map(id => {
        const t = teamMap.get(id);
        return t ? { id: t.id, teamId: t.teamId || t.ref, teamName: t.teamName, venueId: t.venueId } : null;
      }).filter(Boolean),
      submittedCount: jScores.length,
    };
  });
  return json(200, { judges: enriched, teams: teams.filter(t => t.round1 === "approved").map(t => ({ id: t.id, teamId: t.teamId || t.ref, teamName: t.teamName, domain: t.domain, venueId: t.venueId || null })) });
}

async function saveJudge(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const name = clean(b.name, 80);
  const email = clean(b.email, 120).toLowerCase();
  const kind = b.kind === "mentor" ? "mentor" : "judge";
  if (name.length < 2) return json(400, { error: "Name is required." });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(400, { error: "Valid email required." });

  if (b.id) {
    const doc = await store.getDoc("judge", b.id);
    if (!doc) return json(404, { error: "Not found." });
    Object.assign(doc, {
      name, email, kind,
      expertise: clean(b.expertise, 140),
      venueIds: Array.isArray(b.venueIds) ? b.venueIds : doc.venueIds,
      assignedTeamIds: Array.isArray(b.assignedTeamIds) ? b.assignedTeamIds : doc.assignedTeamIds,
      conflicts: Array.isArray(b.conflicts) ? b.conflicts : doc.conflicts,
    });
    await store.updateDoc("judge", doc);
    await auditLog(session, "judge.update", "judge", doc.id, `Updated ${kind} ${name}`);
    return json(200, { judge: doc });
  }
  const doc = {
    id: `jdg-${crypto.randomUUID().slice(0, 8)}`,
    name, email, kind,
    expertise: clean(b.expertise, 140),
    venueIds: Array.isArray(b.venueIds) ? b.venueIds : [],
    assignedTeamIds: Array.isArray(b.assignedTeamIds) ? b.assignedTeamIds : [],
    conflicts: Array.isArray(b.conflicts) ? b.conflicts : [],
    createdBy: session.e,
  };
  await store.createDoc("judge", doc);
  await auditLog(session, "judge.create", "judge", doc.id, `Added ${kind} ${name}`);
  return json(201, { judge: doc });
}

async function deleteJudge(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const id = new URL(req.url).searchParams.get("id");
  const ok = await store.deleteDoc("judge", id);
  if (!ok) return json(404, { error: "Judge/mentor not found." });
  await auditLog(session, "judge.delete", "judge", id, `Deleted judge/mentor ${id}`);
  return json(200, { ok: true });
}

async function autoBalanceJudges(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { b = {}; }
  const perTeam = Math.max(1, Math.min(5, Number(b.judgesPerTeam) || 2));
  const [judges, teams] = await Promise.all([store.listDocs("judge"), store.listTeams()]);
  const activeJudges = judges.filter(j => j.kind === "judge");
  if (!activeJudges.length) return json(400, { error: "Add at least one judge before auto-balancing." });
  const approved = teams.filter(t => t.round1 === "approved");
  const loads = new Map(activeJudges.map(j => [j.id, []]));

  for (const t of approved) {
    const eligible = activeJudges
      .filter(j => !(j.conflicts || []).includes(t.id))
      .filter(j => !j.venueIds?.length || !t.venueId || j.venueIds.includes(t.venueId))
      .sort((a, b) => loads.get(a.id).length - loads.get(b.id).length);
    const chosen = eligible.slice(0, perTeam);
    for (const j of chosen) loads.get(j.id).push(t.id);
  }
  for (const j of activeJudges) {
    await store.updateDoc("judge", { ...j, assignedTeamIds: loads.get(j.id) });
  }
  await auditLog(session, "judge.autobalance", "judge", "all", `Balanced ${approved.length} team(s) across ${activeJudges.length} judge(s) (${perTeam}/team)`);
  return json(200, { ok: true, assignedTeams: approved.length, judges: activeJudges.length });
}

// Judge portal: only assigned teams, own drafts, conflict toggle, reason-gated edits
async function judgeAssigned(req) {
  const { session, err } = needRole(req, ["evaluator", "super_admin", "organizer"]);
  if (err) return err;
  const [cfg, judges, teams, scores] = await Promise.all([getConfig(), store.listDocs("judge"), store.listTeams(), store.listDocs("score")]);
  const judgeIdParam = new URL(req.url).searchParams.get("judgeId");
  let judge = null;
  if (session.r === "evaluator") {
    judge = judges.find(j => (session.j && j.id === session.j) || (j.email && j.email === session.e));
  } else if (judgeIdParam) {
    judge = judges.find(j => j.id === judgeIdParam);
  }
  const myTeams = judge
    ? teams.filter(t => (judge.assignedTeamIds || []).includes(t.id))
    : (["super_admin", "organizer"].includes(session.r) ? teams.filter(t => t.round1 === "approved") : []);

  const myJudgeKey = judge?.id || session.id || session.e;
  const items = myTeams.map(t => {
    const sc = scores.find(s => s.teamDocId === t.id && (s.judgeId === myJudgeKey || s.judgeEmail === session.e));
    const hasConflict = !!(judge?.conflicts || []).includes(t.id);
    return {
      team: auth.redactTeamForRole(t, { ...session, r: "evaluator" }),
      conflict: hasConflict,
      scorecard: sc ? {
        id: sc.id, scores: sc.scores, total: sc.total, comments: sc.comments || "",
        status: sc.status, submittedAt: sc.submittedAt || null, updatedAt: sc.updatedAt || null,
        history: sc.history || [],
      } : null,
    };
  });
  return json(200, {
    judge: judge ? { id: judge.id, name: judge.name, kind: judge.kind, conflicts: judge.conflicts || [] } : { id: myJudgeKey, name: session.n || session.e, kind: "judge", conflicts: [] },
    criteria: cfg.hackathonScoring.criteria,
    frozen: !!cfg.hackathonScoring.frozen,
    items,
  });
}

async function judgeDeclareConflict(req) {
  const { session, err } = needRole(req, ["evaluator", "super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const judges = await store.listDocs("judge");
  const judge = judges.find(j => (session.j && j.id === session.j) || (b.judgeId && ["super_admin", "organizer"].includes(session.r) && j.id === b.judgeId) || j.email === session.e);
  if (!judge) return json(404, { error: "Judge profile not found. Ask an organizer to link your account." });
  const teamDocId = clean(b.teamDocId, 60);
  if (!teamDocId) return json(400, { error: "Team ID required." });
  const conflicts = new Set(judge.conflicts || []);
  if (b.conflict) conflicts.add(teamDocId); else conflicts.delete(teamDocId);
  judge.conflicts = [...conflicts];
  await store.updateDoc("judge", judge);
  await auditLog(session, "judge.conflict", "judge", judge.id, `${b.conflict ? "Declared" : "Cleared"} conflict of interest on team ${teamDocId}`);
  return json(200, { ok: true, conflicts: judge.conflicts });
}

async function judgeSubmitScore(req) {
  const { session, err } = needRole(req, ["evaluator", "super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const cfg = await getConfig();
  if (cfg.hackathonScoring?.frozen && session.r !== "super_admin") {
    return json(409, { error: "Rankings are frozen. Scores cannot be modified right now." });
  }
  const team = b.teamDocId && await store.getTeam(b.teamDocId);
  if (!team) return json(404, { error: "Team not found." });

  const judges = await store.listDocs("judge");
  const judge = judges.find(j => (session.j && j.id === session.j) || j.email === session.e) || null;
  if (judge && (judge.conflicts || []).includes(team.id)) {
    return json(403, { error: "Blocked: you declared a conflict of interest for this team." });
  }
  const judgeKey = judge?.id || session.id || session.e;
  const judgeName = judge?.name || session.n || session.e;
  const criteria = cfg.hackathonScoring.criteria;
  const scoresMap = {};
  for (const c of criteria) {
    const val = Number(b.scores?.[c.key]);
    if (!Number.isFinite(val) || val < 0 || val > Number(c.max)) {
      return json(400, { error: `"${c.name}" must be between 0 and ${c.max}.` });
    }
    scoresMap[c.key] = Math.round(val * 10) / 10;
  }
  const total = scoring.computeWeighted(scoresMap, criteria).rawSum;
  const status = b.status === "draft" ? "draft" : "submitted";
  const allScores = await store.listDocs("score");
  const existing = allScores.find(s => s.teamDocId === team.id && (s.judgeId === judgeKey || s.judgeEmail === session.e));
  const now = new Date().toISOString();

  if (existing) {
    if (existing.judgeId !== judgeKey && existing.judgeEmail !== session.e && session.r !== "super_admin") {
      return json(403, { error: "You cannot modify another judge's scorecard." });
    }
    const reason = clean(b.reason, 300);
    if (existing.status === "submitted" && !reason) {
      return json(400, { error: "A reason is required to modify an already-submitted score." });
    }
    const prevSnapshot = { scores: existing.scores, total: existing.total, comments: existing.comments, status: existing.status, at: existing.updatedAt || existing.submittedAt };
    existing.history ||= [];
    if (existing.status === "submitted") existing.history.push({ ...prevSnapshot, editedBy: session.e, editedAt: now, reason });
    existing.scores = scoresMap;
    existing.total = total;
    existing.comments = cleanMulti(b.comments, 1000);
    existing.status = status;
    if (status === "submitted" && !existing.submittedAt) existing.submittedAt = now;
    await store.updateDoc("score", existing);
    await auditLog(session, existing.history.length ? "score.modify" : "score.submit", "score", existing.id, `${judgeName} ${status} score (${total}) for ${team.teamName}`, { reason, before: prevSnapshot.scores, after: scoresMap });
    return json(200, { scorecard: existing });
  }

  const doc = {
    id: `scr-${crypto.randomUUID().slice(0, 8)}`,
    teamDocId: team.id,
    teamId: team.teamId || team.ref,
    teamName: team.teamName,
    judgeId: judgeKey,
    judgeEmail: session.e,
    judgeName,
    scores: scoresMap,
    total,
    comments: cleanMulti(b.comments, 1000),
    status,
    submittedAt: status === "submitted" ? now : null,
    history: [],
  };
  await store.createDoc("score", doc);
  await auditLog(session, `score.${status}`, "score", doc.id, `${judgeName} ${status} score (${total}) for ${team.teamName}`);
  return json(201, { scorecard: doc });
}

/* ---------------- 12. SCOREBOARDS (ABSTRACT & HACKATHON) ---------------- */
async function getAbstractScoreboard(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const [cfg, teams, extraEvals] = await Promise.all([getConfig(), store.listTeams(), store.listDocs("abstract_eval")]);
  return json(200, scoring.buildAbstractScoreboard(teams, extraEvals, cfg.abstractScoring));
}

async function saveAbstractEvaluatorScore(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "evaluator"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const cfg = await getConfig();
  const team = b.teamDocId && await store.getTeam(b.teamDocId);
  if (!team) return json(404, { error: "Team not found." });
  const criteria = cfg.abstractScoring.criteria;
  const scoresMap = {};
  for (const c of criteria) {
    const val = Number(b.scores?.[c.key]);
    if (!Number.isFinite(val) || val < 0 || val > Number(c.max)) return json(400, { error: `"${c.name}" must be between 0 and ${c.max}.` });
    scoresMap[c.key] = Math.round(val * 10) / 10;
  }
  const evEmail = clean(b.evaluatorEmail || session.e, 120).toLowerCase();
  const existing = (await store.listDocs("abstract_eval")).find(e => e.teamDocId === team.id && e.evaluatorEmail === evEmail);
  const total = scoring.computeWeighted(scoresMap, criteria).rawSum;
  if (existing) {
    const reason = clean(b.reason, 300);
    if (!reason) return json(400, { error: "Provide a reason for modifying an abstract score." });
    existing.history ||= [];
    existing.history.push({ at: new Date().toISOString(), by: session.e, before: existing.scores, after: scoresMap, reason });
    existing.scores = scoresMap;
    existing.total = total;
    await store.updateDoc("abstract_eval", existing);
    await auditLog(session, "abstract_score.modify", "abstract_eval", existing.id, `Updated abstract score for ${team.teamName}`, { reason });
    return json(200, { evaluation: existing });
  }
  const doc = {
    id: `aev-${crypto.randomUUID().slice(0, 8)}`,
    teamDocId: team.id,
    evaluatorId: session.id || evEmail,
    evaluatorEmail: evEmail,
    evaluatorName: clean(b.evaluatorName || session.n || evEmail, 80),
    scores: scoresMap,
    total,
    status: "submitted",
    submittedAt: new Date().toISOString(),
    history: [],
  };
  await store.createDoc("abstract_eval", doc);
  await auditLog(session, "abstract_score.add", "abstract_eval", doc.id, `Added abstract score (${total}) for ${team.teamName}`);
  return json(201, { evaluation: doc });
}

async function getHackathonScoreboard(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const [cfg, teams, scores, judges] = await Promise.all([getConfig(), store.listTeams(), store.listDocs("score"), store.listDocs("judge")]);
  return json(200, scoring.buildHackathonScoreboard(teams, scores, judges, cfg.hackathonScoring));
}

async function freezeOrPublishBoard(req) {
  const { session, err } = needRole(req, ["super_admin"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const cfg = await getConfig();
  const key = b.board === "abstract" ? "abstractScoring" : "hackathonScoring";
  const now = new Date().toISOString();
  if (b.action === "freeze") { cfg[key].frozen = true; cfg[key].frozenAt = now; }
  else if (b.action === "unfreeze") { cfg[key].frozen = false; cfg[key].published = false; }
  else if (b.action === "publish") {
    if (!cfg[key].frozen) return json(409, { error: "Freeze the rankings before approving and publishing them." });
    cfg[key].published = true; cfg[key].publishedAt = now; cfg[key].approvedBy = session.e;
  } else if (b.action === "unpublish") { cfg[key].published = false; }
  else return json(400, { error: "Unknown action." });
  await store.upsertDoc("config", cfg);
  await auditLog(session, `scoreboard.${b.action}`, "config", key, `${b.action} ${b.board || "hackathon"} scoreboard`);
  return json(200, { ok: true, config: cfg[key] });
}

/* ---------------- 13. ORGANIZER CHECKLIST ---------------- */
async function listTasks(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const tasks = await store.listDocs("task");
  const today = new Date().toISOString().slice(0, 10);
  const enriched = tasks.map(t => ({ ...t, overdue: t.status !== "completed" && !!t.dueDate && t.dueDate.slice(0, 10) < today }));
  const completed = enriched.filter(t => t.status === "completed").length;
  return json(200, { tasks: enriched, summary: { total: enriched.length, completed, pending: enriched.length - completed, overdue: enriched.filter(t => t.overdue).length, pct: enriched.length ? Math.round((completed / enriched.length) * 100) : 0 } });
}

async function saveTask(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const title = clean(b.title, 120);
  if (title.length < 2) return json(400, { error: "Task title is required." });
  const status = ["pending", "in_progress", "completed"].includes(b.status) ? b.status : "pending";
  const priority = ["low", "medium", "high", "urgent"].includes(b.priority) ? b.priority : "medium";
  const now = new Date().toISOString();
  if (b.id) {
    const doc = await store.getDoc("task", b.id);
    if (!doc) return json(404, { error: "Task not found." });
    const prev = doc.status;
    Object.assign(doc, { title, description: cleanMulti(b.description, 800), assignee: clean(b.assignee, 80), dueDate: clean(b.dueDate, 30), priority, status });
    doc.history ||= [];
    doc.history.push({ at: now, by: session.e, action: prev !== status ? `status ${prev} → ${status}` : "updated" });
    await store.updateDoc("task", doc);
    await auditLog(session, "task.update", "task", doc.id, `Updated task "${title}" (${status})`);
    return json(200, { task: doc });
  }
  const doc = {
    id: `tsk-${crypto.randomUUID().slice(0, 8)}`,
    title, description: cleanMulti(b.description, 800), assignee: clean(b.assignee, 80),
    dueDate: clean(b.dueDate, 30), priority, status,
    createdBy: session.e,
    history: [{ at: now, by: session.e, action: "created" }],
  };
  await store.createDoc("task", doc);
  await auditLog(session, "task.create", "task", doc.id, `Created task "${title}"`);
  return json(201, { task: doc });
}

async function deleteTask(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const id = new URL(req.url).searchParams.get("id");
  const ok = await store.deleteDoc("task", id);
  if (!ok) return json(404, { error: "Task not found." });
  await auditLog(session, "task.delete", "task", id, `Deleted task ${id}`);
  return json(200, { ok: true });
}

/* ---------------- 14. FOOD & KIT DISTRIBUTION ---------------- */
async function listDistribution(req) {
  const { err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  const [cats, records, teams] = await Promise.all([ensureDefaultCategories(), store.listDocs("dist_record"), store.listTeams()]);
  const enriched = cats.map(c => {
    const used = records.filter(r => r.categoryId === c.id).length;
    return { ...c, distributed: used, remaining: Math.max(0, (Number(c.totalStock) || 0) - used) };
  });
  const dietary = {};
  for (const t of teams) {
    if (t.round1 !== "approved") continue;
    for (let i = 0; i < (t.members || []).length; i++) {
      const d = t.rsvp?.members?.[i]?.dietary || "unspecified";
      dietary[d] = (dietary[d] || 0) + 1;
    }
  }
  return json(200, { categories: enriched, records: records.slice(0, 150), dietary });
}

async function saveDistCategory(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const name = clean(b.name, 80);
  const totalStock = Number(b.totalStock);
  if (!name) return json(400, { error: "Category name is required." });
  if (!Number.isInteger(totalStock) || totalStock < 0 || totalStock > 10000) return json(400, { error: "Stock must be a valid non-negative integer." });
  if (b.id) {
    const doc = await store.getDoc("dist_category", b.id);
    if (!doc) return json(404, { error: "Category not found." });
    Object.assign(doc, { name, kind: b.kind === "kit" ? "kit" : "meal", totalStock, schedule: clean(b.schedule, 80), active: b.active !== false });
    await store.updateDoc("dist_category", doc);
    return json(200, { category: doc });
  }
  const doc = { id: `cat-${crypto.randomUUID().slice(0, 8)}`, name, kind: b.kind === "kit" ? "kit" : "meal", totalStock, schedule: clean(b.schedule, 80), active: true };
  await store.createDoc("dist_category", doc);
  await auditLog(session, "dist.category", "dist_category", doc.id, `Added distribution category "${name}" (stock ${totalStock})`);
  return json(201, { category: doc });
}

async function scanDistribution(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const cats = await ensureDefaultCategories();
  const cat = b.categoryId && cats.find(c => c.id === b.categoryId);
  if (!cat) return json(404, { error: "Distribution category not found." });
  const teams = await store.listTeams();
  let resolved = b.token ? await resolveParticipantToken(b.token, teams) : null;
  if (!resolved && b.teamDocId && b.memberIndex != null) {
    const t = teams.find(x => x.id === b.teamDocId || x.teamId === b.teamDocId);
    if (t && t.members?.[b.memberIndex]) resolved = { team: t, memberIndex: Number(b.memberIndex), member: t.members[b.memberIndex], token: passTokenFor(t, b.memberIndex) };
  }
  if (!resolved) return json(404, { error: "Participant QR code not recognized." });
  const all = await store.listDocs("dist_record");
  const dup = all.find(r => r.categoryId === cat.id && r.teamDocId === resolved.team.id && Number(r.memberIndex) === resolved.memberIndex);
  if (dup) {
    return json(200, {
      ok: true, duplicate: true,
      message: `Already collected ${cat.name} at ${new Date(dup.at).toLocaleTimeString("en-IN")}.`,
      participant: { name: resolved.member.name, teamId: resolved.team.teamId || resolved.team.ref, teamName: resolved.team.teamName },
    });
  }
  const used = all.filter(r => r.categoryId === cat.id).length;
  if (used >= (Number(cat.totalStock) || 0)) {
    return json(409, { error: `Out of stock for ${cat.name} (${used}/${cat.totalStock}).` });
  }
  const rec = {
    id: `dst-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    categoryId: cat.id,
    categoryName: cat.name,
    teamDocId: resolved.team.id,
    teamId: resolved.team.teamId || resolved.team.ref,
    teamName: resolved.team.teamName,
    memberIndex: resolved.memberIndex,
    memberName: resolved.member.name,
    dietary: resolved.team.rsvp?.members?.[resolved.memberIndex]?.dietary || "unspecified",
    at: new Date().toISOString(),
    by: session.e,
  };
  await store.createDoc("dist_record", rec);
  return json(200, {
    ok: true, duplicate: false, record: rec, remaining: Math.max(0, Number(cat.totalStock) - used - 1),
    participant: { name: rec.memberName, teamId: rec.teamId, teamName: rec.teamName, dietary: rec.dietary },
  });
}

/* ---------------- 15. VOLUNTEERS ---------------- */
async function listVolunteers(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  return json(200, { volunteers: await store.listDocs("volunteer") });
}

async function saveVolunteer(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const name = clean(b.name, 80);
  if (name.length < 2) return json(400, { error: "Volunteer name required." });
  const data = {
    name, email: clean(b.email, 120).toLowerCase(), phone: clean(b.phone, 20),
    venueId: b.venueId || null, shift: clean(b.shift, 80), responsibilities: clean(b.responsibilities, 300),
    attendanceStatus: ["scheduled", "checked_in", "absent", "completed"].includes(b.attendanceStatus) ? b.attendanceStatus : "scheduled",
    checkInAt: b.attendanceStatus === "checked_in" ? (b.checkInAt || new Date().toISOString()) : (b.checkInAt || null),
  };
  if (b.id) {
    const existing = await store.getDoc("volunteer", b.id);
    if (!existing) return json(404, { error: "Volunteer not found." });
    const updated = await store.updateDoc("volunteer", { ...existing, ...data });
    await auditLog(session, "volunteer.update", "volunteer", b.id, `Updated volunteer ${name}`);
    return json(200, { volunteer: updated });
  }
  const doc = { id: `vol-${crypto.randomUUID().slice(0, 8)}`, ...data, createdBy: session.e };
  await store.createDoc("volunteer", doc);
  await auditLog(session, "volunteer.create", "volunteer", doc.id, `Added volunteer ${name}`);
  return json(201, { volunteer: doc });
}

async function deleteVolunteer(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const id = new URL(req.url).searchParams.get("id");
  const ok = await store.deleteDoc("volunteer", id);
  if (!ok) return json(404, { error: "Volunteer not found." });
  return json(200, { ok: true });
}

/* ---------------- 16. CERTIFICATES & PUBLIC VERIFICATION ---------------- */
async function listCertificates(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const [certs, cfg] = await Promise.all([store.listDocs("certificate"), getConfig()]);
  return json(200, { certificates: certs, minCheckins: cfg.certificateMinCheckins || 1 });
}

async function generateCertificates(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const type = ["participant", "winner", "volunteer", "organizer", "judge", "mentor"].includes(b.certType) ? b.certType : "participant";
  const [cfg, existing, teams, attendance, vols, judges] = await Promise.all([
    getConfig(), store.listDocs("certificate"), store.listTeams(), store.listDocs("attendance"), store.listDocs("volunteer"), store.listDocs("judge"),
  ]);
  const minChecks = Number(cfg.certificateMinCheckins) || 1;
  const created = [], skipped = [];

  const issue = async item => {
    const dup = existing.find(c => c.certType === item.certType && c.dedupeKey === item.dedupeKey);
    if (dup) { skipped.push({ name: item.recipientName, reason: "already_issued" }); return; }
    const verificationId = `ORIG2-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const doc = {
      id: `crt-${crypto.randomUUID().slice(0, 8)}`,
      verificationId,
      issuedAt: new Date().toISOString(),
      issuedBy: session.e,
      ...item,
    };
    await store.createDoc("certificate", doc);
    existing.push(doc);
    created.push(doc);
  };

  if (b.mode === "bulk_participants") {
    for (const t of teams) {
      if (t.round1 !== "approved") continue;
      for (let i = 0; i < (t.members || []).length; i++) {
        const m = t.members[i];
        const hits = attendance.filter(a => a.teamDocId === t.id && Number(a.memberIndex) === i).length;
        if (hits < minChecks) { skipped.push({ name: m.name, reason: "attendance_not_verified" }); continue; }
        await issue({
          certType: "participant",
          dedupeKey: `team:${t.id}:m:${i}`,
          recipientName: m.name, email: m.email, college: m.college,
          teamDocId: t.id, teamId: t.teamId || t.ref, teamName: t.teamName, memberIndex: i, domain: t.domain,
        });
      }
    }
  } else if (b.mode === "bulk_volunteers") {
    for (const v of vols) {
      await issue({
        certType: "volunteer", dedupeKey: `vol:${v.id}`,
        recipientName: v.name, email: v.email, roleLabel: "Event Volunteer",
      });
    }
  } else if (b.mode === "bulk_judges") {
    for (const j of judges) {
      await issue({
        certType: j.kind === "mentor" ? "mentor" : "judge", dedupeKey: `judge:${j.id}`,
        recipientName: j.name, email: j.email, roleLabel: j.kind === "mentor" ? "Hackathon Mentor" : "Jury Member",
      });
    }
  } else {
    const recipientName = clean(b.recipientName, 80);
    if (recipientName.length < 2) return json(400, { error: "Recipient name is required." });
    if (type === "participant" && b.teamDocId && b.memberIndex != null && !b.overrideAttendance) {
      const hits = attendance.filter(a => a.teamDocId === b.teamDocId && Number(a.memberIndex) === Number(b.memberIndex)).length;
      if (hits < minChecks) return json(409, { error: "Attendance not verified for this participant. Verify check-in first (or Super Admin override)." });
    }
    const dedupeKey = b.teamDocId && b.memberIndex != null ? `team:${b.teamDocId}:m:${b.memberIndex}` : `${type}:${recipientName.toLowerCase()}:${clean(b.email).toLowerCase()}`;
    await issue({
      certType: type, dedupeKey, recipientName, email: clean(b.email, 120).toLowerCase(),
      college: clean(b.college, 140), teamDocId: b.teamDocId || null, teamId: clean(b.teamId, 30) || null,
      teamName: clean(b.teamName, 80) || null, memberIndex: b.memberIndex ?? null, domain: clean(b.domain, 80) || null, roleLabel: clean(b.roleLabel, 80) || null,
    });
  }
  await auditLog(session, "certificate.generate", "certificate", "batch", `Issued ${created.length} ${type} certificate(s), skipped ${skipped.length}`);
  return json(200, { ok: true, created, skipped });
}

async function downloadCertificatePdf(req) {
  const id = new URL(req.url).searchParams.get("id");
  const vid = new URL(req.url).searchParams.get("verificationId");
  const certs = await store.listDocs("certificate");
  const cert = certs.find(c => (id && c.id === id) || (vid && c.verificationId.toUpperCase() === vid.toUpperCase()));
  if (!cert) return json(404, { error: "Certificate not found." });
  const origin = `${new URL(req.url).protocol}//${new URL(req.url).host}`;
  const pdfBuf = await generateCertificatePdf(cert, origin);
  return {
    status: 200,
    body: pdfBuf,
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "no-store",
      "Content-Disposition": `inline; filename="ORIGINATE2-${cert.verificationId}.pdf"`,
    },
  };
}

async function verifyCertificatePublic(req) {
  const vid = clean(new URL(req.url).searchParams.get("id"), 40).toUpperCase();
  if (!vid) return json(400, { error: "Enter a certificate verification ID." });
  const cert = (await store.listDocs("certificate")).find(c => c.verificationId.toUpperCase() === vid);
  if (!cert) return json(404, { valid: false, error: "No certificate found with that verification ID." });
  return json(200, {
    valid: true,
    certificate: {
      verificationId: cert.verificationId,
      certType: cert.certType,
      recipientName: cert.recipientName,
      teamName: cert.teamName || null,
      teamId: cert.teamId || null,
      college: cert.college || null,
      domain: cert.domain || null,
      roleLabel: cert.roleLabel || null,
      issuedAt: cert.issuedAt,
    },
  });
}

/* ---------------- 17. CONFIG, TIMELINE, AUDIT LOGS & BACKUP ---------------- */
async function getConfigRoute(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  return json(200, { config: await getConfig() });
}

async function updateConfigRoute(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const cfg = await getConfig();
  if (Array.isArray(b.timeline)) {
    cfg.timeline = b.timeline.slice(0, 40).map((item, i) => ({
      id: item.id || `tl-${i + 1}`,
      day: item.day === 2 ? 2 : 1,
      s: clean(item.s, 10), e: clean(item.e, 10),
      type: ["m", "cp", "b"].includes(item.type) ? item.type : "m",
      title: clean(item.title, 100), note: clean(item.note, 240),
    }));
  }
  if (b.eventStatus && ["registration_open", "shortlisting", "live", "judging", "completed"].includes(b.eventStatus)) cfg.eventStatus = b.eventStatus;
  if (typeof b.registrationOpen === "boolean") cfg.registrationOpen = b.registrationOpen;
  if (b.rsvpDeadline) cfg.rsvpDeadline = clean(b.rsvpDeadline, 40);
  if (b.submissionDeadline) cfg.submissionDeadline = clean(b.submissionDeadline, 40);
  if (session.r === "super_admin") {
    if (b.dataRetentionDate) cfg.dataRetentionDate = clean(b.dataRetentionDate, 20);
    if (b.certificateMinCheckins != null) cfg.certificateMinCheckins = Math.max(0, Math.min(5, Number(b.certificateMinCheckins) || 1));
    if (b.abstractScoring) cfg.abstractScoring = { ...cfg.abstractScoring, ...b.abstractScoring };
    if (b.hackathonScoring) cfg.hackathonScoring = { ...cfg.hackathonScoring, ...b.hackathonScoring };
  }
  await store.upsertDoc("config", cfg);
  await auditLog(session, "config.update", "config", "event_config", "Updated event configuration / rubric / timeline");
  return json(200, { config: cfg });
}

async function listAudit(req) {
  const { err } = needRole(req, ["super_admin", "organizer"]);
  if (err) return err;
  const logs = await store.listDocs("audit");
  return json(200, { logs: logs.slice(0, 300) });
}

async function downloadBackup(req) {
  const { session, err } = needRole(req, ["super_admin"]);
  if (err) return err;
  const snap = await store.exportSnapshot();
  await auditLog(session, "backup.export", "system", "snapshot", "Exported full database snapshot");
  return {
    status: 200,
    body: JSON.stringify(snap, null, 2),
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="originate2-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  };
}

/* ---------------- 18. REPORTS & EXCEL/CSV EXPORTS ---------------- */
async function exportReport(req) {
  const { session, err } = needRole(req, ["super_admin", "organizer", "venue_volunteer"]);
  if (err) return err;
  const u = new URL(req.url);
  const type = clean(u.searchParams.get("type"), 40) || "registrations";
  const format = u.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  const venueFilter = u.searchParams.get("venueId") || "";

  // Restrict volunteers to venue/attendance reports ONLY for their assigned venue
  if (session.r === "venue_volunteer" && !["venues", "attendance"].includes(type)) {
    return json(403, { error: "Volunteers can only export venue or attendance lists." });
  }
  const redactPii = session.r === "venue_volunteer";

  const [teams, venues, rooms, tasks, tickets, attendance, judges, scores, extraEvals, cats, dists, vols, certs, cfg] = await Promise.all([
    store.listTeams(), store.listDocs("venue"), store.listDocs("room"), store.listDocs("task"),
    store.listDocs("ticket"), store.listDocs("attendance"), store.listDocs("judge"),
    store.listDocs("score"), store.listDocs("abstract_eval"), ensureDefaultCategories(),
    store.listDocs("dist_record"), store.listDocs("volunteer"), store.listDocs("certificate"), getConfig(),
  ]);
  const venueMap = new Map(venues.map(v => [v.id, v.name]));
  let columns = [], rows = [];

  if (type === "registrations") {
    columns = [
      { header: "Team ID", key: "teamId" }, { header: "Ref", key: "ref" }, { header: "Team Name", key: "teamName", width: 22 },
      { header: "Domain", key: "domain", width: 28 }, { header: "Idea Title", key: "ideaTitle", width: 32 },
      { header: "Size", key: "size" }, { header: "Round 1", key: "round1" }, { header: "Payment", key: "payStatus" },
      { header: "Txn ID", key: "txnId" }, { header: "Venue", key: "venue" }, { header: "Leader", key: "leader" },
      { header: "Leader Email", key: "email", width: 26 }, { header: "Leader Mobile", key: "mobile" }, { header: "Created", key: "createdAt" },
    ];
    rows = teams.map(t => ({
      teamId: t.teamId || "", ref: t.ref, teamName: t.teamName, domain: t.domain, ideaTitle: t.ideaTitle,
      size: t.teamSize, round1: t.round1, payStatus: t.payment?.status || "none", txnId: t.payment?.txnId || "",
      venue: venueMap.get(t.venueId) || "", leader: t.members?.[0]?.name || "", email: t.leaderEmail,
      mobile: t.members?.[0]?.mobile || "", createdAt: t.createdAt,
    }));
  } else if (type === "participants") {
    columns = [
      { header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName" }, { header: "Role", key: "role" },
      { header: "Name", key: "name", width: 22 }, { header: "Roll No", key: "rollNo" }, { header: "Email", key: "email", width: 26 },
      { header: "Mobile", key: "mobile" }, { header: "Year", key: "year" }, { header: "College", key: "college", width: 28 },
      { header: "Dietary", key: "dietary" }, { header: "Accommodation", key: "acc" },
    ];
    teams.forEach(t => (t.members || []).forEach((m, i) => rows.push({
      teamId: t.teamId || "", teamName: t.teamName, role: m.role, name: m.name, rollNo: m.rollNo, email: m.email,
      mobile: m.mobile, year: m.year, college: m.college,
      dietary: t.rsvp?.members?.[i]?.dietary || "unspecified",
      acc: t.rsvp?.members?.[i]?.needsAccommodation ? "Yes" : "No",
    })));
  } else if (type === "accommodation") {
    columns = [
      { header: "Section", key: "section" }, { header: "Room", key: "room" }, { header: "Block", key: "block" }, { header: "Capacity", key: "cap" },
      { header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName" }, { header: "Participant", key: "name", width: 22 },
      { header: "Allocated At", key: "allocatedAt" }, { header: "Check-in", key: "checkInAt" }, { header: "Check-out", key: "checkOutAt" },
    ];
    const tMap = new Map(teams.map(t => [t.id, t]));
    rooms.forEach(r => (r.allocations || []).forEach(a => {
      const t = tMap.get(a.teamDocId);
      rows.push({ section: r.category === "girls" ? "Girls" : "Boys", room: r.roomNumber, block: r.block, cap: r.capacity, teamId: t?.teamId || t?.ref || "", teamName: t?.teamName || "", name: a.participantName, allocatedAt: a.allocatedAt, checkInAt: a.checkInAt || "", checkOutAt: a.checkOutAt || "" });
    }));
  } else if (type === "venues") {
    const allowedTeams = teams.filter(t => (!venueFilter || t.venueId === venueFilter) && (!redactPii || !session.v?.length || session.v.includes(t.venueId)));
    columns = [
      { header: "Venue", key: "venue" }, { header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName", width: 22 },
      { header: "Size", key: "size" }, { header: "Entry Status", key: "entry" }, { header: "Entered At", key: "entryAt" },
      { header: "Leader", key: "leader" }, ...(!redactPii ? [{ header: "Leader Mobile", key: "mobile" }] : []),
    ];
    allowedTeams.forEach(t => rows.push({
      venue: venueMap.get(t.venueId) || "Unassigned", teamId: t.teamId || t.ref, teamName: t.teamName,
      size: t.teamSize, entry: t.venueEntry?.status || "not_entered", entryAt: t.venueEntry?.at || "",
      leader: t.members?.[0]?.name || "", ...(!redactPii ? { mobile: t.members?.[0]?.mobile || "" } : {}),
    }));
  } else if (type === "attendance") {
    const filtered = attendance.filter(a => !venueFilter || a.venueId === venueFilter);
    columns = [
      { header: "Timestamp", key: "at" }, { header: "Checkpoint", key: "checkpoint" }, { header: "Venue", key: "venue" },
      { header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName" }, { header: "Member", key: "member" },
      { header: "Scanned By", key: "by" },
    ];
    rows = filtered.map(a => ({ at: a.at, checkpoint: a.checkpoint, venue: venueMap.get(a.venueId) || "", teamId: a.teamId, teamName: a.teamName, member: a.memberName, by: a.scannedBy }));
  } else if (type === "abstract_evaluations" || type === "abstract_scoreboard") {
    const sb = scoring.buildAbstractScoreboard(teams, extraEvals, cfg.abstractScoring);
    columns = [
      { header: "Rank", key: "rank" }, { header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName" },
      { header: "Domain", key: "domain" }, { header: "Evaluators", key: "count" }, { header: "Total Raw", key: "total" },
      { header: "Avg Raw", key: "avg" }, { header: "Final Normalized", key: "final" },
      ...sb.criteria.map(c => ({ header: c.name, key: `c_${c.key}` })),
    ];
    rows = sb.rows.map(r => {
      const o = { rank: r.rank || "", teamId: r.teamId || r.ref, teamName: r.teamName, domain: r.domain, count: r.evaluatorCount, total: r.totalScore, avg: r.averageScore, final: r.finalScore };
      sb.criteria.forEach(c => { o[`c_${c.key}`] = r.criteriaAvg[c.key] || 0; });
      return o;
    });
  } else if (type === "hackathon_scoreboard" || type === "hackathon_evaluations") {
    const sb = scoring.buildHackathonScoreboard(teams, scores, judges, cfg.hackathonScoring);
    columns = [
      { header: "Rank", key: "rank" }, { header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName" },
      { header: "Venue", key: "venue" }, { header: "Judges", key: "count" }, { header: "Total Raw", key: "total" },
      { header: "Avg Raw", key: "avg" }, { header: "Final Score", key: "final" },
      ...sb.criteria.map(c => ({ header: c.name, key: `c_${c.key}` })),
    ];
    rows = sb.rows.map(r => {
      const o = { rank: r.rank || "", teamId: r.teamId || r.ref, teamName: r.teamName, venue: venueMap.get(r.venueId) || "", count: r.evaluatorCount, total: r.totalScore, avg: r.averageScore, final: r.finalScore };
      sb.criteria.forEach(c => { o[`c_${c.key}`] = r.criteriaAvg[c.key] || 0; });
      return o;
    });
  } else if (type === "tickets") {
    columns = [{ header: "Ticket ID", key: "ticketId" }, { header: "Team", key: "team" }, { header: "Venue", key: "venue" }, { header: "Category", key: "cat" }, { header: "Priority", key: "pri" }, { header: "Status", key: "status" }, { header: "Assignee", key: "assignee" }, { header: "Description", key: "desc", width: 40 }, { header: "Created", key: "createdAt" }];
    rows = tickets.map(t => ({ ticketId: t.ticketId, team: `${t.teamId || ""} ${t.teamName || ""}`.trim(), venue: venueMap.get(t.venueId) || "", cat: t.category, pri: t.priority, status: t.status, assignee: t.assignee || "", desc: t.description, createdAt: t.createdAt }));
  } else if (type === "submissions") {
    columns = [{ header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName" }, { header: "GitHub URL", key: "repo", width: 32 }, { header: "Demo URL", key: "demo", width: 32 }, { header: "Presentation URL", key: "deck", width: 32 }, { header: "Submitted At", key: "at" }];
    rows = teams.filter(t => t.submission).map(t => ({ teamId: t.teamId || t.ref, teamName: t.teamName, repo: t.submission.repoUrl || "", demo: t.submission.demoUrl || "", deck: t.submission.deckUrl || "", at: t.submission.submittedAt || "" }));
  } else if (type === "distribution") {
    columns = [{ header: "Timestamp", key: "at" }, { header: "Category", key: "cat" }, { header: "Team ID", key: "teamId" }, { header: "Team Name", key: "teamName" }, { header: "Participant", key: "name" }, { header: "Dietary", key: "diet" }, { header: "Staff", key: "by" }];
    rows = dists.map(d => ({ at: d.at, cat: d.categoryName, teamId: d.teamId, teamName: d.teamName, name: d.memberName, diet: d.dietary, by: d.by }));
  } else if (type === "volunteers") {
    columns = [{ header: "Name", key: "name" }, { header: "Email", key: "email" }, { header: "Phone", key: "phone" }, { header: "Venue", key: "venue" }, { header: "Shift", key: "shift" }, { header: "Status", key: "status" }, { header: "Responsibilities", key: "resp", width: 32 }];
    rows = vols.map(v => ({ name: v.name, email: v.email, phone: v.phone, venue: venueMap.get(v.venueId) || "", shift: v.shift, status: v.attendanceStatus, resp: v.responsibilities }));
  } else if (type === "certificates") {
    columns = [{ header: "Verification ID", key: "vid" }, { header: "Type", key: "type" }, { header: "Recipient", key: "name" }, { header: "Team ID", key: "teamId" }, { header: "Team", key: "team" }, { header: "Email", key: "email" }, { header: "Issued At", key: "at" }];
    rows = certs.map(c => ({ vid: c.verificationId, type: c.certType, name: c.recipientName, teamId: c.teamId || "", team: c.teamName || "", email: c.email || "", at: c.issuedAt }));
  } else if (type === "checklist") {
    columns = [{ header: "Task", key: "title", width: 32 }, { header: "Assignee", key: "assignee" }, { header: "Priority", key: "pri" }, { header: "Status", key: "status" }, { header: "Due Date", key: "due" }, { header: "Description", key: "desc", width: 40 }];
    rows = tasks.map(t => ({ title: t.title, assignee: t.assignee, pri: t.priority, status: t.status, due: t.dueDate, desc: t.description }));
  } else {
    return json(400, { error: "Unknown report type." });
  }

  const fileBase = `originate2-${type}-${new Date().toISOString().slice(0, 10)}`;
  if (format === "xlsx") {
    const buf = await buildXlsx(type, columns, rows);
    return { status: 200, body: buf, headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${fileBase}.xlsx"`, "Cache-Control": "no-store" } };
  }
  const buf = buildCsv(columns, rows);
  return { status: 200, body: buf, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileBase}.csv"`, "Cache-Control": "no-store" } };
}

/* ---------------- 19. TEAM DASHBOARD EXTENSIONS ---------------- */
async function enrichTeamView(team, baseView) {
  const [cfg, venues, attendance, anns, tickets, certs] = await Promise.all([
    getConfig(), store.listDocs("venue"), store.listDocs("attendance"),
    store.listDocs("announcement"), store.listDocs("ticket"), store.listDocs("certificate"),
  ]);
  const venue = team.venueId ? venues.find(v => v.id === team.venueId) : null;
  const now = new Date().toISOString();

  // Member QR passes (opaque tokens only — zero sensitive info inside QR)
  const passes = [];
  for (let i = 0; i < (team.members || []).length; i++) {
    const token = passTokenFor(team, i);
    const svg = await QRCode.toString(token, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    passes.push({ memberIndex: i, name: team.members[i].name, role: team.members[i].role, token, qrSvg: svg, attendance: memberAttendanceState(team, i, attendance) });
  }

  const myAnns = anns.filter(a => {
    if (a.status !== "published" || (a.publishAt && a.publishAt > now)) return false;
    if (a.audience === "all") return true;
    if (a.audience === "venue" && team.venueId && a.targetVenueId === team.venueId) return true;
    if (a.audience === "teams" && (a.targetTeamIds?.includes(team.id) || (team.teamId && a.targetTeamIds?.includes(team.teamId)))) return true;
    return false;
  }).map(a => ({ id: a.id, title: a.title, body: a.body, priority: a.priority, scheduleChange: !!a.scheduleChange, at: a.publishedAt || a.createdAt }));

  const myTickets = tickets.filter(t => t.teamDocId === team.id || (team.teamId && t.teamId === team.teamId))
    .map(t => ({ ticketId: t.ticketId, category: t.category, priority: t.priority, status: t.status, description: t.description, resolutionNote: t.resolutionNote || "", createdAt: t.createdAt, updatedAt: t.updatedAt || t.createdAt }));

  const myCerts = certs.filter(c => c.teamDocId === team.id)
    .map(c => ({ id: c.id, verificationId: c.verificationId, certType: c.certType, recipientName: c.recipientName, issuedAt: c.issuedAt }));

  const subDeadline = cfg.submissionDeadline;
  const subReopened = team.submission?.reopenedUntil && team.submission.reopenedUntil > now;
  const subLocked = !!(subDeadline && now > subDeadline && !subReopened);

  return {
    ...baseView,
    waitlisted: !!team.waitlisted,
    shortlistPublished: !!cfg.shortlistPublished,
    abstractEvaluated: !!team.evaluation,
    abstractScorePublished: !!(cfg.abstractScoring?.published && team.evaluation) ? { total: team.evaluation.total, max: team.evaluation.max } : null,
    rsvp: {
      deadline: cfg.rsvpDeadline,
      status: team.rsvp?.status || "pending",
      at: team.rsvp?.at || null,
      members: (team.members || []).map((m, i) => ({
        memberIndex: i, name: m.name,
        needsAccommodation: !!team.rsvp?.members?.[i]?.needsAccommodation,
        gender: team.rsvp?.members?.[i]?.gender || team.accommodation?.members?.[i]?.gender || "unspecified",
        dietary: team.rsvp?.members?.[i]?.dietary || "veg",
        notes: team.rsvp?.members?.[i]?.notes || "",
      })),
    },
    venue: venue ? { name: venue.name, building: venue.building || "", floor: venue.floor || "", entryStatus: team.venueEntry?.status || "not_entered", entryAt: team.venueEntry?.at || null } : null,
    accommodation: {
      members: (team.members || []).map((m, i) => ({
        memberIndex: i, name: m.name,
        gender: team.accommodation?.members?.[i]?.gender || team.rsvp?.members?.[i]?.gender || "unspecified",
        status: team.accommodation?.members?.[i]?.status || (team.rsvp?.members?.[i]?.needsAccommodation ? "pending" : "not_required"),
        roomNumber: team.accommodation?.members?.[i]?.roomNumber || null,
      })),
    },
    passes,
    submission: {
      deadline: subDeadline,
      locked: subLocked,
      reopenedUntil: subReopened ? team.submission.reopenedUntil : null,
      repoUrl: team.submission?.repoUrl || "",
      demoUrl: team.submission?.demoUrl || "",
      deckUrl: team.submission?.deckUrl || "",
      description: team.submission?.description || "",
      submittedAt: team.submission?.submittedAt || null,
      history: team.submission?.history || [],
    },
    announcements: myAnns,
    tickets: myTickets,
    certificates: myCerts,
    timeline: cfg.timeline,
  };
}

async function submitRsvp(req, findTeamFor, clientIp) {
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { team, error } = await findTeamFor(b, clientIp(req));
  if (error) return error;
  if (team.round1 !== "approved") return json(409, { error: "RSVP opens once your team is shortlisted." });
  const cfg = await getConfig();
  if (cfg.rsvpDeadline && new Date().toISOString() > new Date(cfg.rsvpDeadline).toISOString()) {
    return json(409, { error: "The RSVP deadline has passed. Contact the organizers for help." });
  }
  const status = ["confirmed", "declined"].includes(b.status) ? b.status : "confirmed";
  const members = [];
  for (let i = 0; i < (team.members || []).length; i++) {
    const incoming = b.members?.[i] || {};
    const needsAcc = !!incoming.needsAccommodation;
    const rawG = String(incoming.gender || "").toLowerCase();
    const gender = rawG === "female" || rawG === "girls" ? "girls" : rawG === "male" || rawG === "boys" ? "boys" : "unspecified";
    if (needsAcc && gender === "unspecified") {
      return json(400, { error: `Select Girls or Boys hostel section for ${team.members[i]?.name || `member #${i + 1}`}.` });
    }
    members.push({
      memberIndex: i,
      needsAccommodation: needsAcc,
      gender,
      dietary: ["veg", "non_veg", "vegan", "jain"].includes(incoming.dietary) ? incoming.dietary : "veg",
      notes: clean(incoming.notes, 200),
    });
  }
  team.rsvp = { status, at: new Date().toISOString(), members };
  team.accommodation ||= {};
  team.accommodation.members ||= {};
  members.forEach(m => {
    if (!team.accommodation.members[m.memberIndex]?.roomId) {
      team.accommodation.members[m.memberIndex] = {
        required: m.needsAccommodation,
        gender: m.gender,
        status: m.needsAccommodation ? "pending" : "not_required",
        notes: m.notes,
        updatedAt: new Date().toISOString(),
      };
    } else {
      team.accommodation.members[m.memberIndex].gender = m.gender;
    }
  });
  await store.updateTeam(team);
  return json(200, { ok: true, rsvp: team.rsvp });
}

async function submitProject(req, findTeamFor, clientIp) {
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { team, error } = await findTeamFor(b, clientIp(req));
  if (error) return error;
  if (team.round1 !== "approved") return json(409, { error: "Project submission is only for selected teams." });
  const cfg = await getConfig();
  const now = new Date().toISOString();
  const reopened = team.submission?.reopenedUntil && team.submission.reopenedUntil > now;
  if (cfg.submissionDeadline && now > new Date(cfg.submissionDeadline).toISOString() && !reopened) {
    return json(409, { error: "Submission deadline has passed. Submissions are locked." });
  }
  const repoUrl = safeUrl(b.repoUrl);
  const demoUrl = safeUrl(b.demoUrl);
  const deckUrl = safeUrl(b.deckUrl);
  if (b.repoUrl && !repoUrl) return json(400, { error: "Enter a valid GitHub repository URL (https://...)." });
  if (b.demoUrl && !demoUrl) return json(400, { error: "Enter a valid live demo URL (https://...)." });
  if (b.deckUrl && !deckUrl) return json(400, { error: "Enter a valid presentation URL (https://...)." });
  if (!repoUrl) return json(400, { error: "GitHub repository URL is required." });
  const description = cleanMulti(b.description, 2000);
  if (description.length < 15) return json(400, { error: "Write a short project description (at least 15 characters)." });

  const history = [...(team.submission?.history || [])];
  history.push({ at: now, by: team.leaderEmail, action: team.submission?.submittedAt ? "updated" : "submitted", repoUrl, demoUrl, deckUrl });
  team.submission = {
    ...(team.submission || {}),
    repoUrl, demoUrl, deckUrl, description, submittedAt: now, history,
  };
  await store.updateTeam(team);
  return json(200, { ok: true, submission: team.submission });
}

async function submitTeamTicket(req, findTeamFor, clientIp) {
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { team, error } = await findTeamFor(b, clientIp(req));
  if (error) return error;
  const { ticket, err: terr } = await createTicketInternal({
    teamDocId: team.id, teamId: team.teamId || team.ref, teamName: team.teamName,
    venueId: team.venueId || null, category: b.category, priority: b.priority, description: b.description,
  }, team.leaderEmail);
  if (terr) return terr;
  return json(201, { ok: true, ticket });
}

module.exports = {
  getConfig, auditLog, publicEvent, overview,
  listUsers, createUser, updateUser, deleteUser,
  listVenues, saveVenue, deleteVenue, allocateVenue, markVenueEntry,
  listRooms, saveRoom, deleteRoom, allocateRoom, roomCheckInOut, updateAccommodationStatus,
  scanAttendance, manualAttendance, syncOfflineAttendance, listAttendance,
  getShortlist, updateShortlist,
  listAnnouncements, saveAnnouncement, deleteAnnouncement,
  listTickets, createTicketAdmin, updateTicket,
  listSubmissions, reopenSubmission,
  listJudges, saveJudge, deleteJudge, autoBalanceJudges,
  judgeAssigned, judgeDeclareConflict, judgeSubmitScore,
  getAbstractScoreboard, saveAbstractEvaluatorScore, getHackathonScoreboard, freezeOrPublishBoard,
  listTasks, saveTask, deleteTask,
  listDistribution, saveDistCategory, scanDistribution,
  listVolunteers, saveVolunteer, deleteVolunteer,
  listCertificates, generateCertificates, downloadCertificatePdf, verifyCertificatePublic,
  getConfigRoute, updateConfigRoute, listAudit, downloadBackup, exportReport,
  enrichTeamView, submitRsvp, submitProject, submitTeamTicket,
};
