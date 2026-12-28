// Request handlers. Each takes a Fetch-style Request and returns an Azure Functions response object.
//
// Team journey:  register (abstract)  →  admin approves  →  team pays via UPI QR + uploads proof
//                →  admin verifies payment  →  Team ID HACK2-### is issued.
const crypto = require("crypto");
const QRCode = require("qrcode");
const store = require("./store");
const { validateRegistration } = require("./validate");
const auth = require("./auth");
const { isAdmin } = auth;
const ops = require("./ops");

const MAX_FILE = 4 * 1024 * 1024;   // Vercel caps request bodies at 4.5 MB
const FEE_PER_MEMBER = Number(process.env.FEE_PER_MEMBER || 499);
const json = (status, body) => ({ status, jsonBody: body, headers: { "Cache-Control": "no-store" } });
const formatTeamId = n => "HACK2-" + String(n).padStart(3, "0");
const safeName = s => String(s || "file").replace(/[^\w.\- ]+/g, "_").slice(0, 120);
const strip = team => {
  const { _rid, _self, _etag, _attachments, _ts, ...t } = team;
  return t;
};
const clientIp = req => (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();

// Recognise uploads by their first bytes, not by the name the browser sends.
function sniff(buf) {
  const h = buf.subarray(0, 12);
  if (h.subarray(0, 5).toString("latin1") === "%PDF-") return { ext: "pdf", type: "application/pdf" };
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", type: "image/png" };
  if (h.subarray(0, 4).toString("latin1") === "RIFF" && h.subarray(8, 12).toString("latin1") === "WEBP") return { ext: "webp", type: "image/webp" };
  return null;
}

/* ------------------------------------------------------------------ */
async function createRegistration(data, file, manualEntry = null) {
  const { errors, value } = validateRegistration(data);
  if (errors.length) return json(400, { error: errors[0], errors });

  if (!file || typeof file === "string") return json(400, { error: "Upload your abstract as a PDF." });
  if (file.size > MAX_FILE) return json(400, { error: "The abstract must be 4 MB or smaller." });
  const buf = Buffer.from(await file.arrayBuffer());
  if (sniff(buf)?.ext !== "pdf") return json(400, { error: "The abstract must be a PDF file." });

  const teamNameKey = value.teamName.toLowerCase();
  const leaderEmail = value.members[0].email;
  const dup = await store.findDuplicate(teamNameKey, leaderEmail);
  if (dup) {
    return json(409, { error: dup.teamNameKey === teamNameKey
      ? "That team name is already registered. Choose another name."
      : "This team leader email has already registered a team." });
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const ref = crypto.randomBytes(4).toString("hex").toUpperCase();
  const doc = {
    id, type: "team", ref,
    teamName: value.teamName, teamNameKey, teamSize: value.teamSize,
    leaderEmail, members: value.members,
    domain: value.domain,
    terms: { accepted: true, version: value.termsVersion, at: new Date().toISOString() },
    ideaTitle: value.ideaTitle,
    abstract: { blobName: `${id}.pdf`, fileName: safeName(file.name), size: buf.length, uploadedAt: now },
    ...(manualEntry ? { manualEntry: { createdBy: manualEntry.createdBy, createdAt: now } } : {}),
    round1: "under_review",                                                  // under_review | approved | rejected
    payment: { status: "none" },                                             // none | submitted | verified | rejected
    teamId: null,                                                            // HACK2-### once payment is verified
    createdAt: now, reviewedAt: null, reviewedBy: null,
  };
  await store.saveFile(doc.abstract.blobName, buf, "application/pdf");
  await store.createTeam(doc);
  return json(201, { ok: true, reference: ref, teamName: doc.teamName, status: doc.round1, ...(manualEntry ? { team: strip(doc) } : {}) });
}

/* POST /api/register  (multipart: data = JSON string, abstract = PDF) */
async function register(req) {
  let form;
  try { form = await req.formData(); } catch { return json(400, { error: "Send the registration as a form upload." }); }
  let data;
  try { data = JSON.parse(form.get("data") || ""); } catch { return json(400, { error: "Registration details are missing." }); }
  return createRegistration(data, form.get("abstract"));
}

/* POST /api/manage/register  (admin multipart: data = JSON string, abstract = PDF) */
async function manualRegister(req) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  let form;
  try { form = await req.formData(); } catch { return json(400, { error: "Send the registration as a form upload." }); }
  let data;
  try { data = JSON.parse(form.get("data") || ""); } catch { return json(400, { error: "Registration details are missing." }); }
  return createRegistration(data, form.get("abstract"), { createdBy: auth.adminEmail(req) || "admin" });
}

/* ------------------------------------------------------------------ */
/* Team dashboard: identify a registration with team name and team-leader details. */
const lookups = new Map();     // brake on guessing: 20 failed lookups per IP per 10 min
function lookupBlocked(ip) { const f = lookups.get(ip); return f && f.n >= 20 && Date.now() - f.t < 600000; }
function lookupFail(ip) { const f = lookups.get(ip) || { n: 0, t: 0 }; if (Date.now() - f.t > 600000) f.n = 0; f.n++; f.t = Date.now(); lookups.set(ip, f); }

async function findTeamFor(credentials, ip) {
  if (lookupBlocked(ip)) return { error: json(429, { error: "Too many attempts. Try again in 10 minutes." }) };
  const normalize = value => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  const teamNameKey = normalize(credentials?.teamName), leaderName = normalize(credentials?.leaderName), email = normalize(credentials?.email);
  if (!teamNameKey || !leaderName || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    lookupFail(ip);
    return { error: json(404, { error: "Enter the registered team name, team leader name, and email." }) };
  }
  const team = await store.findByTeamNameKey(teamNameKey);
  if (!team || !auth.safeEq(normalize(team.members?.[0]?.name), leaderName) || !auth.safeEq(team.leaderEmail, email)) {
    lookupFail(ip);
    return { error: json(404, { error: "No team found with those team leader details." }) };
  }
  return { team };
}

function upiLink(team, amount) {
  const pa = process.env.PAYMENT_UPI_ID, pn = process.env.PAYMENT_PAYEE_NAME || "ORIGIN SPEC";
  const p = new URLSearchParams({ pa, pn, am: amount.toFixed(2), cu: "INR", tn: `HACK2 ${team.ref} ${team.teamName}`.slice(0, 50) });
  return "upi://pay?" + p.toString().replace(/\+/g, "%20");
}

async function teamView(team) {
  const amount = team.teamSize * FEE_PER_MEMBER;
  const v = {
    ref: team.ref, teamName: team.teamName, teamSize: team.teamSize, domain: team.domain || "", ideaTitle: team.ideaTitle,
    leaderEmail: team.leaderEmail, members: team.members.map(m => ({ name: m.name, role: m.role, email: m.email || "", mobile: m.mobile || "", rollNo: m.rollNo || "", year: m.year || "", college: m.college || "" })),
    round1: team.round1, teamId: team.teamId || null,
    payment: { status: team.payment?.status || "none", txnId: team.payment?.txnId || null, submittedAt: team.payment?.submittedAt || null, note: team.payment?.note || null },
    fee: { perMember: FEE_PER_MEMBER, amount },
    createdAt: team.createdAt,
  };
  const canPay = team.round1 === "approved" && ["none", "rejected"].includes(v.payment.status);
  if (canPay) {
    if (!process.env.PAYMENT_UPI_ID) v.upi = { ready: false };
    else {
      const link = upiLink(team, amount);
      v.upi = { ready: true, id: process.env.PAYMENT_UPI_ID, payee: process.env.PAYMENT_PAYEE_NAME || "ORIGIN SPEC", link,
        qrSvg: await QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M" }),
        testMode: process.env.PAYMENT_TEST_MODE === "1" };
    }
  }
  return v;
}

/* POST /api/team/status  { teamName, leaderName, email } */
async function teamStatus(req) {
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { team, error } = await findTeamFor(b, clientIp(req));
  if (error) return error;
  const base = await teamView(team);
  return json(200, { team: await ops.enrichTeamView(team, base) });
}

/* POST /api/team/rsvp */
const teamRsvp = req => ops.submitRsvp(req, findTeamFor, clientIp);
/* POST /api/team/submission */
const teamSubmission = req => ops.submitProject(req, findTeamFor, clientIp);
/* POST /api/team/tickets */
const teamTicket = req => ops.submitTeamTicket(req, findTeamFor, clientIp);

/* POST /api/team/update  { old credentials + teamName, teamSize, members } */
async function updateTeam(req) {
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { team, error } = await findTeamFor({
    teamName: b.teamNameOld || b.teamName,
    leaderName: b.leaderNameOld || b.leaderName,
    email: b.emailOld || b.email,
  }, clientIp(req));
  if (error) return error;
  if (team.payment?.status && team.payment.status !== "none") {
    return json(409, { error: "Team details can no longer be edited after payment submission." });
  }
  if (team.round1 === "rejected") return json(409, { error: "Team details can't be edited after the abstract is rejected." });

  const data = {
    teamName: b.teamName,
    teamSize: b.teamSize,
    members: b.members,
    domain: team.domain,
    ideaTitle: team.ideaTitle,
    acceptedTerms: true,
    termsVersion: team.terms?.version || "2026-11-29",
  };
  const { errors, value } = validateRegistration(data);
  if (errors.length) return json(400, { error: errors[0], errors });

  const teamNameKey = value.teamName.toLowerCase();
  const dup = await store.findDuplicate(teamNameKey, value.members[0].email, team.id);
  if (dup) {
    return json(409, { error: dup.teamNameKey === teamNameKey
      ? "That team name is already registered. Choose another name."
      : "This team leader email has already registered a team." });
  }

  team.teamName = value.teamName;
  team.teamNameKey = teamNameKey;
  team.teamSize = value.teamSize;
  team.members = value.members;
  team.leaderEmail = value.members[0].email;
  team.updatedAt = new Date().toISOString();
  await store.updateTeam(team);
  return json(200, { ok: true, team: await teamView(team) });
}

/* POST /api/team/payment  (multipart: teamName, leaderName, email, txnId, proof) */
async function submitPayment(req) {
  let form; try { form = await req.formData(); } catch { return json(400, { error: "Send the payment details as a form upload." }); }
  const { team, error } = await findTeamFor({
    teamName: form.get("teamName"), leaderName: form.get("leaderName"), email: form.get("email"),
  }, clientIp(req));
  if (error) return error;
  if (team.round1 !== "approved") return json(409, { error: "Payment opens only after your abstract is selected." });
  if (!["none", "rejected"].includes(team.payment?.status || "none")) return json(409, { error: "Payment details were already submitted for this team." });

  const txnId = String(form.get("txnId") || "").replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z0-9]{8,35}$/.test(txnId)) return json(400, { error: "Enter the UPI transaction ID / UTR exactly as shown in your payment app (letters and numbers only)." });
  const other = await store.findByTxn(txnId);
  if (other && other.id !== team.id) return json(409, { error: "This transaction ID has already been used by another team." });

  const file = form.get("proof");
  if (!file || typeof file === "string") return json(400, { error: "Upload the payment screenshot." });
  if (file.size > MAX_FILE) return json(400, { error: "The screenshot must be 4 MB or smaller." });
  const buf = Buffer.from(await file.arrayBuffer());
  const kind = sniff(buf);
  if (!kind) return json(400, { error: "The screenshot must be a JPG, PNG, WEBP or PDF file." });

  const now = new Date().toISOString();
  const blobName = `${team.id}-payment-${Date.now()}.${kind.ext}`;
  await store.saveFile(blobName, buf, kind.type);
  const history = [...(team.payment?.history || [])];
  if (team.payment?.txnId) history.push({ txnId: team.payment.txnId, status: team.payment.status, note: team.payment.note || null });
  team.payment = { status: "submitted", amount: team.teamSize * FEE_PER_MEMBER, txnId, proof: { blobName, type: kind.type, fileName: safeName(file.name), size: buf.length }, submittedAt: now, history };
  await store.updateTeam(team);
  return json(200, { ok: true, team: await teamView(team) });
}

