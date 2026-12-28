// Hot SQLite backup script using VACUUM INTO (safe while server is running!).
// Usage: node database/scripts/backup.js
const fs = require("fs");
const path = require("path");
const { getDb, closeDb, resolveDbPath } = require("../database");

const BACKUP_DIR = path.join(__dirname, "..", "backups");
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outFile = path.join(BACKUP_DIR, `originate-${stamp}.db`);

try {
  const db = getDb();
  const escaped = outFile.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);
  const size = fs.statSync(outFile).size;
  console.log(`SQLite backup created successfully:`);
  console.log(`  Source: ${resolveDbPath()}`);
  console.log(`  Backup: ${outFile} (${size.toLocaleString()} bytes)`);
  closeDb();
} catch (e) {
  console.error("Backup failed:", e.message);
  process.exit(1);
}
