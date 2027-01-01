/* insite Roles tab (29 Dec 2026): who started for the first time, whose minutes are up or down.
   Data: data/roles.json (scripts/build_site.py build_roles). Browse only: no projection uses it. */
(function () {
  "use strict";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const f1 = v => v == null || !isFinite(v) ? "—" : Number(v).toFixed(1);
  const sg = v => (v >= 0 ? "+" : "") + f1(v);
  const STEP = 4;   // minutes a game: smaller moves are noise

  function render(el, D, store) {
    const st = Object.assign({ team: "" }, store.get("roles", {}));
    const teams = Object.keys(D.last).sort();
    const who = r => r.id ? `<a href="#player-${esc(r.id)}">${esc(r.name)}</a>` : esc(r.name);
    const cols = ["Player", "Change", "Last 3", "Before", "Last game", "Starts last 3", "Starts before", "FP last 3", "FP before"];
    const tr = r => `<tr><td class="pl">${who(r)}<small class="dim" style="display:block">${esc(r.team)} · ${esc(r.pos)}</small></td>
      <td class="n ${r.d >= 0 ? "up" : "down"}">${sg(r.d)}</td><td class="n">${f1(r.min3)}</td><td class="n">${f1(r.minb)}</td><td class="n">${f1(r.min1)}${r.st1 ? " S" : ""}</td>
      <td class="n">${r.st3}/${r.n3}</td><td class="n">${r.stb}/${r.nb}</td><td class="n">${f1(r.fp3)}</td><td class="n">${f1(r.fpb)}</td></tr>`;
    const block = (title, sub, list) => `<section><div class="sec-head"><div><h2>${title}</h2><p class="sub">${sub}</p></div><span class="count">${list.length}</span></div>
      <div class="tbl-wrap"><table><thead><tr>${cols.map((c, i) => `<th${i > 0 ? ' class="n"' : ""}>${c}</th>`).join("")}</tr></thead>
      <tbody>${list.map(tr).join("") || `<tr><td colspan="${cols.length}" class="dim">Nobody.</td></tr>`}</tbody></table></div></section>`;
    function draw() {
      const R = D.rows.filter(r => !st.team || r.team === st.team);
      const starters = R.filter(r => r.st1 && r.stb / r.nb < 0.34).sort((a, b) => b.min1 - a.min1);
      const up = R.filter(r => r.d >= STEP).sort((a, b) => b.d - a.d);
      const down = R.filter(r => r.d <= -STEP).sort((a, b) => a.d - b.d);
      const miss = teams.filter(t => !st.team || t === st.team).map(t => { const x = D.last[t]; return `<tr><td class="pl">${esc(t)}</td><td>R${x.r} v ${esc(x.opp)}</td><td style="white-space:normal;min-width:170px">${x.missing.map(esc).join(", ") || '<span class="dim">nobody</span>'}</td></tr>`; }).join("");
      el.innerHTML = `<section><div class="sec-head"><div><h1>Roles</h1>
        <p class="sub">EuroLeague box scores only (domestic games not counted). <b>Browse, do not bet on it alone:</b> recent form did not predict who beats our number. Check the missing list at the bottom: if the missing man is back, the minutes usually go back with him.</p></div></div>
        <form class="filters" onsubmit="return false"><label>Team<select id="r-team"><option value="">All</option>${teams.map(t => `<option${t === st.team ? " selected" : ""}>${t}</option>`).join("")}</select></label></form></section>
        ${block("New starters", "Started the team's last game; started under 1 game in 3 before the last 3. S = started.", starters)}
        ${block("Minutes up", `Last 3 team games v earlier, up ${STEP}+ minutes. At least 2 of the last 3 and 4 earlier games, and played the last one.`, up)}
        ${block("Minutes down", `Down ${STEP}+ minutes.`, down)}
        <section><div class="sec-head"><div><h2>Missing in the last game</h2><p class="sub">Regulars who did not play. Not today's news: see Injuries.</p></div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Team</th><th>Game</th><th>Did not play</th></tr></thead><tbody>${miss}</tbody></table></div></section>`;
      el.querySelector("#r-team").addEventListener("change", e => { st.team = e.target.value; store.set("roles", st); draw(); });
    }
    draw();
  }
  window.INSITE_ROLES = { render };
})();