/* ------------------------------------------------------------------ */
/* Admin */
async function listTeams(req) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  return json(200, { teams: (await store.listTeams()).map(strip), feePerMember: FEE_PER_MEMBER });
}

/* DELETE /api/manage/team?id= */
async function deleteRegistration(req) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return json(400, { error: "Registration ID is required." });
  const team = await store.getTeam(id);
  if (!team) return json(404, { error: "Registration not found." });
  await store.deleteTeam(team);
  return json(200, { ok: true, id });
}

async function sendFile(req, pick) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  const id = new URL(req.url).searchParams.get("id");
  const team = id && await store.getTeam(id);
  if (!team) return json(404, { error: "Team not found." });
  const f = pick(team);
  if (!f) return json(404, { error: "File not found." });
  const buf = await store.readFile(f.blobName);
  const ext = f.type === "application/pdf" ? "pdf" : f.type.split("/")[1].replace("jpeg", "jpg");
  return { status: 200, body: buf, headers: {
    "Content-Type": f.type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `inline; filename="${team.teamName.replace(/[^\w\- ]+/g, "")} - ${f.label}.${ext}"`,
  } };
}
/* GET /api/manage/abstract?id=  and  /api/manage/payment-proof?id= */
const getAbstract = req => sendFile(req, t => t.abstract && { ...t.abstract, type: "application/pdf", label: "abstract" });
const getPaymentProof = req => sendFile(req, t => t.payment?.proof && { ...t.payment.proof, label: "payment" });

