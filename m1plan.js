/* insite Monthly > Planner (PLAN 6.4b, 9 Dec 2026): plan simulator for FanTeam NBA Monthly [Daily Transfers].
   Pick 9 for GW1, then buy players into slots on later GWs; the page works out the squad on every GW, players with a game,
   E[FP], cost, money left, max 3 a team, transfers made, free transfers, bank and a status per GW. Same rules as the
   workbook (model/m1_sheet.py check_plan):
     1 free transfer a GW from GW2 (ASSUMED: GW1 is the squad pick, no free transfer earned), bank max 33, 33 transfers in
     total, one Wildcard (that GW's transfers are free and the bank goes to 0; next GW has 1 free). A transfer = a player in
     the squad who was not in it the GW before. Rule breaks are shown, not blocked (a draft may break them).
   Values: no safety net (FanTeam support 9 Dec). E[FP] = play chance x FP if he plays (model/m1_values.py e_fp_zero);
     0 on a day his team does not play. Budget is checked at today's prices (sell at current price, METHOD M1).
   Plan file = the ONE format shared with the workbook (6.7) and the optimiser (6.3):
     data/m1/<id>/plans/NAME.csv  gw,slot,PlayerID (9 rows a GW, every GW)  +  NAME.json {wildcard_gw, source, pool_file, saved_utc, warnings}
   Saving writes both files through the write-back token (Settings). Without a token the draft stays on this device and
   can be downloaded as the CSV. Loading reads the repo live with a token, else the copy taken at the last site build.
   data/m1.json per contest: players[{id, n, t, p, c, fi, fl, st, ret, g: {gw: [e, p_play]}}], plans[{name, wc, saved, sq: {gw: [9 ids]}}],
   rules {slots, bank_max, max_team}. */
