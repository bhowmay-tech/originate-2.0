// Comprehensive end-to-end tests for ALL ORIGINATE 2.0 Command Center modules
// Run: node tests/ops.test.js
const fs = require("fs"), path = require("path"), assert = require("assert");
const TEST_DIR = path.join(__dirname, "..", ".localdata-ops-test");
fs.rmSync(TEST_DIR, { recursive: true, force: true });
process.env.LOCAL_DATA_DIR = TEST_DIR;
process.env.ADMIN_EMAIL = "origin@stpetershyd.com";
process.env.ADMIN_PASSWORD_HASH = require("../api/_lib/auth").hashPassword("super-secret-123");
process.env.SESSION_SECRET = "ops-test-secret-0123456789abcdef0123456789abcdef";
process.env.PAYMENT_UPI_ID = "test@upi";

const h = require("../api/_lib/handlers");
const ops = require("../api/_lib/ops");

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const req = (url, method = "GET", body, cookie) => new Request("http://localhost:3000" + url, {
  method,
  headers: {
    ...(body ? { "content-type": "application/json" } : {}),
    ...(cookie ? { cookie } : {}),
  },
  body: body ? JSON.stringify(body) : undefined,
});
const makeReg = (idx, teamName) => {
  const m = i => ({ name: `User ${idx}-${i}`, rollNo: `22BK1A${idx}${i}`, email: `u${idx}_${i}@spec.edu`, mobile: `9${idx}${String(i).padStart(8, "0")}`, year: "3rd", college: "SPEC" });
  const fd = new FormData();
  fd.append("data", JSON.stringify({ acceptedTerms: true, termsVersion: "v1", teamName, teamSize: 3, domain: "Agentic AI & Autonomous Systems", ideaTitle: `Project Idea ${teamName}`, members: [m(1), m(2), m(3)] }));
  fd.append("abstract", new Blob([PDF], { type: "application/pdf" }), "abs.pdf");
  return h.register(new Request("http://localhost:3000/api/register", { method: "POST", body: fd }));
};

let pass = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); pass++; console.log("  ✓", msg); };

