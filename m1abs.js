/* insite Monthly > Injuries (PLAN 6.8, Ryan 12 Dec 2026): who is Out or questionable, which team-mates gain, for which
   gameweeks, and the FP the planner uses. Ryan types his own FP to override; Save writes data/m1/<id>/fp_overrides.csv
   (PlayerID, player, from_date, to_date, fp, note) with the write-back token. Saving re-runs nothing here: the next injuries or
   nightly run (model/m1_values.py) uses it, then the Planner and optimiser see it. Empty box = use the proposal.
   data/m1.json per contest: absences [{team, out_player, status, return_date, note, player, PlayerID, pos, price, fp_base, gain,
   proposed_fp, from_date, to_date, gw_from, gw_to, games, source, override_fp, override_note}], overrides [rows of the file]. */
(function () {
  "use strict";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const COLS = ["PlayerID", "player", "from_date", "to_date", "fp", "note"];
  const cell = v => { const t = v == null ? "" : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const toCSV = rows => [COLS.join(",")].concat(rows.map(r => COLS.map(c => cell(r[c])).join(","))).join("\n") + "\n";
  const num = v => (v === "" || v == null || isNaN(+v)) ? null : +v;

  function render(el, ALL, store, GH) {
    const D = ALL && ALL[0];
    if (!D || !D.absences) { el.innerHTML = '<p class="empty">No injury list yet (it comes with the next values run).</p>'; return; }
    const tok = !!(GH && GH.token());
    const dir = `data/m1/${D.id}`;
    const key = r => `${r.PlayerID}|${r.from_date}|${r.to_date}`;
    // edits: key -> {fp, note}; starts from the saved overrides that match a listed row
    const ed = {};
    D.absences.forEach(r => { if (r.override_fp != null) ed[key(r)] = { fp: r.override_fp, note: r.override_note || "" }; });
    let msg = "";
    // Ryan 13 Dec: only players whose plain average FP is at least this (starts at 25); kept on this device. 0 = show all.
    let minFP = num(store.get("m1abs_min", 25)); if (minFP == null) minFP = 25;

    function draw() {
      const groups = new Map();
      const shown = D.absences.filter(r => r.fp_base >= minFP);
      shown.forEach(r => { const k = `${r.team}|${r.out_player}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
      const html = [...groups.values()].map(rs => {
        const a = rs[0];
        const when = a.status === "Out" ? `Out, back ${esc(a.return_date)}` : esc(a.status) + " (next game only)";
        return `<tbody><tr class="m1a-h"><th colspan="8">${esc(a.out_player)} <small class="dim">${esc(a.team)}</small> · ${when}
            ${a.note ? `<div class="note">${esc(a.note)}</div>` : ""}</th></tr>
          ${rs.map(r => { const e = ed[key(r)] || {}; const used = num(e.fp) != null ? num(e.fp) : r.proposed_fp;
            return `<tr>
              <td class="l"><b>${esc(r.player)}</b> <small class="dim">${esc(r.pos)} ${r.price}</small><div class="note">${esc(r.source)}</div></td>
              <td>GW${r.gw_from}${r.gw_to !== r.gw_from ? "–" + r.gw_to : ""}<div class="note">${r.kind === "return" ? "after he is back, " : ""}${r.games} game${r.games === 1 ? "" : "s"}</div></td>
              <td>${r.fp_base}</td><td class="${r.gain < 0 ? "down" : "up"}">${r.gain > 0 ? "+" : ""}${r.gain}</td><td>${r.proposed_fp}</td>
              <td><input class="m1a-in" inputmode="decimal" data-k="${esc(key(r))}" value="${e.fp == null ? "" : esc(e.fp)}" placeholder="${r.proposed_fp}" size="5"></td>
              <td><input class="m1a-note" data-k="${esc(key(r))}" value="${esc(e.note || "")}" placeholder="note" size="10"></td>
              <td><b>${used}</b></td></tr>`; }).join("")}</tbody>`;
      }).join("");
      el.innerHTML = `
        <div class="sec-head"><div><h1>Injuries <small class="dim">#${D.id}</small></h1>
          <p><label>Only players averaging at least <input id="m1a-min" inputmode="decimal" size="3" value="${minFP}"> FP</label>
            <span class="note">showing ${shown.length} of ${D.absences.length} (0 = all). Hidden rows still count in the planner.</span></p>
          <p class="sub">Players Out or questionable and the team-mates who gain, for the gameweeks they are missing, and the stand-ins who <span class="down">lose</span> FP once the player is back (their average includes games without him).
          <b>Proposed</b> = FP if he plays + 0.6 x what he gained without that player this season (earlier seasons if fewer than 3 games); after the player returns, 0.5 x what he scores with him below his average.
          The planner uses <b>Used</b>: your FP if you type one, else the proposal. Leave the box empty to accept; type his plain FP to switch it off.
          Updates with every injury report. Saving re-runs the values on GitHub (about 2 minutes), then reload.</p></div></div>
        <div class="tbl-wrap"><table class="tbl m1a"><thead><tr><th class="l">Gains</th><th>When</th><th>Plain</th><th>Gain</th><th>Proposed</th><th>Your FP</th><th>Note</th><th>Used</th></tr></thead>
          ${html || '<tbody><tr><td colspan="8">No one listed at this level: lower the FP box above.</td></tr></tbody>'}</table></div>
        <p><button type="button" class="primary" id="m1a-save">${tok ? "Save my FP to repo" : "Save (needs token)"}</button>
          <span class="note" role="status">${msg}</span></p>`;
      el.querySelectorAll("input[data-k]").forEach(i => i.oninput = () => {
        const k = i.dataset.k, e = ed[k] || (ed[k] = { fp: null, note: "" });
        if (i.classList.contains("m1a-in")) e.fp = i.value.trim(); else e.note = i.value;
      });
      el.querySelector("#m1a-save").onclick = save;
      el.querySelector("#m1a-min").onchange = e => { const v = num(e.target.value); minFP = v == null || v < 0 ? 25 : v; store.set("m1abs_min", minFP); draw(); };
    }

    async function save() {
      if (!tok) { msg = '<span class="down">Not saved:</span> no write-back token on this device (<a href="#settings">Settings</a>).'; return draw(); }
      const bad = Object.values(ed).filter(e => e.fp !== "" && e.fp != null && num(e.fp) == null);
      if (bad.length) { msg = '<span class="down">Not saved:</span> FP must be a number.'; return draw(); }
      try {
        const f = await GH.get(`${dir}/fp_overrides.csv`);
        // keep saved rows this page does not list (old absences, hand edits); replace the listed ones with the boxes
        const listed = new Set(D.absences.map(key));
        const keep = [];
        if (f.text) {
          const lines = f.text.trim().split(/\r?\n/); const h = lines.shift().split(",");
          lines.forEach(l => { const v = l.split(","); const r = {}; h.forEach((c, j) => r[c] = v[j]); if (!listed.has(`${r.PlayerID}|${r.from_date}|${r.to_date}`)) keep.push(r); });
        }
        const byKey = new Map(D.absences.map(r => [key(r), r]));
        const mine = Object.entries(ed).filter(([, e]) => num(e.fp) != null).map(([k, e]) => { const r = byKey.get(k);
          return { PlayerID: r.PlayerID, player: r.player, from_date: r.from_date, to_date: r.to_date, fp: num(e.fp), note: e.note || `${r.out_player} ${r.status}` }; });
        await GH.put(`${dir}/fp_overrides.csv`, toCSV(keep.concat(mine)), `Monthly FP overrides (${mine.length}, insite Injuries)`, f.sha);
        msg = `Saved ${mine.length} FP. The values re-run on GitHub in about 2 minutes; reload after that.`;
      } catch (e) { msg = `<span class="down">Not saved:</span> ${esc(e.message)}`; }
      draw();
    }
    draw();
  }
  window.INSITE_M1ABS = { render };
})();
