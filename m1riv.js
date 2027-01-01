/* insite Monthly > Contest (PLAN 6.10, 16 Dec 2026, Ryan): live standings, player ownership and Wildcard use in the NBA Monthly.
   Data: data/m1.json per contest -> rivals = data/m1/<id>/rivals/summary.json (model/m1_rivals.py, from the m1-rivals Action:
   every entry's squad for every finished gameweek, from FanTeam). Four views:
   Standings  rank, total, last GW, rank move, Wildcard GW, transfers used, bank, prize now; Ryan's rows marked; paid line drawn.
   Ownership  per GW: % of all entries and % of the paid places holding each player, Ryan's entries holding him, points.
   Wildcard   per Wildcard GW: the group's mean GW score v entries that have not used theirs, every GW, and the gap since.
              Plus the model test (same solver as our plans): month E[FP] with the Wildcard on that GW v our planned GW. */
(function () {
  "use strict";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const f1 = x => x == null ? "–" : (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, "");
  const sg = x => x == null ? "–" : (x > 0 ? "+" : "") + f1(x);
  const POS = ["PG", "SG", "SF", "PF", "C"];

  function render(el, ALL, store) {
    const D = ALL && ALL[0], S = D && D.rivals;
    if (!S || !S.entries) { el.innerHTML = '<p class="empty">No contest data yet (the m1-rivals Action pulls it each morning).</p>'; return; }
    let view = store.get("m1riv_v", "st"), all = store.get("m1riv_all", false);
    let gw = store.get("m1riv_gw", null), pos = "all", sk = store.get("m1riv_sk", "o");
    const G = S.gws, last = G[G.length - 1];
    const gwKeys = G.map(String).concat(S.own.live ? ["live"] : []);
    if (!gwKeys.includes(String(gw))) gw = S.own.live ? "live" : String(last);

    function standings() {
      const E = S.entries.slice().sort((a, b) => a.rank - b.rank);
      const prev = G.length > 1 ? G[G.length - 2] : null;
      const show = all ? E : E.filter(e => e.rank <= Math.max(20, S.paid + 3) || e.mine);
      const mine = E.filter(e => e.mine);
      const lineTot = (E[S.paid - 1] || {}).tot;   // by position: a tie can skip rank number S.paid
      const sum = mine.map((e, k) => `<b>e${k + 1}</b> ${e.rank} of ${S.entrants} (${f1(e.tot)}, ${lineTot != null ? sg(e.tot - lineTot) + " v paid line" : ""})`).join(" · ");
      let rows = "", lastRank = 0;
      show.forEach(e => {
        if (e.rank > S.paid && lastRank <= S.paid && lastRank) rows += `<tr class="cut"><td colspan="9">paid places end here (${S.paid}) · ${f1(lineTot)}</td></tr>`;
        if (!all && lastRank && e.rank > lastRank + 1 && lastRank > S.paid) rows += `<tr class="gap"><td colspan="9">…</td></tr>`;
        const mv = prev && e.rk[prev] ? e.rk[prev] - e.rank : null;
        rows += `<tr class="${e.mine ? "mine" : ""}"><td>${e.rank}</td><td class="l">${esc(e.u)}</td><td><b>${f1(e.tot)}</b></td><td>${f1(e.s[last])}<small class="dim"> ${e.f[last] != null ? e.f[last] + "p" : ""}</small></td>
          <td class="${mv > 0 ? "up" : mv < 0 ? "down" : ""}">${mv == null ? "" : mv > 0 ? "▲" + mv : mv < 0 ? "▼" + (-mv) : "="}</td><td>${e.wc ? "GW" + e.wc : ""}</td><td>${e.tu}</td><td>${e.bank == null ? "" : e.bank}</td><td>${e.pay ? f1(e.pay) : ""}</td></tr>`;
        lastRank = e.rank;
      });
      return `<p class="sub">${S.entrants} entries, ${S.paid} paid. After GW${last}: ${sum}.</p>
        <p class="m1-ctl"><label><input type="checkbox" id="m1r-all"${all ? " checked" : ""}> All entries</label></p>
        <div class="tbl-wrap"><table class="tbl m1r"><thead><tr><th>#</th><th class="l">User</th><th>Total</th><th>GW${last}</th><th>Move</th><th>WC</th><th>Tr</th><th>Bank</th><th>Prize</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="note">GW${last} = that day's score; small figure = players who scored. Move = places gained in GW${last}. WC = Wildcard used on that GW. Tr = transfers used (the Wildcard day not counted). Prize = what the place pays now.</p>`;
    }

    function ownership() {
      const rows0 = S.own[gw] || [];
      const keyf = { o: r => r.o, op: r => r.op, pts: r => r.pts, c: r => r.c }[sk] || (r => r.o);
      const rows = rows0.filter(r => pos === "all" || r.pos === pos).slice().sort((a, b) => keyf(b) - keyf(a) || b.o - a.o).slice(0, 60);
      const live = gw === "live";
      const head = (k, h) => `<th class="srt" data-k="${k}" aria-sort="${sk === k ? "descending" : "none"}">${h}${sk === k ? " ▼" : ""}</th>`;
      return `<p class="m1-ctl"><span>Gameweek</span><select id="m1r-gw">${gwKeys.map(k => `<option value="${k}"${k === String(gw) ? " selected" : ""}>${k === "live" ? "GW" + S.live_gw + " (in play)" : "GW" + k}</option>`).join("")}</select></p>
        <div class="seg" id="m1r-pos">${["all"].concat(POS).map(x => `<button type="button" data-p="${x}" aria-pressed="${pos === x}">${x === "all" ? "All" : x}</button>`).join("")}</div>
        <div class="tbl-wrap"><table class="tbl m1r"><thead><tr><th class="l">Player</th>${head("c", "Price")}${head("o", "Own")}${head("op", "Paid")}<th>Ours</th>${live ? "" : head("pts", "Pts")}</tr></thead><tbody>
        ${rows.map(r => `<tr class="${r.me.length ? "mine" : ""}"><td class="l"><b>${esc(r.n)}</b> <small class="dim">${esc(r.t)} ${esc(r.pos)}</small></td><td>${f1(r.c)}</td><td>${f1(r.o)}%</td><td>${f1(r.op)}%</td><td>${r.me.join(" ")}</td>${live ? "" : `<td>${f1(r.pts)}</td>`}</tr>`).join("")}
        </tbody></table></div>
        <p class="note">Own = share of all ${S.entrants} entries holding him that GW (exact, from every squad). Paid = share of the ${S.paid} entries in the paid places after that GW. Ours = your entries holding him. Pts = his FanTeam points that GW (0 = no game or did not play). Top 60 rows.</p>`;
    }

    function wildcard() {
      if (!S.wc.length) return '<p class="empty">No entry has used its Wildcard yet.</p>';
      const M = S.wc_model || [];
      const model = M.length ? (() => {
        const by = {}; M.forEach(r => { (by[r.entry] = by[r.entry] || {})[r.wc === 2 ? "w2" : "plan"] = r; });
        return `<h3>Model test: Wildcard on GW2 v our plan (month E[FP], GW2-34)</h3>
        <div class="tbl-wrap"><table class="tbl m1r"><thead><tr><th class="l">Entry</th><th>Plan WC</th><th>Plan</th><th>WC GW2</th><th>Diff</th><th>GW2 v</th><th>GW3-9 v</th><th>GW10-34 v</th></tr></thead><tbody>
        ${Object.entries(by).map(([k, x]) => x.plan && x.w2 ? `<tr><td class="l">${esc(k)}</td><td>GW${x.plan.wc}</td><td>${f1(x.plan.total)}</td><td>${f1(x.w2.total)}</td><td><b>${sg(x.w2.total - x.plan.total)}</b></td><td>${sg(x.w2.gw2 - x.plan.gw2)}</td><td>${sg(x.w2.gw3_9 - x.plan.gw3_9)}</td><td>${sg(x.w2.gw10_34 - x.plan.gw10_34)}</td></tr>` : "").join("")}
        </tbody></table></div><p class="note">Same solver as our plans, ${esc(M[0].run)}. Expected points, not results. Solver noise is about 30-50 over a month.</p>`; })() : "";
      return S.wc.map(w => {
        const mine = Object.keys((w.rows[0] || {}).me || {});
        return `<h3>Wildcard on GW${w.gw}: ${w.n} entries</h3>
        <p class="sub">${w.in_paid} of the ${S.paid} paid places after GW${last} used it. Gap to the ${w.nb} entries still holding their Wildcard: before GW${w.gw} ${sg(w.before)}, on GW${w.gw} ${sg(w.on)}, since ${w.n_after ? sg(w.after) + " over " + w.n_after + " GW" + (w.n_after > 1 ? "s" : "") : "– (no GW played since)"}.</p>
        <div class="tbl-wrap"><table class="tbl m1r"><thead><tr><th>GW</th><th>WC group</th><th>Others</th><th>Gap</th><th>Scored WC / oth</th>${mine.map(k => `<th>${k}</th>`).join("")}</tr></thead><tbody>
        ${w.rows.map(r => `<tr class="${r.gw === w.gw ? "mine" : ""}"><td>${r.gw}</td><td>${f1(r.a)}</td><td>${f1(r.b)}</td><td><b>${sg(r.d)}</b></td><td>${f1(r.fa)} / ${f1(r.fb)}</td>${mine.map(k => `<td>${f1(r.me[k])}</td>`).join("")}</tr>`).join("")}
        </tbody></table></div>
        <p class="note">Mean GW score per entry. Scored = players with points that GW. The Wildcard is only worth it if the gap holds after GW${w.gw}: they have no Wildcard left and their squad was built for one day. The group was already ${sg(w.before)} ahead before it, so part of any later gap is skill, not the Wildcard. Users: ${w.users.map(esc).join(", ")}.</p>`;
      }).join("") + model;
    }

    function virtual() {
      const X = S.virtual;
      if (!X || !X.rows) return '<p class="empty">Not worked out yet.</p>';
      const line = (X.rows[S.paid - 1] || {}).tot;
      const show = all ? X.rows : X.rows.filter((e, i) => i < Math.max(20, S.paid + 3) || e.mine);
      let rows = "", li = -1;
      show.forEach(e => {
        const i = X.rows.indexOf(e);
        if (i >= S.paid && li < S.paid && li >= 0) rows += `<tr class="cut"><td colspan="7">paid places end here (${S.paid}) · ${f1(line)}</td></tr>`;
        if (!all && li >= 0 && i > li + 1 && li >= S.paid) rows += `<tr class="gap"><td colspan="7">…</td></tr>`;
        rows += `<tr class="${e.mine ? "mine" : ""}"><td>${e.v}</td><td class="l">${esc(e.u)}</td><td><b>${Math.round(e.tot)}</b></td><td>${sg(Math.round(e.tot) - Math.round(line))}</td><td>${e.r}</td><td>${e.wc ? "yes" : ""}</td><td>${e.saved}</td></tr>`;
        li = i;
      });
      return `${X.gw < last ? `<p class="sub"><b>Out of date:</b> worked out after GW${X.gw}; GW${last} has finished since.</p>` : ""}
        <p class="sub">Points after GW${X.gw} plus the most each squad could still score, counting an unused Wildcard, saved transfers and money left.</p>
        <p class="m1-ctl"><label><input type="checkbox" id="m1r-all"${all ? " checked" : ""}> All entries</label></p>
        <div class="tbl-wrap"><table class="tbl m1r"><thead><tr><th>#</th><th class="l">User</th><th>Virtual</th><th>v ${S.paid}th</th><th>Now</th><th>WC</th><th>Saved</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="note">Now = current rank. WC = Wildcard still unused. Saved = transfers banked. A guide, not a forecast: it assumes every manager plays perfectly on our projections, so totals are a ceiling. Small gaps are ties.${X.left_out ? ` ${X.left_out} entry left out (holds a player not in the pool).` : ""} Not updated automatically.</p>`;
    }

    function draw() {
      const body = view === "own" ? ownership() : view === "wc" ? wildcard() : view === "vt" ? virtual() : standings();
      el.innerHTML = `<p class="sub">FanTeam data as of ${esc(String(S.updated).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)Z$/, (m, y, mo, d, h, mi) => `${+d} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+mo - 1]} ${h}:${mi}Z`))} (GW1-${last} finished${S.check_bad ? `, <b>${S.check_bad} squads do not add up</b>` : ""}).</p>
        <div class="seg" id="m1r-v"><button type="button" data-v="st" aria-pressed="${view === "st"}">Standings</button><button type="button" data-v="vt" aria-pressed="${view === "vt"}">Virtual</button><button type="button" data-v="own" aria-pressed="${view === "own"}">Ownership</button><button type="button" data-v="wc" aria-pressed="${view === "wc"}">Wildcard</button></div>
        <div id="m1r-body">${body}</div>`;
      el.querySelector("#m1r-v").onclick = e => { const b = e.target.closest("button[data-v]"); if (b) { view = b.dataset.v; store.set("m1riv_v", view); draw(); } };
      const a = el.querySelector("#m1r-all"); if (a) a.onchange = () => { all = a.checked; store.set("m1riv_all", all); draw(); };
      const g = el.querySelector("#m1r-gw"); if (g) g.onchange = () => { gw = g.value; store.set("m1riv_gw", gw); draw(); };
      const p = el.querySelector("#m1r-pos"); if (p) p.onclick = e => { const b = e.target.closest("button[data-p]"); if (b) { pos = b.dataset.p; draw(); } };
      el.querySelectorAll("th.srt").forEach(h => h.onclick = () => { sk = h.dataset.k; store.set("m1riv_sk", sk); draw(); });
    }
    draw();
  }
  window.INSITE_M1RIV = { render };
})();