/* POST /api/manage/review  { id, action, note? }
   action: approve | reject | reset            (Round 1 abstract)
           pay_verify | pay_reject             (payment; verify issues the Team ID) */
async function review(req) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  let body; try { body = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const { id, action, note } = body || {};
  const team = id && await store.getTeam(id);
  if (!team) return json(404, { error: "Team not found." });
  team.payment ||= { status: "none" };

  switch (action) {
    case "approve": team.round1 = "approved"; break;
    case "reject":
      if (team.payment.status === "verified") return json(409, { error: "This team's payment is already verified. It can't be rejected now." });
      team.round1 = "rejected"; break;
    case "reset":
      if (team.payment.status === "verified") return json(409, { error: "This team's payment is already verified." });
      team.round1 = "under_review"; break;
    case "pay_verify":
      if (team.payment.status !== "submitted") return json(409, { error: "There's no submitted payment to verify." });
      team.payment.status = "verified"; team.payment.verifiedAt = new Date().toISOString(); team.payment.note = null;
      if (!team.teamId) team.teamId = formatTeamId(await store.nextTeamNumber());          // permanent once issued
      break;
    case "pay_reject":
      if (team.payment.status !== "submitted") return json(409, { error: "There's no submitted payment to reject." });
      team.payment.status = "rejected"; team.payment.note = String(note || "").slice(0, 200) || "Payment could not be verified. Please check and submit again.";
      break;
    default: return json(400, { error: "Unknown action." });
  }
  team.reviewedAt = new Date().toISOString();
  team.reviewedBy = auth.adminEmail(req) || "admin";
  return json(200, { team: strip(await store.updateTeam(team)) });
}

