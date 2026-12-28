// Single Vercel function for the whole backend (Hobby plan allows max 12 functions per deployment).
// vercel.json rewrites every /api/* request here; Vercel keeps the original path in req.url.
// Forgive common copy-paste mistakes in the two Azure connection strings (spaces, quotes, "NAME=" pasted in front).
for (const k of ["COSMOS_CONNECTION", "STORAGE_CONNECTION"]) {
  let v = process.env[k]; if (!v) continue;
  v = v.trim().replace(/^['"]+|['"]+$/g, "").trim();
  if (v.startsWith(k + "=")) v = v.slice(k.length + 1).trim();
  process.env[k] = v;
}

let h, ops, adapt, bootError = null;
try { h = require("./_lib/handlers"); ops = require("./_lib/ops"); adapt = require("./_lib/vercel"); }
catch (e) { bootError = e; console.error("Backend failed to start:", e); }

const send = (res, code, obj) => { res.statusCode = code; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj)); };

/* GET /api/health — shows active database mode (Turso permanent SQLite, Azure, or local preview) and connectivity */
async function health(req, res) {
  const has = k => !!(process.env[k] && String(process.env[k]).trim());
  const mode = process.env.TURSO_DATABASE_URL ? "turso"
    : (process.env.COSMOS_CONNECTION && process.env.STORAGE_CONNECTION) ? "azure"
    : process.env.ALLOW_PREVIEW_SQLITE === "1" ? "preview_sqlite" : "unconfigured";
  const out = { ok: false, mode, persistent: mode === "turso" || mode === "azure", database: "not checked", fileStorage: "not checked" };
  if (bootError) { out.database = out.fileStorage = "backend failed to start: " + bootError.message; return send(res, 500, out); }
  if (mode === "turso") {
    try {
      const store = require("./_lib/store");
      await store.listDocs("config");
      out.database = "connected (Turso permanent SQLite)";
      out.fileStorage = "connected (SQLite file_blobs)";
      out.ok = has("ADMIN_EMAIL") && has("ADMIN_PASSWORD_HASH") && has("SESSION_SECRET");
      return send(res, out.ok ? 200 : 500, out);
    } catch (e) {
      out.database = "error: " + String(e.message || e).slice(0, 220);
      return send(res, 500, out);
    }
  }
  if (mode === "preview_sqlite") {
    out.database = "connected (ephemeral /tmp SQLite — NOT permanent on Vercel)";
    out.fileStorage = "ephemeral /tmp";
    out.ok = has("ADMIN_EMAIL") && has("ADMIN_PASSWORD_HASH") && has("SESSION_SECRET");
    return send(res, out.ok ? 200 : 500, out);
  }
  const REQUIRED = ["COSMOS_CONNECTION","STORAGE_CONNECTION","ADMIN_EMAIL","ADMIN_PASSWORD_HASH","SESSION_SECRET","PAYMENT_UPI_ID"];
  const env = {};
  for (const k of REQUIRED) env[k] = has(k) ? "set" : "MISSING";
  env.PAYMENT_PAYEE_NAME = has("PAYMENT_PAYEE_NAME") ? "set" : "optional (using ORIGIN SPEC)";
  out.env = env;
  const why = e => ((e && (e.code || e.statusCode || e.name)) || "") + " " + String((e && e.message) || e).split("\n")[0].slice(0, 220);
  const limit = (p, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what + " did not answer within 10 s (wrong account name, region blocked, or firewall)")), 10000))]);
  await Promise.all([(async () => { try {
    const { CosmosClient } = require("@azure/cosmos");
    const c = new CosmosClient(process.env.COSMOS_CONNECTION);
    await limit((async () => {
      const { database } = await c.databases.createIfNotExists({ id: process.env.COSMOS_DATABASE || "hackathon2" });
      await database.containers.createIfNotExists({ id: "teams", partitionKey: { paths: ["/id"] } });
    })(), "Cosmos DB");
    out.database = "connected";
  } catch (e) { out.database = "error: " + why(e); } })(), (async () => { try {
    const { BlobServiceClient } = require("@azure/storage-blob");
    const blobs = BlobServiceClient.fromConnectionString(process.env.STORAGE_CONNECTION);
    out.storageAccount = blobs.accountName;
    await limit(blobs.getContainerClient(process.env.ABSTRACT_CONTAINER || "abstracts").createIfNotExists(), "Blob storage");
    out.fileStorage = "connected";
  } catch (e) { out.fileStorage = "error: " + why(e); } })()]);
  out.ok = REQUIRED.every(k => env[k] === "set") && out.database === "connected" && out.fileStorage === "connected";
  return send(res, out.ok ? 200 : 500, out);
}

