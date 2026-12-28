// Authentication & 4-role RBAC:
//   super_admin      Full access: users, roles, settings, approvals, publications, backups, audits
//   organizer        Event operations, accommodation, venues, announcements, tasks, reports, help desk
//   venue_volunteer  Assigned venue(s) ONLY, participant QR verification & attendance (sensitive fields redacted)
//   evaluator        Assigned teams ONLY, rubric scoring, drafts private until submitted, conflict blocking
//
// Backward compatible: ADMIN_EMAIL + ADMIN_PASSWORD_HASH env vars ALWAYS authenticate as super_admin.
const crypto = require("crypto");

const COOKIE = "h2_admin";
const TTL_S = 8 * 60 * 60;                     // sessions last 8 hours
const ROLES = ["super_admin", "organizer", "venue_volunteer", "evaluator"];

const secret = () => process.env.SESSION_SECRET || "";
const b64u = b => Buffer.from(b).toString("base64url");
const sign = data => crypto.createHmac("sha256", secret()).update(data).digest("base64url");
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const key = crypto.scryptSync(String(password), salt, 32).toString("hex");
  return `scrypt$${salt}$${key}`;
}
function verifyPassword(password, stored) {
  const [alg, salt, key] = String(stored || "").split("$");
  if (alg !== "scrypt" || !salt || !key) return false;
  return safeEq(hashPassword(password, salt).split("$")[2], key);
}

// Non-guessable opaque QR token for a participant pass (contains ZERO sensitive participant info)
function makePassToken(teamId, memberIndex) {
  const key = secret() || "dev-fallback-key";
  const mac = crypto.createHmac("sha256", key).update(`orig2-pass:${teamId}:${memberIndex}`).digest("hex").slice(0, 20).toUpperCase();
  return `QR-${mac}`;
}

function makeSession(userOrEmail) {
  const u = typeof userOrEmail === "string"
    ? { id: "env-super-admin", email: userOrEmail, name: "Super Admin", role: "super_admin", venueIds: [], judgeId: null }
    : userOrEmail;
  const payload = {
    id: u.id || "env-super-admin",
    e: String(u.email || "").toLowerCase(),
    n: String(u.name || u.email || "").slice(0, 80),
    r: ROLES.includes(u.role) ? u.role : "organizer",
    v: Array.isArray(u.venueIds) ? u.venueIds : [],
    j: u.judgeId || null,
    x: Math.floor(Date.now() / 1000) + TTL_S,
  };
  const body = b64u(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

function readSession(req) {
  const raw = (req.headers.get("cookie") || "").split(/;\s*/).find(c => c.startsWith(COOKIE + "="));
  if (!raw || !secret()) return null;
  const [body, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!body || !sig || !safeEq(sig, sign(body))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!(s.x > Date.now() / 1000)) return null;
    // Legacy cookies created before RBAC upgrade default to super_admin
    if (!s.r) s.r = "super_admin";
    if (!Array.isArray(s.v)) s.v = [];
    return s;
  } catch { return null; }
}

const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

function isAdmin(req) {
  const s = readSession(req);
  return !!(s && ["super_admin", "organizer"].includes(s.r));
}
function isSuperAdmin(req) {
  const s = readSession(req);
  return !!(s && s.r === "super_admin");
}
function hasRole(req, allowed) {
  const s = readSession(req);
  return !!(s && allowed.includes(s.r));
}
function adminEmail(req) { return readSession(req)?.e || null; }
function adminRole(req) { return readSession(req)?.r || null; }
function getSession(req) { return readSession(req); }
function configured() { return !!(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD_HASH && secret()); }

// Role-based field redaction so volunteers and judges never receive restricted participant data.
function redactTeamForRole(team, session) {
  if (!team) return null;
  const { _rid, _self, _etag, _attachments, _ts, ...t } = team;
  if (!session) return null;
  if (session.r === "super_admin" || session.r === "organizer") return t;

  if (session.r === "venue_volunteer") {
    return {
      id: t.id,
      ref: t.ref,
      teamId: t.teamId,
      teamName: t.teamName,
      teamSize: t.teamSize,
      domain: t.domain,
      round1: t.round1,
      venueId: t.venueId || null,
      venueEntry: t.venueEntry || { status: "not_entered", at: null },
      attendance: t.attendance || {},
      // Phone numbers, emails, payment proofs, and accommodation room details are intentionally hidden
      members: (t.members || []).map((m, idx) => ({
        name: m.name,
        role: m.role,
        college: m.college,
        year: m.year,
        rollNo: m.rollNo,
        memberIndex: idx,
        dietary: t.rsvp?.members?.[idx]?.dietary || "unspecified",
      })),
    };
  }

  if (session.r === "evaluator") {
    return {
      id: t.id,
      ref: t.ref,
      teamId: t.teamId,
      teamName: t.teamName,
      teamSize: t.teamSize,
      domain: t.domain,
      ideaTitle: t.ideaTitle,
      venueId: t.venueId || null,
      submission: t.submission ? {
        repoUrl: t.submission.repoUrl,
        demoUrl: t.submission.demoUrl,
        deckUrl: t.submission.deckUrl,
        description: t.submission.description,
        submittedAt: t.submission.submittedAt,
      } : null,
      members: (t.members || []).map(m => ({ name: m.name, role: m.role, college: m.college })),
    };
  }

  return null;
}

// Simple brute-force brake: 5 failed tries per IP → 10-minute lockout (per Functions instance).
const fails = new Map();
function tooMany(ip) { const f = fails.get(ip); return f && f.n >= 5 && Date.now() - f.t < 10 * 60 * 1000; }
function noteFail(ip) { const f = fails.get(ip) || { n: 0, t: 0 }; if (Date.now() - f.t > 10 * 60 * 1000) f.n = 0; f.n++; f.t = Date.now(); fails.set(ip, f); }
function clearFails(ip) { fails.delete(ip); }

module.exports = {
  ROLES, isAdmin, isSuperAdmin, hasRole, adminEmail, adminRole, getSession, readSession,
  redactTeamForRole, makePassToken, configured, verifyPassword, hashPassword,
  makeSession, cookie, TTL_S, tooMany, noteFail, clearFails, safeEq,
};
