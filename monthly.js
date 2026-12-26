/* insite Monthly tab (PLAN Stage 6.4a, 9 Dec 2026, Ryan): schedule matrix for FanTeam NBA Monthly [Daily Transfers].
   One gameweek = one US date; a player whose team has no game that day scores 0 (Ryan 8 Dec).
   The page (app.js) loads data/m1.json (scripts/build_site.py build_m1) and calls INSITE_M1.render(el, data, store).

   data/m1.json = [{id, name, budget, gws: [{gw, d (US date), end, n (teams playing)}],
                    games: [[gw, team, opp, home 1|0, b2b 1|0]], players: [...for the planner, 6.4b], n_games, fanteam_match_count}]
   Matrix: rows = teams, columns = gameweeks, grouped in Mon-Sun US weeks (Ryan planned in 7-day stretches).
   Cell = opponent (@ = away); amber = second night of a back-to-back; shaded column = thin day (8 or fewer teams play).
   'From / to' sets a window: the right-hand columns count games and back-to-backs inside it, and rows sort by games in it. */
(function () {
  "use strict";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const THIN = 8;
  const day = d => { const x = new Date(d + "T12:00:00Z"); return { dow: DOW[x.getUTCDay()], dm: x.getUTCDate(), mon: x.toLocaleString("en-GB", { month: "short", timeZone: "UTC" }) }; };
  // Monday of the US week that holds date d
  const weekOf = d => { const x = new Date(d + "T12:00:00Z"); const k = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - k); return x.toISOString().slice(0, 10); };

  function render(el, ALL, store) {
    if (!ALL || !ALL.length) { el.innerHTML = '<p class="empty">No monthly contest is set up (data/m1/active.json).</p>'; return; }
    const S = Object.assign({ c: 0, from: 0, to: null, sort: "win" }, store.get("m1view", {}));
    if (S.c >= ALL.length) S.c = 0;

    function draw() {
      const D = ALL[S.c], G = D.gws.filter(g => g.d), last = G.length ? G[G.length - 1].gw : 1;
      // 18 Dec (Ryan): rolled over. A GW is played once its transfer deadline has passed (00:00Z the day after its US date); the window starts at the first open GW unless Ryan picks one (Whole month = GW1).
      const NOW = D.now ? Date.parse(D.now) : Date.now(), lk = Math.max(0, ...G.filter(g => Date.parse(g.d + "T00:00:00Z") + 864e5 <= NOW).map(g => g.gw));
      const to = Math.min(S.to || last, last), from = Math.max(1, Math.min(S.from || Math.min(lk + 1, to), to));
      const by = new Map();      // team -> gw -> [opp, home, b2b]
      D.games.forEach(([gw, t, o, h, b]) => { if (!by.has(t)) by.set(t, new Map()); by.get(t).set(gw, [o, h, b]); });
      const weeks = [];          // [{mon, gws: [..]}]
      G.forEach(g => { const w = weekOf(g.d); if (!weeks.length || weeks[weeks.length - 1].mon !== w) weeks.push({ mon: w, gws: [] }); weeks[weeks.length - 1].gws.push(g); });
      const rows = [...by.keys()].map(t => {
        const m = by.get(t); let win = 0, b2b = 0, thin = 0, tot = 0;
        G.forEach(g => { const x = m.get(g.gw); if (!x) return; tot++; if (g.gw >= from && g.gw <= to) { win++; if (x[2]) b2b++; if (g.n <= THIN) thin++; } });
        return { t, m, win, b2b, thin, tot, wk: weeks.map(w => w.gws.filter(g => m.has(g.gw)).length) };
      });
      const cmp = { win: (a, b) => b.win - a.win || b.thin - a.thin || b.b2b - a.b2b || a.t.localeCompare(b.t),
                    thin: (a, b) => b.thin - a.thin || b.win - a.win || a.t.localeCompare(b.t),
                    team: (a, b) => a.t.localeCompare(b.t) }[S.sort] || ((a, b) => b.win - a.win);
      rows.sort(cmp);
      const inW = g => g.gw >= from && g.gw <= to;
      const opt = (sel) => G.map(g => { const x = day(g.d); return `<option value="${g.gw}"${g.gw === sel ? " selected" : ""}>GW${g.gw} · ${x.dow} ${x.dm} ${x.mon}</option>`; }).join("");
      const wHead = weeks.map(w => { const a = day(w.gws[0].d), b = day(w.gws[w.gws.length - 1].d);
        return `<th colspan="${w.gws.length}" class="wk">${a.dm} ${a.mon} – ${b.dm} ${b.mon}</th>`; }).join("");
      const gHead = G.map(g => { const x = day(g.d);
        return `<th class="gw${g.n <= THIN ? " thin" : ""}${inW(g) ? "" : " out"}${g.gw <= lk ? " done" : ""}" title="${g.gw <= lk ? "Played / locked. " : ""}GW${g.gw}, US ${esc(g.d)}, ${g.n} teams play"><span>${g.gw}${g.gw <= lk ? "✓" : ""}</span><small>${x.dow.slice(0, 2)} ${x.dm}</small></th>`; }).join("");
      const nRow = G.map(g => `<td class="n${g.n <= THIN ? " thin" : ""}${inW(g) ? "" : " out"}">${g.n}</td>`).join("");
      const body = rows.map(r => `<tr><th class="tm">${esc(r.t)}</th>${G.map(g => {
          const x = r.m.get(g.gw), cls = [x ? "g" : "off", x && x[2] ? "b2b" : "", g.n <= THIN ? "thin" : "", inW(g) ? "" : "out"].filter(Boolean).join(" ");
          return `<td class="${cls}"${x ? ` title="${esc(r.t)} ${x[1] ? "v" : "@"} ${esc(x[0])}${x[2] ? ", 2nd night of a back-to-back" : ""}"` : ""}>${x ? (x[1] ? "" : "@") + esc(x[0]) : ""}</td>`; }).join("")}
          ${r.wk.map(v => `<td class="sum">${v}</td>`).join("")}<td class="sum k">${r.win}</td><td class="sum">${r.thin}</td><td class="sum">${r.b2b}</td></tr>`).join("");
      el.innerHTML = `
        <div class="sec-head"><div><h1>${esc(D.name)} <small class="dim">#${D.id}</small></h1>
          <p class="sub">${G.length} gameweeks, one US date each (GW${G[0].gw} ${esc(G[0].d)} to GW${last} ${esc(G[G.length - 1].d)}). ${D.n_games} games
          (FanTeam says ${D.fanteam_match_count == null ? "—" : D.fanteam_match_count}). A player whose team is off that day scores 0.</p></div></div>
        ${ALL.length > 1 ? `<div class="seg" id="m1c">${ALL.map((c, i) => `<button type="button" data-i="${i}" aria-pressed="${i === S.c}">${esc(c.id)}</button>`).join("")}</div>` : ""}
        <div class="m1-ctl">
          <label>From <select id="m1f">${opt(from)}</select></label>
          <label>to <select id="m1t">${opt(to)}</select></label>
          <label>Sort <select id="m1s"><option value="win"${S.sort === "win" ? " selected" : ""}>Games in window</option>
            <option value="thin"${S.sort === "thin" ? " selected" : ""}>Thin-day games</option><option value="team"${S.sort === "team" ? " selected" : ""}>Team</option></select></label>
          <button type="button" id="m1r" class="lk">Whole month</button>
        </div>
        <div class="tbl-wrap m1-wrap"><table class="m1">
          <thead><tr><th class="tm" rowspan="2">Team</th>${wHead}<th colspan="${weeks.length}" class="wk">Games per week</th><th colspan="3" class="wk">In window</th></tr>
            <tr>${gHead}${weeks.map((w, i) => `<th class="sumh">W${i + 1}</th>`).join("")}<th class="sumh">Games</th><th class="sumh" title="games on days when ${THIN} or fewer teams play">Thin</th><th class="sumh">B2B</th></tr></thead>
          <tbody>${body}</tbody>
          <tfoot><tr><th class="tm">Teams</th>${nRow}<td colspan="${weeks.length + 3}"></td></tr></tfoot>
        </table></div>
        <p class="note"><span class="m1-key g">BOS</span> home game · <span class="m1-key g">@BOS</span> away ·
          <span class="m1-key g b2b">BOS</span> second night of a back-to-back (stars sit more: see the B2B list) ·
          <span class="m1-key thin">&nbsp;</span> thin day (${THIN} or fewer teams play: few squads can field players) ·
          faded = outside the window. W1-W${weeks.length} = Mon-Sun US weeks. Built from the ESPN schedule and FanTeam's gameweek end times;
          NBA Cup games can be missing until the schedule file has them.</p>`;
      const save = () => { store.set("m1view", S); draw(); };
      el.querySelector("#m1f").onchange = e => { S.from = +e.target.value; save(); };
      el.querySelector("#m1t").onchange = e => { S.to = +e.target.value; save(); };
      el.querySelector("#m1s").onchange = e => { S.sort = e.target.value; save(); };
      el.querySelector("#m1r").onclick = () => { S.from = 1; S.to = null; save(); };
      const cc = el.querySelector("#m1c"); if (cc) cc.onclick = e => { const b = e.target.closest("button[data-i]"); if (b) { S.c = +b.dataset.i; save(); } };
    }
    draw();
  }
  window.INSITE_M1 = { render };
})();
