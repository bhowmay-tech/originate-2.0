// Centralized SQLite connection & migration manager for ORIGINATE 2.0.
// Uses built-in `node:sqlite` (Node 22.5+ / Node 26) with zero native compilation needed,
// or falls back to `better-sqlite3` when available.
// Enables WAL mode, foreign key enforcement, busy timeout, and safe ACID transactions.
const fs = require("fs");
const path = require("path");

const DEFAULT_DB_PATH = path.join(__dirname, "originate.db");
let _db = null;
let _dbPath = null;
let _driver = null;

function resolveDbPath() {
  if (process.env.SQLITE_DB_PATH) return path.resolve(process.env.SQLITE_DB_PATH);
  if (process.env.DATABASE_PATH) return path.resolve(process.env.DATABASE_PATH);
  if (process.env.LOCAL_DATA_DIR) return path.join(path.resolve(process.env.LOCAL_DATA_DIR), "originate.db");
  if (process.env.VERCEL) return path.join("/tmp", "originate.db");
  return DEFAULT_DB_PATH;
}

function openConnection(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let db;
  try {
    const BetterSqlite3 = require("better-sqlite3");
    db = new BetterSqlite3(filePath);
    _driver = "better-sqlite3";
  } catch {
    const { DatabaseSync } = require("node:sqlite");
    db = new DatabaseSync(filePath);
    _driver = "node:sqlite";
  }
  // Critical SQLite reliability & security PRAGMAs
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA temp_store = MEMORY;");
  return db;
}

function runMigrations(db) {
  // Ensure migrations ledger exists
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );`);

  const migDir = path.join(__dirname, "migrations");
  if (!fs.existsSync(migDir)) return;
  const files = fs.readdirSync(migDir)
    .filter(f => /^\d+_.*\.js$/.test(f))
    .sort();

  const hasStmt = db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?");
  const insStmt = db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)");

  for (const file of files) {
    const version = file.split("_")[0];
    if (hasStmt.get(version)) continue;
    const mod = require(path.join(migDir, file));
    const tx = () => {
      db.exec("BEGIN IMMEDIATE;");
      try {
        mod.up(db);
        insStmt.run(version, mod.name || file);
        db.exec("COMMIT;");
      } catch (e) {
        try { db.exec("ROLLBACK;"); } catch {}
        throw e;
      }
    };
    tx();
  }
}

function getDb() {
  const target = resolveDbPath();
  if (_db && _dbPath === target) return _db;
  if (_db) closeDb();
  _db = openConnection(target);
  _dbPath = target;
  runMigrations(_db);
  return _db;
}

function transaction(fn) {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn(db);
    db.exec("COMMIT;");
    return result;
  } catch (e) {
    try { db.exec("ROLLBACK;"); } catch {}
    throw e;
  }
}

function closeDb() {
  if (!_db) return;
  try { _db.close(); } catch {}
  _db = null;
  _dbPath = null;
}

function getInfo() {
  const db = getDb();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
  const fk = db.prepare("PRAGMA foreign_keys").get();
  const jm = db.prepare("PRAGMA journal_mode").get();
  const migs = db.prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version").all();
  return {
    driver: _driver,
    path: _dbPath,
    journalMode: jm?.journal_mode || "unknown",
    foreignKeys: !!(fk?.foreign_keys),
    tableCount: tables.length,
    tables,
    migrations: migs,
  };
}

module.exports = { getDb, closeDb, transaction, runMigrations, getInfo, resolveDbPath, DEFAULT_DB_PATH };
