// ORIGINATE 2.0 Command Center — Judging, Scoreboards, Volunteers, Certificates, Roles, Audit & Settings
(function(){
const CC = window.CC;

/* ---------------- 11. SCORES ---------------- */
CC.views.scores = async root => {
  const [data, absData, hkData] = await Promise.all([
    CC.api("/api/judge/assigned"),
    CC.api("/api/ops/scoreboards/abstract"),
    CC.api("/api/ops/scoreboards/hackathon"),
  ]);
  const criteria = data.criteria || [];
  const maxTotal = criteria.reduce((s, c) => s + Number(c.max), 0);
  const absMap = new Map((absData.rows || []).map(r => [r.id, r]));
  const hkMap = new Map((hkData.rows || []).map(r => [r.id, r]));
  const items = data.items || [];
  const scoredCount = items.filter(i => i.scorecard?.status === "submitted").length;

  root.innerHTML = `
    <div class="page-hd">
      <div><h2>SCORES</h2><p>Enter, review &amp; update hackathon judging scores against the configured rubric. Drafts stay private until submitted; editing submitted scores requires a logged reason.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn" href="judge.html">Open Mobile Judge View ↗</a>
        <a class="btn" href="/api/ops/export?type=hackathon_scoreboard&format=xlsx">Excel Export</a>
      </div>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-lbl">Shortlisted Teams</div><div class="kpi-val">${items.length}</div></div>
      <div class="kpi accent-ok"><div class="kpi-lbl">Your Submitted</div><div class="kpi-val">${scoredCount}</div></div>
      <div class="kpi accent-warn"><div class="kpi-lbl">Remaining</div><div class="kpi-val">${Math.max(0, items.length - scoredCount)}</div></div>
      <div class="kpi accent-info"><div class="kpi-lbl">Board Status</div><div class="kpi-val" style="font-size:20px;padding-top:8px">${hkData.published ? "PUBLISHED" : hkData.frozen ? "FROZEN" : "OPEN"}</div></div>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Team</th><th>Track</th><th>Abstract Score</th><th>Hackathon Avg</th><th>Your Score</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${items.length ? items.map(item => {
        const t = item.team, sc = item.scorecard;
        const abs = absMap.get(t.id), hk = hkMap.get(t.id);
        const stBadge = item.conflict ? `<span class="pill err">Conflict</span>`
          : sc?.status === "submitted" ? `<span class="pill ok">Submitted</span>`
          : sc?.status === "draft" ? `<span class="pill warn">Draft</span>`
          : `<span class="pill dim">Pending</span>`;
        return `<tr>
          <td><b>${CC.esc(t.teamName)}</b><small>${CC.esc(t.teamId || t.ref)}</small></td>
          <td><small>${CC.esc(t.domain || "—")}</small></td>
          <td class="mono">${abs?.evaluatorCount ? `<b>${abs.averageScore}</b><small>/${abs.maxTotal}</small>` : "—"}</td>
          <td class="mono">${hk?.evaluatorCount ? `<b>${hk.averageScore}</b><small>/${hk.maxTotal} (${hk.evaluatorCount} judge${hk.evaluatorCount===1?"":"s"})</small>` : "—"}</td>
          <td class="mono">${sc ? `<b>${sc.total}</b>/${maxTotal}` : "—"}</td>
          <td>${stBadge}</td>
          <td><button class="btn sm ${sc?.status==="submitted"?"":"solid"}" data-qscore="${t.id}" ${item.conflict?"disabled":""}>${sc?.status==="submitted"?"Edit Score":sc?.status==="draft"?"Resume Draft":"Score Team"}</button></td>
        </tr>`;
      }).join("") : `<tr><td colspan="7" class="empty">No shortlisted teams ready for scoring yet.</td></tr>`}</tbody>
    </table></div>`;

  CC.$$("[data-qscore]").forEach(b => b.onclick = () => {
    const item = items.find(i => i.team.id === b.dataset.qscore);
    if (!item) return;
    const sc = item.scorecard, isSub = sc?.status === "submitted";
    CC.openModal(`SCORE · ${item.team.teamName}`, `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border:1px solid var(--line);border-radius:8px;background:#080807">
        <span style="font-size:12px;color:var(--dim)">TOTAL SCORE</span>
        <b id="qsTotal" style="font-family:var(--disp);font-size:28px;line-height:1">0 / ${maxTotal}</b>
      </div>
      <div style="display:grid;gap:10px">${criteria.map(c => {
        const val = sc?.scores?.[c.key] ?? 0;
        return `<div style="border:1px solid var(--line);border-radius:8px;padding:10px 12px;background:#090908">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
            <div><b style="font-size:13px">${CC.esc(c.name)}</b><small style="display:block;color:var(--dim);font-size:11px">${CC.esc(c.desc)}</small></div>
            <input class="inp" type="number" min="0" max="${c.max}" step="0.5" data-qs="${c.key}" value="${val}" style="width:72px;text-align:center;font-weight:700">
          </div>
          <input type="range" min="0" max="${c.max}" step="0.5" data-qr="${c.key}" value="${val}" style="width:100%;margin-top:6px;accent-color:#fff">
        </div>`;
      }).join("")}</div>
      <div class="fg"><label>Comments / Feedback (optional)</label><textarea class="txta" id="qsComm">${CC.esc(sc?.comments || "")}</textarea></div>
      ${isSub ? `<div class="fg"><label style="color:var(--warn)">Reason for modifying submitted score *</label><input class="inp" id="qsReason" placeholder="Required — recorded in audit trail"></div>` : ""}`,
      `<button class="btn" id="qsDraft" ${isSub?"disabled":""}>Save Draft</button><button class="btn solid" id="qsSubmit">${isSub?"Update Score":"Submit Score"}</button>`);

    const recalc = () => {
      const sum = criteria.reduce((s, c) => s + (Number(CC.$(`[data-qs="${c.key}"]`).value) || 0), 0);
      CC.$("#qsTotal").textContent = `${Math.round(sum * 10) / 10} / ${maxTotal}`;
    };
    criteria.forEach(c => {
      const n = CC.$(`[data-qs="${c.key}"]`), r = CC.$(`[data-qr="${c.key}"]`);
      n.oninput = () => { r.value = n.value; recalc(); };
      r.oninput = () => { n.value = r.value; recalc(); };
    });
    recalc();

    const save = async status => {
      const scores = {};
      criteria.forEach(c => { scores[c.key] = Number(CC.$(`[data-qs="${c.key}"]`).value) || 0; });
      const reason = CC.$("#qsReason")?.value.trim() || "";
      if (isSub && !reason) return CC.toast("A reason is required to modify a submitted score.", true);
      try {
        await CC.api("/api/judge/score", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId: item.team.id, scores, comments: CC.$("#qsComm").value, status, reason }) });
        CC.closeModal(); CC.toast(status === "draft" ? "Private draft saved" : "Score saved & logged"); CC.views.scores(root);
      } catch (e) { CC.toast(e.message, true); }
    };
    CC.$("#qsDraft").onclick = () => save("draft");
    CC.$("#qsSubmit").onclick = () => save("submitted");
  });
};
CC.views.submissions = CC.views.scores;

