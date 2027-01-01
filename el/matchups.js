/* insite Matchups tab (29 Dec 2026): FP each defence allows, all positions and G / F / C, ranked (1 = softest),
   read against each team's next opponent. Data: data/matchups.json (build_matchups). Browse only. */
(function () {
  "use strict";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const f1 = v => v == null || !isFinite(v) ? "—" : Number(v).toFixed(1);
  const day = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  function render(el, D, store) {
    const st = Object.assign({ win: "season", sort: 0 }, store.get("matchups", {}));
    const teams = Object.keys(D.teams), N = teams.length;
    const cell = (t, i) => {
      const [v, rank] = D.teams[t][st.win][i], fifth = Math.ceil(rank * 5 / N);   // 1 = softest fifth ... 5 = toughest
      const a = [0, 0.45, 0.22, 0, 0.22, 0.45][fifth] * (i ? 0.45 : 1);            // position columns paler: they do not repeat
      return `<td class="n"${a ? ` style="background:rgba(${fifth < 3 ? "46,125,50" : "198,40,40"},${a.toFixed(2)})"` : ""}>#${rank}<small class="dim" style="display:block">${f1(v)}</small></td>`;
    };
    const head = first => `<tr><th>${first}</th>${D.cols.map((c, i) => `<th class="n" data-i="${i}"><button type="button">${c}</button></th>`).join("")}</tr>`;
    const table = (first, rows) => `<div class="tbl-wrap"><table><thead>${head(first)}</thead><tbody>${rows}</tbody></table></div>`;
    function draw() {
      const rank = t => D.teams[t] ? D.teams[t][st.win][st.sort][1] : 99;
      const nx = Object.keys(D.next).filter(t => D.teams[D.next[t].opp]).sort((a, b) => rank(D.next[a].opp) - rank(D.next[b].opp));
      const none = teams.filter(t => !D.next[t]).sort();
      const nrows = nx.map(t => { const x = D.next[t]; return `<tr><td class="pl">${esc(t)} ${x.home ? "v" : "@"} ${esc(x.opp)}<small class="dim" style="display:block">${day(x.d)}</small></td>${D.cols.map((c, i) => cell(x.opp, i)).join("")}</tr>`; }).join("");
      const drows = teams.slice().sort((a, b) => rank(a) - rank(b)).map(t => `<tr><td class="pl">${esc(t)}<small class="dim" style="display:block">${D.teams[t].gp} games</small></td>${D.cols.map((c, i) => cell(t, i)).join("")}</tr>`).join("");
      el.querySelector("#mu-body").innerHTML = `
        <section><div class="sec-head"><div><h2>Next games</h2><p class="sub">What the next opponent gives up to the team on the left. @ = away.</p></div></div>
          ${nrows ? table("Game", nrows) : '<p class="note">No upcoming games loaded yet.</p>'}
          ${nrows && none.length ? `<p class="note">Next game not loaded yet: ${none.map(esc).join(", ")}.</p>` : ""}</section>
        <section><div class="sec-head"><div><h2>Defences</h2><p class="sub">League average, per game: ${D.cols.map((c, i) => `${c} ${f1(D.league[st.win][i])}`).join(" · ")}.</p></div></div>${table("Defence", drows)}</section>`;
      el.querySelectorAll("#mu-body th button").forEach(b => b.addEventListener("click", () => { st.sort = Number(b.parentElement.dataset.i); store.set("matchups", st); draw(); }));
    }
    el.innerHTML = `<section><div class="sec-head"><div><h1>Matchups</h1>
        <p class="sub">FanTeam points each defence gives up. <b>#1 = softest</b> (green), #${N} = toughest (red). <b>Trust the All column.</b> G, F and C have not repeated from one half of the season to the other, so they are shown pale. Not adjusted for opponents faced. Not in the projection. Tap a column to sort.</p></div></div>
        <div class="toggles"><div class="seg" role="group">${[["season", "Season"], ["last5", "Last 5"]].map(([v, l]) => `<button type="button" data-w="${v}" aria-pressed="${st.win === v}">${l}</button>`).join("")}</div></div></section>
      <div id="mu-body"></div>`;
    el.querySelectorAll("[data-w]").forEach(b => b.addEventListener("click", () => {
      st.win = b.dataset.w; store.set("matchups", st);
      el.querySelectorAll("[data-w]").forEach(x => x.setAttribute("aria-pressed", x.dataset.w === st.win)); draw();
    }));
    draw();
  }
  window.INSITE_MATCHUPS = { render };
})();