const ROUTES = bootError ? {} : {
  // Existing registration & team portal endpoints
  "/api/register":                    adapt(h.register,              ["POST"]),
  "/api/team/status":                 adapt(h.teamStatus,            ["POST"]),
  "/api/team/update":                 adapt(h.updateTeam,            ["POST"]),
  "/api/team/payment":                adapt(h.submitPayment,         ["POST"]),
  "/api/team/rsvp":                   adapt(h.teamRsvp,              ["POST"]),
  "/api/team/submission":             adapt(h.teamSubmission,        ["POST"]),
  "/api/team/tickets":                adapt(h.teamTicket,            ["POST"]),

  // Existing auth & registration management endpoints
  "/api/manage/login":                adapt(h.login,                 ["POST"]),
  "/api/manage/logout":               adapt(h.logout,                ["POST"]),
  "/api/manage/me":                   adapt(h.me,                    ["GET"]),
  "/api/manage/teams":                adapt(h.listTeams,             ["GET"]),
  "/api/manage/team":                 adapt(h.deleteRegistration,    ["DELETE"]),
  "/api/manage/register":             adapt(h.manualRegister,        ["POST"]),
  "/api/manage/review":               adapt(h.review,                ["POST"]),
  "/api/manage/abstract":             adapt(h.getAbstract,           ["GET"]),
  "/api/manage/payment-proof":        adapt(h.getPaymentProof,       ["GET"]),
  "/api/manage/eval-config":          adapt(h.evalConfig,            ["GET"]),
  "/api/manage/evaluate":             adapt(h.evaluateAbstract,      ["POST"]),
  "/api/manage/evaluate-manual":      adapt(h.evaluateManual,        ["POST"]),

  // Public live feed & certificate verification
  "/api/public/event":                adapt(ops.publicEvent,         ["GET"]),
  "/api/public/verify-certificate":   adapt(ops.verifyCertificatePublic, ["GET"]),
  "/api/public/certificate-pdf":      adapt(ops.downloadCertificatePdf,  ["GET"]),

  // Organizer Command Center Overview & Settings
  "/api/ops/overview":                adapt(ops.overview,            ["GET"]),
  "/api/ops/config":                  adapt(req => req.method === "GET" ? ops.getConfigRoute(req) : ops.updateConfigRoute(req), ["GET", "PATCH", "POST"]),
  "/api/ops/audit":                   adapt(ops.listAudit,           ["GET"]),
  "/api/ops/backup":                  adapt(ops.downloadBackup,      ["GET"]),
  "/api/ops/export":                  adapt(ops.exportReport,        ["GET"]),

  // Users & Roles (super_admin)
  "/api/ops/users":                   adapt(req => req.method === "GET" ? ops.listUsers(req) : req.method === "POST" ? ops.createUser(req) : req.method === "PATCH" ? ops.updateUser(req) : ops.deleteUser(req), ["GET", "POST", "PATCH", "DELETE"]),

  // Venues & Allocation
  "/api/ops/venues":                  adapt(req => req.method === "GET" ? ops.listVenues(req) : req.method === "DELETE" ? ops.deleteVenue(req) : ops.saveVenue(req), ["GET", "POST", "PATCH", "DELETE"]),
  "/api/ops/venues/allocate":         adapt(ops.allocateVenue,       ["POST"]),
  "/api/ops/venues/entry":            adapt(ops.markVenueEntry,      ["POST"]),

  // Accommodation Rooms
  "/api/ops/rooms":                   adapt(req => req.method === "GET" ? ops.listRooms(req) : req.method === "DELETE" ? ops.deleteRoom(req) : ops.saveRoom(req), ["GET", "POST", "PATCH", "DELETE"]),
  "/api/ops/rooms/allocate":          adapt(ops.allocateRoom,        ["POST"]),
  "/api/ops/rooms/checkinout":        adapt(ops.roomCheckInOut,      ["POST"]),
  "/api/ops/rooms/status":            adapt(ops.updateAccommodationStatus, ["POST"]),

  // QR Attendance & Offline Sync
  "/api/ops/attendance":              adapt(ops.listAttendance,      ["GET"]),
  "/api/ops/attendance/scan":         adapt(ops.scanAttendance,      ["POST"]),
  "/api/ops/attendance/manual":       adapt(ops.manualAttendance,    ["POST"]),
  "/api/ops/attendance/sync":         adapt(ops.syncOfflineAttendance, ["POST"]),

  // Shortlisting & RSVP
  "/api/ops/shortlist":               adapt(req => req.method === "GET" ? ops.getShortlist(req) : ops.updateShortlist(req), ["GET", "POST"]),

  // Announcements
  "/api/ops/announcements":           adapt(req => req.method === "GET" ? ops.listAnnouncements(req) : req.method === "DELETE" ? ops.deleteAnnouncement(req) : ops.saveAnnouncement(req), ["GET", "POST", "PATCH", "DELETE"]),

  // Help Desk & Incidents
  "/api/ops/tickets":                 adapt(req => req.method === "GET" ? ops.listTickets(req) : req.method === "POST" ? ops.createTicketAdmin(req) : ops.updateTicket(req), ["GET", "POST", "PATCH"]),

  // Project Submissions
  "/api/ops/submissions":             adapt(ops.listSubmissions,     ["GET"]),
  "/api/ops/submissions/reopen":      adapt(ops.reopenSubmission,    ["POST"]),

  // Judges & Mentors + Mobile Scoring
  "/api/ops/judges":                  adapt(req => req.method === "GET" ? ops.listJudges(req) : req.method === "DELETE" ? ops.deleteJudge(req) : ops.saveJudge(req), ["GET", "POST", "PATCH", "DELETE"]),
  "/api/ops/judges/autobalance":      adapt(ops.autoBalanceJudges,   ["POST"]),
  "/api/judge/assigned":              adapt(ops.judgeAssigned,       ["GET"]),
  "/api/judge/conflict":              adapt(ops.judgeDeclareConflict,["POST"]),
  "/api/judge/score":                 adapt(ops.judgeSubmitScore,    ["POST"]),

  // Scoreboards
  "/api/ops/scoreboards/abstract":    adapt(ops.getAbstractScoreboard, ["GET"]),
  "/api/ops/scoreboards/abstract-score": adapt(ops.saveAbstractEvaluatorScore, ["POST"]),
  "/api/ops/scoreboards/hackathon":   adapt(ops.getHackathonScoreboard, ["GET"]),
  "/api/ops/scoreboards/control":     adapt(ops.freezeOrPublishBoard, ["POST"]),

  // Organizer Checklist
  "/api/ops/tasks":                   adapt(req => req.method === "GET" ? ops.listTasks(req) : req.method === "DELETE" ? ops.deleteTask(req) : ops.saveTask(req), ["GET", "POST", "PATCH", "DELETE"]),

  // Food & Kit Distribution
  "/api/ops/distribution":            adapt(ops.listDistribution,    ["GET"]),
  "/api/ops/distribution/categories": adapt(ops.saveDistCategory,    ["POST", "PATCH"]),
  "/api/ops/distribution/scan":       adapt(ops.scanDistribution,    ["POST"]),

  // Volunteers
  "/api/ops/volunteers":              adapt(req => req.method === "GET" ? ops.listVolunteers(req) : req.method === "DELETE" ? ops.deleteVolunteer(req) : ops.saveVolunteer(req), ["GET", "POST", "PATCH", "DELETE"]),

  // Certificates
  "/api/ops/certificates":            adapt(ops.listCertificates,    ["GET"]),
  "/api/ops/certificates/generate":   adapt(ops.generateCertificates,["POST"]),
  "/api/ops/certificates/pdf":        adapt(ops.downloadCertificatePdf, ["GET"]),
};
module.exports = (req, res) => {
  const u = new URL(req.url || "/", "http://x");
  let path = u.pathname.replace(/\/+$/, "");
  const r = u.searchParams.get("__route");                        // set by the vercel.json rewrite
  if (r && !ROUTES[path]) path = "/api/" + r.replace(/^\/+|\/+$/g, "");
  if (path === "/api/health") return health(req, res);
  if (bootError) {
    let hint = "";
    if (/COSMOS_CONNECTION and STORAGE_CONNECTION/i.test(bootError.message)) hint = " Add COSMOS_CONNECTION and STORAGE_CONNECTION (or ALLOW_PREVIEW_SQLITE=1 for temporary demo mode) in Vercel → Settings → Environment Variables, then redeploy.";
    else if (/STORAGE|Blob|SAS|DefaultEndpointsProtocol|Invalid URL/i.test(bootError.message)) hint = " Check STORAGE_CONNECTION in Vercel: copy the full 'Connection string' from Azure → Storage account → Access keys → key1, then redeploy.";
    else if (/Cosmos|connection string/i.test(bootError.message)) hint = " Check COSMOS_CONNECTION in Vercel: copy the full 'PRIMARY CONNECTION STRING' from Azure → Cosmos DB → Keys, then redeploy.";
    else hint = " Fix the settings in Vercel, then redeploy.";
    return send(res, 500, { error: "The server isn't set up yet: " + bootError.message.replace(/\.+$/, "") + "." + hint });
  }
  const route = ROUTES[path];
  if (!route) { res.statusCode = 404; res.setHeader("Content-Type", "application/json"); return res.end('{"error":"Not found"}'); }
  return route(req, res);
};