/* ---------------- 12. JUDGES & MENTORS ---------------- */
CC.views.judges = async root => {
  const [data, venData] = await Promise.all([CC.api("/api/ops/judges"), CC.api("/api/ops/venues")]);
  const judges = data.judges || [], teams = data.teams || [], venues = venData.venues || [];
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>JUDGES &amp; MENTORS</h2><p>Assign venues &amp; teams, balance workloads automatically, and track conflict-of-interest declarations.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" id="autoBalBtn">Auto-Balance Load</button>
        <button class="btn solid" id="addJdgBtn">+ Add Judge / Mentor</button>
      </div>
    </div>
    <div class="grid2">${judges.length ? judges.map(j => `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
        <div><b style="font-size:15px">${CC.esc(j.name)}</b> <span class="pill ${j.kind==="judge"?"info":"purp"}">${j.kind}</span><small style="display:block;color:var(--dim)">${CC.esc(j.email || "")} · ${CC.esc(j.expertise || "")}</small></div>
        <span class="pill ok">${j.submittedCount}/${(j.assignedTeamIds||[]).length} scored</span>
      </div>
      <div style="font-size:12px;color:var(--dim);margin-top:8px">Assigned: ${(j.assignedTeams||[]).map(t => CC.esc(t.teamName)).join(", ") || "None"}</div>
      ${(j.conflicts||[]).length ? `<div style="font-size:11.5px;color:var(--err);margin-top:4px">Conflicts declared: ${j.conflicts.length} team(s)</div>` : ""}
      <div style="display:flex;gap:6px;margin-top:10px"><button class="btn sm" data-jedit="${j.id}">Assign / Edit</button><button class="btn sm no" data-jdel="${j.id}">Delete</button></div>
    </div>`).join("") : `<div class="card empty" style="grid-column:1/-1">No judges or mentors added yet.</div>`}</div>`;

  CC.$("#autoBalBtn").onclick = async () => {
    try { const r = await CC.api("/api/ops/judges/autobalance", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ judgesPerTeam: 2 }) }); CC.toast(`Balanced ${r.assignedTeams} teams across ${r.judges} judges`); CC.views.judges(root); }
    catch (e) { CC.toast(e.message, true); }
  };
  const openJModal = j => {
    const asgSet = new Set(j?.assignedTeamIds || []), vSet = new Set(j?.venueIds || []);
    CC.openModal(j ? "EDIT JUDGE / MENTOR" : "ADD JUDGE / MENTOR", `
      <div class="form-grid">
        <div class="fg"><label>Name *</label><input class="inp" id="jgName" value="${CC.esc(j?.name || "")}"></div>
        <div class="fg"><label>Email</label><input class="inp" type="email" id="jgEmail" value="${CC.esc(j?.email || "")}"></div>
        <div class="fg"><label>Role</label><select class="sel" id="jgKind"><option value="judge" ${j?.kind==="judge"?"selected":""}>Judge</option><option value="mentor" ${j?.kind==="mentor"?"selected":""}>Mentor</option></select></div>
        <div class="fg"><label>Expertise</label><input class="inp" id="jgExp" value="${CC.esc(j?.expertise || "")}" placeholder="e.g. AI / Systems"></div>
      </div>
      <div class="fg"><label>Assigned Venues</label><div style="display:flex;flex-wrap:wrap;gap:6px">${venues.map(v => `<label class="btn sm"><input type="checkbox" data-jv="${v.id}" ${vSet.has(v.id)?"checked":""}> ${CC.esc(v.name)}</label>`).join("") || `<small style="color:var(--dim)">No venues created</small>`}</div></div>
      <div class="fg"><label>Assigned Teams (${teams.length})</label><div style="display:grid;gap:4px;max-height:160px;overflow-y:auto">${teams.map(t => `<label style="display:flex;gap:8px;font-size:12.5px;padding:4px"><input type="checkbox" data-jt="${t.id}" ${asgSet.has(t.id)?"checked":""}> ${CC.esc(t.teamId || t.ref)} · ${CC.esc(t.teamName)}</label>`).join("")}</div></div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="jgSave">Save</button>`);
    CC.$("#jgSave").onclick = async () => {
      try {
        await CC.api("/api/ops/judges", { method: j ? "PATCH" : "POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({
          id: j?.id, name: CC.$("#jgName").value, email: CC.$("#jgEmail").value, kind: CC.$("#jgKind").value, expertise: CC.$("#jgExp").value,
          venueIds: CC.$$("[data-jv]:checked").map(x => x.dataset.jv), assignedTeamIds: CC.$$("[data-jt]:checked").map(x => x.dataset.jt),
        }) });
        CC.closeModal(); CC.toast("Saved"); CC.views.judges(root);
      } catch (e) { CC.toast(e.message, true); }
    };
  };
  CC.$("#addJdgBtn").onclick = () => openJModal();
  CC.$$("[data-jedit]").forEach(b => b.onclick = () => openJModal(judges.find(j => j.id === b.dataset.jedit)));
  CC.$$("[data-jdel]").forEach(b => b.onclick = async () => {
    if (!CC.confirm2("jdel-" + b.dataset.jdel, "Click Delete again")) return;
    await CC.api(`/api/ops/judges?id=${encodeURIComponent(b.dataset.jdel)}`, { method:"DELETE" });
    CC.toast("Deleted"); CC.views.judges(root);
  });
};

/* ---------------- 13. ABSTRACT SCOREBOARD ---------------- */
CC.views["abs-board"] = async root => {
  const data = await CC.api("/api/ops/scoreboards/abstract");
  const isSA = CC.state.me?.role === "super_admin";
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>ABSTRACT SCOREBOARD</h2><p>Round 1 screening leaderboard · Normalization: <b>${data.normalization}</b> · Automatic ranking with configured tie-break rules.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="pill ${data.published?"ok":data.frozen?"purp":"dim"}">${data.published?"Published":data.frozen?"Frozen":"Draft"}</span>
        ${isSA ? `<button class="btn sm" id="abFreeze">${data.frozen?"Unfreeze":"Freeze"}</button><button class="btn sm solid" id="abPub">${data.published?"Unpublish":"Approve & Publish"}</button>` : ""}
        <a class="btn sm" href="/api/ops/export?type=abstract_scoreboard&format=xlsx">Excel</a>
      </div>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Rank</th><th>Team</th><th>Track</th><th>Evals</th><th>Total</th><th>Avg</th><th>Final</th>${data.criteria.map(c => `<th>${CC.esc(c.key)}</th>`).join("")}</tr></thead>
      <tbody>${data.rows.map(r => `<tr>
        <td class="mono"><b>${r.rank ? "#" + r.rank : "—"}</b></td>
        <td><b>${CC.esc(r.teamName)}</b><small>${CC.esc(r.teamId || r.ref)}</small></td>
        <td><small>${CC.esc(r.domain)}</small></td>
        <td class="mono">${r.evaluatorCount}</td>
        <td class="mono">${r.totalScore}</td>
        <td class="mono">${r.averageScore}/${r.maxTotal}</td>
        <td class="mono"><b>${r.evaluatorCount ? r.finalScore : "—"}</b></td>
        ${data.criteria.map(c => `<td class="mono"><small>${r.criteriaAvg[c.key] || 0}</small></td>`).join("")}
      </tr>`).join("")}</tbody>
    </table></div>`;
  if (CC.$("#abFreeze")) CC.$("#abFreeze").onclick = async () => {
    try { await CC.api("/api/ops/scoreboards/control", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ board:"abstract", action: data.frozen ? "unfreeze" : "freeze" }) }); CC.toast("Updated"); CC.views["abs-board"](root); }
    catch (e) { CC.toast(e.message, true); }
  };
  if (CC.$("#abPub")) CC.$("#abPub").onclick = async () => {
    try { await CC.api("/api/ops/scoreboards/control", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ board:"abstract", action: data.published ? "unpublish" : "publish" }) }); CC.toast("Updated"); CC.views["abs-board"](root); }
    catch (e) { CC.toast(e.message, true); }
  };
};