(async () => {
  // 1. Login as primary Super Admin
  let r = await h.login(req("/api/manage/login", "POST", { email: "origin@stpetershyd.com", password: "super-secret-123" }));
  ok(r.status === 200 && r.jsonBody.role === "super_admin", "Super Admin logs in with role=super_admin");
  const saCookie = r.headers["Set-Cookie"].split(";")[0];

  // Register 2 teams & approve both
  await makeReg(1, "Alpha Squad");
  await makeReg(2, "Beta Builders");
  let list = await h.listTeams(req("/api/manage/teams", "GET", null, saCookie));
  const [t2, t1] = list.jsonBody.teams;
  await h.review(req("/api/manage/review", "POST", { id: t1.id, action: "approve" }, saCookie));
  await h.review(req("/api/manage/review", "POST", { id: t2.id, action: "approve" }, saCookie));

  // Manual abstract scores
  await h.evaluateManual(req("/api/manage/evaluate-manual", "POST", { id: t1.id, scores: { problem:4, innovation:4, technical:3, feasibility:4, impact:3, domain:5 }, summary: "Strong" }, saCookie));
  await h.evaluateManual(req("/api/manage/evaluate-manual", "POST", { id: t2.id, scores: { problem:3, innovation:2, technical:3, feasibility:3, impact:3, domain:4 }, summary: "Good" }, saCookie));

  // 2. Create Venue with capacity = 1 and test STRICT capacity enforcement
  r = await ops.saveVenue(req("/api/ops/venues", "POST", { name: "Lab A", capacity: 1, building: "Block C" }, saCookie));
  ok(r.status === 201, "venue created");
  const venueA = r.jsonBody.venue;

  r = await ops.allocateVenue(req("/api/ops/venues/allocate", "POST", { teamDocId: t1.id, venueId: venueA.id }, saCookie));
  ok(r.status === 200, "team 1 allocated to Lab A (1/1)");

  let capFailed = false;
  try {
    r = await ops.allocateVenue(req("/api/ops/venues/allocate", "POST", { teamDocId: t2.id, venueId: venueA.id }, saCookie));
    capFailed = r.status === 409;
  } catch (e) { capFailed = e.status === 409; }
  ok(capFailed, "venue capacity strictly enforced (blocks 2nd team in cap-1 venue)");

  // Create Venue B for team 2
  r = await ops.saveVenue(req("/api/ops/venues", "POST", { name: "Lab B", capacity: 5 }, saCookie));
  const venueB = r.jsonBody.venue;
  await ops.allocateVenue(req("/api/ops/venues/allocate", "POST", { teamDocId: t2.id, venueId: venueB.id }, saCookie));

  // 3. Create Accommodation Room with capacity = 2 and test STRICT capacity enforcement
  r = await ops.saveRoom(req("/api/ops/rooms", "POST", { roomNumber: "A-101", capacity: 2, block: "Hostel A", category: "boys" }, saCookie));
  const room1 = r.jsonBody.room;
  r = await ops.allocateRoom(req("/api/ops/rooms/allocate", "POST", { roomId: room1.id, teamDocId: t1.id, memberIndices: [0, 1] }, saCookie));
  ok(r.status === 200, "2 members allocated to room A-101 (2/2)");

  let roomCapFailed = false;
  try {
    r = await ops.allocateRoom(req("/api/ops/rooms/allocate", "POST", { roomId: room1.id, teamDocId: t1.id, memberIndices: [2] }, saCookie));
    roomCapFailed = r.status === 409;
  } catch (e) { roomCapFailed = e.status === 409; }
  ok(roomCapFailed, "accommodation room capacity strictly enforced");

  r = await ops.roomCheckInOut(req("/api/ops/rooms/checkinout", "POST", { roomId: room1.id, teamDocId: t1.id, memberIndex: 0, action: "checkin" }, saCookie));
  ok(r.status === 200 && !!r.jsonBody.room.allocations[0].checkInAt, "room check-in timestamp recorded");

  // 4. RBAC: Create organizer, venue_volunteer (scoped to Lab A), and evaluator
  r = await ops.createUser(req("/api/ops/users", "POST", { name: "Vol One", email: "vol@spec.edu", password: "password1", role: "venue_volunteer", venueIds: [venueA.id] }, saCookie));
  ok(r.status === 201, "venue volunteer account created");
  r = await h.login(req("/api/manage/login", "POST", { email: "vol@spec.edu", password: "password1" }));
  const volCookie = r.headers["Set-Cookie"].split(";")[0];

  r = await ops.listRooms(req("/api/ops/rooms", "GET", null, volCookie));
  ok(r.status === 403, "volunteer blocked from accommodation room details (403)");
  r = await ops.listUsers(req("/api/ops/users", "GET", null, volCookie));
  ok(r.status === 403, "volunteer blocked from user management (403)");
  r = await ops.listVenues(req("/api/ops/venues", "GET", null, volCookie));
  ok(r.status === 200 && r.jsonBody.venues.length === 1 && r.jsonBody.venues[0].id === venueA.id, "volunteer sees ONLY assigned venue");
  const vt = r.jsonBody.venues[0].teams[0];
  ok(!vt.members[0].mobile && !vt.members[0].email, "volunteer view redacts member phone & email");

  r = await ops.exportReport(req("/api/ops/export?type=participants&format=csv", "GET", null, volCookie));
  ok(r.status === 403, "volunteer blocked from exporting PII participant list");

  // 5. QR Passes, Attendance, Duplicate Detection, Incomplete Flag & Offline Sync
  const t1Status = await h.teamStatus(req("/api/team/status", "POST", { teamName: t1.teamName, leaderName: t1.members[0].name, email: t1.leaderEmail }));
  ok(t1Status.status === 200 && t1Status.jsonBody.team.passes.length === 3 && /^QR-[A-F0-9]{20}$/.test(t1Status.jsonBody.team.passes[0].token), "team dashboard returns opaque QR passes for every member");
  const tok0 = t1Status.jsonBody.team.passes[0].token;
  const tok1 = t1Status.jsonBody.team.passes[1].token;

  r = await ops.scanAttendance(req("/api/ops/attendance/scan", "POST", { token: tok0, checkpoint: "gate" }, volCookie));
  ok(r.status === 200 && !r.jsonBody.duplicate && r.jsonBody.incompleteTeam === true, "first member QR scan succeeds and flags incomplete team");
  r = await ops.scanAttendance(req("/api/ops/attendance/scan", "POST", { token: tok0, checkpoint: "gate" }, volCookie));
  ok(r.status === 200 && r.jsonBody.duplicate === true, "duplicate QR scan detected and blocked");

  r = await ops.syncOfflineAttendance(req("/api/ops/attendance/sync", "POST", { entries: [
    { offlineSyncId: "off-1", token: tok0, checkpoint: "gate" },
    { offlineSyncId: "off-2", token: tok1, checkpoint: "gate" },
  ] }, volCookie));
  ok(r.status === 200 && r.jsonBody.synced === 1 && r.jsonBody.duplicates === 1, "offline batch sync merges new scan and deduplicates existing scan");

  // 6. Food & Kit Distribution duplicate prevention & stock decrement
  r = await ops.scanDistribution(req("/api/ops/distribution/scan", "POST", { categoryId: "cat-kit", token: tok0 }, volCookie));
  ok(r.status === 200 && !r.jsonBody.duplicate, "kit issued on first QR scan");
  r = await ops.scanDistribution(req("/api/ops/distribution/scan", "POST", { categoryId: "cat-kit", token: tok0 }, volCookie));
  ok(r.status === 200 && r.jsonBody.duplicate === true, "double kit collection blocked");

  // 7. RSVP & Help Desk & Announcements
  r = await h.teamRsvp(req("/api/team/rsvp", "POST", { teamName: t1.teamName, leaderName: t1.members[0].name, email: t1.leaderEmail, status: "confirmed", members: [{ needsAccommodation: true, gender: "boys", dietary: "jain" }, { needsAccommodation: false, dietary: "veg" }, { needsAccommodation: false, dietary: "non_veg" }] }));
  ok(r.status === 200 && r.jsonBody.rsvp.status === "confirmed", "team RSVP confirmed with food & accommodation needs");

  r = await h.teamTicket(req("/api/team/tickets", "POST", { teamName: t1.teamName, leaderName: t1.members[0].name, email: t1.leaderEmail, category: "wifi", priority: "high", description: "Router down near table 4" }));
  ok(r.status === 201 && /^TKT-\d{3}$/.test(r.jsonBody.ticket.ticketId), "team help desk ticket created with TKT-### ID");

  r = await ops.saveAnnouncement(req("/api/ops/announcements", "POST", { title: "Opening Keynote", body: "Starts in 10 mins at Main Hall", audience: "all", priority: "urgent", status: "published", scheduleChange: true }, saCookie));
  ok(r.status === 200, "announcement published");
  r = await ops.publicEvent();
  ok(r.status === 200 && r.jsonBody.announcements.length === 1, "public homepage receives published announcement");

  // 8. Project Submission Deadline Lock & Reopen with Audit Reason
  r = await h.teamSubmission(req("/api/team/submission", "POST", { teamName: t1.teamName, leaderName: t1.members[0].name, email: t1.leaderEmail, repoUrl: "https://github.com/spec/alpha", demoUrl: "https://alpha.demo", description: "Autonomous agent platform built for ORIGINATE 2.0" }));
  ok(r.status === 200, "project submission accepted before deadline");

  await ops.updateConfigRoute(req("/api/ops/config", "PATCH", { submissionDeadline: "2020-01-01T00:00:00Z" }, saCookie));
  r = await h.teamSubmission(req("/api/team/submission", "POST", { teamName: t1.teamName, leaderName: t1.members[0].name, email: t1.leaderEmail, repoUrl: "https://github.com/spec/alpha2", description: "Late edit attempt after lock" }));
  ok(r.status === 409, "server-side deadline strictly blocks late submission");

  r = await ops.reopenSubmission(req("/api/ops/submissions/reopen", "POST", { teamDocId: t1.id, reason: "Approved extension for Wi-Fi outage" }, saCookie));
  ok(r.status === 200, "organizer reopens locked submission with mandatory reason");

  r = await h.teamSubmission(req("/api/team/submission", "POST", { teamName: t1.teamName, leaderName: t1.members[0].name, email: t1.leaderEmail, repoUrl: "https://github.com/spec/alpha2", description: "Approved resubmission within reopened window" }));
  ok(r.status === 200, "team submits within reopened window");

  // 9. Judge Allocation, Conflict of Interest, Private Drafts & Reason-Gated Score Edits
  r = await ops.saveJudge(req("/api/ops/judges", "POST", { name: "Dr. Jury", email: "jury@spec.edu", kind: "judge", venueIds: [] }, saCookie));
  const jdg = r.jsonBody.judge;
  await ops.createUser(req("/api/ops/users", "POST", { name: "Dr. Jury", email: "jury@spec.edu", password: "password1", role: "evaluator", judgeId: jdg.id }, saCookie));
  await ops.autoBalanceJudges(req("/api/ops/judges/autobalance", "POST", { judgesPerTeam: 1 }, saCookie));

  r = await h.login(req("/api/manage/login", "POST", { email: "jury@spec.edu", password: "password1" }));
  const jCookie = r.headers["Set-Cookie"].split(";")[0];

  // Draft score must NOT appear on hackathon scoreboard
  r = await ops.judgeSubmitScore(req("/api/judge/score", "POST", { teamDocId: t1.id, status: "draft", scores: { innovation: 18, technical: 20, prototype: 20, ux: 12, impact: 12 } }, jCookie));
  ok(r.status === 201 && r.jsonBody.scorecard.status === "draft", "judge saves private draft");
  let hk = await ops.getHackathonScoreboard(req("/api/ops/scoreboards/hackathon", "GET", null, saCookie));
  ok(hk.jsonBody.rows.find(x => x.id === t1.id).evaluatorCount === 0, "private draft excluded from hackathon scoreboard");

  // Conflict of interest blocks scoring
  await ops.judgeDeclareConflict(req("/api/judge/conflict", "POST", { teamDocId: t2.id, conflict: true }, jCookie));
  r = await ops.judgeSubmitScore(req("/api/judge/score", "POST", { teamDocId: t2.id, status: "submitted", scores: { innovation: 10, technical: 10, prototype: 10, ux: 10, impact: 10 } }, jCookie));
  ok(r.status === 403, "conflict of interest strictly blocks judge scoring");

  // Submit & enforce reason on edit
  r = await ops.judgeSubmitScore(req("/api/judge/score", "POST", { teamDocId: t1.id, status: "submitted", scores: { innovation: 18, technical: 22, prototype: 22, ux: 13, impact: 13 } }, jCookie));
  ok(r.status === 200 && r.jsonBody.scorecard.status === "submitted", "judge submits final score");
  r = await ops.judgeSubmitScore(req("/api/judge/score", "POST", { teamDocId: t1.id, status: "submitted", scores: { innovation: 19, technical: 22, prototype: 22, ux: 13, impact: 13 } }, jCookie));
  ok(r.status === 400, "modifying submitted score without reason is rejected");
  r = await ops.judgeSubmitScore(req("/api/judge/score", "POST", { teamDocId: t1.id, status: "submitted", reason: "Re-checked live benchmark", scores: { innovation: 19, technical: 22, prototype: 22, ux: 13, impact: 13 } }, jCookie));
  ok(r.status === 200 && r.jsonBody.scorecard.history.length === 1, "score edit with reason preserves original in history");

  // Freeze required before publish
  r = await ops.freezeOrPublishBoard(req("/api/ops/scoreboards/control", "POST", { board: "hackathon", action: "publish" }, saCookie));
  ok(r.status === 409, "cannot publish rankings before freezing");
  await ops.freezeOrPublishBoard(req("/api/ops/scoreboards/control", "POST", { board: "hackathon", action: "freeze" }, saCookie));
  r = await ops.freezeOrPublishBoard(req("/api/ops/scoreboards/control", "POST", { board: "hackathon", action: "publish" }, saCookie));
  ok(r.status === 200, "super_admin freezes then publishes hackathon scoreboard");

  // 10. Checklist overdue detection
  r = await ops.saveTask(req("/api/ops/tasks", "POST", { title: "Print badges", assignee: "Ops", dueDate: "2020-01-01", priority: "high", status: "pending" }, saCookie));
  ok(r.status === 201, "checklist task created");
  r = await ops.listTasks(req("/api/ops/tasks", "GET", null, saCookie));
  ok(r.jsonBody.summary.overdue === 1, "overdue checklist task automatically flagged");

  // 11. Attendance-gated Certificate Issuance, PDF Generation & Public Verification
  r = await ops.generateCertificates(req("/api/ops/certificates/generate", "POST", { mode: "bulk_participants", certType: "participant" }, saCookie));
  ok(r.status === 200 && r.jsonBody.created.length === 2, "only the 2 attendance-verified members receive certificates (4 skipped)");
  const cert = r.jsonBody.created[0];
  r = await ops.verifyCertificatePublic(req(`/api/public/verify-certificate?id=${cert.verificationId}`));
  ok(r.status === 200 && r.jsonBody.valid === true, "public certificate verification confirms authentic ID");
  r = await ops.downloadCertificatePdf(req(`/api/public/certificate-pdf?verificationId=${cert.verificationId}`));
  ok(r.status === 200 && r.headers["Content-Type"] === "application/pdf" && r.body.subarray(0, 5).toString() === "%PDF-", "certificate PDF generated cleanly with pdf-lib");

  // 12. Real Excel (.xlsx) & CSV Exports + Audit Log + Backup
  r = await ops.exportReport(req("/api/ops/export?type=registrations&format=xlsx", "GET", null, saCookie));
  ok(r.status === 200 && r.headers["Content-Type"].includes("spreadsheetml") && r.body.length > 500, "Excel (.xlsx) export produces valid workbook");
  r = await ops.exportReport(req("/api/ops/export?type=hackathon_scoreboard&format=csv", "GET", null, saCookie));
  ok(r.status === 200 && r.body.toString("utf8").includes("Alpha Squad"), "CSV scoreboard export works");

  r = await ops.listAudit(req("/api/ops/audit", "GET", null, saCookie));
  ok(r.status === 200 && r.jsonBody.logs.length >= 10, `audit trail logged ${r.jsonBody.logs.length} critical actions`);

  r = await ops.downloadBackup(req("/api/ops/backup", "GET", null, saCookie));
  ok(r.status === 200 && JSON.parse(r.body).teams.length === 2, "full JSON database backup exported");

  r = await ops.overview(req("/api/ops/overview", "GET", null, saCookie));
  ok(r.status === 200 && r.jsonBody.kpis.totalTeams === 2 && r.jsonBody.kpis.certificatesIssued === 2, "Live Command Center overview returns real DB metrics");

  try { require("../database/database").closeDb(); } catch {}
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  console.log(`\nALL ${pass} OPERATIONS CHECKS PASSED!`);
})().catch(e => {
  try { require("../database/database").closeDb(); } catch {}
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  console.error("OPS TEST FAILED:", e);
  process.exit(1);
});
