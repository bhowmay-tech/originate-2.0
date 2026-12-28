// ORIGINATE 2.0 Command Center — Operations Modules:
// Checklist, Accommodation, Venue Management, QR Attendance, Shortlisting & RSVP, Announcements, Help Desk
(function(){
const CC = window.CC;

/* ---------------- 4. ORGANIZER CHECKLIST ---------------- */
CC.views.checklist = async root => {
  let fltStatus = "all", fltPri = "all", q = "";
  const load = async () => {
    const data = await CC.api("/api/ops/tasks");
    CC.state.tasks = data.tasks || [];
    const s = data.summary;
    const list = CC.state.tasks.filter(t =>
      (fltStatus === "all" || (fltStatus === "overdue" ? t.overdue : t.status === fltStatus)) &&
      (fltPri === "all" || t.priority === fltPri) &&
      (!q || [t.title, t.description, t.assignee].join(" ").toLowerCase().includes(q.toLowerCase()))
    );
    root.innerHTML = `
      <div class="page-hd">
        <div><h2>ORGANIZER CHECKLIST</h2><p>Centralized task assignment, priorities, overdue tracking &amp; completion history.</p></div>
        <div style="display:flex;gap:8px"><button class="btn solid" id="addTaskBtn">+ New Task</button><a class="btn" href="/api/ops/export?type=checklist&format=xlsx">Excel</a></div>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px">
          <b>Overall Completion: ${s.pct}%</b>
          <span style="font-size:12px;color:var(--dim)">${s.completed} completed · ${s.pending} pending · <span style="color:${s.overdue ? "var(--err)" : "var(--dim)"}">${s.overdue} overdue</span></span>
        </div>
        <div class="prog-bar ${s.pct === 100 ? "ok" : "info"}"><i style="width:${s.pct}%"></i></div>
      </div>
      <div class="toolbar">
        <div class="search-box">${ico("search",14)}<input id="tQ" placeholder="Search task or organizer…" value="${CC.esc(q)}"></div>
        <select class="sel" id="tFlt" style="width:auto"><option value="all">All statuses</option><option value="pending" ${fltStatus==="pending"?"selected":""}>Pending</option><option value="in_progress" ${fltStatus==="in_progress"?"selected":""}>In Progress</option><option value="completed" ${fltStatus==="completed"?"selected":""}>Completed</option><option value="overdue" ${fltStatus==="overdue"?"selected":""}>Overdue</option></select>
        <select class="sel" id="tPri" style="width:auto"><option value="all">All priorities</option><option value="urgent" ${fltPri==="urgent"?"selected":""}>Urgent</option><option value="high" ${fltPri==="high"?"selected":""}>High</option><option value="medium" ${fltPri==="medium"?"selected":""}>Medium</option><option value="low" ${fltPri==="low"?"selected":""}>Low</option></select>
      </div>
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Task</th><th>Assignee</th><th>Priority</th><th>Due Date</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>${list.length ? list.map(t => `<tr style="${t.overdue ? "background:rgba(255,142,126,.05)" : ""}">
          <td><b>${CC.esc(t.title)}</b>${t.overdue ? ` <span class="pill err">Overdue</span>` : ""}<small>${CC.esc(t.description || "")}</small></td>
          <td>${CC.esc(t.assignee || "Unassigned")}</td>
          <td><span class="pill ${t.priority}">${t.priority}</span></td>
          <td class="mono">${CC.esc(t.dueDate || "—")}</td>
          <td><select class="sel" style="width:auto;min-height:30px;padding:3px 6px;font-size:12px" data-tstat="${t.id}">
            <option value="pending" ${t.status==="pending"?"selected":""}>Pending</option>
            <option value="in_progress" ${t.status==="in_progress"?"selected":""}>In Progress</option>
            <option value="completed" ${t.status==="completed"?"selected":""}>Completed</option>
          </select></td>
          <td><div style="display:flex;gap:5px"><button class="btn sm" data-tedit="${t.id}">Edit</button><button class="btn sm no" data-tdel="${t.id}">Delete</button></div></td>
        </tr>`).join("") : `<tr><td colspan="6" class="empty">No tasks yet. Create your first event checklist task.</td></tr>`}</tbody>
      </table></div>`;

    CC.$("#tQ").oninput = e => { q = e.target.value; load(); };
    CC.$("#tFlt").onchange = e => { fltStatus = e.target.value; load(); };
    CC.$("#tPri").onchange = e => { fltPri = e.target.value; load(); };
    CC.$("#addTaskBtn").onclick = () => openTaskModal();
    CC.$$("[data-tedit]").forEach(b => b.onclick = () => openTaskModal(CC.state.tasks.find(x => x.id === b.dataset.tedit)));
    CC.$$("[data-tstat]").forEach(sel => sel.onchange = async () => {
      const t = CC.state.tasks.find(x => x.id === sel.dataset.tstat);
      await CC.api("/api/ops/tasks", { method:"PATCH", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ ...t, status: sel.value }) });
      CC.toast("Task status updated"); load();
    });
    CC.$$("[data-tdel]").forEach(b => b.onclick = async () => {
      if (!CC.confirm2("tdel-" + b.dataset.tdel, "Click Delete again to remove task")) return;
      await CC.api(`/api/ops/tasks?id=${encodeURIComponent(b.dataset.tdel)}`, { method:"DELETE" });
      CC.toast("Task deleted"); load();
    });
  };

  function openTaskModal(t){
    CC.openModal(t ? "EDIT TASK" : "NEW CHECKLIST TASK", `
      <div class="fg"><label>Task Title *</label><input class="inp" id="tkTitle" value="${CC.esc(t?.title || "")}"></div>
      <div class="fg"><label>Description</label><textarea class="txta" id="tkDesc">${CC.esc(t?.description || "")}</textarea></div>
      <div class="form-grid">
        <div class="fg"><label>Assignee / Team</label><input class="inp" id="tkAsg" value="${CC.esc(t?.assignee || "")}" placeholder="e.g. Logistics Team"></div>
        <div class="fg"><label>Due Date</label><input class="inp" type="date" id="tkDue" value="${CC.esc((t?.dueDate || "").slice(0,10))}"></div>
        <div class="fg"><label>Priority</label><select class="sel" id="tkPri">${["low","medium","high","urgent"].map(p => `<option value="${p}" ${(t?.priority||"medium")===p?"selected":""}>${p}</option>`).join("")}</select></div>
        <div class="fg"><label>Status</label><select class="sel" id="tkStat">${["pending","in_progress","completed"].map(s => `<option value="${s}" ${(t?.status||"pending")===s?"selected":""}>${s.replace("_"," ")}</option>`).join("")}</select></div>
      </div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="tkSave">${t ? "Save Changes" : "Create Task"}</button>`);
    CC.$("#tkSave").onclick = async () => {
      try {
        await CC.api("/api/ops/tasks", { method: t ? "PATCH" : "POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ id: t?.id, title: CC.$("#tkTitle").value, description: CC.$("#tkDesc").value, assignee: CC.$("#tkAsg").value, dueDate: CC.$("#tkDue").value, priority: CC.$("#tkPri").value, status: CC.$("#tkStat").value }) });
        CC.closeModal(); CC.toast("Task saved"); load();
      } catch (e) { CC.toast(e.message, true); }
    };
  }
  await load();
};

/* ---------------- 5. ACCOMMODATION MANAGEMENT (GIRLS & BOYS + REQUESTS) ---------------- */
CC.views.accommodation = async root => {
  let tab = "requests", reqGender = "all", reqStatus = "all", q = "";
  const gBadge = g => g === "girls"
    ? `<span class="pill purp">Girls</span>`
    : g === "boys"
    ? `<span class="pill info">Boys</span>`
    : `<span class="pill warn">Pick section</span>`;

  const roomCard = r => {
    const pct = r.capacity ? Math.round((r.occupied / r.capacity) * 100) : 0;
    return `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div><b style="font-size:17px">Room ${CC.esc(r.roomNumber)}</b><small style="display:block;color:var(--dim)">${CC.esc(r.block || (r.category==="girls"?"Girls Hostel":"Boys Hostel"))} ${gBadge(r.category)}</small></div>
        <span class="pill ${r.available === 0 ? "err" : "ok"}">${r.occupied}/${r.capacity}</span>
      </div>
      <div class="prog-bar ${pct>=100?"err":pct>=75?"warn":"ok"}" style="margin:10px 0"><i style="width:${pct}%"></i></div>
      <div style="display:grid;gap:5px;font-size:12px">${r.allocations.length ? r.allocations.map(a => `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:4px 0;border-top:1px solid var(--line)">
          <span>${CC.esc(a.participantName)} <small style="display:inline;color:var(--dim)">(${CC.esc(a.teamId)})</small></span>
          <div style="display:flex;gap:4px">
            ${a.checkInAt ? `<span class="pill ok" style="font-size:9px">IN</span>` : `<button class="btn sm" style="padding:2px 6px;min-height:24px" data-cio="${r.id}:${a.teamDocId}:${a.memberIndex}:checkin">Check-in</button>`}
            ${a.checkInAt && !a.checkOutAt ? `<button class="btn sm warn" style="padding:2px 6px;min-height:24px" data-cio="${r.id}:${a.teamDocId}:${a.memberIndex}:checkout">Out</button>` : ""}
          </div>
        </div>`).join("") : `<small style="color:var(--dim)">Empty room (${r.available} slots free)</small>`}</div>
      <div style="display:flex;gap:6px;margin-top:12px"><button class="btn sm" data-redit="${r.id}">Edit</button><button class="btn sm no" data-rdel="${r.id}">Delete</button></div>
    </div>`;
  };

  const load = async () => {
    const data = await CC.api("/api/ops/rooms");
    CC.state.rooms = data.rooms || [];
    const s = data.summary;
    const gs = s.girls || { requested:0, pending:0, confirmed:0, roomCap:0, roomOcc:0, availableSlots:0, roomCount:0 };
    const bs = s.boys || { requested:0, pending:0, confirmed:0, roomCap:0, roomOcc:0, availableSlots:0, roomCount:0 };
    const matchQ = str => !q || str.toLowerCase().includes(q.toLowerCase());
    const requests = (data.requests || []).filter(r =>
      (reqGender === "all" || r.gender === reqGender) &&
      (reqStatus === "all" || r.status === reqStatus) &&
      matchQ([r.teamId, r.teamName, r.name, r.college, r.roomNumber || "", r.mobile || ""].join(" "))
    );
    const teams = (data.teams || []).filter(t => matchQ([t.teamId, t.teamName, ...t.members.map(m => `${m.name} ${m.roomNumber || ""} ${m.gender}`)].join(" ")));

    const renderSection = cat => {
      const st = cat === "girls" ? gs : bs;
      const rooms = CC.state.rooms.filter(r => r.category === cat);
      const secReqs = (data.requests || []).filter(r => r.gender === cat && matchQ([r.teamId, r.teamName, r.name, r.roomNumber || ""].join(" ")));
      const label = cat === "girls" ? "GIRLS" : "BOYS";
      const accent = cat === "girls" ? "accent-purp" : "accent-info";
      return `
        <div class="kpi-grid">
          <div class="kpi ${accent}"><div class="kpi-lbl">${label} Requests</div><div class="kpi-val">${st.requested}</div><div class="kpi-sub">${st.pending} pending approval</div></div>
          <div class="kpi accent-ok"><div class="kpi-lbl">${label} Confirmed</div><div class="kpi-val">${st.confirmed}</div></div>
          <div class="kpi"><div class="kpi-lbl">${label} Rooms</div><div class="kpi-val">${st.roomOcc} / ${st.roomCap}</div><div class="kpi-sub">${st.roomCount} room(s)</div></div>
          <div class="kpi ${st.availableSlots ? "accent-ok" : "accent-err"}"><div class="kpi-lbl">Free Slots</div><div class="kpi-val">${st.availableSlots}</div></div>
        </div>
        <div class="card" style="margin-bottom:14px">
          <div class="card-hd"><h3>${label} Accommodation Requests (${secReqs.length})</h3><button class="btn sm solid" data-addcat="${cat}">+ Add ${cat==="girls"?"Girls":"Boys"} Room</button></div>
          ${secReqs.length ? `<div class="tbl-wrap" style="border:0"><table class="tbl">
            <thead><tr><th>Participant</th><th>Team</th><th>Contact</th><th>Room</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>${secReqs.map(r => `<tr>
              <td><b>${CC.esc(r.name)}</b><small>${CC.esc(r.college || "")}${r.notes ? " · " + CC.esc(r.notes) : ""}</small></td>
              <td><b>${CC.esc(r.teamId)}</b><small>${CC.esc(r.teamName)}</small></td>
              <td><small>${CC.esc(r.mobile || "—")}</small></td>
              <td>${r.roomNumber ? `<b style="color:var(--ok)">Room ${CC.esc(r.roomNumber)}</b>` : `<span style="color:var(--dim)">Not assigned</span>`}</td>
              <td><span class="pill ${r.status==="confirmed"?"ok":r.status==="pending"?"warn":"dim"}">${r.status.replace("_"," ")}</span></td>
              <td><div style="display:flex;gap:5px"><button class="btn sm solid" data-allocone="${r.teamDocId}:${r.memberIndex}:${cat}">${r.roomNumber?"Reassign":"Assign Room"}</button><button class="btn sm no" data-rejectreq="${r.teamDocId}:${r.memberIndex}">Clear</button></div></td>
            </tr>`).join("")}</tbody>
          </table></div>` : `<p class="empty" style="padding:18px">No ${cat} accommodation requests yet.</p>`}
        </div>
        <h3 style="font-size:11.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);margin:14px 0 10px">${label} Hostel Rooms (${rooms.length})</h3>
        <div class="grid3">${rooms.length ? rooms.map(roomCard).join("") : `<div class="card empty" style="grid-column:1/-1">No ${cat} rooms added yet. Click <b>+ Add ${cat==="girls"?"Girls":"Boys"} Room</b>.</div>`}</div>`;
    };

    root.innerHTML = `
      <div class="page-hd">
        <div><h2>ACCOMMODATION MANAGEMENT</h2><p>Separate <b>Girls</b> &amp; <b>Boys</b> hostel sections, live accommodation request queue, gender-validated allocation &amp; check-in/check-out tracking.</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" data-addcat="girls">+ Girls Room</button>
          <button class="btn" data-addcat="boys">+ Boys Room</button>
          <button class="btn solid" id="addReqBtn">+ Add Request</button>
          <a class="btn" href="/api/ops/export?type=accommodation&format=xlsx">Excel</a>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi accent-warn"><div class="kpi-lbl">Pending Requests</div><div class="kpi-val">${s.totalPending || 0}</div><div class="kpi-sub">of ${s.totalReq} total requests</div></div>
        <div class="kpi accent-purp"><div class="kpi-lbl">Girls Stay</div><div class="kpi-val">${gs.confirmed}/${gs.requested}</div><div class="kpi-sub">${gs.availableSlots} free slots</div></div>
        <div class="kpi accent-info"><div class="kpi-lbl">Boys Stay</div><div class="kpi-val">${bs.confirmed}/${bs.requested}</div><div class="kpi-sub">${bs.availableSlots} free slots</div></div>
        <div class="kpi ${s.availableSlots ? "accent-ok" : "accent-err"}"><div class="kpi-lbl">Total Capacity</div><div class="kpi-val">${s.totalOcc} / ${s.totalCap}</div><div class="kpi-sub">${s.availableSlots} free overall</div></div>
      </div>

      <div class="tabs">
        <button class="tab ${tab==="requests"?"act":""}" data-at="requests">Requests (${s.totalReq})</button>
        <button class="tab ${tab==="girls"?"act":""}" data-at="girls">Girls Section (${gs.requested})</button>
        <button class="tab ${tab==="boys"?"act":""}" data-at="boys">Boys Section (${bs.requested})</button>
        <button class="tab ${tab==="teams"?"act":""}" data-at="teams">All Teams</button>
      </div>

      ${tab === "requests" ? `
        <div class="toolbar">
          <div class="search-box">${ico("search",14)}<input id="accQ" placeholder="Search participant, Team ID, room…" value="${CC.esc(q)}"></div>
          <select class="sel" id="reqGFlt" style="width:auto"><option value="all">Girls &amp; Boys</option><option value="girls" ${reqGender==="girls"?"selected":""}>Girls only</option><option value="boys" ${reqGender==="boys"?"selected":""}>Boys only</option></select>
          <select class="sel" id="reqSFlt" style="width:auto"><option value="all">All statuses</option><option value="pending" ${reqStatus==="pending"?"selected":""}>Pending</option><option value="confirmed" ${reqStatus==="confirmed"?"selected":""}>Confirmed</option></select>
        </div>
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Participant</th><th>Team</th><th>Section</th><th>Contact</th><th>Room</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${requests.length ? requests.map(r => `<tr>
            <td><b>${CC.esc(r.name)}</b><small>${CC.esc(r.college || "")}${r.notes ? " · " + CC.esc(r.notes) : ""}</small></td>
            <td><b>${CC.esc(r.teamId)}</b><small>${CC.esc(r.teamName)}</small></td>
            <td><select class="sel" style="width:auto;min-height:28px;padding:2px 6px;font-size:11.5px" data-setg="${r.teamDocId}:${r.memberIndex}">
              ${r.gender==="girls"||r.gender==="boys"?"":`<option value="" selected disabled>Select…</option>`}
              <option value="girls" ${r.gender==="girls"?"selected":""}>Girls</option>
              <option value="boys" ${r.gender==="boys"?"selected":""}>Boys</option>
            </select></td>
            <td><small>${CC.esc(r.mobile || "—")}</small></td>
            <td>${r.roomNumber ? `<b style="color:var(--ok)">${CC.esc(r.roomNumber)}</b>` : `<span style="color:var(--dim)">—</span>`}</td>
            <td><span class="pill ${r.status==="confirmed"?"ok":r.status==="pending"?"warn":"dim"}">${r.status.replace("_"," ")}</span></td>
            <td><div style="display:flex;gap:5px"><button class="btn sm solid" data-allocone="${r.teamDocId}:${r.memberIndex}:${r.gender}">${r.roomNumber?"Reassign":"Assign"}</button><button class="btn sm no" data-rejectreq="${r.teamDocId}:${r.memberIndex}">Remove</button></div></td>
          </tr>`).join("") : `<tr><td colspan="7" class="empty">No accommodation requests match. Teams can request stay in the Team Dashboard → RSVP, or click <b>+ Add Request</b>.</td></tr>`}</tbody>
        </table></div>`
      : tab === "girls" ? renderSection("girls")
      : tab === "boys" ? renderSection("boys")
      : `
        <div class="toolbar"><div class="search-box">${ico("search",14)}<input id="accQ" placeholder="Search Team ID, participant or room…" value="${CC.esc(q)}"></div></div>
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Team</th><th>Participants &amp; Hostel Allocation</th><th>Action</th></tr></thead>
          <tbody>${teams.length ? teams.map(t => `<tr>
            <td><b>${CC.esc(t.teamId)}</b><small>${CC.esc(t.teamName)} · ${t.teamSize} mem</small></td>
            <td><div style="display:grid;gap:6px">${t.members.map(m => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:5px 8px;border:1px solid var(--line);border-radius:6px">
              <span><b>${CC.esc(m.name)}</b> ${gBadge(m.gender)} <small style="display:inline;color:var(--dim)">${m.roomNumber ? `· Room ${CC.esc(m.roomNumber)}` : ""}</small></span>
              <span class="pill ${m.status==="confirmed"?"ok":m.status==="pending"?"warn":"dim"}">${m.status.replace("_"," ")}</span>
            </div>`).join("")}</div></td>
            <td><button class="btn sm solid" data-alloc="${t.teamDocId}">Allocate</button></td>
          </tr>`).join("") : `<tr><td colspan="3" class="empty">No shortlisted teams yet.</td></tr>`}</tbody>
        </table></div>`}`;

    CC.$$("[data-at]").forEach(b => b.onclick = () => { tab = b.dataset.at; load(); });
    if (CC.$("#accQ")) CC.$("#accQ").oninput = e => { q = e.target.value; load(); const inp = CC.$("#accQ"); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); };
    if (CC.$("#reqGFlt")) CC.$("#reqGFlt").onchange = e => { reqGender = e.target.value; load(); };
    if (CC.$("#reqSFlt")) CC.$("#reqSFlt").onchange = e => { reqStatus = e.target.value; load(); };
    CC.$$("[data-addcat]").forEach(b => b.onclick = () => openRoomModal(null, b.dataset.addcat));
    CC.$("#addReqBtn").onclick = () => openAddRequestModal(data.teams || []);
    CC.$$("[data-redit]").forEach(b => b.onclick = () => openRoomModal(CC.state.rooms.find(r => r.id === b.dataset.redit)));
    CC.$$("[data-rdel]").forEach(b => b.onclick = async () => {
      if (!CC.confirm2("rdel-" + b.dataset.rdel, "Click Delete again to remove room")) return;
      try { await CC.api(`/api/ops/rooms?id=${encodeURIComponent(b.dataset.rdel)}`, { method:"DELETE" }); CC.toast("Room deleted"); load(); }
      catch (e) { CC.toast(e.message, true); }
    });
    CC.$$("[data-cio]").forEach(b => b.onclick = async () => {
      const [roomId, teamDocId, memberIndex, action] = b.dataset.cio.split(":");
      await CC.api("/api/ops/rooms/checkinout", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ roomId, teamDocId, memberIndex: Number(memberIndex), action }) });
      CC.toast(`Marked ${action}`); load();
    });
    CC.$$("[data-setg]").forEach(sel => sel.onchange = async () => {
      const [teamDocId, memberIndex] = sel.dataset.setg.split(":");
      await CC.api("/api/ops/rooms/status", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId, memberIndex: Number(memberIndex), gender: sel.value }) });
      CC.toast(`Moved to ${sel.value} section`); load();
    });
    CC.$$("[data-rejectreq]").forEach(b => b.onclick = async () => {
      const [teamDocId, memberIndex] = b.dataset.rejectreq.split(":");
      await CC.api("/api/ops/rooms/allocate", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ action:"unallocate", teamDocId, memberIndices: [Number(memberIndex)] }) });
      await CC.api("/api/ops/rooms/status", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId, memberIndex: Number(memberIndex), status: "not_required" }) });
      CC.toast("Request removed"); load();
    });
    CC.$$("[data-allocone]").forEach(b => b.onclick = () => {
      const [teamDocId, memberIndex, gender] = b.dataset.allocone.split(":");
      const t = data.teams.find(x => x.teamDocId === teamDocId);
      if (t) openAllocModal(t, Number(memberIndex), gender);
    });
    CC.$$("[data-alloc]").forEach(b => b.onclick = () => {
      const t = data.teams.find(x => x.teamDocId === b.dataset.alloc);
      if (t) openAllocModal(t);
    });
  };

  function openRoomModal(r, presetCat){
    const cat = r?.category === "boys" ? "boys" : r?.category === "girls" ? "girls" : (presetCat === "boys" ? "boys" : "girls");
    CC.openModal(r ? "EDIT ROOM" : `ADD ${cat.toUpperCase()} ROOM`, `
      <div class="form-grid">
        <div class="fg"><label>Room Number / Name *</label><input class="inp" id="rmNum" value="${CC.esc(r?.roomNumber || "")}" placeholder="${cat==="girls"?"e.g. G-101":"e.g. B-204"}"></div>
        <div class="fg"><label>Capacity *</label><input class="inp" type="number" min="1" max="100" id="rmCap" value="${r?.capacity || 4}"></div>
        <div class="fg"><label>Block / Hostel</label><input class="inp" id="rmBlk" value="${CC.esc(r?.block || (cat==="girls"?"Girls Hostel":"Boys Hostel"))}" placeholder="${cat==="girls"?"Girls Hostel A":"Boys Hostel A"}"></div>
        <div class="fg"><label>Section *</label><select class="sel" id="rmCat"><option value="girls" ${cat==="girls"?"selected":""}>Girls Hostel</option><option value="boys" ${cat==="boys"?"selected":""}>Boys Hostel</option></select></div>
      </div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="rmSave">Save Room</button>`);
    CC.$("#rmSave").onclick = async () => {
      try {
        await CC.api("/api/ops/rooms", { method: r ? "PATCH" : "POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ id: r?.id, roomNumber: CC.$("#rmNum").value, capacity: Number(CC.$("#rmCap").value), block: CC.$("#rmBlk").value, category: CC.$("#rmCat").value }) });
        CC.closeModal(); CC.toast("Room saved"); load();
      } catch (e) { CC.toast(e.message, true); }
    };
  }

  function openAddRequestModal(teams){
    CC.openModal("ADD ACCOMMODATION REQUEST", `
      <div class="fg"><label>Select Team</label><select class="sel" id="rqTeam"><option value="">Choose team…</option>${teams.map(t => `<option value="${t.teamDocId}">${CC.esc(t.teamId)} · ${CC.esc(t.teamName)}</option>`).join("")}</select></div>
      <div class="fg"><label>Select Participant</label><select class="sel" id="rqMem"><option value="">Choose team first…</option></select></div>
      <div class="fg"><label>Hostel Section</label><select class="sel" id="rqGen"><option value="girls">Girls</option><option value="boys">Boys</option></select></div>
      <div class="fg"><label>Notes (optional)</label><input class="inp" id="rqNote" placeholder="e.g. Early arrival / medical need"></div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="rqSave">Add Request</button>`);
    CC.$("#rqTeam").onchange = () => {
      const t = teams.find(x => x.teamDocId === CC.$("#rqTeam").value);
      CC.$("#rqMem").innerHTML = t ? t.members.map(m => `<option value="${m.memberIndex}">${CC.esc(m.name)}</option>`).join("") : `<option value="">Choose team first…</option>`;
    };
    CC.$("#rqSave").onclick = async () => {
      const teamDocId = CC.$("#rqTeam").value, memberIndex = CC.$("#rqMem").value;
      if (!teamDocId || memberIndex === "") return CC.toast("Select a team and participant", true);
      try {
        await CC.api("/api/ops/rooms/status", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId, memberIndex: Number(memberIndex), gender: CC.$("#rqGen").value, status: "pending", notes: CC.$("#rqNote").value }) });
        CC.closeModal(); CC.toast("Accommodation request added"); load();
      } catch (e) { CC.toast(e.message, true); }
    };
  }

  function openAllocModal(t, onlyIdx, preferGender){
    const matchingRooms = preferGender && (preferGender === "girls" || preferGender === "boys")
      ? CC.state.rooms.filter(r => r.category === preferGender)
      : CC.state.rooms.filter(r => r.category === "girls" || r.category === "boys");
    CC.openModal(`ALLOCATE · ${t.teamName}`, `
      <div class="fg"><label>Select ${preferGender==="girls"?"Girls ":preferGender==="boys"?"Boys ":""}Room</label>
        <select class="sel" id="alRoom"><option value="">Choose room…</option>${matchingRooms.map(r => `<option value="${r.id}">${CC.esc(r.roomNumber)} [${r.category.toUpperCase()}] (${r.available} free of ${r.capacity})</option>`).join("")}</select>
      </div>
      <div class="fg"><label>Select Participants</label>
        <div style="display:grid;gap:6px">${t.members.map(m => `<label style="display:flex;align-items:center;gap:8px;padding:7px 10px;border:1px solid var(--line);border-radius:6px;cursor:pointer">
          <input type="checkbox" data-am="${m.memberIndex}" ${(onlyIdx != null ? m.memberIndex === onlyIdx : m.required) ? "checked" : ""}>
          <span>${CC.esc(m.name)} ${gBadge(m.gender)} ${m.roomNumber ? `<small style="color:var(--ok)">(in ${CC.esc(m.roomNumber)})</small>` : ""}</span>
        </label>`).join("")}</div>
      </div>`,
      `<button class="btn no" id="alClear">Unallocate Selected</button><button class="btn solid" id="alSave">Assign to Room</button>`);
    CC.$("#alSave").onclick = async () => {
      const idxs = CC.$$("[data-am]:checked").map(el => Number(el.dataset.am));
      try {
        await CC.api("/api/ops/rooms/allocate", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ roomId: CC.$("#alRoom").value, teamDocId: t.teamDocId, memberIndices: idxs }) });
        CC.closeModal(); CC.toast("Room allocated"); load();
      } catch (e) { CC.toast(e.message, true); }
    };
    CC.$("#alClear").onclick = async () => {
      const idxs = CC.$$("[data-am]:checked").map(el => Number(el.dataset.am));
      await CC.api("/api/ops/rooms/allocate", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ action:"unallocate", teamDocId: t.teamDocId, memberIndices: idxs }) });
      CC.closeModal(); CC.toast("Unallocated"); load();
    };
  }
  await load();
};

/* ---------------- 6. VENUE MANAGEMENT & TEAM ALLOCATION ---------------- */
CC.views.venues = async root => {
  let q = "", vf = "", ef = "";
  const load = async () => {
    const data = await CC.api("/api/ops/venues");
    CC.state.venues = data.venues || [];
    const allTeams = CC.state.venues.flatMap(v => (v.teams || []).map(t => ({ ...t, venueName: v.name })));
    const filtered = allTeams.filter(t =>
      (!vf || t.venueId === vf) &&
      (!ef || (t.venueEntry?.status || "not_entered") === ef) &&
      (!q || [t.teamId, t.ref, t.teamName, t.venueName].join(" ").toLowerCase().includes(q.toLowerCase()))
    );
    root.innerHTML = `
      <div class="page-hd">
        <div><h2>VENUE MANAGEMENT</h2><p>Automatic capacity enforcement, live entry tracking &amp; printable fallback lists for on-ground volunteers.</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn solid" id="addVenBtn">+ Add Venue</button>
          <button class="btn" onclick="window.print()">Print List</button>
          <a class="btn" href="/api/ops/export?type=venues&format=xlsx">Excel</a>
        </div>
      </div>
      <div class="grid3" style="margin-bottom:18px">${CC.state.venues.length ? CC.state.venues.map(v => {
        const pct = v.capacity ? Math.round((v.allocated / v.capacity) * 100) : 0;
        return `<div class="card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
            <div><b style="font-size:16px">${CC.esc(v.name)}</b><small style="display:block;color:var(--dim)">${CC.esc(v.building || "")} ${CC.esc(v.floor || "")}</small></div>
            <span class="pill ${v.available === 0 ? "err" : "ok"}">${v.allocated}/${v.capacity}</span>
          </div>
          <div class="prog-bar ${pct>=100?"err":pct>=75?"warn":"ok"}" style="margin:10px 0"><i style="width:${pct}%"></i></div>
          <div style="font-size:12px;color:var(--dim);display:flex;justify-content:space-between">
            <span>${v.available} slots free</span><span><b style="color:var(--ok)">${v.entered}</b> entered · ${v.pending} pending</span>
          </div>
          <div style="display:flex;gap:6px;margin-top:10px">
            <button class="btn sm" data-vedit="${v.id}">Edit</button>
            <button class="btn sm no" data-vdel="${v.id}">Delete</button>
            <a class="btn sm" href="/api/ops/export?type=venues&format=csv&venueId=${encodeURIComponent(v.id)}">CSV</a>
          </div>
        </div>`;
      }).join("") : `<div class="card empty" style="grid-column:1/-1">No venues yet. Create venues like "Main Auditorium" or "CS Lab 1".</div>`}</div>

      ${data.unallocated.length ? `<div class="card" style="margin-bottom:16px">
        <div class="card-hd"><h3>Unallocated Teams (${data.unallocated.length})</h3><small style="color:var(--dim)">Shortlisting / RSVP approval not required</small></div>
        <div style="display:grid;gap:8px">${data.unallocated.map(t => `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:8px;border:1px solid var(--line);border-radius:7px">
          <span><b>${CC.esc(t.teamId || t.ref)} · ${CC.esc(t.teamName)}</b> <span class="pill ${t.round1==="approved"?"ok":t.round1==="rejected"?"err":"dim"}" style="margin-left:4px">${CC.esc((t.round1||"under_review").replace("_"," "))}</span> <small style="display:inline;color:var(--dim)">(${t.teamSize} mem · ${CC.esc(t.leaderName)})</small></span>
          <div style="display:flex;gap:6px"><select class="sel" style="width:auto;min-height:32px" data-vsel="${t.id}"><option value="">Assign venue…</option>${CC.state.venues.map(v => `<option value="${v.id}">${CC.esc(v.name)} (${v.available} free)</option>`).join("")}</select><button class="btn sm solid" data-vassign="${t.id}">Assign</button></div>
        </div>`).join("")}</div>
      </div>` : ""}

      <div class="toolbar">
        <div class="search-box">${ico("search",14)}<input id="vQ" placeholder="Fast search by Team ID or name…" value="${CC.esc(q)}"></div>
        <select class="sel" id="vFlt" style="width:auto"><option value="">All venues</option>${CC.state.venues.map(v => `<option value="${v.id}" ${vf===v.id?"selected":""}>${CC.esc(v.name)}</option>`).join("")}</select>
        <select class="sel" id="eFlt" style="width:auto"><option value="">All entry states</option><option value="entered" ${ef==="entered"?"selected":""}>Entered</option><option value="not_entered" ${ef==="not_entered"?"selected":""}>Not Entered</option></select>
      </div>
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Team ID</th><th>Team Name</th><th>Venue</th><th>Leader</th><th>Entry Status</th><th>Timestamp</th><th>Actions</th></tr></thead>
        <tbody>${filtered.length ? filtered.map(t => {
          const ent = t.venueEntry?.status === "entered";
          return `<tr>
            <td class="mono"><b>${CC.esc(t.teamId || t.ref)}</b></td>
            <td><b>${CC.esc(t.teamName)}</b><small>${t.teamSize} members</small></td>
            <td>${CC.esc(t.venueName)}</td>
            <td>${CC.esc(t.members?.[0]?.name || "")}<small>${CC.esc(t.members?.[0]?.mobile || "")}</small></td>
            <td><span class="pill ${ent?"ok":"warn"}"><i></i>${ent?"Entered":"Not Entered"}</span></td>
            <td class="mono"><small>${ent ? CC.fmtDate(t.venueEntry.at) : "—"}</small></td>
            <td><div style="display:flex;gap:5px"><button class="btn sm ${ent?"":"solid"}" data-vent="${t.id}:${ent?"not_entered":"entered"}">${ent?"Undo":"Mark Entered"}</button><button class="btn sm no" data-vun="${t.id}">Unassign</button></div></td>
          </tr>`;
        }).join("") : `<tr><td colspan="7" class="empty">No allocated teams match filter.</td></tr>`}</tbody>
      </table></div>`;

    CC.$("#vQ").oninput = e => { q = e.target.value; load(); };
    CC.$("#vFlt").onchange = e => { vf = e.target.value; load(); };
    CC.$("#eFlt").onchange = e => { ef = e.target.value; load(); };
    CC.$("#addVenBtn").onclick = () => openVenueModal();
    CC.$$("[data-vedit]").forEach(b => b.onclick = () => openVenueModal(CC.state.venues.find(v => v.id === b.dataset.vedit)));
    CC.$$("[data-vdel]").forEach(b => b.onclick = async () => {
      if (!CC.confirm2("vdel-" + b.dataset.vdel, "Click Delete again to remove venue")) return;
      try { await CC.api(`/api/ops/venues?id=${encodeURIComponent(b.dataset.vdel)}`, { method:"DELETE" }); CC.toast("Venue deleted"); load(); }
      catch (e) { CC.toast(e.message, true); }
    });
    CC.$$("[data-vassign]").forEach(b => b.onclick = async () => {
      const sel = CC.$(`[data-vsel="${b.dataset.vassign}"]`);
      if (!sel.value) return CC.toast("Select a venue", true);
      try { await CC.api("/api/ops/venues/allocate", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId: b.dataset.vassign, venueId: sel.value }) }); CC.toast("Team allocated"); load(); }
      catch (e) { CC.toast(e.message, true); }
    });
    CC.$$("[data-vun]").forEach(b => b.onclick = async () => {
      await CC.api("/api/ops/venues/allocate", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId: b.dataset.vun, venueId: null }) });
      CC.toast("Team unassigned"); load();
    });
    CC.$$("[data-vent]").forEach(b => b.onclick = async () => {
      const [teamDocId, status] = b.dataset.vent.split(":");
      await CC.api("/api/ops/venues/entry", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId, status }) });
      CC.toast("Entry updated"); load();
    });
  };

  function openVenueModal(v){
    CC.openModal(v ? "EDIT VENUE" : "CREATE VENUE", `
      <div class="form-grid">
        <div class="fg"><label>Venue Name *</label><input class="inp" id="vnName" value="${CC.esc(v?.name || "")}" placeholder="e.g. Innovation Lab 1"></div>
        <div class="fg"><label>Team Capacity *</label><input class="inp" type="number" min="1" max="500" id="vnCap" value="${v?.capacity || 20}"></div>
        <div class="fg"><label>Building</label><input class="inp" id="vnBld" value="${CC.esc(v?.building || "")}" placeholder="e.g. Block C"></div>
        <div class="fg"><label>Floor</label><input class="inp" id="vnFlr" value="${CC.esc(v?.floor || "")}" placeholder="e.g. 2nd Floor"></div>
      </div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="vnSave">Save Venue</button>`);
    CC.$("#vnSave").onclick = async () => {
      try {
        await CC.api("/api/ops/venues", { method: v ? "PATCH" : "POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ id: v?.id, name: CC.$("#vnName").value, capacity: Number(CC.$("#vnCap").value), building: CC.$("#vnBld").value, floor: CC.$("#vnFlr").value }) });
        CC.closeModal(); CC.toast("Venue saved"); load();
      } catch (e) { CC.toast(e.message, true); }
    };
  }
  await load();
};

/* ---------------- 7. QR ATTENDANCE ---------------- */
CC.views.attendance = async root => {
  const data = await CC.api("/api/ops/attendance");
  const s = data.summary;
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>QR CHECK-IN &amp; ATTENDANCE</h2><p>Member-level attendance tracking, duplicate scan alerts, incomplete team flags &amp; offline sync fallback.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn solid" href="volunteer.html">Open Mobile Camera Scanner ↗</a><a class="btn" href="/api/ops/export?type=attendance&format=xlsx">Excel</a></div>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-lbl">Total Scans</div><div class="kpi-val">${s.totalScans}</div></div>
      <div class="kpi accent-ok"><div class="kpi-lbl">Complete Teams</div><div class="kpi-val">${s.completeTeams}</div></div>
      <div class="kpi accent-warn"><div class="kpi-lbl">Incomplete Teams</div><div class="kpi-val">${s.incompleteTeams}</div></div>
      <div class="kpi"><div class="kpi-lbl">Total Teams</div><div class="kpi-val">${s.totalTeams}</div></div>
    </div>
    <div class="card" style="margin-bottom:16px">
      <div class="card-hd"><h3>Quick QR Token Check-in</h3></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <select class="sel" id="qaCk" style="width:auto"><option value="gate">Main Gate</option><option value="venue">Venue Entry</option></select>
        <input class="inp" id="qaTok" style="flex:1;min-width:200px" placeholder="Paste QR token (QR-...) from participant pass">
        <button class="btn solid" id="qaBtn">Record Check-in</button>
      </div>
      <div id="qaMsg" style="margin-top:10px"></div>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Team</th><th>Venue</th><th>Gate</th><th>Members</th><th>Flag</th></tr></thead>
      <tbody>${data.teams.length ? data.teams.map(t => `<tr>
        <td><b>${CC.esc(t.teamId)}</b><small>${CC.esc(t.teamName)}</small></td>
        <td>${CC.esc(t.venueName)}</td>
        <td class="mono">${t.gateCount}/${t.teamSize}</td>
        <td><div style="display:flex;gap:5px;flex-wrap:wrap">${t.members.map(m => `<button class="btn sm ${m.checkedIn ? "ok" : ""}" style="min-height:26px;padding:2px 7px;font-size:11px" data-qm="${t.id}:${m.memberIndex}">${m.checkedIn ? "✓" : "+"} ${CC.esc(m.name)}</button>`).join("")}</div></td>
        <td>${t.gateCount === t.teamSize && t.teamSize ? `<span class="pill ok">Complete</span>` : t.incomplete ? `<span class="pill warn">Incomplete</span>` : `<span class="pill dim">Absent</span>`}</td>
      </tr>`).join("") : `<tr><td colspan="5" class="empty">No teams registered.</td></tr>`}</tbody>
    </table></div>`;
  CC.$("#qaBtn").onclick = async () => {
    try {
      const r = await CC.api("/api/ops/attendance/scan", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ token: CC.$("#qaTok").value, checkpoint: CC.$("#qaCk").value }) });
      CC.$("#qaMsg").innerHTML = `<span class="pill ${r.duplicate?"warn":"ok"}">${r.duplicate?"Duplicate Scan":"Checked In"}</span> ${CC.esc(r.participant.name)} (${CC.esc(r.participant.teamId)}) — ${r.presentCount}/${r.totalMembers} present`;
      CC.$("#qaTok").value = "";
      CC.toast(r.duplicate ? "Duplicate scan detected" : "Attendance recorded");
    } catch (e) { CC.toast(e.message, true); }
  };
  CC.$$("[data-qm]").forEach(b => b.onclick = async () => {
    const [teamDocId, memberIndex] = b.dataset.qm.split(":");
    const r = await CC.api("/api/ops/attendance/manual", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId, memberIndex: Number(memberIndex), checkpoint: "gate" }) });
    CC.toast(r.duplicate ? "Already checked in" : "Marked present"); CC.views.attendance(root);
  });
};

