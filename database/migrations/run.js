// CLI migration runner: node database/migrations/run.js
const { getInfo, closeDb } = require("../database");

try {
  const info = getInfo();
  console.log("SQLite database initialized successfully:");
  console.log(`  Driver:       ${info.driver}`);
  console.log(`  File:         ${info.path}`);
  console.log(`  Journal mode: ${info.journalMode}`);
  console.log(`  Foreign keys: ${info.foreignKeys ? "ON" : "OFF"}`);
  console.log(`  Tables:       ${info.tableCount}`);
  console.log(`  Migrations:   ${info.migrations.map(m => `${m.version}_${m.name}`).join(", ")}`);
  closeDb();
} catch (e) {
  console.error("Migration failed:", e.message);
  process.exit(1);
}
