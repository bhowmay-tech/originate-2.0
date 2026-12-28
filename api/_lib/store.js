// Storage layer. Uses Azure Cosmos DB + Blob Storage when COSMOS_CONNECTION / STORAGE_CONNECTION are set,
// otherwise a local JSON file + folder (for `npm run dev` without Azure).
// Extended non-destructively with generic typed collections inside the existing container / db.json
// so all existing team records remain 100% compatible with zero extra Azure container cost.
const path = require("path");
const fs = require("fs");

const useAzure = !!(process.env.COSMOS_CONNECTION && process.env.STORAGE_CONNECTION);

// Safe local write mutex so rapid concurrent requests never clobber db.json
let writeChain = Promise.resolve();
const withLock = fn => {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
};

/* ---------------- Azure ---------------- */
function azureStore() {
  const { CosmosClient } = require("@azure/cosmos");
  const { BlobServiceClient } = require("@azure/storage-blob");
  const cosmos = new CosmosClient(process.env.COSMOS_CONNECTION);
  const dbName = process.env.COSMOS_DATABASE || "hackathon2";
  const blobs = BlobServiceClient.fromConnectionString(process.env.STORAGE_CONNECTION);
  const files = blobs.getContainerClient(process.env.ABSTRACT_CONTAINER || "abstracts");

  let ready;
  const init = () => ready ??= (async () => {
    const { database } = await cosmos.databases.createIfNotExists({ id: dbName });
    const { container } = await database.containers.createIfNotExists({ id: "teams", partitionKey: { paths: ["/id"] } });
    await files.createIfNotExists();   // private container: abstracts are only served through the admin API
    return container;
  })();

  const stripMeta = doc => {
    if (!doc) return null;
    const { _rid, _self, _attachments, _ts, ...rest } = doc;
    return rest;
  };

  return {
    async findDuplicate(teamNameKey, leaderEmail, excludeId) {
      const c = await init();
      const { resources } = await c.items.query({
        query: "SELECT TOP 1 c.id, c.teamNameKey, c.leaderEmail FROM c WHERE c.type = 'team' AND c.id != @id AND (c.teamNameKey = @n OR c.leaderEmail = @e)",
        parameters: [{ name: "@n", value: teamNameKey }, { name: "@e", value: leaderEmail }, { name: "@id", value: excludeId || "" }],
      }).fetchAll();
      return resources[0] || null;
    },
    async findByTeamNameKey(teamNameKey) {
      const c = await init();
      const { resources } = await c.items.query({
        query: "SELECT TOP 1 * FROM c WHERE c.type = 'team' AND c.teamNameKey = @n",
        parameters: [{ name: "@n", value: teamNameKey }],
      }).fetchAll();
      return resources[0] || null;
    },
    async createTeam(doc) { const c = await init(); await c.items.create(doc); return doc; },
    async listTeams() {
      const c = await init();
      const { resources } = await c.items.query("SELECT * FROM c WHERE c.type = 'team' ORDER BY c.createdAt DESC").fetchAll();
      return resources;
    },
    async getTeam(id) {
      const c = await init();
      try { const { resource } = await c.item(id, id).read(); return resource?.type === "team" ? resource : null; }
      catch (e) { if (e.code === 404) return null; throw e; }
    },
    async updateTeam(doc) { const c = await init(); await c.item(doc.id, doc.id).replace(doc); return doc; },
    async deleteTeam(team) {
      const c = await init();
      if (team.abstract?.blobName) await files.getBlobClient(team.abstract.blobName).deleteIfExists();
      for await (const blob of files.listBlobsFlat({ prefix: `${team.id}-payment-` })) {
        await files.getBlobClient(blob.name).deleteIfExists();
      }
      await c.item(team.id, team.id).delete();
    },
    // Atomic counter for HACK2-### or generic named counters (optimistic concurrency with ETags).
    async nextNumber(counterId = "counter") {
      const c = await init();
      for (let attempt = 0; attempt < 20; attempt++) {
        let counter;
        try { ({ resource: counter } = await c.item(counterId, counterId).read()); }
        catch (e) { if (e.code !== 404) throw e; }
        if (!counter) {
          try { await c.items.create({ id: counterId, type: "counter", next: 2 }); return 1; }
          catch (e) { if (e.code === 409) continue; throw e; }
        }
        const n = counter.next;
        try {
          await c.item(counterId, counterId).replace({ ...counter, next: n + 1 }, { accessCondition: { type: "IfMatch", condition: counter._etag } });
          return n;
        } catch (e) { if (e.code === 412) continue; throw e; }
      }
      throw new Error("Could not allocate a sequence number, please retry.");
    },
    async nextTeamNumber() { return this.nextNumber("counter"); },
    async findByTxn(txnId) {
      const c = await init();
      const { resources } = await c.items.query({ query: "SELECT TOP 1 c.id FROM c WHERE c.type = 'team' AND c.payment.txnId = @t", parameters: [{ name: "@t", value: txnId }] }).fetchAll();
      return resources[0] || null;
    },
    async saveFile(name, buffer, contentType = "application/pdf") {
      await init();
      await files.getBlockBlobClient(name).uploadData(buffer, { blobHTTPHeaders: { blobContentType: contentType } });
    },
    async readFile(name) { await init(); return files.getBlobClient(name).downloadToBuffer(); },

    /* ---- Generic document collections (users, venues, rooms, tasks, tickets, etc.) ---- */
    async listDocs(type) {
      const c = await init();
      const { resources } = await c.items.query({
        query: "SELECT * FROM c WHERE c.type = @t ORDER BY c.createdAt DESC",
        parameters: [{ name: "@t", value: type }],
      }).fetchAll();
      return resources.map(stripMeta);
    },
    async getDoc(type, id) {
      const c = await init();
      try {
        const { resource } = await c.item(id, id).read();
        return resource?.type === type ? stripMeta(resource) : null;
      } catch (e) { if (e.code === 404) return null; throw e; }
    },
    async createDoc(type, doc) {
      const c = await init();
      const item = { ...doc, type, createdAt: doc.createdAt || new Date().toISOString() };
      await c.items.create(item);
      return item;
    },
    async upsertDoc(type, doc) {
      const c = await init();
      const item = { ...doc, type, updatedAt: new Date().toISOString() };
      if (!item.createdAt) item.createdAt = item.updatedAt;
      await c.items.upsert(item);
      return item;
    },
    async updateDoc(type, doc) {
      const c = await init();
      const item = { ...doc, type, updatedAt: new Date().toISOString() };
      await c.item(doc.id, doc.id).replace(item);
      return item;
    },
    async deleteDoc(type, id) {
      const c = await init();
      const existing = await this.getDoc(type, id);
      if (!existing) return false;
      await c.item(id, id).delete();
      return true;
    },
    async atomicUpdate(id, mutator) {
      const c = await init();
      for (let attempt = 0; attempt < 15; attempt++) {
        let resource;
        try { ({ resource } = await c.item(id, id).read()); }
        catch (e) { if (e.code === 404) return null; throw e; }
        const updated = await mutator(stripMeta(resource));
        if (updated === null || updated === undefined) return updated;
        try {
          const { resource: saved } = await c.item(id, id).replace(updated, {
            accessCondition: { type: "IfMatch", condition: resource._etag },
          });
          return stripMeta(saved);
        } catch (e) {
          if (e.code === 412) continue;
          throw e;
        }
      }
      const err = new Error("Conflict updating record, please retry.");
      err.status = 409;
      throw err;
    },
    async exportSnapshot() {
      const c = await init();
      const { resources } = await c.items.query("SELECT * FROM c").fetchAll();
      return { exportedAt: new Date().toISOString(), mode: "azure", docs: resources.map(stripMeta) };
    },
  };
}