/* ---------------- 8. SHORTLISTING & RSVP ---------------- */
CC.views.shortlist = async root => {
  const data = await CC.api("/api/ops/shortlist");
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>SHORTLISTING &amp; RSVP</h2><p>Approve teams from evaluated abstracts, manage waitlist, track RSVP confirmations, accommodation &amp; dietary needs.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="pill ${data.shortlistPublished ? "ok" : "warn"}"><i></i>${data.shortlistPublished ? "Shortlist Published" : "Draft (Hidden)"}</span>
        ${CC.state.me?.role === "super_admin" ? `<button class="btn solid" id="pubSlBtn">${data.shortlistPublished ? "Unpublish Shortlist" : "Publish Shortlist"}</button>` : ""}
      </div>
    </div>
    <div class="card" style="margin-bottom:14px;display:flex;gap:12px;align-items:end;flex-wrap:wrap">
      <div class="fg" style="min-width:240px"><label>RSVP Deadline (ISO / IST)</label><input class="inp" id="rsvpDl" value="${CC.esc(data.rsvpDeadline || "")}"></div>
      <button class="btn sm solid" id="saveRsvpDl">Update Deadline</button>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Rank</th><th>Team</th><th>Abstract Score</th><th>Status</th><th>RSVP</th><th>Accomm.</th><th>Actions</th></tr></thead>
      <tbody>${data.rows.map(r => `<tr>
        <td class="mono"><b>${r.rank || "—"}</b></td>
        <td><b>${CC.esc(r.teamName)}</b><small>${CC.esc(r.teamId || r.ref)} · ${CC.esc(r.domain)}</small></td>
        <td class="mono">${r.evaluatorCount ? `<b>${r.finalScore}</b> <small>(avg ${r.averageScore}/${r.maxTotal})</small>` : "—"}</td>
        <td><span class="pill ${r.round1==="approved"?"ok":r.waitlisted?"purp":r.round1==="rejected"?"err":"warn"}">${r.waitlisted ? "Waitlist" : r.round1.replace("_"," ")}</span></td>
        <td><span class="pill ${r.rsvpStatus==="confirmed"?"ok":r.rsvpStatus==="declined"?"err":"dim"}">${r.rsvpStatus}</span></td>
        <td class="mono">${r.needsAccommodation || 0}</td>
        <td><div style="display:flex;gap:5px">
          <button class="btn sm ok" data-sl="${r.id}:approve">Approve</button>
          <button class="btn sm warn" data-sl="${r.id}:waitlist">Waitlist</button>
          <button class="btn sm no" data-sl="${r.id}:reject">Reject</button>
        </div></td>
      </tr>`).join("")}</tbody>
    </table></div>`;
  if (CC.$("#pubSlBtn")) CC.$("#pubSlBtn").onclick = async () => {
    try { await CC.api("/api/ops/shortlist", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ action: data.shortlistPublished ? "unpublish" : "publish" }) }); CC.toast("Shortlist visibility updated"); CC.views.shortlist(root); }
    catch (e) { CC.toast(e.message, true); }
  };
  CC.$("#saveRsvpDl").onclick = async () => {
    await CC.api("/api/ops/shortlist", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ action:"deadline", rsvpDeadline: CC.$("#rsvpDl").value }) });
    CC.toast("RSVP deadline updated");
  };
  CC.$$("[data-sl]").forEach(b => b.onclick = async () => {
    const [teamDocId, action] = b.dataset.sl.split(":");
    try { await CC.api("/api/ops/shortlist", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamDocId, action }) }); CC.toast(`Marked ${action}`); CC.views.shortlist(root); }
    catch (e) { CC.toast(e.message, true); }
  });
};

/* ---------------- 9. ANNOUNCEMENTS ---------------- */
CC.views.announcements = async root => {
  const [data, venData] = await Promise.all([CC.api("/api/ops/announcements"), CC.api("/api/ops/venues")]);
  CC.state.anns = data.announcements || [];
  const venues = venData.venues || [];
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>ANNOUNCEMENTS</h2><p>Publish notices, emergency alerts &amp; schedule changes to the public homepage, team dashboards, or specific venues.</p></div>
      <button class="btn solid" id="addAnnBtn">+ New Announcement</button>
    </div>
    ${!data.emailConfigured ? `<div class="card" style="margin-bottom:14px;border-color:rgba(245,207,110,.4)"><small style="color:var(--warn)">Email delivery hook ready — set <code>RESEND_API_KEY</code> and <code>EMAIL_FROM</code> env vars to enable outbound emails. Portal notifications work live now.</small></div>` : ""}
    <div style="display:grid;gap:12px">${CC.state.anns.length ? CC.state.anns.map(a => `<div class="card" style="border-left:3px solid ${a.priority==="emergency"?"var(--err)":a.priority==="urgent"?"var(--warn)":"var(--wht)"}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>${CC.esc(a.title)}</b><span class="pill ${a.priority}">${a.priority}</span><span class="pill ${a.status==="published"?"ok":"dim"}">${a.status}</span><span class="pill info">${a.audience}</span>${a.scheduleChange?`<span class="pill warn">Schedule Update</span>`:""}</div>
          <p style="color:var(--dim);font-size:13px;margin-top:6px;white-space:pre-line">${CC.esc(a.body)}</p>
          <small style="color:var(--mute)">${CC.fmtDate(a.publishedAt || a.createdAt)} · by ${CC.esc(a.createdBy || "")}${a.delivery?.email ? ` · Email sent: ${a.delivery.email.sent}` : ""}</small>
        </div>
        <button class="btn sm no" data-adel="${a.id}">Delete</button>
      </div>
    </div>`).join("") : `<div class="card empty">No announcements published yet.</div>`}</div>`;

  CC.$("#addAnnBtn").onclick = () => {
    CC.openModal("NEW ANNOUNCEMENT", `
      <div class="fg"><label>Title *</label><input class="inp" id="anTitle" placeholder="e.g. Lunch starts at 1:15 PM"></div>
      <div class="fg"><label>Message *</label><textarea class="txta" id="anBody"></textarea></div>
      <div class="form-grid">
        <div class="fg"><label>Audience</label><select class="sel" id="anAud"><option value="all">All Participants &amp; Homepage</option><option value="venue">Specific Venue</option></select></div>
        <div class="fg"><label>Priority</label><select class="sel" id="anPri"><option value="normal">Normal</option><option value="urgent">Urgent</option><option value="emergency">Emergency Banner</option></select></div>
        <div class="fg"><label>Venue (if targeted)</label><select class="sel" id="anVen"><option value="">—</option>${venues.map(v => `<option value="${v.id}">${CC.esc(v.name)}</option>`).join("")}</select></div>
        <div class="fg"><label>Status</label><select class="sel" id="anStat"><option value="published">Publish Now</option><option value="draft">Save Draft</option></select></div>
      </div>
      <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px">
        <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="anSched"> Mark as schedule change</label>
        <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="anEmail"> Also dispatch emails (if configured)</label>
      </div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="anSave">Save Announcement</button>`);
    CC.$("#anSave").onclick = async () => {
      try {
        await CC.api("/api/ops/announcements", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({
          title: CC.$("#anTitle").value, body: CC.$("#anBody").value, audience: CC.$("#anAud").value, priority: CC.$("#anPri").value,
          targetVenueId: CC.$("#anVen").value || null, status: CC.$("#anStat").value, scheduleChange: CC.$("#anSched").checked, sendEmail: CC.$("#anEmail").checked,
        }) });
        CC.closeModal(); CC.toast("Announcement saved"); CC.views.announcements(root);
      } catch (e) { CC.toast(e.message, true); }
    };
  };
  CC.$$("[data-adel]").forEach(b => b.onclick = async () => {
    if (!CC.confirm2("adel-" + b.dataset.adel, "Click Delete again to remove announcement")) return;
    await CC.api(`/api/ops/announcements?id=${encodeURIComponent(b.dataset.adel)}`, { method:"DELETE" });
    CC.toast("Deleted"); CC.views.announcements(root);
  });
};

