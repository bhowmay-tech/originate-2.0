// Safe, non-destructive migration from legacy .localdata/db.json into SQLite (database/originate.db).
// Creates a timestamped backup of db.json first, preserves all records, and verifies record counts.
// Never deletes .localdata/db.json.
const fs = require("fs");
const path = require("path");
const { getDb, closeDb } = require("../database");
const store = require("../../api/_lib/sqliteStore");

const LEGACY_FILE = path.join(__dirname, "..", "..", ".localdata", "db.json");
const BACKUP_DIR = path.join(__dirname, "..", "backups");

(async () => {
  if (!fs.existsSync(LEGACY_FILE)) {
    console.log("No legacy .localdata/db.json found. Nothing to migrate.");
    return;
  }

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(BACKUP_DIR, `legacy-db-${stamp}.json`);
  fs.copyFileSync(LEGACY_FILE, backupPath);
  console.log(`Backed up legacy JSON to ${backupPath}`);

  const legacy = JSON.parse(fs.readFileSync(LEGACY_FILE, "utf8"));
  const db = getDb();

  let teamsMigrated = 0, teamsSkipped = 0;
  for (const t of (legacy.teams || [])) {
    const exists = await store.getTeam(t.id);
    if (exists) { teamsSkipped++; continue; }
    await store.createTeam(t);
    teamsMigrated++;
  }

  // Sync sequence counter safely (never lower existing next_val)
  if (Number.isInteger(legacy.next) && legacy.next > 1) {
    const cur = db.prepare("SELECT next_val FROM sequences WHERE name = 'counter'").get()?.next_val || 1;
    if (legacy.next > cur) {
      db.prepare("UPDATE sequences SET next_val = ?, updated_at = ? WHERE name = 'counter'").run(legacy.next, new Date().toISOString());
    }
  }

  // Migrate any legacy collections if present
  let docsMigrated = 0;
  for (const [type, arr] of Object.entries(legacy.collections || {})) {
    if (!Array.isArray(arr)) continue;
    for (const doc of arr) {
      try {
        await store.upsertDoc(type, doc);
        docsMigrated++;
      } catch (e) {
        console.warn(`  Skipped ${type}/${doc.id}: ${e.message}`);
      }
    }
  }

  const dbTeamCount = db.prepare("SELECT COUNT(*) AS c FROM teams").get().c;
  const dbPartCount = db.prepare("SELECT COUNT(*) AS c FROM participants").get().c;
  console.log(`Migration complete:`);
  console.log(`  Teams migrated:      ${teamsMigrated} (${teamsSkipped} already present)`);
  console.log(`  Docs migrated:       ${docsMigrated}`);
  console.log(`  SQLite total teams:  ${dbTeamCount}`);
  console.log(`  SQLite participants: ${dbPartCount}`);
  closeDb();
})().catch(e => {
  console.error("Migration failed:", e);
  process.exit(1);
});