/* ---------------- Local (dev only) ---------------- */
function localStore() {
  const dir = process.env.LOCAL_DATA_DIR || path.join(__dirname, "..", "..", ".localdata");
  const dbFile = path.join(dir, "db.json");
  const fileDir = path.join(dir, "abstracts");
  fs.mkdirSync(fileDir, { recursive: true });
  const load = () => {
    try {
      const db = JSON.parse(fs.readFileSync(dbFile, "utf8"));
      db.teams ||= [];
      db.collections ||= {};
      db.counters ||= {};
      return db;
    } catch {
      return { teams: [], next: 1, collections: {}, counters: {} };
    }
  };
  const save = db => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = dbFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, dbFile);
  };
  const clone = v => v == null ? v : JSON.parse(JSON.stringify(v));

  return {
    async findDuplicate(teamNameKey, leaderEmail, excludeId) {
      return load().teams.find(t => t.id !== excludeId && (t.teamNameKey === teamNameKey || t.leaderEmail === leaderEmail)) || null;
    },
    async findByTeamNameKey(teamNameKey) {
      return load().teams.find(t => t.teamNameKey === teamNameKey) || null;
    },
    async createTeam(doc) { return withLock(() => { const db = load(); db.teams.push(clone(doc)); save(db); return doc; }); },
    async listTeams() { return load().teams.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))); },
    async getTeam(id) { return clone(load().teams.find(t => t.id === id) || null); },
    async updateTeam(doc) { return withLock(() => { const db = load(); db.teams = db.teams.map(t => t.id === doc.id ? clone(doc) : t); save(db); return doc; }); },
    async deleteTeam(team) {
      return withLock(() => {
        const db = load();
        if (fs.existsSync(fileDir)) {
          const names = fs.readdirSync(fileDir).filter(name => name === team.abstract?.blobName || name.startsWith(`${team.id}-payment-`));
          for (const name of names) { try { fs.unlinkSync(path.join(fileDir, name)); } catch {} }
        }
        db.teams = db.teams.filter(t => t.id !== team.id);
        save(db);
      });
    },
    async nextNumber(counterId = "counter") {
      return withLock(() => {
        const db = load();
        if (counterId === "counter") {
          const n = db.next || 1;
          db.next = n + 1;
          save(db);
          return n;
        }
        const n = db.counters[counterId] || 1;
        db.counters[counterId] = n + 1;
        save(db);
        return n;
      });
    },
    async nextTeamNumber() { return this.nextNumber("counter"); },
    async findByTxn(txnId) { return load().teams.find(t => t.payment && t.payment.txnId === txnId) || null; },
    async saveFile(name, buffer) { fs.mkdirSync(fileDir, { recursive: true }); fs.writeFileSync(path.join(fileDir, name), buffer); },
    async readFile(name) { return fs.readFileSync(path.join(fileDir, name)); },

    /* ---- Generic document collections ---- */
    async listDocs(type) {
      const db = load();
      const arr = db.collections[type] || [];
      return clone(arr).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    },
    async getDoc(type, id) {
      const db = load();
      const arr = db.collections[type] || [];
      return clone(arr.find(d => d.id === id) || null);
    },
    async createDoc(type, doc) {
      return withLock(() => {
        const db = load();
        db.collections[type] ||= [];
        const item = { ...clone(doc), type, createdAt: doc.createdAt || new Date().toISOString() };
        if (db.collections[type].some(d => d.id === item.id)) {
          const e = new Error("Record already exists.");
          e.code = 409;
          throw e;
        }
        db.collections[type].push(item);
        save(db);
        return clone(item);
      });
    },
    async upsertDoc(type, doc) {
      return withLock(() => {
        const db = load();
        db.collections[type] ||= [];
        const now = new Date().toISOString();
        const idx = db.collections[type].findIndex(d => d.id === doc.id);
        const item = { ...clone(doc), type, updatedAt: now };
        if (!item.createdAt) item.createdAt = idx >= 0 ? (db.collections[type][idx].createdAt || now) : now;
        if (idx >= 0) db.collections[type][idx] = item;
        else db.collections[type].push(item);
        save(db);
        return clone(item);
      });
    },
    async updateDoc(type, doc) {
      return withLock(() => {
        const db = load();
        db.collections[type] ||= [];
        const item = { ...clone(doc), type, updatedAt: new Date().toISOString() };
        const idx = db.collections[type].findIndex(d => d.id === doc.id);
        if (idx < 0) db.collections[type].push(item);
        else db.collections[type][idx] = item;
        save(db);
        return clone(item);
      });
    },
    async deleteDoc(type, id) {
      return withLock(() => {
        const db = load();
        const arr = db.collections[type] || [];
        const next = arr.filter(d => d.id !== id);
        if (next.length === arr.length) return false;
        db.collections[type] = next;
        save(db);
        return true;
      });
    },
    async atomicUpdate(id, mutator) {
      return withLock(async () => {
        const db = load();
        const tIdx = db.teams.findIndex(t => t.id === id);
        if (tIdx >= 0) {
          const updated = await mutator(clone(db.teams[tIdx]));
          if (updated == null) return updated;
          db.teams[tIdx] = clone(updated);
          save(db);
          return clone(updated);
        }
        for (const [type, arr] of Object.entries(db.collections)) {
          const idx = arr.findIndex(d => d.id === id);
          if (idx >= 0) {
            const updated = await mutator(clone(arr[idx]));
            if (updated == null) return updated;
            db.collections[type][idx] = clone(updated);
            save(db);
            return clone(updated);
          }
        }
        return null;
      });
    },
    async exportSnapshot() {
      const db = load();
      return { exportedAt: new Date().toISOString(), mode: "local", next: db.next || 1, counters: db.counters, teams: db.teams, collections: db.collections };
    },
  };
}

const useTurso = !!process.env.TURSO_DATABASE_URL;
if (!useTurso && !useAzure && process.env.VERCEL && process.env.ALLOW_PREVIEW_SQLITE !== "1") {
  // Vercel's disk is read-only and temporary: never fall back silently in production.
  throw new Error("TURSO_DATABASE_URL (permanent cloud SQLite) or COSMOS_CONNECTION + STORAGE_CONNECTION must be set in Vercel → Settings → Environment Variables");
}
// Priority:
//   1. TURSO_DATABASE_URL  → Permanent Cloud SQLite (Turso / libSQL) — recommended for Vercel!
//   2. COSMOS_CONNECTION + STORAGE_CONNECTION → Azure Cosmos DB + Blob Storage
//   3. Local SQLite (database/originate.db locally, /tmp/originate.db only when ALLOW_PREVIEW_SQLITE=1)
const useLegacyJson = process.env.USE_JSON_STORE === "1";
const activeStore = useTurso
  ? require("./tursoStore")()
  : useAzure ? azureStore()
  : useLegacyJson ? localStore()
  : require("./sqliteStore");
module.exports = activeStore;
module.exports.mode = useTurso ? "turso" : useAzure ? "azure" : useLegacyJson ? "local" : "sqlite";