/* POST /api/manage/login  { email, password } → sets session cookie (env super_admin OR DB RBAC user) */
async function login(req) {
  if (!auth.configured()) return json(500, { error: "Admin login isn't configured on the server yet." });
  const ip = clientIp(req);
  if (auth.tooMany(ip)) return json(429, { error: "Too many attempts. Try again in 10 minutes." });
  let b; try { b = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const email = String(b?.email || "").trim().toLowerCase();
  const password = String(b?.password || "");

  // 1. Primary Super Admin from environment variables
  const okEmail = auth.safeEq(email, String(process.env.ADMIN_EMAIL).trim().toLowerCase());
  const okPass = auth.verifyPassword(password, process.env.ADMIN_PASSWORD_HASH);
  if (okEmail && okPass) {
    auth.clearFails(ip);
    const sessionUser = { id: "env-super-admin", email, name: "Super Admin", role: "super_admin", venueIds: [], judgeId: null };
    return { status: 200, jsonBody: { ok: true, email, name: sessionUser.name, role: sessionUser.role, venueIds: [] }, headers: { "Set-Cookie": auth.cookie(auth.makeSession(sessionUser), auth.TTL_S), "Cache-Control": "no-store" } };
  }

  // 2. Staff users stored in database (organizer, venue_volunteer, evaluator, additional super_admin)
  const users = await store.listDocs("user");
  const u = users.find(x => x.email === email && x.active !== false);
  if (u && auth.verifyPassword(password, u.passwordHash)) {
    auth.clearFails(ip);
    await ops.auditLog({ id: u.id, e: u.email, r: u.role }, "auth.login", "user", u.id, `Signed in (${u.role})`);
    return {
      status: 200,
      jsonBody: { ok: true, email: u.email, name: u.name, role: u.role, venueIds: u.venueIds || [], judgeId: u.judgeId || null },
      headers: { "Set-Cookie": auth.cookie(auth.makeSession(u), auth.TTL_S), "Cache-Control": "no-store" },
    };
  }

  auth.noteFail(ip);
  return json(401, { error: "Wrong email or password." });
}
async function logout() { return { status: 200, jsonBody: { ok: true }, headers: { "Set-Cookie": auth.cookie("", 0), "Cache-Control": "no-store" } }; }
async function me(req) {
  const s = auth.getSession(req);
  return s ? json(200, { id: s.id, email: s.e, name: s.n || s.e, role: s.r || "super_admin", venueIds: s.v || [], judgeId: s.j || null }) : json(401, { error: "Not signed in." });
}


/* ------------------------------------------------------------------ */
/* Abstract evaluation (admin only) */
const ev = require("./evaluate");
/* GET /api/manage/eval-config */
async function evalConfig(req) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  return json(200, { configured: ev.configured(), criteria: ev.CRITERIA.map(({ key, name, max, desc }) => ({ key, name, max, desc })), total: ev.TOTAL });
}
/* POST /api/manage/evaluate  { id } */
async function evaluateAbstract(req) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  let body; try { body = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const team = body && body.id && await store.getTeam(body.id);
  if (!team) return json(404, { error: "Team not found." });
  if (!team.abstract || !team.abstract.blobName) return json(404, { error: "This team has no abstract file." });
  if (!ev.configured()) return json(503, { error: "The evaluation engine isn't set up: add GROQ_API_KEYS in Vercel, then redeploy." });
  let result;
  try {
    const pdf = await store.readFile(team.abstract.blobName);
    result = await ev.evaluateTeam(team, pdf);
  } catch (e) {
    return json(e.status || 500, { error: e.status ? e.message : "Evaluation failed: " + (e.message || "unknown error") });
  }
  const fresh = await store.getTeam(team.id);          // re-read so a concurrent admin action isn't overwritten
  fresh.evaluation = { ...result, at: new Date().toISOString(), by: auth.adminEmail ? auth.adminEmail(req) : "admin" };
  return json(200, { team: strip(await store.updateTeam(fresh)) });
}

