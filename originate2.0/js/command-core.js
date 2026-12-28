// ORIGINATE 2.0 Command Center — Core Shell, Overview, Registrations & Reports
window.CC = window.CC || {};
const CC = window.CC;

CC.$ = s => document.querySelector(s);
CC.$$ = s => [...document.querySelectorAll(s)];
CC.esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
CC.fmtDate = iso => iso ? new Date(iso).toLocaleString("en-IN", { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit", timeZone:"Asia/Kolkata" }) : "—";
CC.inr = n => "₹" + Number(n || 0).toLocaleString("en-IN");
CC.stageOf = t => t.round1 === "rejected" ? "rejected" : t.round1 !== "approved" ? "under_review"
  : t.payment?.status === "verified" ? "confirmed" : t.payment?.status === "submitted" ? "to_verify" : "selected";
CC.STAGE_LBL = { under_review:"Under review", selected:"Selected · unpaid", to_verify:"Payment to verify", confirmed:"Confirmed", rejected:"Rejected" };
CC.DOMAINS = [
  "Agentic AI & Autonomous Systems","Cybersecurity & Digital Trust","ClimateTech & Energy Innovation",
  "HealthTech & BioAI","Robotics & Physical AI","SpaceTech & GeoAI",
  "FinTech & Decentralized Infrastructure","CivicTech & Inclusive Innovation","Open Innovation",
];

CC.state = { me: null, route: "overview", teams: [], fee: 499, regFilter: "all", regQuery: "", overview: null, venues: [], rooms: [], tasks: [], tickets: [], judges: [], vols: [], certs: [], anns: [], cfg: null };
CC.views = {};

CC.toast = (msg, err) => {
  const t = CC.$("#toast");
  t.textContent = msg;
  t.className = "toast show" + (err ? " err" : "");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.className = "toast", 3200);
};

let _pendingConfirm = null;
CC.confirm2 = (key, msg) => {
  if (_pendingConfirm === key) { _pendingConfirm = null; return true; }
  _pendingConfirm = key;
  CC.toast(msg);
  setTimeout(() => { if (_pendingConfirm === key) _pendingConfirm = null; }, 4500);
  return false;
};

CC.api = async (url, opts) => {
  const r = await fetch(url, { credentials: "same-origin", ...opts });
  if (r.status === 401) { CC.showLogin(); const e = new Error("Session expired"); e.auth = true; throw e; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
};

CC.openModal = (title, bodyHtml, footHtml) => {
  CC.$("#modalTitle").textContent = title;
  CC.$("#modalBody").innerHTML = bodyHtml;
  CC.$("#modalFoot").innerHTML = footHtml || "";
  CC.$("#modal").hidden = false;
  requestAnimationFrame(() => { CC.$("#scrim").classList.add("open"); CC.$("#modal").classList.add("open"); });
};
CC.closeModal = () => {
  CC.$("#scrim").classList.remove("open");
  CC.$("#modal").classList.remove("open");
  setTimeout(() => { if (!CC.$("#modal").classList.contains("open")) CC.$("#modal").hidden = true; }, 200);
};

CC.openDrawer = (title, bodyHtml, footHtml) => {
  CC.$("#drawerTitle").textContent = title;
  CC.$("#drawerBody").innerHTML = bodyHtml;
  CC.$("#drawerFoot").innerHTML = footHtml || "";
  CC.$("#drawer").hidden = false;
  requestAnimationFrame(() => { CC.$("#scrim").classList.add("open"); CC.$("#drawer").classList.add("open"); });
};
CC.closeDrawer = () => {
  CC.$("#scrim").classList.remove("open");
  CC.$("#drawer").classList.remove("open");
  setTimeout(() => { if (!CC.$("#drawer").classList.contains("open")) CC.$("#drawer").hidden = true; }, 250);
};

CC.$("#modalClose").onclick = CC.closeModal;
CC.$("#drawerClose").onclick = CC.closeDrawer;
CC.$("#scrim").onclick = () => { CC.closeModal(); CC.closeDrawer(); };
addEventListener("keydown", e => { if (e.key === "Escape") { CC.closeModal(); CC.closeDrawer(); } });

// Navigation definition: ALL 21 sections organized into clear groups
const NAV_ITEMS = [
  { grp: "Command Center", items: [
    { id: "overview",      lbl: "Overview",              ico: "home",        roles: ["super_admin","organizer"] },
    { id: "registrations", lbl: "Registrations",         ico: "users",       roles: ["super_admin","organizer"] },
    { id: "evaluations",   lbl: "Abstract Evaluations",  ico: "fileText",    roles: ["super_admin","organizer"] },
    { id: "shortlist",     lbl: "Shortlisting & RSVP",   ico: "listCheck",   roles: ["super_admin","organizer"] },
  ]},
  { grp: "Event Operations", items: [
    { id: "venues",        lbl: "Venue Management",      ico: "building",    roles: ["super_admin","organizer"] },
    { id: "accommodation", lbl: "Accommodation",         ico: "bed",         roles: ["super_admin","organizer"] },
    { id: "attendance",    lbl: "QR Attendance",         ico: "qr",          roles: ["super_admin","organizer"] },
    { id: "announcements", lbl: "Announcements",         ico: "megaphone",   roles: ["super_admin","organizer"] },
    { id: "helpdesk",      lbl: "Help Desk",             ico: "lifeBuoy",    roles: ["super_admin","organizer"] },
    { id: "checklist",     lbl: "Organizer Checklist",   ico: "checkSquare", roles: ["super_admin","organizer"] },
  ]},
  { grp: "Judging & Scores", items: [
    { id: "scores",        lbl: "Scores",                ico: "chart",       roles: ["super_admin","organizer"] },
    { id: "judges",        lbl: "Judges & Mentors",      ico: "scale",       roles: ["super_admin","organizer"] },
    { id: "abs-board",     lbl: "Abstract Scoreboard",   ico: "listCheck",   roles: ["super_admin","organizer"] },
    { id: "hack-board",    lbl: "Hackathon Scoreboard",  ico: "trophy",      roles: ["super_admin","organizer"] },
  ]},
  { grp: "Logistics & People", items: [
    { id: "volunteers",    lbl: "Volunteers",            ico: "badge",       roles: ["super_admin","organizer"] },
    { id: "certificates",  lbl: "Certificates",          ico: "award",       roles: ["super_admin","organizer"] },
    { id: "reports",       lbl: "Reports & Exports",     ico: "download",    roles: ["super_admin","organizer"] },
  ]},
  { grp: "Administration", items: [
    { id: "users",         lbl: "User Roles & Access",   ico: "shield",      roles: ["super_admin"] },
    { id: "audit",         lbl: "Audit Logs",            ico: "history",     roles: ["super_admin","organizer"] },
    { id: "settings",      lbl: "Settings",              ico: "settings",    roles: ["super_admin","organizer"] },
  ]},
];

function renderNav(){
  const r = CC.state.me?.role || "organizer";
  const k = CC.state.overview?.kpis || {};
  const badge = id => {
    if (id === "helpdesk" && k.openTickets > 0) return `<span class="nav-badge">${k.openTickets}</span>`;
    if (id === "checklist" && k.overdueTasks > 0) return `<span class="nav-badge">${k.overdueTasks}</span>`;
    if (id === "registrations" && k.toVerifyPayments > 0) return `<span class="nav-badge">${k.toVerifyPayments}</span>`;
    return "";
  };
  CC.$("#sbNav").innerHTML = NAV_ITEMS.map(g => {
    const allowed = g.items.filter(it => it.roles.includes(r));
    if (!allowed.length) return "";
    return `<div class="nav-grp">${g.grp}</div>` + allowed.map(it =>
      `<button type="button" class="nav-btn ${CC.state.route === it.id ? "act" : ""}" data-nav="${it.id}">${ico(it.ico, 16)}<span class="nav-lbl">${it.lbl}</span>${badge(it.id)}</button>`
    ).join("");
  }).join("");
  CC.$$("#sbNav [data-nav]").forEach(b => b.onclick = () => CC.nav(b.dataset.nav));
}

CC.nav = async (route, opts = {}) => {
  if (route === "registrations" && opts.filter) CC.state.regFilter = opts.filter;
  CC.state.route = route;
  location.hash = route;
  CC.$("#appShell").classList.remove("mob-open");
  renderNav();
  const titleObj = NAV_ITEMS.flatMap(g => g.items).find(i => i.id === route);
  CC.$("#pageTitle").textContent = (titleObj?.lbl || "Command Center").toUpperCase();
  const root = CC.$("#viewRoot");
  root.innerHTML = `<div class="card empty">Loading ${CC.esc(titleObj?.lbl || "")}…</div>`;
  try {
    if (CC.views[route]) await CC.views[route](root, opts);
    else root.innerHTML = `<div class="card empty">Module not found.</div>`;
  } catch (e) {
    if (!e.auth) root.innerHTML = `<div class="card empty" style="color:var(--err)">Failed to load module: ${CC.esc(e.message)}</div>`;
  }
};
window.nav = CC.nav;

/* ---------------- LOGIN / SESSION ---------------- */
CC.showLogin = () => {
  CC.$("#appShell").hidden = true;
  CC.$("#gateWrap").hidden = false;
  setTimeout(() => CC.$("#lEmail").focus(), 40);
};
CC.$("#pwToggle").onclick = () => {
  const i = CC.$("#lPass"), s = i.type === "password";
  i.type = s ? "text" : "password";
  CC.$("#pwToggle").textContent = s ? "Hide" : "Show";
};
CC.$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const err = CC.$("#lErr"), btn = CC.$("#lBtn");
  err.hidden = true; btn.disabled = true; btn.textContent = "Signing in…";
  try {
    const r = await fetch("/api/manage/login", { method:"POST", credentials:"same-origin", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ email: CC.$("#lEmail").value, password: CC.$("#lPass").value }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Sign-in failed.");
    CC.$("#lPass").value = "";
    if (j.role === "venue_volunteer") { location.href = "volunteer.html"; return; }
    if (j.role === "evaluator") { location.href = "judge.html"; return; }
    if (new URLSearchParams(location.search).get("next") === "evaluations") { location.href = "evaluations.html"; return; }
    await CC.boot();
  } catch (x) { err.textContent = x.message; err.hidden = false; }
  finally { btn.disabled = false; btn.textContent = "Sign in to Command Center"; }
});
CC.$("#logoutBtn").onclick = async () => {
  await fetch("/api/manage/logout", { method:"POST", credentials:"same-origin" }).catch(() => {});
  CC.state.me = null;
  CC.showLogin();
};
CC.$("#sbCollapse").onclick = () => {
  const c = CC.$("#appShell").classList.toggle("collapsed");
  localStorage.setItem("orig2_sb_col", c ? "1" : "0");
};
CC.$("#mobMenuBtn").onclick = () => CC.$("#appShell").classList.toggle("mob-open");
CC.$("#sbBackdrop").onclick = () => CC.$("#appShell").classList.remove("mob-open");
CC.$("#globalRefresh").onclick = async () => { await CC.nav(CC.state.route); CC.toast("Refreshed"); };

const updateNet = () => {
  const on = navigator.onLine;
  CC.$("#netPill").className = "net-pill" + (on ? "" : " off");
  CC.$("#netTxt").textContent = on ? "Live" : "Offline";
};
addEventListener("online", updateNet); addEventListener("offline", updateNet);

CC.boot = async () => {
  try {
    const me = await CC.api("/api/manage/me");
    if (me.role === "venue_volunteer") { location.href = "volunteer.html"; return; }
    if (me.role === "evaluator") { location.href = "judge.html"; return; }
    CC.state.me = me;
    CC.$("#uName").textContent = me.name || me.email;
    CC.$("#uRole").textContent = (me.role || "organizer").replace(/_/g, " ");
    CC.$("#uAvatar").textContent = (me.name || me.email).slice(0, 2).toUpperCase();
    CC.$("#gateWrap").hidden = true;
    CC.$("#appShell").hidden = false;
    if (localStorage.getItem("orig2_sb_col") === "1") CC.$("#appShell").classList.add("collapsed");
    updateNet();
    const h = location.hash.replace("#", "");
    await CC.nav(h && CC.views[h] ? h : "overview");
  } catch (e) {
    CC.showLogin();
    if (e && !e.auth && e.message) {
      const errEl = CC.$("#lErr");
      if (errEl) { errEl.textContent = e.message; errEl.hidden = false; }
    }
  }
};

/* ---------------- 1. OVERVIEW: LIVE COMMAND CENTER ---------------- */
CC.views.overview = async root => {
  const data = await CC.api("/api/ops/overview");
  CC.state.overview = data;
  renderNav();
  const k = data.kpis, ch = data.charts;
  const maxDom = Math.max(1, ...ch.domains.map(d => d.count));
  const maxTrend = Math.max(1, ...ch.regTrend.map(d => d.count));

  const kpiCard = (lbl, val, sub, target, filterOpt, icoName, accent = "") =>
    `<button type="button" class="kpi ${accent}" data-go="${target}" ${filterOpt ? `data-flt="${filterOpt}"` : ""}>
      <div class="kpi-top"><span class="kpi-lbl">${lbl}</span><span class="kpi-ico">${ico(icoName, 14)}</span></div>
      <div class="kpi-val">${val}</div>
      <div class="kpi-sub">${sub}</div>
    </button>`;

  root.innerHTML = `
    <div class="page-hd">
      <div><h2>LIVE COMMAND CENTER</h2><p>Real-time operational snapshot across registrations, venues, accommodation, help desk, judging &amp; logistics. Every card opens its filtered module.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="pill info"><i></i>${CC.esc((data.eventStatus || "").replace(/_/g, " "))}</span>
        ${data.emailConfigured ? `<span class="pill ok"><i></i>Email Live</span>` : `<span class="pill warn" title="Set RESEND_API_KEY env var to enable outbound emails"><i></i>Portal Notices Only</span>`}
      </div>
    </div>

    <div class="kpi-grid">
      ${kpiCard("Registered Teams", k.totalTeams, `${k.totalParticipants} participants`, "registrations", "all", "users")}
      ${kpiCard("Under Review", k.underReview, `${k.unevaluatedAbstracts} unevaluated`, "registrations", "under_review", "fileText", k.underReview ? "accent-warn" : "")}
      ${kpiCard("Payment to Verify", k.toVerifyPayments, `${k.confirmedTeams} confirmed`, "registrations", "to_verify", "shield", k.toVerifyPayments ? "accent-purp" : "accent-ok")}
      ${kpiCard("Teams Entered", k.enteredTeams, `${k.pendingEntryTeams} pending entry`, "venues", "", "building", "accent-ok")}
      ${kpiCard("Participants In", k.uniqueCheckedIn, `QR check-ins recorded`, "attendance", "", "qr", "accent-info")}
      ${kpiCard("Open Tickets", k.openTickets, `${k.urgentTickets} urgent/escalated`, "helpdesk", "", "lifeBuoy", k.urgentTickets ? "accent-err" : k.openTickets ? "accent-warn" : "accent-ok")}
      ${kpiCard("Overdue Tasks", k.overdueTasks, `${k.taskPct}% checklist done`, "checklist", "", "checkSquare", k.overdueTasks ? "accent-err" : "accent-ok")}
      ${kpiCard("Free Room Slots", k.freeRoomSlots, `${k.usedRoomSlots}/${k.totalRoomCap} occupied`, "accommodation", "", "bed", "accent-info")}
      ${kpiCard("Pending Evals", k.pendingEvaluations, `${k.submittedScorecards} scorecards in`, "hack-board", "", "trophy", k.pendingEvaluations ? "accent-warn" : "")}
      ${kpiCard("Pending RSVPs", k.rsvpPending, `${k.rsvpConfirmed} confirmed · ${k.waitlistedCount} wait`, "shortlist", "", "listCheck")}
      ${kpiCard("Scores Entered", k.submittedScorecards, `${k.pendingEvaluations} pending evals`, "scores", "", "chart", "accent-info")}
      ${kpiCard("Certificates", k.certificatesIssued, `attendance-verified PDFs`, "certificates", "", "award", "accent-ok")}
    </div>

    <div class="grid2" style="margin-bottom:14px">
      <div class="card">
        <div class="card-hd"><h3>Venue Occupancy</h3><button class="btn sm" onclick="nav('venues')">Manage →</button></div>
        ${ch.venues.length ? `<div class="chart-bars">${ch.venues.map(v => {
          const pct = v.capacity ? Math.round((v.allocated / v.capacity) * 100) : 0;
          return `<div>
            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px"><b>${CC.esc(v.name)}</b><span style="color:var(--dim)">${v.allocated}/${v.capacity} allocated · <span style="color:var(--ok)">${v.entered} entered</span></span></div>
            <div class="prog-bar ${pct >= 95 ? "err" : pct >= 70 ? "warn" : "ok"}"><i style="width:${pct}%"></i></div>
          </div>`;
        }).join("")}</div>` : `<p class="empty" style="padding:20px">No venues configured yet. <a href="#venues" onclick="nav('venues');return false" style="text-decoration:underline">Create venues →</a></p>`}
      </div>

      <div class="card">
        <div class="card-hd"><h3>Registration Velocity</h3><span style="font-size:11px;color:var(--dim)">Daily submissions</span></div>
        ${ch.regTrend.length ? `<div class="spark">${ch.regTrend.map(d => {
          const h = Math.max(8, Math.round((d.count / maxTrend) * 84));
          return `<div class="col" title="${d.date}: ${d.count} team(s)"><small style="color:var(--ink)">${d.count}</small><i style="height:${h}px"></i><small>${d.date.slice(5)}</small></div>`;
        }).join("")}</div>` : `<p class="empty" style="padding:20px">No registrations recorded yet.</p>`}
      </div>
    </div>

    <div class="grid2">
      <div class="card">
        <div class="card-hd"><h3>Teams by Track</h3></div>
        ${ch.domains.length ? `<div class="chart-bars">${ch.domains.map(d => `
          <div class="cbar-row"><span class="lbl" title="${CC.esc(d.name)}">${CC.esc(d.name)}</span><div class="prog-bar info"><i style="width:${Math.round((d.count / maxDom) * 100)}%"></i></div><span class="val">${d.count}</span></div>`).join("")}</div>` : `<p class="empty" style="padding:16px">No track data yet.</p>`}
      </div>

      <div class="card">
        <div class="card-hd"><h3>Help Desk by Category</h3><button class="btn sm" onclick="nav('helpdesk')">Open Desk →</button></div>
        <div class="chart-bars">${ch.ticketsByCat.map(t => {
          const tot = t.open + t.resolved;
          return `<div class="cbar-row"><span class="lbl" style="text-transform:capitalize">${t.category}</span><div class="prog-bar ${t.open ? "warn" : "ok"}"><i style="width:${tot ? Math.round((t.open / Math.max(1, tot)) * 100) : 0}%"></i></div><span class="val" style="color:${t.open ? "var(--warn)" : "var(--dim)"}">${t.open}/${tot}</span></div>`;
        }).join("")}</div>
      </div>
    </div>`;

  CC.$$("[data-go]").forEach(b => b.onclick = () => CC.nav(b.dataset.go, b.dataset.flt ? { filter: b.dataset.flt } : {}));
};

/* ---------------- 2. REGISTRATIONS ---------------- */
CC.views.registrations = async root => {
  const j = await CC.api("/api/manage/teams");
  CC.state.teams = j.teams || [];
  CC.state.fee = j.feePerMember || 499;

  const renderTable = () => {
    const counts = { all: CC.state.teams.length, under_review:0, selected:0, to_verify:0, confirmed:0, rejected:0 };
    CC.state.teams.forEach(t => counts[CC.stageOf(t)]++);
    const q = CC.state.regQuery.trim().toLowerCase();
    const list = CC.state.teams.filter(t => {
      if (CC.state.regFilter !== "all" && CC.stageOf(t) !== CC.state.regFilter) return false;
      if (!q) return true;
      return [t.teamName, t.domain, t.ideaTitle, t.teamId, t.ref, t.payment?.txnId, ...(t.members||[]).flatMap(m => [m.name, m.email, m.mobile, m.rollNo, m.college])].join(" ").toLowerCase().includes(q);
    });

    root.innerHTML = `
      <div class="page-hd">
        <div><h2>REGISTRATIONS</h2><p>Approve abstracts → teams pay ₹${CC.state.fee}/member by UPI → verify proof to issue Team ID (HACK2-###).</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn solid" id="addManualBtn">+ Manual Entry</button>
          <a class="btn" href="/api/ops/export?type=registrations&format=xlsx">Excel Export</a>
          <a class="btn" href="/api/ops/export?type=registrations&format=csv">CSV</a>
        </div>
      </div>

      <div class="kpi-grid" style="grid-template-columns:repeat(auto-fill,minmax(145px,1fr))">
        ${[["all","All Teams",""],["under_review","Under Review","accent-warn"],["selected","Selected · Unpaid","accent-info"],["to_verify","To Verify","accent-purp"],["confirmed","Confirmed","accent-ok"],["rejected","Rejected","accent-err"]].map(([k,l,a]) =>
          `<button class="kpi ${a}" data-rf="${k}" style="${CC.state.regFilter === k ? "border-color:var(--wht);background:#171715" : ""}"><div class="kpi-lbl">${l}</div><div class="kpi-val">${counts[k]}</div></button>`).join("")}
      </div>

      <div class="toolbar">
        <div class="search-box">${ico("search",14)}<input id="regSearch" placeholder="Search team, Team ID, domain, leader, roll no, mobile…" value="${CC.esc(CC.state.regQuery)}"></div>
        <span style="font-size:12px;color:var(--dim)">${list.length} team(s) shown</span>
      </div>

      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Submitted</th><th>Team</th><th>Leader</th><th>Size</th><th>Track</th><th>Stage</th><th>Payment</th><th>Team ID</th><th>Actions</th></tr></thead>
        <tbody>${list.length ? list.map(t => {
          const st = CC.stageOf(t), L = t.members?.[0] || {}, P = t.payment || {};
          return `<tr data-tid="${CC.esc(t.id)}" style="cursor:pointer">
            <td class="mono"><small>${CC.fmtDate(t.createdAt)}</small></td>
            <td><b>${CC.esc(t.teamName)}</b><small>${CC.esc(L.college || "")}</small></td>
            <td>${CC.esc(L.name || "")}<small>${CC.esc(L.email || "")}</small></td>
            <td class="mono">${t.teamSize}</td>
            <td><small>${CC.esc(t.domain || "—")}</small></td>
            <td><span class="pill ${st}"><i></i>${CC.STAGE_LBL[st]}</span></td>
            <td><small>${t.round1 === "approved" ? CC.inr(P.amount || t.teamSize * CC.state.fee) + (P.txnId ? " · " + CC.esc(P.txnId) : " · awaiting") : "—"}</small></td>
            <td class="mono"><b>${CC.esc(t.teamId || "—")}</b></td>
            <td onclick="event.stopPropagation()"><div style="display:flex;gap:5px;flex-wrap:nowrap">
              <a class="btn sm" href="/api/manage/abstract?id=${encodeURIComponent(t.id)}" target="_blank" rel="noopener">PDF</a>
              ${st === "under_review" ? `<button class="btn sm ok" data-rev="${t.id}:approve">Approve</button><button class="btn sm no" data-rev="${t.id}:reject">Reject</button>` : ""}
              ${st === "to_verify" ? `<button class="btn sm ok" data-rev="${t.id}:pay_verify">Verify</button>` : ""}
            </div></td>
          </tr>`;
        }).join("") : `<tr><td colspan="9" class="empty">No registrations match your filter.</td></tr>`}</tbody>
      </table></div>`;

    CC.$$("[data-rf]").forEach(b => b.onclick = () => { CC.state.regFilter = b.dataset.rf; renderTable(); });
    CC.$("#regSearch").oninput = e => { CC.state.regQuery = e.target.value; renderTable(); const inp = CC.$("#regSearch"); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); };
    CC.$$("[data-rev]").forEach(b => b.onclick = () => { const [id, act] = b.dataset.rev.split(":"); reviewTeam(id, act); });
    CC.$$("tbody tr[data-tid]").forEach(tr => tr.onclick = () => openTeamDrawer(tr.dataset.tid));
    CC.$("#addManualBtn").onclick = openManualRegModal;
  };

  async function reviewTeam(id, action, note){
    const t = CC.state.teams.find(x => x.id === id);
    if (!t) return;
    if (action === "reject" && !CC.confirm2(id + action, `Click Reject again to reject ${t.teamName}`)) return;
    if (action === "pay_reject" && !CC.confirm2(id + action, `Click Reject pay again to reject ${t.teamName}'s payment`)) return;
    try {
      const { team } = await CC.api("/api/manage/review", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ id, action, note }) });
      CC.state.teams = CC.state.teams.map(x => x.id === id ? team : x);
      CC.toast(action === "pay_verify" ? `Verified · Issued ${team.teamId}` : `Updated ${team.teamName}`);
      renderTable();
      if (CC.$("#drawer").classList.contains("open")) openTeamDrawer(id);
    } catch (e) { CC.toast(e.message, true); }
  }

  function openTeamDrawer(id){
    const t = CC.state.teams.find(x => x.id === id);
    if (!t) return;
    const st = CC.stageOf(t), P = t.payment || {};
    const proofUrl = `/api/manage/payment-proof?id=${encodeURIComponent(t.id)}`;
    CC.openDrawer(t.teamName, `
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span class="pill ${st}"><i></i>${CC.STAGE_LBL[st]}</span>
        ${t.teamId ? `<span class="pill ok"><i></i>${CC.esc(t.teamId)}</span>` : ""}
        <span class="pill dim">REF ${CC.esc(t.ref)}</span>
      </div>
      <div class="card" style="padding:12px">
        <div style="display:grid;grid-template-columns:110px 1fr;gap:6px 12px;font-size:12.5px">
          <span style="color:var(--dim)">Track</span><span>${CC.esc(t.domain || "—")}</span>
          <span style="color:var(--dim)">Idea</span><span>${CC.esc(t.ideaTitle)}</span>
          <span style="color:var(--dim)">Submitted</span><span>${CC.fmtDate(t.createdAt)}</span>
          <span style="color:var(--dim)">Abstract</span><span>${CC.esc(t.abstract?.fileName || "")}</span>
          ${P.txnId ? `<span style="color:var(--dim)">UTR / Txn</span><span><b>${CC.esc(P.txnId)}</b> (${CC.inr(P.amount)})</span>` : ""}
        </div>
      </div>
      ${P.proof && P.status !== "rejected" ? (P.proof.type === "application/pdf"
        ? `<a class="btn sm" href="${proofUrl}" target="_blank" rel="noopener">Open Payment Proof PDF ↗</a>`
        : `<a href="${proofUrl}" target="_blank" rel="noopener"><img src="${proofUrl}" alt="Payment proof" style="max-width:100%;max-height:280px;border:1px solid var(--line);border-radius:8px;display:block"></a>`) : ""}
      ${P.status === "submitted" ? `<div class="fg"><label>Rejection Reason (if rejecting payment)</label><input class="inp" id="dPayNote" placeholder="e.g. Amount mismatch"></div>` : ""}
      <div style="display:grid;gap:8px"><b style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim)">Team Members (${t.teamSize})</b>
        ${(t.members || []).map((m, i) => `<div style="border:1px solid var(--line);border-radius:8px;padding:10px">
          <b>${CC.esc(m.name)} ${i === 0 ? `<span class="pill info" style="margin-left:6px">Leader</span>` : ""}</b>
          <small style="display:block;color:var(--dim)">${CC.esc(m.email)} · ${CC.esc(m.mobile || "")}</small>
          <small style="display:block;color:var(--dim)">${CC.esc(m.rollNo || "")} · ${CC.esc(m.year)} year · ${CC.esc(m.college)}</small>
        </div>`).join("")}
      </div>
    `, `
      <a class="btn" href="/api/manage/abstract?id=${encodeURIComponent(t.id)}" target="_blank" rel="noopener">Abstract PDF ↗</a>
      <button class="btn no" id="dDel">Delete</button>
      ${st === "under_review" ? `<button class="btn no" id="dRej">Reject</button><button class="btn ok solid" id="dApp">Approve</button>` : ""}
      ${st === "to_verify" ? `<button class="btn no" id="dPayRej">Reject Pay</button><button class="btn ok" id="dPayVer">Verify Pay</button>` : ""}
      ${st === "rejected" ? `<button class="btn ok" id="dApp">Approve</button>` : ""}
    `);
    if (CC.$("#dApp")) CC.$("#dApp").onclick = () => reviewTeam(t.id, "approve");
    if (CC.$("#dRej")) CC.$("#dRej").onclick = () => reviewTeam(t.id, "reject");
    if (CC.$("#dPayVer")) CC.$("#dPayVer").onclick = () => reviewTeam(t.id, "pay_verify");
    if (CC.$("#dPayRej")) CC.$("#dPayRej").onclick = () => reviewTeam(t.id, "pay_reject", CC.$("#dPayNote")?.value.trim());
    CC.$("#dDel").onclick = async () => {
      if (!CC.confirm2("del-" + t.id, `Click Delete again to permanently delete ${t.teamName}`)) return;
      try {
        await CC.api(`/api/manage/team?id=${encodeURIComponent(t.id)}`, { method:"DELETE" });
        CC.state.teams = CC.state.teams.filter(x => x.id !== t.id);
        CC.closeDrawer(); renderTable(); CC.toast("Registration deleted");
      } catch (e) { CC.toast(e.message, true); }
    };
  }

  function openManualRegModal(){
    CC.openModal("MANUAL REGISTRATION", `
      <form id="mRegForm" style="display:grid;gap:12px">
        <div class="form-grid">
          <div class="fg"><label>Team Name *</label><input class="inp" id="mrName" required></div>
          <div class="fg"><label>Team Size</label><select class="sel" id="mrSize"><option value="3">3</option><option value="4">4</option><option value="5">5</option></select></div>
          <div class="fg"><label>Domain *</label><select class="sel" id="mrDom">${CC.DOMAINS.map(d => `<option>${CC.esc(d)}</option>`).join("")}</select></div>
          <div class="fg"><label>Idea Title *</label><input class="inp" id="mrIdea" required></div>
        </div>
        <div id="mrMems" style="display:grid;gap:10px"></div>
        <div class="fg"><label>Abstract PDF (max 4 MB) *</label><input class="inp" type="file" id="mrFile" accept=".pdf,application/pdf" required></div>
      </form>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="mrSave">Create Team</button>`);
    const drawMems = () => {
      const n = Number(CC.$("#mrSize").value);
      CC.$("#mrMems").innerHTML = Array.from({length:n}, (_, i) => `
        <div class="card" style="padding:10px"><b style="font-size:12px;color:var(--dim)">Member ${i+1}${i===0?" (Leader)":""}</b>
          <div class="form-grid" style="margin-top:6px">
            <input class="inp" data-mm="${i}:name" placeholder="Full name" required>
            <input class="inp" data-mm="${i}:email" type="email" placeholder="Email" required>
            <input class="inp" data-mm="${i}:mobile" placeholder="10-digit mobile" required>
            <input class="inp" data-mm="${i}:rollNo" placeholder="Roll number" required>
            <select class="sel" data-mm="${i}:year"><option>1st</option><option>2nd</option><option selected>3rd</option><option>4th</option></select>
            <input class="inp" data-mm="${i}:college" placeholder="College" required>
          </div>
        </div>`).join("");
    };
    CC.$("#mrSize").onchange = drawMems; drawMems();
    CC.$("#mrSave").onclick = async () => {
      const n = Number(CC.$("#mrSize").value);
      const members = Array.from({length:n}, (_, i) => {
        const o = {};
        ["name","email","mobile","rollNo","year","college"].forEach(k => o[k] = CC.$(`[data-mm="${i}:${k}"]`).value);
        return o;
      });
      const file = CC.$("#mrFile").files[0];
      if (!file) return CC.toast("Upload an abstract PDF", true);
      const fd = new FormData();
      fd.append("data", JSON.stringify({ acceptedTerms:true, termsVersion:"admin-manual-v1", teamName:CC.$("#mrName").value, teamSize:n, domain:CC.$("#mrDom").value, ideaTitle:CC.$("#mrIdea").value, members }));
      fd.append("abstract", file, file.name);
      try {
        await CC.api("/api/manage/register", { method:"POST", body: fd });
        CC.closeModal(); CC.toast("Team added"); CC.views.registrations(root);
      } catch (e) { CC.toast(e.message, true); }
    };
  }

  renderTable();
};