/* ---------------- 14. HACKATHON SCOREBOARD ---------------- */
CC.views["hack-board"] = async root => {
  const data = await CC.api("/api/ops/scoreboards/hackathon");
  const isSA = CC.state.me?.role === "super_admin";
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>HACKATHON SCOREBOARD</h2><p>Final jury rankings (drafts strictly excluded!) · Normalization: <b>${data.normalization}</b> · Freeze before publishing.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="pill ${data.published?"ok":data.frozen?"purp":"dim"}">${data.published?"Published":data.frozen?"Frozen":"Live"}</span>
        ${isSA ? `<button class="btn sm" id="hkFreeze">${data.frozen?"Unfreeze":"Freeze Rankings"}</button><button class="btn sm solid" id="hkPub">${data.published?"Unpublish":"Approve & Publish"}</button>` : ""}
        <a class="btn sm" href="/api/ops/export?type=hackathon_scoreboard&format=xlsx">Excel</a>
      </div>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Rank</th><th>Team</th><th>Judges</th><th>Total</th><th>Avg</th><th>Final</th>${data.criteria.map(c => `<th>${CC.esc(c.key)}</th>`).join("")}</tr></thead>
      <tbody>${data.rows.length ? data.rows.map(r => `<tr>
        <td class="mono"><b>${r.rank ? "#" + r.rank : "—"}</b></td>
        <td><b>${CC.esc(r.teamName)}</b><small>${CC.esc(r.teamId || r.ref)} · ${CC.esc(r.domain)}</small></td>
        <td class="mono">${r.evaluatorCount}</td>
        <td class="mono">${r.totalScore}</td>
        <td class="mono">${r.averageScore}/${r.maxTotal}</td>
        <td class="mono"><b>${r.evaluatorCount ? r.finalScore : "—"}</b></td>
        ${data.criteria.map(c => `<td class="mono"><small>${r.criteriaAvg[c.key] || 0}</small></td>`).join("")}
      </tr>`).join("") : `<tr><td colspan="${6 + data.criteria.length}" class="empty">No submitted judge scorecards yet.</td></tr>`}</tbody>
    </table></div>`;
  if (CC.$("#hkFreeze")) CC.$("#hkFreeze").onclick = async () => {
    try { await CC.api("/api/ops/scoreboards/control", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ board:"hackathon", action: data.frozen ? "unfreeze" : "freeze" }) }); CC.toast("Updated"); CC.views["hack-board"](root); }
    catch (e) { CC.toast(e.message, true); }
  };
  if (CC.$("#hkPub")) CC.$("#hkPub").onclick = async () => {
    try { await CC.api("/api/ops/scoreboards/control", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ board:"hackathon", action: data.published ? "unpublish" : "publish" }) }); CC.toast("Updated"); CC.views["hack-board"](root); }
    catch (e) { CC.toast(e.message, true); }
  };
};

/* ---------------- 15. VOLUNTEERS ---------------- */
CC.views.volunteers = async root => {
  const [data, venData] = await Promise.all([CC.api("/api/ops/volunteers"), CC.api("/api/ops/venues")]);
  const vols = data.volunteers || [], venues = venData.venues || [];
  const vMap = new Map(venues.map(v => [v.id, v.name]));
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>VOLUNTEERS</h2><p>Manage volunteer profiles, venue duty shifts &amp; check-in attendance.</p></div>
      <div style="display:flex;gap:8px"><button class="btn solid" id="addVolBtn">+ Add Volunteer</button><a class="btn" href="/api/ops/export?type=volunteers&format=xlsx">Excel</a></div>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Name</th><th>Contact</th><th>Venue</th><th>Shift</th><th>Responsibilities</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${vols.length ? vols.map(v => `<tr>
        <td><b>${CC.esc(v.name)}</b></td>
        <td><small>${CC.esc(v.email || "")}</small><small>${CC.esc(v.phone || "")}</small></td>
        <td>${CC.esc(vMap.get(v.venueId) || "—")}</td>
        <td>${CC.esc(v.shift || "—")}</td>
        <td><small>${CC.esc(v.responsibilities || "")}</small></td>
        <td><span class="pill ${v.attendanceStatus==="checked_in"||v.attendanceStatus==="completed"?"ok":v.attendanceStatus==="absent"?"err":"dim"}">${v.attendanceStatus.replace("_"," ")}</span></td>
        <td><div style="display:flex;gap:5px"><button class="btn sm" data-ved="${v.id}">Edit</button><button class="btn sm no" data-vdl="${v.id}">Delete</button></div></td>
      </tr>`).join("") : `<tr><td colspan="7" class="empty">No volunteers added yet.</td></tr>`}</tbody>
    </table></div>`;
  const openVolModal = v => {
    CC.openModal(v ? "EDIT VOLUNTEER" : "ADD VOLUNTEER", `
      <div class="form-grid">
        <div class="fg"><label>Name *</label><input class="inp" id="vlName" value="${CC.esc(v?.name || "")}"></div>
        <div class="fg"><label>Email</label><input class="inp" type="email" id="vlEmail" value="${CC.esc(v?.email || "")}"></div>
        <div class="fg"><label>Phone</label><input class="inp" id="vlPhone" value="${CC.esc(v?.phone || "")}"></div>
        <div class="fg"><label>Assigned Venue</label><select class="sel" id="vlVen"><option value="">Any</option>${venues.map(x => `<option value="${x.id}" ${v?.venueId===x.id?"selected":""}>${CC.esc(x.name)}</option>`).join("")}</select></div>
        <div class="fg"><label>Duty Shift</label><input class="inp" id="vlShift" value="${CC.esc(v?.shift || "")}" placeholder="Day 1 · 08:00–16:00"></div>
        <div class="fg"><label>Attendance</label><select class="sel" id="vlAtt">${["scheduled","checked_in","absent","completed"].map(s => `<option value="${s}" ${(v?.attendanceStatus||"scheduled")===s?"selected":""}>${s.replace("_"," ")}</option>`).join("")}</select></div>
      </div>
      <div class="fg"><label>Responsibilities</label><textarea class="txta" id="vlResp">${CC.esc(v?.responsibilities || "")}</textarea></div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="vlSave">Save</button>`);
    CC.$("#vlSave").onclick = async () => {
      await CC.api("/api/ops/volunteers", { method: v ? "PATCH" : "POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ id: v?.id, name: CC.$("#vlName").value, email: CC.$("#vlEmail").value, phone: CC.$("#vlPhone").value, venueId: CC.$("#vlVen").value || null, shift: CC.$("#vlShift").value, attendanceStatus: CC.$("#vlAtt").value, responsibilities: CC.$("#vlResp").value }) });
      CC.closeModal(); CC.toast("Saved"); CC.views.volunteers(root);
    };
  };
  CC.$("#addVolBtn").onclick = () => openVolModal();
  CC.$$("[data-ved]").forEach(b => b.onclick = () => openVolModal(vols.find(x => x.id === b.dataset.ved)));
  CC.$$("[data-vdl]").forEach(b => b.onclick = async () => {
    await CC.api(`/api/ops/volunteers?id=${encodeURIComponent(b.dataset.vdl)}`, { method:"DELETE" });
    CC.toast("Deleted"); CC.views.volunteers(root);
  });
};

/* ---------------- 17. CERTIFICATES ---------------- */
CC.views.certificates = async root => {
  const data = await CC.api("/api/ops/certificates");
  const certs = data.certificates || [];
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>CERTIFICATES &amp; VERIFICATION</h2><p>Participant certificates require verified attendance (min ${data.minCheckins} scan). Each certificate gets a unique QR verification code &amp; downloadable PDF.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn" href="verify.html" target="_blank" rel="noopener">Public Verify Page ↗</a><a class="btn" href="/api/ops/export?type=certificates&format=xlsx">Excel</a></div>
    </div>
    <div class="card" style="margin-bottom:14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <button class="btn solid" data-cgen="bulk_participants">Issue Verified Participants</button>
      <button class="btn" data-cgen="bulk_volunteers">Issue Volunteers</button>
      <button class="btn" data-cgen="bulk_judges">Issue Judges &amp; Mentors</button>
      <button class="btn" id="oneCertBtn">+ Single / Organizer Cert</button>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Verification ID</th><th>Recipient</th><th>Type</th><th>Team / Role</th><th>Issued</th><th>PDF</th></tr></thead>
      <tbody>${certs.length ? certs.map(c => `<tr>
        <td class="mono"><code>${CC.esc(c.verificationId)}</code></td>
        <td><b>${CC.esc(c.recipientName)}</b><small>${CC.esc(c.email || "")}</small></td>
        <td><span class="pill info">${CC.esc(c.certType)}</span></td>
        <td><small>${CC.esc(c.teamName || c.roleLabel || "—")}</small></td>
        <td class="mono"><small>${CC.fmtDate(c.issuedAt)}</small></td>
        <td><a class="btn sm solid" href="/api/ops/certificates/pdf?id=${encodeURIComponent(c.id)}" target="_blank" rel="noopener">PDF ↗</a></td>
      </tr>`).join("") : `<tr><td colspan="6" class="empty">No certificates issued yet.</td></tr>`}</tbody>
    </table></div>`;
  CC.$$("[data-cgen]").forEach(b => b.onclick = async () => {
    try {
      const r = await CC.api("/api/ops/certificates/generate", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ mode: b.dataset.cgen, certType: b.dataset.cgen.includes("vol") ? "volunteer" : b.dataset.cgen.includes("judge") ? "judge" : "participant" }) });
      CC.toast(`Issued ${r.created.length}, skipped ${r.skipped.length}`); CC.views.certificates(root);
    } catch (e) { CC.toast(e.message, true); }
  });
  CC.$("#oneCertBtn").onclick = () => {
    CC.openModal("ISSUE SINGLE CERTIFICATE", `
      <div class="form-grid">
        <div class="fg"><label>Recipient Name *</label><input class="inp" id="ctName"></div>
        <div class="fg"><label>Type</label><select class="sel" id="ctType"><option value="organizer">Organizer</option><option value="winner">Winner / Excellence</option><option value="volunteer">Volunteer</option><option value="judge">Judge</option><option value="mentor">Mentor</option><option value="participant">Participant</option></select></div>
        <div class="fg"><label>Email</label><input class="inp" type="email" id="ctEmail"></div>
        <div class="fg"><label>Role / Team Label</label><input class="inp" id="ctRole" placeholder="e.g. Core Organizer"></div>
      </div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="ctSave">Issue Certificate</button>`);
    CC.$("#ctSave").onclick = async () => {
      try {
        await CC.api("/api/ops/certificates/generate", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ certType: CC.$("#ctType").value, recipientName: CC.$("#ctName").value, email: CC.$("#ctEmail").value, roleLabel: CC.$("#ctRole").value, overrideAttendance: true }) });
        CC.closeModal(); CC.toast("Certificate issued"); CC.views.certificates(root);
      } catch (e) { CC.toast(e.message, true); }
    };
  };
};

/* ---------------- 19. USER ROLES & PERMISSIONS ---------------- */
CC.views.users = async root => {
  const [data, venData, jdgData] = await Promise.all([CC.api("/api/ops/users"), CC.api("/api/ops/venues"), CC.api("/api/ops/judges")]);
  const users = data.users || [], venues = venData.venues || [], judges = jdgData.judges || [];
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>USER ROLES &amp; ACCESS</h2><p>Server-enforced 4-role RBAC: Super Admin, Organizer, Venue Volunteer (venue-scoped &amp; redacted), and Evaluator/Judge.</p></div>
      <button class="btn solid" id="addUsrBtn">+ Add Staff Account</button>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>User</th><th>Role</th><th>Scope</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${users.map(u => `<tr>
        <td><b>${CC.esc(u.name)}</b><small>${CC.esc(u.email)}</small></td>
        <td><span class="pill ${u.role==="super_admin"?"purp":u.role==="organizer"?"info":u.role==="venue_volunteer"?"ok":"warn"}">${u.role.replace(/_/g," ")}</span></td>
        <td><small>${u.managedByEnv ? "Env primary" : u.role==="venue_volunteer" ? `${(u.venueIds||[]).length} venue(s)` : u.judgeId ? "Linked judge" : "Full"}</small></td>
        <td><span class="pill ${u.active!==false?"ok":"err"}">${u.active!==false?"Active":"Disabled"}</span></td>
        <td>${u.managedByEnv ? `<small style="color:var(--mute)">ENV</small>` : `<button class="btn sm no" data-udel="${u.id}">Delete</button>`}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
  CC.$("#addUsrBtn").onclick = () => {
    CC.openModal("ADD STAFF ACCOUNT", `
      <div class="form-grid">
        <div class="fg"><label>Name *</label><input class="inp" id="usName"></div>
        <div class="fg"><label>Email *</label><input class="inp" type="email" id="usEmail"></div>
        <div class="fg"><label>Password (min 6 chars) *</label><input class="inp" type="password" id="usPass"></div>
        <div class="fg"><label>Role *</label><select class="sel" id="usRole"><option value="organizer">Organizer</option><option value="venue_volunteer">Venue Volunteer</option><option value="evaluator">Evaluator / Judge</option><option value="super_admin">Super Admin</option></select></div>
      </div>
      <div class="fg"><label>Assigned Venues (for Venue Volunteer)</label><div style="display:flex;flex-wrap:wrap;gap:6px">${venues.map(v => `<label class="btn sm"><input type="checkbox" data-uv="${v.id}"> ${CC.esc(v.name)}</label>`).join("") || `<small style="color:var(--dim)">No venues yet</small>`}</div></div>
      <div class="fg"><label>Link Judge Profile (for Evaluator)</label><select class="sel" id="usJudge"><option value="">None</option>${judges.map(j => `<option value="${j.id}">${CC.esc(j.name)}</option>`).join("")}</select></div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="usSave">Create User</button>`);
    CC.$("#usSave").onclick = async () => {
      try {
        await CC.api("/api/ops/users", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ name: CC.$("#usName").value, email: CC.$("#usEmail").value, password: CC.$("#usPass").value, role: CC.$("#usRole").value, venueIds: CC.$$("[data-uv]:checked").map(x => x.dataset.uv), judgeId: CC.$("#usJudge").value || null }) });
        CC.closeModal(); CC.toast("User created"); CC.views.users(root);
      } catch (e) { CC.toast(e.message, true); }
    };
  };
  CC.$$("[data-udel]").forEach(b => b.onclick = async () => {
    if (!CC.confirm2("udel-" + b.dataset.udel, "Click Delete again to remove user")) return;
    await CC.api(`/api/ops/users?id=${encodeURIComponent(b.dataset.udel)}`, { method:"DELETE" });
    CC.toast("Deleted"); CC.views.users(root);
  });
};