/* ---------------- 10. HELP DESK & INCIDENTS ---------------- */
CC.views.helpdesk = async root => {
  const data = await CC.api("/api/ops/tickets");
  CC.state.tickets = data.tickets || [];
  root.innerHTML = `
    <div class="page-hd">
      <div><h2>HELP DESK &amp; INCIDENTS</h2><p>Track Wi-Fi, power, medical, venue &amp; accommodation tickets raised by participants or staff.</p></div>
      <div style="display:flex;gap:8px"><button class="btn solid" id="addTktBtn">+ Log Incident</button><a class="btn" href="/api/ops/export?type=tickets&format=xlsx">Excel</a></div>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>ID</th><th>Team / Venue</th><th>Category</th><th>Priority</th><th>Issue</th><th>Assignee</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${CC.state.tickets.length ? CC.state.tickets.map(t => `<tr style="${t.escalated && t.status!=="resolved" ? "background:rgba(255,142,126,.06)" : ""}">
        <td class="mono"><b>${CC.esc(t.ticketId)}</b>${t.escalated ? ` <span class="pill err">ESC</span>` : ""}</td>
        <td><b>${CC.esc(t.teamName)}</b><small>${CC.esc(t.teamId || "")}</small></td>
        <td><span class="pill info">${CC.esc(t.category)}</span></td>
        <td><span class="pill ${t.priority}">${CC.esc(t.priority)}</span></td>
        <td style="max-width:260px">${CC.esc(t.description)}<small>${CC.fmtDate(t.createdAt)}</small></td>
        <td>${CC.esc(t.assignee || "—")}</td>
        <td><span class="pill ${t.status==="resolved"?"ok":t.status==="in_progress"?"warn":"info"}">${t.status.replace("_"," ")}</span></td>
        <td><button class="btn sm solid" data-tkedit="${t.id}">Manage</button></td>
      </tr>`).join("") : `<tr><td colspan="8" class="empty">No support tickets raised yet.</td></tr>`}</tbody>
    </table></div>`;

  CC.$("#addTktBtn").onclick = () => {
    CC.openModal("LOG INCIDENT TICKET", `
      <div class="form-grid">
        <div class="fg"><label>Team ID (optional)</label><input class="inp" id="ntTid" placeholder="HACK2-001"></div>
        <div class="fg"><label>Category</label><select class="sel" id="ntCat"><option value="wifi">Wi-Fi</option><option value="power">Power</option><option value="medical">Medical</option><option value="venue">Venue</option><option value="accommodation">Accommodation</option><option value="general">General</option></select></div>
        <div class="fg"><label>Priority</label><select class="sel" id="ntPri"><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option><option value="low">Low</option></select></div>
        <div class="fg"><label>Assignee</label><input class="inp" id="ntAsg" placeholder="Staff name"></div>
      </div>
      <div class="fg"><label>Description *</label><textarea class="txta" id="ntDesc"></textarea></div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="ntSave">Create Ticket</button>`);
    CC.$("#ntSave").onclick = async () => {
      try {
        await CC.api("/api/ops/tickets", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ teamId: CC.$("#ntTid").value, category: CC.$("#ntCat").value, priority: CC.$("#ntPri").value, assignee: CC.$("#ntAsg").value, description: CC.$("#ntDesc").value }) });
        CC.closeModal(); CC.toast("Ticket logged"); CC.views.helpdesk(root);
      } catch (e) { CC.toast(e.message, true); }
    };
  };

  CC.$$("[data-tkedit]").forEach(b => b.onclick = () => {
    const t = CC.state.tickets.find(x => x.id === b.dataset.tkedit);
    CC.openModal(`TICKET ${t.ticketId}`, `
      <p style="font-size:13px">${CC.esc(t.description)}</p>
      <div class="form-grid">
        <div class="fg"><label>Status</label><select class="sel" id="utStat"><option value="open" ${t.status==="open"?"selected":""}>Open</option><option value="in_progress" ${t.status==="in_progress"?"selected":""}>In Progress</option><option value="resolved" ${t.status==="resolved"?"selected":""}>Resolved</option></select></div>
        <div class="fg"><label>Priority</label><select class="sel" id="utPri">${["low","medium","high","urgent"].map(p => `<option value="${p}" ${t.priority===p?"selected":""}>${p}</option>`).join("")}</select></div>
        <div class="fg"><label>Assignee</label><input class="inp" id="utAsg" value="${CC.esc(t.assignee || "")}"></div>
        <div class="fg" style="justify-content:end"><label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="utEsc" ${t.escalated?"checked":""}> Escalate Urgent</label></div>
      </div>
      <div class="fg"><label>Resolution Note (visible to team)</label><textarea class="txta" id="utNote">${CC.esc(t.resolutionNote || "")}</textarea></div>
      <div style="font-size:11.5px;color:var(--dim)"><b>History:</b> ${(t.history||[]).map(h => `<div>${CC.fmtDate(h.at)} · ${CC.esc(h.by)}: ${CC.esc(h.action)}</div>`).join("")}</div>`,
      `<button class="btn" onclick="CC.closeModal()">Cancel</button><button class="btn solid" id="utSave">Update Ticket</button>`);
    CC.$("#utSave").onclick = async () => {
      await CC.api("/api/ops/tickets", { method:"PATCH", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ id: t.id, status: CC.$("#utStat").value, priority: CC.$("#utPri").value, assignee: CC.$("#utAsg").value, escalated: CC.$("#utEsc").checked, resolutionNote: CC.$("#utNote").value }) });
      CC.closeModal(); CC.toast("Ticket updated"); CC.views.helpdesk(root);
    };
  });
};
})();
