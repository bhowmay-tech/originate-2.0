// API tests against the local store. Run: npm test
const fs = require("fs"), path = require("path"), assert = require("assert");
const TEST_DATA = path.join(__dirname, "..", ".localdata-api-test");
fs.rmSync(TEST_DATA, { recursive: true, force: true });
process.env.LOCAL_DATA_DIR = TEST_DATA;
const h = require("../api/_lib/handlers");
const store = require("../api/_lib/store");

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const member = (i, o = {}) => ({ name: `Person ${i}`, rollNo: `22BK1A05${String(i).padStart(2, "0")}`, email: `p${i}@spec.edu`, mobile: `98${String(i).padStart(8, "0")}`, year: "3rd", college: "SPEC Hyderabad", ...o });
const team = (o = {}) => ({ acceptedTerms: true, termsVersion: "2026-11-29", teamName: "Byte Club", teamSize: 3, members: [member(1), member(2), member(3)], domain: "ClimateTech & Energy Innovation", ideaTitle: "Smart waste sorting with vision", ...o });
const reg = (data, file = PDF, name = "abs.pdf") => {
  const fd = new FormData(); fd.append("data", JSON.stringify(data));
  if (file) fd.append("abstract", new Blob([file], { type: "application/pdf" }), name);
  return h.register(new Request("http://x/api/register", { method: "POST", body: fd }));
};
const manualReg = (data, file = PDF, headers = {}) => {
  const fd = new FormData(); fd.append("data", JSON.stringify(data));
  if (file) fd.append("abstract", new Blob([file], { type: "application/pdf" }), "manual-abstract.pdf");
  return h.manualRegister(new Request("http://x/api/manage/register", { method: "POST", headers, body: fd }));
};
const admin = (url, init = {}) => new Request("http://x" + url, init);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };

(async () => {
  let r = await reg(team()); ok(r.status === 201 && r.jsonBody.status === "under_review" && /^[0-9A-F]{8}$/.test(r.jsonBody.reference), "valid team registration returns a reference code");
  { const t0 = (await store.listTeams())[0];
    ok(t0.ref === r.jsonBody.reference, "registration stores the returned reference code");
    ok(t0.terms && t0.terms.accepted === true && t0.terms.version === "2026-11-29" && /^\d{4}-/.test(t0.terms.at), "the team's acceptance of the rules is recorded with version and time"); }
  r = await reg(team({ members: [member(9), member(2), member(3)] })); ok(r.status === 409, "duplicate team name blocked");
  r = await reg(team({ teamName: "Other", members: [member(1), member(5), member(6)] })); ok(r.status === 409, "duplicate leader email blocked");
  r = await reg(team({ teamName: "Fours", teamSize: 4 })); ok(r.status === 400, "member count must match team size");
  r = await reg(team({ teamName: "Dupes", members: [member(1, { email: "a@b.co" }), member(2, { email: "a@b.co" }), member(3)] })); ok(r.status === 400 && /different email/.test(r.jsonBody.error), "same email twice in a team blocked");
  r = await reg(team({ teamName: "BadYear", members: [member(11, { year: "5th" }), member(12), member(13)] })); ok(r.status === 400, "invalid year rejected");
  r = await reg(team({ teamName: "NoPdf", members: [member(21), member(22), member(23)] }), Buffer.from("hello"), "a.pdf"); ok(r.status === 400 && /PDF/.test(r.jsonBody.error), "non-PDF upload rejected");
  r = await reg(team({ teamName: "NoFile", members: [member(31), member(32), member(33)] }), null); ok(r.status === 400, "missing abstract rejected");
  r = await reg(team({ teamName: "Big", members: [member(41), member(42), member(43)] }), Buffer.concat([PDF, Buffer.alloc(4 * 1024 * 1024)])); ok(r.status === 400 && /4 MB/.test(r.jsonBody.error), "abstract over 4 MB rejected");
  r = await reg(team({ teamName: "NoDomain", domain: "", members: [member(51), member(52), member(53)] })); ok(r.status === 400 && /domain/i.test(r.jsonBody.error), "registration without a domain rejected");
  r = await reg(team({ teamName: "NoRoll", members: [member(71, { rollNo: "" }), member(72), member(73)] })); ok(r.status === 400 && /roll number/i.test(r.jsonBody.error), "missing roll number rejected");
  r = await reg(team({ teamName: "NoTerms", acceptedTerms: false, members: [member(83), member(84), member(85)] })); ok(r.status === 400 && /rules & terms/i.test(r.jsonBody.error), "registration without accepting the rules is rejected");
  r = await reg(team({ teamName: "BadPhone", members: [member(74, { mobile: "12345" }), member(75), member(76)] })); ok(r.status === 400 && /mobile/i.test(r.jsonBody.error), "invalid mobile number rejected");
  r = await reg(team({ teamName: "SamePhone", members: [member(77, { mobile: "9876543210" }), member(78, { mobile: "+91 98765-43210" }), member(79)] })); ok(r.status === 400 && /different mobile/i.test(r.jsonBody.error), "two members can't share a mobile number");
  r = await reg(team({ teamName: "SameRoll", members: [member(80, { rollNo: "22BK1A0599" }), member(81, { rollNo: "22bk1a0599" }), member(82)] })); ok(r.status === 400 && /same roll number/i.test(r.jsonBody.error), "two members from one college can't share a roll number");
  r = await reg(team({ teamName: "FakeDomain", domain: "Underwater Basket Weaving", members: [member(61), member(62), member(63)] })); ok(r.status === 400 && /domain/i.test(r.jsonBody.error), "made-up domain rejected");
  r = await reg(team({ teamName: "Five Stack", teamSize: 5, members: [1,2,3,4,5].map(i => member(50 + i, { year: ["1st","2nd","3rd","4th","1st"][i-1] })) })); ok(r.status === 201, "5-member team registers");

  process.env.ADMIN_EMAIL = "origin@stpetershyd.com";
  process.env.ADMIN_PASSWORD_HASH = require("../api/_lib/auth").hashPassword("0r!g!n@c0r3");
  process.env.SESSION_SECRET = "test-secret-" + Date.now();
  r = await h.listTeams(admin("/api/manage/teams")); ok(r.status === 401, "signed-out user cannot list teams");
  const login = (email, password, ip = "1.1.1.1") => h.login(admin("/api/manage/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ email, password }) }));
  r = await login("origin@stpetershyd.com", "wrong-pass"); ok(r.status === 401, "wrong password rejected");
  r = await login("someone@else.com", "0r!g!n@c0r3"); ok(r.status === 401, "wrong email rejected");
  for (let i = 0; i < 5; i++) await login("x@y.com", "nope", "9.9.9.9");
  r = await login("origin@stpetershyd.com", "0r!g!n@c0r3", "9.9.9.9"); ok(r.status === 429, "5 failed tries lock the IP out");
  r = await login("ORIGIN@stpetershyd.com ", "0r!g!n@c0r3"); ok(r.status === 200 && /HttpOnly/.test(r.headers["Set-Cookie"]), "correct login sets an HttpOnly session cookie");
  const sess = r.headers["Set-Cookie"].split(";")[0];
  const A = { headers: { cookie: sess } };
  r = await h.listTeams(admin("/api/manage/teams", { headers: { cookie: sess.replace(/.$/, "x") } })); ok(r.status === 401, "tampered session cookie rejected");
  r = await h.listTeams(admin("/api/manage/teams", A)); ok(r.status === 200 && r.jsonBody.teams.length === 2 && r.jsonBody.teams.every(t => /^[0-9A-F]{8}$/.test(t.ref)), "admin sees registered teams and their reference codes");
  const [t5, t1] = r.jsonBody.teams;   // newest first

  const rev = (id, action, note) => h.review(admin("/api/manage/review", { method: "POST", headers: { ...A.headers, "content-type": "application/json" }, body: JSON.stringify({ id, action, note }) }));
  const credentials = t => ({ teamName: t.teamName, leaderName: t.members[0].name, email: t.leaderEmail });
  const status = details => h.teamStatus(admin("/api/team/status", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "2.2.2.2" }, body: JSON.stringify(details) }));
  const PNG = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(64)]);
  const pay = (details, txnId, file = PNG) => { const fd = new FormData(); fd.append("teamName", details.teamName); fd.append("leaderName", details.leaderName); fd.append("email", details.email); fd.append("txnId", txnId); if (file) fd.append("proof", new Blob([file]), "shot.png");
    return h.submitPayment(new Request("http://x/api/team/payment", { method: "POST", body: fd, headers: { "x-forwarded-for": "2.2.2.2" } })); };
  process.env.PAYMENT_UPI_ID = "test@upi";

  let t1Credentials = credentials(t1); const t5Credentials = credentials(t5);
  r = await status(t1Credentials); ok(r.status === 200 && r.jsonBody.team.round1 === "under_review" && !r.jsonBody.team.upi && r.jsonBody.team.ref === t1.ref, "dashboard credentials work independently of the team's reference code");
  r = await h.updateTeam(admin("/api/team/update", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "2.2.2.2" }, body: JSON.stringify({ ...t1Credentials, teamNameOld: t1Credentials.teamName, leaderNameOld: t1Credentials.leaderName, emailOld: t1Credentials.email, teamName: "Byte Club Updated", teamSize: 3, members: t1.members.map((m, i) => ({ ...m, name: i === 0 ? "Updated Leader" : m.name })) }) }));
  ok(r.status === 200 && r.jsonBody.team.teamName === "Byte Club Updated" && r.jsonBody.team.teamSize === 3, "participant can edit team name and team size before payment");
  t1Credentials = { teamName: "Byte Club Updated", leaderName: "Updated Leader", email: t1Credentials.email };
  r = await status({ ...t1Credentials, leaderName: "Wrong Leader" }); ok(r.status === 404, "dashboard requires the registered team leader name");
  r = await status({ ...t1Credentials, email: "wrong@spec.edu" }); ok(r.status === 404, "dashboard requires the registered team leader email");
  r = await pay(t1Credentials, "123456789012"); ok(r.status === 409, "payment blocked before selection");
  r = await rev(t1.id, "approve"); ok(r.jsonBody.team.round1 === "approved" && r.jsonBody.team.teamId === null, "approval selects the team, no ID yet");
  r = await status({ ...t1Credentials, email: "P1@SPEC.EDU" }); const v = r.jsonBody.team;
  ok(v.fee.amount === 3 * 499 && v.upi.ready && v.upi.qrSvg.startsWith("<svg") && v.upi.link.includes("am=1497.00"), "selected team gets QR for 3 × ₹499 = ₹1497");
  r = await status(t5Credentials); ok(r.jsonBody.team.fee.amount === 5 * 499, "5-member team pays ₹2495");
  r = await pay(t1Credentials, "12"); ok(r.status === 400, "short transaction ID rejected");
  r = await pay(t1Credentials, "123456789012", Buffer.from("not an image")); ok(r.status === 400, "non-image screenshot rejected");
  r = await pay(t1Credentials, "123456789012"); ok(r.status === 200 && r.jsonBody.team.payment.status === "submitted", "payment proof + transaction ID submitted");
  r = await h.updateTeam(admin("/api/team/update", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "2.2.2.2" }, body: JSON.stringify({ ...t1Credentials, teamNameOld: t1Credentials.teamName, leaderNameOld: t1Credentials.leaderName, emailOld: t1Credentials.email, teamName: "Late Edit", teamSize: 3, members: t1.members }) }));
  ok(r.status === 409 && /no longer be edited/.test(r.jsonBody.error), "team details lock after payment submission");
  r = await pay(t1Credentials, "999999999999"); ok(r.status === 409, "can't submit payment twice while pending");
  await rev(t5.id, "approve");
  r = await pay(t5Credentials, "123456789012"); ok(r.status === 409, "same transaction ID can't be reused by another team");
  r = await h.getPaymentProof(admin("/api/manage/payment-proof?id=" + t1.id, A)); ok(r.status === 200 && r.headers["Content-Type"] === "image/png", "admin can open the payment screenshot");
  r = await rev(t1.id, "pay_reject", "Amount mismatch"); ok(r.jsonBody.team.payment.status === "rejected" && r.jsonBody.team.teamId === null, "admin can reject a payment, no ID issued");
  r = await status(t1Credentials); ok(r.jsonBody.team.payment.note === "Amount mismatch" && r.jsonBody.team.upi.ready, "team sees the reason and can pay again");
  r = await pay(t1Credentials, "223456789012"); ok(r.status === 200, "team resubmits payment");
  r = await rev(t1.id, "pay_verify"); ok(r.jsonBody.team.payment.status === "verified" && r.jsonBody.team.teamId === "HACK2-001", "verified payment issues HACK2-001");
  r = await pay(t5Credentials, "323456789012"); await rev(t5.id, "pay_verify");
  r = await status(t5Credentials); ok(r.jsonBody.team.teamId === "HACK2-002" && r.jsonBody.team.payment.status === "verified", "second verified team gets HACK2-002 on its dashboard");
  r = await rev(t1.id, "reject"); ok(r.status === 409, "a paid team can't be rejected by mistake");
  r = await h.getAbstract(admin("/api/manage/abstract?id=" + t1.id, A)); ok(r.status === 200 && r.headers["Content-Type"] === "application/pdf" && r.body.subarray(0,5).toString() === "%PDF-", "admin can open the abstract PDF");
  ok(h.formatTeamId(42) === "HACK2-042" && h.formatTeamId(120) === "HACK2-120", "ID format HACK2-### pads to 3 digits");
  const manualData = team({ teamName: "Manual Entry", members: [member(101), member(102), member(103)] });
  r = await manualReg(manualData); ok(r.status === 401, "manual registration requires an admin session");
  r = await manualReg(manualData, PDF, A.headers);
  ok(r.status === 201 && /^[0-9A-F]{8}$/.test(r.jsonBody.reference) && r.jsonBody.team.round1 === "under_review" && r.jsonBody.team.ref === r.jsonBody.reference && r.jsonBody.team.manualEntry.createdBy === "origin@stpetershyd.com", "admin can manually register a team and receive its reference code");
  const manualTeam = r.jsonBody.team;
  r = await h.getAbstract(admin("/api/manage/abstract?id=" + manualTeam.id, A));
  ok(r.status === 200 && r.body.subarray(0,5).toString() === "%PDF-", "manually added team's abstract is stored and available");
  r = await manualReg(manualData, PDF, A.headers); ok(r.status === 409, "manual registration enforces duplicate checks");
  r = await h.deleteRegistration(admin("/api/manage/team?id=" + manualTeam.id, { method: "DELETE" }));
  ok(r.status === 401, "registration deletion requires an admin session");
  r = await h.deleteRegistration(admin("/api/manage/team", { method: "DELETE", headers: A.headers }));
  ok(r.status === 400, "registration deletion requires an ID");
  r = await h.deleteRegistration(admin("/api/manage/team?id=" + manualTeam.id, { method: "DELETE", headers: A.headers }));
  ok(r.status === 200 && r.jsonBody.ok, "admin can delete a registration");
  r = await h.getAbstract(admin("/api/manage/abstract?id=" + manualTeam.id, A));
  ok(r.status === 404, "deleted registration and abstract are no longer available");
  const dataDir = process.env.LOCAL_DATA_DIR || path.join(__dirname, "..", ".localdata");
  ok(!fs.existsSync(path.join(dataDir, "abstracts", manualTeam.abstract.blobName)), "deleting a registration removes its abstract file");
  const storedT1 = await store.getTeam(t1.id);
  const paymentFiles = fs.readdirSync(path.join(dataDir, "abstracts")).filter(name => name.startsWith(`${t1.id}-payment-`));
  ok(paymentFiles.length > 0 && storedT1.payment.status === "verified", "verified registration and payment proofs remain available before deletion");
  r = await h.deleteRegistration(admin("/api/manage/team?id=" + t1.id, { method: "DELETE", headers: A.headers }));
  ok(r.status === 200 && fs.readdirSync(path.join(dataDir, "abstracts")).every(name => !name.startsWith(`${t1.id}-payment-`)), "deleting a paid registration removes its payment proof files");
  if (store.mode === "sqlite") { try { require("../database/database").closeDb(); } catch {} }
  fs.rmSync(TEST_DATA, { recursive: true, force: true });
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error("FAILED:", e.message); process.exit(1); });