(function () {
  "use strict";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const day = d => { const x = new Date(d + "T12:00:00Z"); return `${DOW[x.getUTCDay()]} ${x.getUTCDate()} ${x.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}`; };
  const f1 = x => x == null ? "—" : (Math.round(x * 10) / 10).toFixed(1);
  const f0 = x => x == null ? "—" : String(Math.round(x));
  const NAME_OK = /^[A-Za-z0-9_-]{1,40}$/;
  const RISK_P = 0.6;      // cell turns red when play chance is below this
  const LIST_N = 60;

  // pure model: kept apart from the page so tests can call it (window.INSITE_M1PLAN.model)
  function model(D) {
    const SL = D.rules.slots, SPOS = Object.fromEntries(SL.map(s => [s, s.replace(/[12]$/, "")]));
    const GW = D.gws.map(g => g.gw).sort((a, b) => a - b), first = GW[0], last = GW[GW.length - 1];
    const P = new Map(D.players.map(p => [p.id, p]));
    const plays = new Map();   // team -> gw -> [opp, home, b2b]
    D.games.forEach(([gw, t, o, h, b]) => { if (!plays.has(t)) plays.set(t, new Map()); plays.get(t).set(gw, [o, h, b]); });
    const game = (id, g) => { const p = P.get(id); return p && plays.has(p.t) ? plays.get(p.t).get(g) || null : null; };
    const val = (id, g) => { const p = P.get(id); if (!p || !game(id, g)) return null; const v = p.g && p.g[g]; return v ? v : [null, null]; };
    const squads = mv => { const out = {}; let cur = {}; GW.forEach(g => { cur = Object.assign({}, cur, mv[g] || {}); out[g] = cur; }); return out; };
    function check(mv, wc, budget) {
      const sq = squads(mv), rows = {}, warn = [];
      let bank = 0, used = 0, prev = null, tot = { e: 0, fielded: 0, fi: 0 };
      GW.forEach(g => {
        const ids = SL.map(s => sq[g][s]).filter(x => x != null);
        const prob = [];
        if (ids.length < SL.length) prob.push(`squad ${ids.length} of ${SL.length}`);
        if (new Set(ids).size < ids.length) prob.push("same player twice");
        const cost = ids.reduce((a, i) => a + (P.has(i) ? P.get(i).c : 0), 0);
        if (cost > budget + 1e-6) prob.push(`over budget ${f1(cost)}`);
        const tc = {}; ids.forEach(i => { const t = P.has(i) ? P.get(i).t : "?"; tc[t] = (tc[t] || 0) + 1; });
        const top = Object.entries(tc).sort((a, b) => b[1] - a[1])[0];
        if (top && top[1] > D.rules.max_team) prob.push(`${top[1]} from ${top[0]}`);
        const gone = ids.filter(i => !P.has(i));
        if (gone.length) prob.push(`${gone.length} not in today's pool`);
        const ps = prev ? new Set(prev) : null;
        const made = ps ? ids.filter(i => !ps.has(i)).length : 0, counted = g === wc ? 0 : made;
        let avail;
        if (g === first) { avail = 0; bank = 0; } else { avail = Math.min(D.rules.bank_max, bank + 1); bank = g === wc ? 0 : avail - counted; }
        used += counted;
        if (bank < 0) prob.push(`${counted} transfers, ${avail} free`);
        if (used > D.rules.bank_max) prob.push(`${used} used in total (max ${D.rules.bank_max})`);
        let fielded = 0, e = 0, fi = 0;
        ids.forEach(i => { const v = val(i, g); if (v) { fielded++; e += v[0] || 0; fi += (P.get(i).fi || 0); } });
        tot.e += e; tot.fielded += fielded; tot.fi += fi;
        rows[g] = { cost, left: budget - cost, fielded, e, fi, made, counted, avail, bank, used, prob, wc: g === wc };
        prob.forEach(x => warn.push(`GW${g}: ${x}`));
        prev = ids;
      });
      return { sq, rows, warn, tot, used };
    }
    // moves from a full squad per GW (plan file -> page): GW1 all 9, later only slots whose player changed
    function toMoves(sqByGw) {
      const mv = {}; let prev = {};
      GW.forEach(g => { const row = sqByGw[g]; if (!row) return;
        SL.forEach((s, k) => { const id = Array.isArray(row) ? row[k] : row[s]; if (id != null && id !== prev[s]) { (mv[g] = mv[g] || {})[s] = id; } });
        prev = Object.fromEntries(SL.map((s, k) => [s, Array.isArray(row) ? row[k] : row[s]])); });
      return mv;
    }
    function toCSV(mv) {   // refuses an incomplete GW1 (as the workbook import); every GW written
      const sq = squads(mv), lines = ["gw,slot,PlayerID"];
      for (const g of GW) for (const s of SL) { if (sq[g][s] == null) return null; lines.push(`${g},${s},${sq[g][s]}`); }
      return lines.join("\n") + "\n";
    }
    function fromCSV(text) {
      const sq = {}; text.trim().split(/\r?\n/).slice(1).forEach(l => { const [g, s, id] = l.split(","); if (!g) return; (sq[+g] = sq[+g] || {})[s.trim()] = +id; });
      return sq;
    }
    return { SL, SPOS, GW, first, last, P, game, val, squads, check, toMoves, toCSV, fromCSV };
  }

  function render(el, ALL, store, GH) {
    if (!ALL || !ALL.length) { el.innerHTML = '<p class="empty">No monthly contest is set up (data/m1/active.json).</p>'; return; }
    const V = Object.assign({ c: 0 }, store.get("m1view", {}));
    const D = ALL[Math.min(V.c || 0, ALL.length - 1)], M = model(D), budget = +D.budget || 125;
    const dir = `data/m1/${D.id}/plans`, key = "m1plan." + D.id;
    const gwd = Object.fromEntries(D.gws.map(g => [g.gw, g]));
    const S = Object.assign({ name: "", wc: null, mv: {}, dirty: false, from: null }, store.get(key, {}));
    let sel = null, q = "", sort = "win", fitOnly = false, showAll = false, msg = "", saved = null;   // saved = [{name, ...}] live list
    const tok = !!(GH && GH.token());
    const keep = () => store.set(key, { name: S.name, wc: S.wc, mv: S.mv, dirty: S.dirty, from: S.from });
    const sur = n => { const w = String(n || "").split(" "); return w.length > 1 ? w.slice(1).join(" ") : w[0]; };
    const short = id => { const p = M.P.get(id); if (!p) return "#" + id; const s = sur(p.n); return s.length > 9 ? s.slice(0, 8) + "." : s; };

    function windowOf(g, slot) {   // GWs this slot keeps the player bought at g: g .. next move in this slot - 1
      let end = M.last; for (const h of M.GW) if (h > g && S.mv[h] && S.mv[h][slot] != null) { end = h - 1; break; }
      return [g, end];
    }
    const winVal = (id, a, b) => { let e = 0, n = 0, b2 = 0; M.GW.forEach(g => { if (g < a || g > b) return; const v = M.val(id, g); if (v) { n++; e += v[0] || 0; if (M.game(id, g)[2]) b2++; } }); return { e, n, b2 }; };

    function setMove(g, slot, id) {
      const sq = M.squads(S.mv), prevId = g === M.first ? null : sq[M.GW[M.GW.indexOf(g) - 1]][slot];
      S.mv[g] = Object.assign({}, S.mv[g] || {});
      if (id == null || id === prevId) delete S.mv[g][slot]; else S.mv[g][slot] = id;
      if (!Object.keys(S.mv[g]).length) delete S.mv[g];
      S.dirty = true; keep();
    }

    async function loadList() {
      if (!tok) { saved = (D.plans || []).map(p => ({ name: p.name, snap: p })); return; }
      try { saved = (await GH.list(dir)).filter(f => /\.csv$/.test(f.name)).map(f => ({ name: f.name.replace(/\.csv$/, "") })); }
      catch (e) { saved = (D.plans || []).map(p => ({ name: p.name, snap: p })); msg = `Repo list failed (${esc(e.message)}): showing plans from the last site build.`; }
    }
    async function loadPlan(name) {
      const it = (saved || []).find(x => x.name === name);
      let sqByGw, wc = null;
      if (it && it.snap) { sqByGw = it.snap.sq; wc = it.snap.wc; }
      else {
        const c = await GH.get(`${dir}/${name}.csv`); if (c.text == null) throw new Error("plan file not found");
        sqByGw = M.fromCSV(c.text);
        const j = await GH.get(`${dir}/${name}.json`); if (j.text) { try { wc = JSON.parse(j.text).wildcard_gw || null; } catch (e) { /* bad json: no WC */ } }
      }
      S.mv = M.toMoves(sqByGw); S.wc = wc; S.name = name; S.dirty = false; S.from = name; sel = null; keep();
    }
    async function savePlan() {
      const name = (el.querySelector("#m1p-name").value || "").trim();
      if (!NAME_OK.test(name)) { msg = '<span class="down">Not saved:</span> name = letters, digits, - or _ (up to 40).'; return draw(); }
      const csv = M.toCSV(S.mv);
      if (!csv) { msg = '<span class="down">Not saved:</span> GW1 needs all 9 players.'; return draw(); }
      if (!tok) { msg = '<span class="down">Not saved:</span> no write-back token on this device (<a href="#settings">Settings</a>). Use Download CSV.'; return draw(); }
      const R = M.check(S.mv, S.wc, budget);
      msg = "Saving…"; draw();
      try {
        const a = await GH.get(`${dir}/${name}.csv`), b = await GH.get(`${dir}/${name}.json`);
        if (a.text != null && name !== S.from && !confirm(`A plan called '${name}' is already in the repo. Replace it?`)) { msg = "Not saved."; return draw(); }
        const meta = { wildcard_gw: S.wc, source: "insite", pool_file: D.pool_file, saved_utc: new Date().toISOString().slice(0, 16) + "Z", warnings: R.warn };
        await GH.put(`${dir}/${name}.csv`, csv, `Monthly plan ${name} (insite planner)`, a.sha);
        await GH.put(`${dir}/${name}.json`, JSON.stringify(meta, null, 1) + "\n", `Monthly plan ${name} notes (insite planner)`, b.sha);
        S.name = name; S.from = name; S.dirty = false; keep();
        msg = `<span class="up">Saved</span> ${esc(dir)}/${esc(name)}.csv${R.warn.length ? ` with ${R.warn.length} rule break${R.warn.length > 1 ? "s" : ""} noted` : ""}.`;
        await loadList();
      } catch (e) { msg = `<span class="down">Not saved:</span> ${esc(e.message)}`; }
      draw();
    }
    function download() {
      const csv = M.toCSV(S.mv);
      if (!csv) { msg = '<span class="down">GW1 needs all 9 players first.</span>'; return draw(); }
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = (NAME_OK.test(S.name) ? S.name : "plan") + ".csv"; document.body.appendChild(a); a.click(); a.remove();
    }

    function editor(R) {
      if (!sel) return `<p class="note">Tap a cell to put a player in that slot from that GW on. GW1 = your 9; a later GW = a transfer (the player stays until the next move in that slot).</p>`;
      const { g, slot } = sel, pos = M.SPOS[slot], sq = R.sq[g], cur = sq[slot], [a, b] = windowOf(g, slot);
      const inSq = new Set(M.SL.filter(s => s !== slot).map(s => sq[s]).filter(x => x != null));
      const tc = {}; M.SL.forEach(s => { if (s !== slot && sq[s] != null && M.P.has(sq[s])) { const t = M.P.get(sq[s]).t; tc[t] = (tc[t] || 0) + 1; } });
      const costOthers = M.SL.reduce((x, s) => x + (s !== slot && sq[s] != null && M.P.has(sq[s]) ? M.P.get(sq[s]).c : 0), 0);
      const isMove = S.mv[g] && S.mv[g][slot] != null;
      let L = D.players.filter(p => p.p === pos).map(p => { const w = winVal(p.id, a, b);
        return { p, w, left: budget - costOthers - p.c, team: (tc[p.t] || 0) + 1, dup: inSq.has(p.id) }; });
      if (q) { const qq = q.toLowerCase(); L = L.filter(x => (x.p.n + " " + x.p.t).toLowerCase().includes(qq)); }
      if (fitOnly) L = L.filter(x => x.left >= -1e-6 && x.team <= D.rules.max_team && !x.dup);
      const by = { win: (x, y) => y.w.e - x.w.e, fi: (x, y) => (y.p.fi || 0) - (x.p.fi || 0), price: (x, y) => y.p.c - x.p.c, games: (x, y) => y.w.n - x.w.n || y.w.e - x.w.e }[sort];
      L.sort((x, y) => by(x, y) || x.p.n.localeCompare(y.p.n));
      const n = L.length; if (!showAll) L = L.slice(0, LIST_N);
      const cp = cur != null ? M.P.get(cur) : null;
      const rows = L.map(x => { const p = x.p, bad = x.left < -1e-6 || x.team > D.rules.max_team || x.dup;
        const why = [x.left < -1e-6 ? `over budget by ${f1(-x.left)}` : "", x.team > D.rules.max_team ? `${x.team} from ${p.t}` : "", x.dup ? "already in squad" : ""].filter(Boolean).join(", ");
        return `<tr class="${p.id === cur ? "on" : ""}${bad ? " bad" : ""}" data-id="${p.id}"${why ? ` title="${esc(why)}"` : ""}><td class="nm">${esc(p.n)}${p.st ? ` <span class="chip ${/out/i.test(p.st) ? "out" : "dtd"}">${esc(p.st)}${p.ret ? " " + esc(p.ret.slice(5)) : ""}</span>` : ""}</td>
          <td>${esc(p.t)}</td><td>${f1(p.c)}</td><td>${x.w.n}${x.w.b2 ? `<small class="dim"> (${x.w.b2} b2b)</small>` : ""}</td><td class="k">${f0(x.w.e)}</td><td>${f1(p.fi)}</td><td class="${x.left < -1e-6 ? "down" : ""}">${f1(x.left)}</td></tr>`; }).join("");
      return `<div class="m1p-ed" id="m1p-ed">
        <div class="m1p-edh"><b>GW${g}</b> ${gwd[g] && gwd[g].d ? esc(day(gwd[g].d)) : ""} · slot <b>${slot}</b> (${pos}) · holds GW${a}–GW${b}
          · now: ${cp ? `${esc(cp.n)} (${esc(cp.t)}, ${f1(cp.c)}) ${f0(winVal(cur, a, b).e)} E[FP] in that run` : cur != null ? "#" + cur + " (not in today's pool)" : "empty"}
          ${isMove ? `<button type="button" class="lk" id="m1p-undo">${g === M.first ? "Clear slot" : "Undo this move"}</button>` : ""}
          <button type="button" class="lk" id="m1p-close">Close</button></div>
        <div class="m1-ctl"><input id="m1p-q" type="search" placeholder="Search ${pos}s" value="${esc(q)}" autocomplete="off">
          <label>Sort <select id="m1p-sort">${[["win", "E[FP] in run"], ["fi", "FP if he plays"], ["games", "Games in run"], ["price", "Price"]].map(([v, l]) => `<option value="${v}"${sort === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
          <label><input type="checkbox" id="m1p-fit"${fitOnly ? " checked" : ""}> Fits budget, team and squad</label></div>
        <div class="tbl-wrap"><table class="m1p-list"><thead><tr><th class="nm">${pos} (${n})</th><th>Team</th><th>Price</th><th title="games in GW${a}-${b}">Gms</th><th title="sum of play chance x FP if he plays, GW${a}-${b}">E[FP]</th><th>FP if</th><th title="money left on GW${g} if he comes in">Left</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="empty">No player matches.</td></tr>'}</tbody></table></div>
        ${n > LIST_N ? `<button type="button" class="lk" id="m1p-all">${showAll ? "Show top " + LIST_N : "Show all " + n}</button>` : ""}
        <p class="note">Run = GW${a} to GW${b} (to the next move in this slot). Red rows break budget, max ${D.rules.max_team} a team or are already in the squad: you can still pick them, the GW status shows the break.</p></div>`;
    }

    function draw() {
      const R = M.check(S.mv, S.wc, budget), G = M.GW;
      const head = G.map(g => { const x = gwd[g], d = x && x.d ? day(x.d).split(" ") : ["", "", ""];
        return `<th class="gw${x && x.n <= 8 ? " thin" : ""}${S.wc === g ? " wc" : ""}" title="GW${g}${x && x.d ? ", US " + x.d + ", " + x.n + " teams play" : ""}${S.wc === g ? ", Wildcard" : ""}"><span>${g}${S.wc === g ? "W" : ""}</span><small>${d[0].slice(0, 2)} ${d[1]}</small></th>`; }).join("");
      const body = M.SL.map(s => `<tr><th class="tm">${s}</th>${G.map(g => { const id = R.sq[g][s];
          if (id == null) return `<td class="pk empty${sel && sel.g === g && sel.slot === s ? " sel" : ""}" data-g="${g}" data-s="${s}">+</td>`;
          const gm = M.game(id, g), v = M.val(id, g), p = M.P.get(id), isIn = S.mv[g] && S.mv[g][s] != null && g !== M.first;
          const cls = ["pk", !p ? "gone" : gm ? (v && v[1] != null && v[1] < RISK_P ? "risk" : gm[2] ? "g b2b" : "g") : "off", isIn ? "in" : "", sel && sel.g === g && sel.slot === s ? "sel" : ""].filter(Boolean).join(" ");
          const t = p ? `${p.n} (${p.t}, ${f1(p.c)})${gm ? ` ${gm[1] ? "v" : "@"} ${gm[0]}${gm[2] ? ", 2nd night of a B2B" : ""}, E[FP] ${f1(v && v[0])}, plays ${v && v[1] != null ? Math.round(v[1] * 100) + "%" : "—"}` : ", no game"}${isIn ? ", bought this GW" : ""}` : `#${id} not in today's pool`;
          return `<td class="${cls}" data-g="${g}" data-s="${s}" title="${esc(t)}">${esc(short(id))}</td>`; }).join("")}</tr>`).join("");
      const foot = [["Fielded", r => `${r.fielded}`, r => r.fielded < 9 ? "" : "k"], ["E[FP]", r => f0(r.e), () => "k"], ["Cost", r => f1(r.cost), r => r.left < -1e-6 ? "down" : ""],
                    ["Left", r => f1(r.left), r => r.left < -1e-6 ? "down" : ""], ["Moves", r => r.made ? String(r.made) + (r.wc ? "W" : "") : "", () => ""],
                    ["Free", r => String(r.avail), () => ""], ["Bank", r => String(r.bank), r => r.bank < 0 ? "down" : ""], ["Used", r => String(r.used), r => r.used > D.rules.bank_max ? "down" : ""],
                    ["Status", r => r.prob.length ? "!" : "✓", r => r.prob.length ? "bad" : "ok"]]
        .map(([l, f, c]) => `<tr><th class="tm">${l}</th>${G.map(g => { const r = R.rows[g]; return `<td class="ft ${c(r)}"${l === "Status" && r.prob.length ? ` title="${esc(r.prob.join("; "))}"` : ""}>${f(r)}</td>`; }).join("")}</tr>`).join("");
      const moves = []; G.forEach(g => { if (g === M.first || !S.mv[g]) return; const prev = R.sq[G[G.indexOf(g) - 1]];
        Object.entries(S.mv[g]).forEach(([s, id]) => moves.push(`<li><b>GW${g}</b>${gwd[g] && gwd[g].d ? " " + esc(day(gwd[g].d)) : ""} · ${s}: ${esc(prev[s] != null ? (M.P.get(prev[s]) || { n: "#" + prev[s] }).n : "empty")} → <b>${esc((M.P.get(id) || { n: "#" + id }).n)}</b>${S.wc === g ? " (Wildcard)" : ""}</li>`)); });
      const opts = (saved || []).map(x => `<option value="${esc(x.name)}"${x.name === S.from ? " selected" : ""}>${esc(x.name)}</option>`).join("");
      const wcOpt = `<option value="">none</option>` + G.filter(g => g !== M.first).map(g => `<option value="${g}"${S.wc === g ? " selected" : ""}>GW${g}${gwd[g] && gwd[g].d ? " · " + esc(day(gwd[g].d)) : ""}</option>`).join("");
      el.innerHTML = `
        <div class="m1-ctl m1p-bar">
          <label>Plan <select id="m1p-pick"><option value="">${saved == null ? "loading…" : (saved.length ? "load a saved plan…" : "no saved plans")}</option>${opts}</select></label>
          <label>Name <input id="m1p-name" value="${esc(S.name)}" placeholder="e.g. ryan_a" size="12" autocomplete="off" spellcheck="false"></label>
          <button type="button" class="primary" id="m1p-save">${tok ? "Save to repo" : "Save (needs token)"}</button>
          <button type="button" class="lk" id="m1p-dl">Download CSV</button>
          <button type="button" class="lk" id="m1p-new">New plan</button>
          <label>Wildcard <select id="m1p-wc">${wcOpt}</select></label>
        </div>
        <p class="m1p-sum"><b>${f0(R.tot.e)}</b> E[FP] over ${G.length} GWs · ${R.tot.fielded} player-games · transfers used <b>${R.used}</b> of ${D.rules.bank_max}
          · Wildcard ${S.wc ? "GW" + S.wc : "not set"} · ${R.warn.length ? `<span class="down">${R.warn.length} rule break${R.warn.length > 1 ? "s" : ""}</span>` : '<span class="up">no rule breaks</span>'}
          · ${S.dirty ? '<span class="dtd-t">unsaved changes (kept on this device)</span>' : S.from ? "saved as " + esc(S.from) : "draft on this device"}</p>
        ${msg ? `<p class="note" role="status">${msg}</p>` : ""}
        <div class="tbl-wrap m1-wrap"><table class="m1 m1p">
          <thead><tr><th class="tm">Slot</th>${head}</tr></thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table></div>
        <p class="note"><span class="m1-key g">Name</span> plays · <span class="m1-key g b2b">Name</span> 2nd night of a B2B ·
          <span class="m1-key risk">Name</span> plays under ${Math.round(RISK_P * 100)}% (injury / rest) · <span class="m1-key off">Name</span> no game (scores 0) ·
          <b>bold, left bar</b> = bought that GW · W = Wildcard GW. E[FP] = play chance x FP if he plays, no safety net. Budget ${f1(budget)} at today's prices.
          Free = transfers available that GW (1 a GW from GW2, ASSUMED); Bank = left after that GW's moves.</p>
        ${editor(R)}
        ${R.warn.length ? `<details class="m1p-warn"><summary>${R.warn.length} rule break${R.warn.length > 1 ? "s" : ""}</summary><ul>${R.warn.map(w => `<li>${esc(w)}</li>`).join("")}</ul></details>` : ""}
        <details class="m1p-moves"${moves.length ? " open" : ""}><summary>${moves.length} transfer${moves.length === 1 ? "" : "s"} planned</summary>${moves.length ? `<ul>${moves.join("")}</ul>` : '<p class="empty">None yet.</p>'}</details>`;
      wire(R);
    }

    function wire() {
      const $ = s => el.querySelector(s);
      el.querySelector("table.m1p").onclick = e => { const td = e.target.closest("td.pk"); if (!td) return;
        const g = +td.dataset.g, s = td.dataset.s; sel = sel && sel.g === g && sel.slot === s ? null : { g, slot: s }; q = ""; showAll = false; msg = ""; draw();
        const ed = $("#m1p-ed"); if (ed && sel) ed.scrollIntoView({ block: "nearest" }); };
      $("#m1p-wc").onchange = e => { S.wc = e.target.value ? +e.target.value : null; S.dirty = true; keep(); draw(); };
      $("#m1p-name").onchange = e => { S.name = e.target.value.trim(); keep(); };
      $("#m1p-save").onclick = savePlan;
      $("#m1p-dl").onclick = download;
      $("#m1p-new").onclick = () => { if (S.dirty && !confirm("Start a new plan? Unsaved changes are lost.")) return; S.mv = {}; S.wc = null; S.name = ""; S.from = null; S.dirty = false; sel = null; msg = ""; keep(); draw(); };
      $("#m1p-pick").onchange = async e => { const n = e.target.value; if (!n) return;
        if (S.dirty && !confirm(`Load '${n}'? Unsaved changes are lost.`)) { draw(); return; }
        msg = "Loading…"; draw();
        try { await loadPlan(n); msg = `Loaded ${esc(n)}${tok ? " from the repo" : " (copy from the last site build)"}.`; } catch (x) { msg = `<span class="down">Load failed:</span> ${esc(x.message)}`; }
        draw(); };
      if (!sel) return;
      $("#m1p-close").onclick = () => { sel = null; draw(); };
      const u = $("#m1p-undo"); if (u) u.onclick = () => { setMove(sel.g, sel.slot, null); draw(); };
      const qi = $("#m1p-q"); qi.oninput = e => { q = e.target.value; const pos = qi.selectionStart; draw(); const n = $("#m1p-q"); n.focus(); n.setSelectionRange(pos, pos); };
      $("#m1p-sort").onchange = e => { sort = e.target.value; draw(); };
      $("#m1p-fit").onchange = e => { fitOnly = e.target.checked; draw(); };
      const al = $("#m1p-all"); if (al) al.onclick = () => { showAll = !showAll; draw(); };
      el.querySelector(".m1p-list tbody").onclick = e => { const tr = e.target.closest("tr[data-id]"); if (!tr) return;
        setMove(sel.g, sel.slot, +tr.dataset.id); msg = ""; draw(); };
    }

    draw();
    loadList().then(draw);
  }
  window.INSITE_M1PLAN = { render, model };
})();