/* POST /api/manage/evaluate-manual  { id, scores: { key: number }, summary } — an organiser scores the abstract by hand */
async function evaluateManual(req) {
  if (!isAdmin(req)) return json(401, { error: "Please sign in." });
  let body; try { body = await req.json(); } catch { return json(400, { error: "Bad request." }); }
  const team = body && body.id && await store.getTeam(body.id);
  if (!team) return json(404, { error: "Team not found." });
  const given = (body.scores && typeof body.scores === "object") ? body.scores : {};
  const scores = [];
  for (const c of ev.CRITERIA) {
    const v = Number(given[c.key]);
    if (!Number.isInteger(v) || v < 0 || v > c.max) return json(400, { error: `Give "${c.name}" a whole number from 0 to ${c.max}.` });
    scores.push({ key: c.key, name: c.name, max: c.max, score: v, reason: "" });
  }
  const summary = String(body.summary || "").replace(/\s+/g, " ").trim().slice(0, 900);
  const fresh = await store.getTeam(team.id);
  fresh.evaluation = {
    scores, total: scores.reduce((t, c) => t + c.score, 0), max: ev.TOTAL,
    domainVerdict: "", summary, strengths: [], improvements: [],
    model: "manual", source: "manual", manual: true,
    at: new Date().toISOString(), by: auth.adminEmail ? auth.adminEmail(req) : "admin",
  };
  return json(200, { team: strip(await store.updateTeam(fresh)) });
}

module.exports = { evalConfig, evaluateAbstract, evaluateManual, register, manualRegister, teamStatus, teamRsvp, teamSubmission, teamTicket, updateTeam, submitPayment, listTeams, deleteRegistration, getAbstract, getPaymentProof, review, login, logout, me, formatTeamId, FEE_PER_MEMBER };
