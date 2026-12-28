// Safe SQLite restore script with pre-restore backup & integrity check.
// Usage: node database/scripts/restore.js database/backups/originate-YYYY-MM-DD....db
const fs = require("fs");
const path = require("path");
const { closeDb, resolveDbPath } = require("../database");

const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error("Usage: node database/scripts/restore.js <path-to-backup.db>");
  process.exit(1);
}

const target = resolveDbPath();
const backupDir = path.join(__dirname, "..", "backups");
fs.mkdirSync(backupDir, { recursive: true });

closeDb();

// Verify backup integrity before overwriting live DB
const { DatabaseSync } = require("node:sqlite");
const checkDb = new DatabaseSync(src, { readOnly: true });
const integrity = checkDb.prepare("PRAGMA integrity_check").get();
checkDb.close();
if (integrity?.integrity_check !== "ok") {
  console.error("Restore aborted: backup failed integrity check:", integrity);
  process.exit(1);
}

if (fs.existsSync(target)) {
  const safety = path.join(backupDir, `pre-restore-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
  fs.copyFileSync(target, safety);
  console.log(`Saved safety copy of current DB to ${safety}`);
}

for (const suf of ["-wal", "-shm"]) {
  if (fs.existsSync(target + suf)) fs.unlinkSync(target + suf);
}
fs.copyFileSync(src, target);
console.log(`Restored ${src} -> ${target} (integrity verified).`);
