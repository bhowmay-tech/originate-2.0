/* roll number: letters, digits, / and - (e.g. 22BK1A0501, 21-CSE-104); stored upper-case without spaces */
const ROLL = /^[A-Z0-9][A-Z0-9\/-]{2,18}[A-Z0-9]$/;
const normRoll = v => String(v ?? "").toUpperCase().replace(/\s+/g, "").slice(0, 20);
/* Indian mobile: accepts +91 / 91 / 0 prefixes, spaces and dashes; stored as 10 digits */
function normMobile(v) {
  let d = String(v ?? "").replace(/[\s\-().]/g, "");
  if (d.startsWith("+91")) d = d.slice(3); else if (/^91\d{10}$/.test(d)) d = d.slice(2); else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
const DOMAINS = [
  "Agentic AI & Autonomous Systems",
  "Cybersecurity & Digital Trust",
  "ClimateTech & Energy Innovation",
  "HealthTech & BioAI",
  "Robotics & Physical AI",
  "SpaceTech & GeoAI",
  "FinTech & Decentralized Infrastructure",
  "CivicTech & Inclusive Innovation",
  "Open Innovation"
];
// Validation for a ORIGINATE 2.0 registration. Returns { value, errors }.
const YEARS = ["1st", "2nd", "3rd", "4th"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function validateRegistration(input) {
  const errors = [];
  const d = input && typeof input === "object" ? input : {};

  const teamName = clean(d.teamName, 60);
  if (teamName.length < 3) errors.push("Team name must be at least 3 characters.");

  const teamSize = Number(d.teamSize);
  if (![3, 4, 5].includes(teamSize)) errors.push("Team size must be 3, 4 or 5.");

  const raw = Array.isArray(d.members) ? d.members : [];
  if (raw.length !== teamSize) errors.push("Add details for every team member.");

  const members = raw.slice(0, 5).map((m, i) => {
    const who = i === 0 ? "Team leader" : `Member ${i + 1}`;
    const name = clean(m?.name, 80);
    const email = clean(m?.email, 120).toLowerCase();
    const year = clean(m?.year, 4);
    const college = clean(m?.college, 140);
    const rollNo = normRoll(m?.rollNo);
    const mobile = normMobile(m?.mobile);
    if (name.length < 2) errors.push(`${who}: enter a full name.`);
    if (!EMAIL.test(email)) errors.push(`${who}: enter a valid email address.`);
    if (!YEARS.includes(year)) errors.push(`${who}: choose the year of study.`);
    if (college.length < 2) errors.push(`${who}: enter the college name.`);
    if (!ROLL.test(rollNo)) errors.push(`${who}: enter the college roll number (4–20 letters/numbers).`);
    if (!mobile) errors.push(`${who}: enter a valid 10-digit Indian mobile number.`);
    return { role: i === 0 ? "leader" : "member", name, email, mobile: mobile || "", rollNo, year, college };
  });

  const emails = members.map(m => m.email).filter(Boolean);
  if (new Set(emails).size !== emails.length) errors.push("Each member needs a different email address.");
  const mobiles = members.map(m => m.mobile).filter(Boolean);
  if (new Set(mobiles).size !== mobiles.length) errors.push("Each member needs a different mobile number.");
  const rolls = members.map(m => m.college.toLowerCase() + "|" + m.rollNo).filter(r => !r.endsWith("|"));
  if (new Set(rolls).size !== rolls.length) errors.push("Two members from the same college can't have the same roll number.");

  if (d.acceptedTerms !== true) errors.push("Please read and accept the rules & terms before registering.");
  const domain = clean(d.domain, 80);
  if (!DOMAINS.includes(domain)) errors.push("Choose one of the listed domains.");
  const ideaTitle = clean(d.ideaTitle, 150);
  if (ideaTitle.length < 5) errors.push("Idea title must be at least 5 characters.");

  return { errors, value: { teamName, teamSize, members, domain, ideaTitle, termsVersion: clean(d.termsVersion, 20) || "unknown" } };
}

module.exports = { DOMAINS, normMobile, normRoll, validateRegistration, YEARS };
