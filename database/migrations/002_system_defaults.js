const scoring = require("../../api/_lib/scoring");

module.exports = {
  name: "seed_roles_config_criteria_inventory",
  up(db) {
    // 1. Roles
    const roles = [
      { id: "role-super-admin", name: "super_admin", perms: ["*"] },
      { id: "role-organizer", name: "organizer", perms: ["registrations", "evaluations", "shortlist", "venues", "accommodation", "attendance", "announcements", "helpdesk", "checklist", "scores", "judges", "scoreboards", "volunteers", "certificates", "reports", "audit"] },
      { id: "role-volunteer", name: "venue_volunteer", perms: ["venues:assigned", "attendance:scan", "helpdesk:assigned", "reports:venues"] },
      { id: "role-evaluator", name: "evaluator", perms: ["judge:assigned", "scores:own", "conflict:declare"] },
      { id: "role-participant", name: "participant", perms: ["team:own", "rsvp:own", "tickets:own", "certificates:own"] },
    ];
    const insRole = db.prepare("INSERT OR IGNORE INTO roles (id, role_name, permissions) VALUES (?, ?, ?)");
    for (const r of roles) insRole.run(r.id, r.name, JSON.stringify(r.perms));

    // 2. Sequences
    const insSeq = db.prepare("INSERT OR IGNORE INTO sequences (name, next_val) VALUES (?, 1)");
    for (const s of ["counter", "ticket_counter", "cert_counter"]) insSeq.run(s);

    // 3. Default system config
    const defCfg = scoring.defaultConfig();
    db.prepare("INSERT OR IGNORE INTO system_config (key, value_json) VALUES (?, ?)").run("event_config", JSON.stringify(defCfg));

    // 4. Default evaluation criteria (Abstract + Hackathon)
    const insCrit = db.prepare(`INSERT OR IGNORE INTO evaluation_criteria
      (id, round_type, criterion_key, criterion_name, description, maximum_marks, weightage, sort_order, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`);
    scoring.DEFAULT_ABSTRACT_CRITERIA.forEach((c, i) => {
      insCrit.run(`abs-${c.key}`, "abstract", c.key, c.name, c.desc || "", c.max, c.weight || 1, i + 1);
    });
    scoring.DEFAULT_HACKATHON_CRITERIA.forEach((c, i) => {
      insCrit.run(`hk-${c.key}`, "hackathon", c.key, c.name, c.desc || "", c.max, c.weight || c.max, i + 1);
    });

    // 5. Default inventory categories (retained safely for relational API compatibility)
    const cats = [
      ["cat-kit", "Welcome Kit & Badge", "kit", "Day 1 · 08:00–10:00", 250],
      ["cat-d1-lunch", "Day 1 Lunch", "meal", "Day 1 · 13:00–14:00", 300],
      ["cat-d1-snack", "Day 1 Evening Snacks", "meal", "Day 1 · 17:00–18:00", 300],
      ["cat-d1-dinner", "Day 1 Dinner", "meal", "Day 1 · 20:00–21:00", 300],
      ["cat-d2-night", "Night Refreshments", "meal", "Day 2 · 01:00–03:00", 300],
      ["cat-d2-bfast", "Day 2 Breakfast", "meal", "Day 2 · 08:00–09:00", 300],
      ["cat-d2-lunch", "Day 2 Lunch", "meal", "Day 2 · 13:00–14:00", 300],
    ];
    const insInv = db.prepare(`INSERT OR IGNORE INTO inventory
      (id, item_name, kind, schedule, total_quantity, remaining_quantity, is_active)
      VALUES (?, ?, ?, ?, ?, ?, 1)`);
    for (const [id, name, kind, sched, qty] of cats) insInv.run(id, name, kind, sched, qty, qty);
  },
};
