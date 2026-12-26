/* insite Monthly > Shortlist (Ryan 13 Dec 2026): tap ☆ on the players the monthly build should use first. Save writes
   data/m1/<id>/shortlist.csv (PlayerID, player, saved_utc) with the write-back token. The optimiser reads it with
   `python model/m1_plan.py pick ... --shortlist`: listed players count at full E[FP], everyone else at 0.8 x (default),
   so the build leans on the list but can still fill a gap. Saving re-runs nothing.
   data/m1.json per contest: players [{id, n, t, p, c, sid, fi, fl, g: {gw: [e_fp, p_play]}}] (sid = season-game player page id, null if none), shortlist [PlayerID] (build snapshot). */
(function () {
  "use strict";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const COLS = ["PlayerID", "player", "saved_utc"];
  const cell = v => { const t = v == null ? "" : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const toCSV = rows => [COLS.join(",")].concat(rows.map(r => COLS.map(c => cell(r[c])).join(","))).join("\n") + "\n";
  const POS = ["PG", "SG", "SF", "PF", "C"];
  const fold = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  function ids(text) {   // PlayerID column of a saved shortlist.csv
    if (!text) return [];
    const lines = text.trim().split(/\r?\n/); const h = lines.shift().split(","); const k = h.indexOf("PlayerID");
    return k < 0 ? [] : lines.map(l => +l.split(",")[k]).filter(x => x > 0);
  }

  function render(el, ALL, store, GH) {
    const D = ALL && ALL[0];
    if (!D || !D.players) { el.innerHTML = '<p class="empty">No monthly pool yet.</p>'; return; }
    const tok = !!(GH && GH.token());
    const file = `data/m1/${D.id}/shortlist.csv`;
    const lk = `m1short.${D.id}`;               // this device's unsaved list
    let saved = new Set(D.shortlist || []);      // last saved list (build snapshot, then the repo when there is a token)
    let cur = new Set(store.get(lk, null) || [...saved]);
    let sha = null, msg = "";
    let pos = store.get("m1short_pos", "all"), q = "", only = false;
    // draft teams = the live plans pickn_e1..3 (14 Dec). t1 = teams holding him in the GW1 squad, ta = teams holding him in any GW.
    const TEAMS = (D.plans || []).filter(t => /^pickn_e\d+$/.test(t.name));
    const IN1 = TEAMS.map(t => new Set((t.sq && t.sq["1"]) || []));
    const INA = TEAMS.map(t => new Set(Object.values(t.sq || {}).flat()));
    const P = D.players.map(p => {
      const g = Object.values(p.g || {}); const tot = g.reduce((a, x) => a + (x[0] || 0), 0);
      const r1 = x => Math.round(x * 10) / 10;
      return Object.assign({}, p, { tot: Math.round(tot), ng: g.filter(x => x[0] != null).length,
        fim: p.fi != null && p.c > 0 ? r1(p.fi / p.c) : null, tm: p.c > 0 ? r1(tot / p.c) : null,
        t1: IN1.filter(x => x.has(p.id)).length, ta: INA.filter(x => x.has(p.id)).length });
    }).filter(p => p.tot > 0 || cur.has(p.id));
    // sortable columns: key, label, value (null always sorts last), first click direction (13 Dec 2026, Ryan)
    const COLS_ = [
      { k: "star", h: "★", v: p => (cur.has(p.id) ? 1 : 0), d: -1 },
      { k: "n", h: "Player", v: p => fold(p.n), d: 1, l: true },
      { k: "c", h: "Price", v: p => p.c, d: -1 },
      { k: "fi", h: "FP if", v: p => p.fi, d: -1 },
      { k: "fim", h: "FP if/M", v: p => p.fim, d: -1 },
      { k: "ng", h: "Gms", v: p => p.ng, d: -1 },
      { k: "tot", h: "E[FP]", v: p => p.tot, d: -1 },
      { k: "tm", h: "E[FP]/M", v: p => p.tm, d: -1 },
    ];
    // 16 Dec (Ryan, PLAN 6.10): field ownership (latest GW) — % of all entries and % of the paid places
    const RV = D.rivals, OWN = new Map();
    if (RV && RV.own) { const k = RV.own.live ? "live" : String(RV.gws[RV.gws.length - 1]); (RV.own[k] || []).forEach(r => OWN.set(r.p, r)); }
    if (OWN.size) COLS_.push({ k: "own", h: "Own%", v: p => (OWN.get(p.id) || {}).o || 0, d: -1 }, { k: "paid", h: "Paid%", v: p => (OWN.get(p.id) || {}).op || 0, d: -1 });
    if (TEAMS.length) COLS_.splice(2, 0, { k: "in", h: "Teams", v: p => p.t1 * 10 + p.ta, d: -1 });   // right after the name: always on screen
    let sk = store.get("m1short_sort", null) || { k: "tot", d: -1 };
    if (!COLS_.some(c => c.k === sk.k)) sk = { k: "tot", d: -1 };
    function sorted(rows) {
      const c = COLS_.find(x => x.k === sk.k);
      return rows.slice().sort((a, b) => {
        const x = c.v(a), y = c.v(b);
        if (x == null && y == null) return b.tot - a.tot;
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : x > y ? 1 : b.tot - a.tot) * (x === y ? 1 : sk.d);
      });
    }
    const same = (a, b) => a.size === b.size && [...a].every(x => b.has(x));

    const nm = p => (p.sid ? `<a href="#player-${esc(p.sid)}">${esc(p.n)}</a>` : esc(p.n));
    function compare() {
      if (!TEAMS.length) return "";
      const N = TEAMS.length, S = P.filter(p => cur.has(p.id));
      const none = S.filter(p => p.ta === 0), later = S.filter(p => p.ta > 0 && p.t1 === 0), gw1 = S.filter(p => p.t1 > 0);
      const unst = P.filter(p => p.t1 > 0 && !cur.has(p.id)).sort((a, b) => b.t1 - a.t1 || b.tot - a.tot);
      const L = (a, f) => a.length ? a.map(f).join(", ") : "none";
      return `<details class="m1s-cmp" open><summary><b>Shortlist v draft teams</b> <span class="note">${TEAMS.map(t => t.name).join(", ")} (Wildcard GW ${TEAMS.map(t => t.wc).join(" / ")})</span></summary>
        ${S.length ? `<p><b>${S.length} starred:</b> ${gw1.length} in a GW1 squad, ${later.length} only later in the month, ${none.length} in no draft team.</p>
        <p><b>Starred, in no draft team (${none.length}):</b> ${L(none, p => nm(p) + ` <small class="dim">${p.tot}</small>`)}</p>
        <p><b>Starred, only in later GWs (${later.length}):</b> ${L(later, p => nm(p) + ` <small class="dim">${p.ta}/${N}</small>`)}</p>
        <p><b>Starred, in a GW1 squad (${gw1.length}):</b> ${L(gw1, p => nm(p) + ` <small class="dim">${p.t1}/${N}</small>`)}</p>` : '<p class="note">Star players to compare them with the draft teams.</p>'}
        <p><b>In a GW1 squad but not starred (${unst.length}):</b> ${L(unst, p => nm(p) + ` <small class="dim">${p.t1}/${N}</small>`)}</p>
        <p class="note">n/${N} = draft teams holding him. <b>Teams</b> column = GW1 squad / any GW. Uses your stars as shown now, saved or not.</p></details>`;
    }

    function draw() {
      const unsaved = !same(cur, saved);
      const rows = sorted(P.filter(p => (pos === "all" || p.p === pos) && (!only || cur.has(p.id)) && (!q || fold(p.n).includes(fold(q)))));
      const byPos = POS.map(x => `${x} ${P.filter(p => p.p === x && cur.has(p.id)).length}`).join(" · ");
      el.innerHTML = `
        <div class="sec-head"><div><h1>Shortlist <small class="dim">#${D.id}</small></h1>
          <p class="sub">Tap ☆ on the players the monthly build should use first. The optimiser counts them at full value and
          everyone else at 0.8 x, so it leans on your list but can still fill a gap (a thin position, a team with no game).
          Saving re-runs nothing: ask in a chat for the build with your shortlist. <b>E[FP]</b> = expected points over all
          34 gameweeks if held the whole month (play chance x FP if he plays; injuries and your overrides included).
          <b>FP if/M</b> and <b>E[FP]/M</b> = per million of price. Tap a column heading to sort; tap again to reverse.</p>
          <p><b>${cur.size} shortlisted</b> <span class="note">${byPos}</span></p></div></div>
        ${compare()}
        <div class="seg" id="m1s-pos">${["all"].concat(POS).map(x => `<button type="button" data-p="${x}" aria-pressed="${pos === x}">${x === "all" ? "All" : x}</button>`).join("")}</div>
        <p><input id="m1s-q" placeholder="find a player" value="${esc(q)}" size="14">
          <label><input type="checkbox" id="m1s-only" ${only ? "checked" : ""}> shortlisted only</label></p>
        <div class="tbl-wrap"><table class="tbl m1s"><thead><tr>${COLS_.map(c => `<th class="${c.l ? "l " : ""}srt" data-k="${c.k}" role="columnheader" tabindex="0" aria-sort="${sk.k === c.k ? (sk.d > 0 ? "ascending" : "descending") : "none"}">${esc(c.h)}${sk.k === c.k ? (sk.d > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>
          ${rows.map(p => `<tr class="${cur.has(p.id) ? "on" : ""}"><td><button type="button" class="star" data-id="${p.id}" aria-pressed="${cur.has(p.id)}" aria-label="shortlist ${esc(p.n)}">${cur.has(p.id) ? "★" : "☆"}</button></td>
            <td class="l"><b>${p.sid ? `<a href="#player-${esc(p.sid)}">${esc(p.n)}</a>` : esc(p.n)}</b> <small class="dim">${esc(p.t)} ${esc(p.p)}</small>${p.fl ? `<div class="note">${esc(p.fl)}</div>` : ""}</td>
            ${TEAMS.length ? `<td title="draft teams holding him: GW1 squad / any GW">${p.t1}/${p.ta}</td>` : ""}<td>${p.c}</td><td>${p.fi == null ? "–" : p.fi}</td><td>${p.fim == null ? "–" : p.fim}</td><td>${p.ng}</td><td><b>${p.tot}</b></td><td>${p.tm == null ? "–" : p.tm}</td>${OWN.size ? `<td>${Math.round((OWN.get(p.id) || {}).o || 0)}</td><td>${Math.round((OWN.get(p.id) || {}).op || 0)}</td>` : ""}</tr>`).join("")
            || '<tr><td colspan="9">No player in this view.</td></tr>'}
        </tbody></table></div>
        <p class="savebar"><button type="button" class="primary" id="m1s-save" ${unsaved || !tok ? "" : "disabled"}>${tok ? (unsaved ? "Save shortlist to repo" : "Saved") : "Save (needs token)"}</button>
          ${unsaved ? '<button type="button" id="m1s-undo">Undo changes</button>' : ""}
          <span class="note" role="status">${msg}</span></p>`;
      el.querySelector("#m1s-pos").onclick = e => { const b = e.target.closest("button[data-p]"); if (b) { pos = b.dataset.p; store.set("m1short_pos", pos); draw(); } };
      const qi = el.querySelector("#m1s-q");
      qi.oninput = () => { q = qi.value; const at = qi.selectionStart; draw(); const n = el.querySelector("#m1s-q"); n.focus(); n.setSelectionRange(at, at); };
      el.querySelector("#m1s-only").onchange = e => { only = e.target.checked; draw(); };
      el.querySelectorAll("button.star").forEach(b => b.onclick = () => {
        const id = +b.dataset.id; cur.has(id) ? cur.delete(id) : cur.add(id); store.set(lk, [...cur]); msg = ""; draw(); });
      const sortBy = k => { const c = COLS_.find(x => x.k === k); sk = sk.k === k ? { k, d: -sk.d } : { k, d: c.d }; store.set("m1short_sort", sk); draw(); };
      el.querySelectorAll("th.srt").forEach(th => {
        th.onclick = () => sortBy(th.dataset.k);
        th.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sortBy(th.dataset.k); } };
      });
      el.querySelector("#m1s-save").onclick = save;
      const u = el.querySelector("#m1s-undo"); if (u) u.onclick = () => { cur = new Set(saved); store.set(lk, null); msg = ""; draw(); };
    }

    async function save() {
      if (!tok) { msg = '<span class="down">Not saved:</span> no write-back token on this device (<a href="#settings">Settings</a>).'; return draw(); }
      try {
        if (sha === null) { const f = await GH.get(file); sha = f.sha || null; }
        const t = new Date().toISOString().slice(0, 16) + "Z";
        const byId = new Map(D.players.map(p => [p.id, p]));
        const rows = [...cur].map(id => ({ PlayerID: id, player: (byId.get(id) || {}).n || "", saved_utc: t }));
        sha = await GH.put(file, toCSV(rows), `insite: Monthly shortlist (${rows.length})`, sha);
        saved = new Set(cur); store.set(lk, null);
        msg = `Saved ${rows.length} players. Ask in a chat for the build with your shortlist.`;
      } catch (e) { msg = `<span class="down">Not saved:</span> ${esc(e.message)}`; }
      draw();
    }

    draw();
    if (tok) {   // the repo is the truth: read the saved list live (the page snapshot can be a build behind)
      GH.get(file).then(f => {
        sha = f.sha || null; const r = new Set(ids(f.text));
        const dirty = !same(cur, saved);
        saved = r; if (!dirty) cur = new Set(r);
        draw();
      }).catch(() => {});
    }
  }
  window.INSITE_M1SHORT = { render };
})();