/* ---------------- 3. ABSTRACT EVALUATIONS ---------------- */
CC.views.evaluations = async root => {
  const [cfg, teamsData] = await Promise.all([CC.api("/api/manage/eval-config"), CC.api("/api/manage/teams")]);
  const teams = teamsData.teams || [];
  const scored = teams.filter(t => t.evaluation).length;
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>ABSTRACT EVALUATIONS</h2><p>AI-assisted (Groq) and manual Round 1 rubric scoring. All scores feed directly into the Abstract Scoreboard.</p></div>
      <a class="btn solid" href="evaluations.html">Open Full Evaluation Studio ↗</a>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-lbl">Total Abstracts</div><div class="kpi-val">${teams.length}</div></div>
      <div class="kpi accent-ok"><div class="kpi-lbl">Evaluated</div><div class="kpi-val">${scored}</div></div>
      <div class="kpi accent-warn"><div class="kpi-lbl">Pending Review</div><div class="kpi-val">${teams.length - scored}</div></div>
      <div class="kpi"><div class="kpi-lbl">AI Engine</div><div class="kpi-val" style="font-size:20px;padding-top:8px">${cfg.configured ? "READY" : "MANUAL ONLY"}</div><div class="kpi-sub">${cfg.configured ? "GROQ_API_KEYS active" : "Add GROQ_API_KEYS for AI"}</div></div>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Team</th><th>Track</th><th>Idea</th><th>Score</th><th>Source</th><th>Action</th></tr></thead>
      <tbody>${teams.map(t => `<tr>
        <td><b>${CC.esc(t.teamName)}</b><small>${CC.esc(t.teamId || t.ref)}</small></td>
        <td><small>${CC.esc(t.domain || "")}</small></td>
        <td><small>${CC.esc(t.ideaTitle)}</small></td>
        <td class="mono">${t.evaluation ? `<b>${t.evaluation.total} / ${t.evaluation.max}</b>` : `<span class="pill dim">Pending</span>`}</td>
        <td><small>${t.evaluation ? CC.esc(t.evaluation.source || t.evaluation.model || "evaluated") : "—"}</small></td>
        <td><a class="btn sm" href="evaluations.html#${encodeURIComponent(t.id)}">Evaluate →</a></td>
      </tr>`).join("")}</tbody>
    </table></div>`;
};

/* ---------------- 18. REPORTS & EXPORTS ---------------- */
CC.views.reports = async root => {
  const reports = [
    ["registrations", "Registrations", "Team summary, stages, UPI transactions & leaders"],
    ["participants", "Participants", "One row per member with roll no, college, dietary & accommodation"],
    ["accommodation", "Accommodation", "Room allocations, occupancy, check-in & check-out timestamps"],
    ["venues", "Venue Allocation", "Venue-wise team lists, entry status & timestamps (printable fallback)"],
    ["attendance", "QR Attendance", "Full member-level gate & venue check-in audit trail"],
    ["abstract_scoreboard", "Abstract Scoreboard", "Rankings, evaluator totals, averages & normalized scores"],
    ["hackathon_scoreboard", "Hackathon Scoreboard", "Final judging rankings, criterion averages & judge scores"],
    ["tickets", "Help Desk Tickets", "Incidents, categories, assignees & resolution notes"],
    ["hackathon_evaluations", "Scores & Evaluations", "Judge-wise criterion scores, totals & rankings"],
    ["volunteers", "Volunteers", "Duty roster, assigned venues & shift attendance"],
    ["certificates", "Certificates", "Issued verification IDs, types & recipients"],
    ["checklist", "Organizer Checklist", "Tasks, assignees, priorities, deadlines & completion"],
  ];
  root.innerHTML = `
    <div class="page-hd"><div><h2>REPORTS &amp; EXPORTS</h2><p>Clean, formatted Excel (.xlsx) and formula-safe CSV exports generated live from database records with role-based field protection.</p></div></div>
    <div class="grid3">${reports.map(([k, title, desc]) => `
      <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px">
        <div><b style="font-size:15px">${title}</b><p style="font-size:12.5px;color:var(--dim);margin-top:4px">${desc}</p></div>
        <div style="display:flex;gap:8px">
          <a class="btn sm solid" href="/api/ops/export?type=${k}&format=xlsx">Excel (.xlsx)</a>
          <a class="btn sm" href="/api/ops/export?type=${k}&format=csv">CSV</a>
        </div>
      </div>`).join("")}</div>`;
};
