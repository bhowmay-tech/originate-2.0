// Secure initial Super Admin setup script.
// Reads ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD from environment variables (never hardcoded!).
// Usage:
//   $env:ADMIN_NAME="Super Admin"; $env:ADMIN_EMAIL="admin@example.com"; $env:ADMIN_PASSWORD="StrongPassword!"
//   node database/seeds/setup-admin.js
const crypto = require("crypto");
const { getDb, closeDb } = require("../database");
const { hashPassword } = require("../../api/_lib/auth");

const name = String(process.env.ADMIN_NAME || "Super Admin").trim();
const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const password = String(process.env.ADMIN_PASSWORD || "");

if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
  console.error("ERROR: Set ADMIN_EMAIL environment variable to a valid email address.");
  process.exit(1);
}
if (password.length < 8) {
  console.error("ERROR: Set ADMIN_PASSWORD environment variable (minimum 8 characters).");
  process.exit(1);
}

const db = getDb();
const existing = db.prepare("SELECT id, email, role FROM users WHERE email = ?").get(email);
if (existing) {
  console.log(`Admin account already exists for ${email} (role: ${existing.role}, id: ${existing.id}). Skipping duplicate creation.`);
  closeDb();
  process.exit(0);
}

const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
const hash = hashPassword(password);
const now = new Date().toISOString();
db.prepare(`INSERT INTO users (id, full_name, email, password_hash, role, venue_ids, is_active, created_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, 'super_admin', '[]', 1, 'setup-script', ?, ?)`).run(id, name, email, hash, now, now);

console.log(`Created Super Admin account: ${email} (id: ${id})`);
closeDb();