/* ---------------- 20. AUDIT LOGS ---------------- */
CC.views.audit = async root => {
  const data = await CC.api("/api/ops/audit");
  root.innerHTML = `
    <div class="page-hd"><div><h2>AUDIT LOGS</h2><p>Immutable trail of critical operations: allocations, score modifications, reopenings, approvals, and publications.</p></div></div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Summary</th><th>Reason</th></tr></thead>
      <tbody>${data.logs.length ? data.logs.map(l => `<tr>
        <td class="mono"><small>${CC.fmtDate(l.at)}</small></td>
        <td><b>${CC.esc(l.actorEmail)}</b><small>${CC.esc(l.actorRole)}</small></td>
        <td><span class="pill info">${CC.esc(l.action)}</span></td>
        <td>${CC.esc(l.summary)}</td>
        <td><small>${CC.esc(l.reason || "—")}</small></td>
      </tr>`).join("") : `<tr><td colspan="5" class="empty">No audit events recorded yet.</td></tr>`}</tbody>
    </table></div>`;
};

/* ---------------- 21. SETTINGS (SCORING, DEADLINES, TIMELINE & BACKUP) ---------------- */
CC.views.settings = async root => {
  const { config: cfg } = await CC.api("/api/ops/config");
  const isSA = CC.state.me?.role === "super_admin";
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>SETTINGS &amp; CONFIGURATION</h2><p>Configure event status, deadlines, scoring normalization, data retention date, live timeline &amp; full database backup.</p></div>
      ${isSA ? `<a class="btn solid" href="/api/ops/backup">Download JSON Backup</a>` : ""}
    </div>
    <div class="grid2">
      <div class="card">
        <div class="card-hd"><h3>Event Controls &amp; Deadlines</h3></div>
        <div class="fg" style="margin-bottom:10px"><label>Event Phase</label><select class="sel" id="stPhase">${["registration_open","shortlisting","live","judging","completed"].map(p => `<option value="${p}" ${cfg.eventStatus===p?"selected":""}>${p.replace(/_/g," ")}</option>`).join("")}</select></div>
        <div class="fg" style="margin-bottom:10px"><label>RSVP Deadline (ISO)</label><input class="inp" id="stRsvp" value="${CC.esc(cfg.rsvpDeadline || "")}"></div>
        <div class="fg" style="margin-bottom:10px"><label>Project Submission Deadline (ISO)</label><input class="inp" id="stSub" value="${CC.esc(cfg.submissionDeadline || "")}"></div>
        <div class="fg" style="margin-bottom:10px"><label>Data Retention Date</label><input class="inp" type="date" id="stRet" value="${CC.esc(cfg.dataRetentionDate || "")}" ${isSA?"":"disabled"}></div>
        <div class="fg" style="margin-bottom:12px"><label>Min Check-ins for Participant Certificate</label><input class="inp" type="number" min="0" max="5" id="stMinC" value="${cfg.certificateMinCheckins || 1}" ${isSA?"":"disabled"}></div>
        <button class="btn solid" id="stSaveBtn">Save Event Settings</button>
      </div>
      <div class="card">
        <div class="card-hd"><h3>Scoring Normalization</h3></div>
        <div class="fg" style="margin-bottom:12px"><label>Abstract Scoreboard Normalization</label><select class="sel" id="stAbNorm" ${isSA?"":"disabled"}><option value="none" ${cfg.abstractScoring?.normalization==="none"?"selected":""}>None (Raw Weighted %)</option><option value="zscore" ${cfg.abstractScoring?.normalization==="zscore"?"selected":""}>Z-Score (Adjust Strict/Lenient Judges)</option><option value="minmax" ${cfg.abstractScoring?.normalization==="minmax"?"selected":""}>Min-Max Scaling (0–100 per Evaluator)</option></select></div>
        <div class="fg" style="margin-bottom:12px"><label>Hackathon Scoreboard Normalization</label><select class="sel" id="stHkNorm" ${isSA?"":"disabled"}><option value="none" ${cfg.hackathonScoring?.normalization==="none"?"selected":""}>None (Raw Weighted %)</option><option value="zscore" ${cfg.hackathonScoring?.normalization==="zscore"?"selected":""}>Z-Score (Adjust Strict/Lenient Judges)</option><option value="minmax" ${cfg.hackathonScoring?.normalization==="minmax"?"selected":""}>Min-Max Scaling (0–100 per Judge)</option></select></div>
        <p style="font-size:12px;color:var(--dim);margin-bottom:12px">Hackathon Rubric: ${(cfg.hackathonScoring?.criteria||[]).map(c => `${CC.esc(c.name)} (${c.max})`).join(" · ")}</p>
        ${isSA ? `<button class="btn solid" id="stScoreSave">Save Scoring Config</button>` : `<small style="color:var(--dim)">Only Super Admin can change scoring formulas.</small>`}
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-hd"><h3>Live Public Timeline (Syncs to Homepage)</h3><button class="btn sm solid" id="tlSaveBtn">Publish Schedule Updates</button></div>
      <textarea class="txta" id="tlJson" style="min-height:220px;font-family:monospace;font-size:12px">${CC.esc(JSON.stringify(cfg.timeline || [], null, 2))}</textarea>
      <small style="color:var(--dim);display:block;margin-top:6px">Edit schedule entries (JSON). Changes immediately reflect on the public ORIGINATE 2.0 timeline.</small>
    </div>`;

  CC.$("#stSaveBtn").onclick = async () => {
    try {
      await CC.api("/api/ops/config", { method:"PATCH", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ eventStatus: CC.$("#stPhase").value, rsvpDeadline: CC.$("#stRsvp").value, submissionDeadline: CC.$("#stSub").value, dataRetentionDate: CC.$("#stRet").value, certificateMinCheckins: Number(CC.$("#stMinC").value) }) });
      CC.toast("Settings saved");
    } catch (e) { CC.toast(e.message, true); }
  };
  if (CC.$("#stScoreSave")) CC.$("#stScoreSave").onclick = async () => {
    await CC.api("/api/ops/config", { method:"PATCH", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ abstractScoring: { normalization: CC.$("#stAbNorm").value }, hackathonScoring: { normalization: CC.$("#stHkNorm").value } }) });
    CC.toast("Scoring normalization updated");
  };
  CC.$("#tlSaveBtn").onclick = async () => {
    try {
      const timeline = JSON.parse(CC.$("#tlJson").value);
      await CC.api("/api/ops/config", { method:"PATCH", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ timeline }) });
      CC.toast("Timeline published to public website!");
    } catch (e) { CC.toast("Invalid JSON or save failed: " + e.message, true); }
  };
};

// Boot Command Center
CC.boot();
})();
