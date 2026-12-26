/* insite app: Home, Player (PLAN 5.1), Slate and Matrix (PLAN 5.2), write-back (5.4), Optimiser (Build C; engine site/opt.js), Build (5.11 B1), Record (5.14).
   Reads data/meta.json, data/players.json, data/p/<id>.json, data/slates.json, data/s/<folder>.json, data/record.json.
   Single-file preview: build_site.py --bundle sets window.INSITE = {meta, players, p, slates, s} and no fetch is made. */
(function () {
  "use strict";
  const ROLES = ["PG", "SG", "SF", "PF", "C"];
  const B = window.INSITE || null;
  const app = document.getElementById("app");
  let META = null, PLAYERS = null, SLATES = null;
  const cache = {};

  const store = {
    get(k, d) { try { const v = localStorage.getItem("insite." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("insite." + k, JSON.stringify(v)); } catch (e) { /* storage off: fine */ } }
  };

  /* ---------- Write-back (PLAN 5.4): GitHub contents API on the private repo ryanxib/nba.dfs ----------
     Token = fine-grained, nba.dfs only, Contents read + write (the Rebuild button and Send to chat need nothing more). Pasted once per device on #settings,
     kept in this browser's storage, sent only to api.github.com. Each save = one commit on main. */
  const GH = {
    repo: "ryanxib/nba.dfs", branch: "main",
    token() { return store.get("gh", null); },
    async req(path, opt) {
      const t = this.token(); if (!t) throw new Error("no token on this device");
      const r = await fetch("https://api.github.com/repos/" + this.repo + path, Object.assign({ cache: "no-store" }, opt, {
        headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } }));
      return r;
    },
    async get(file) {    // -> {text, sha}; text null if the file does not exist yet
      const r = await this.req("/contents/" + file.split("/").map(encodeURIComponent).join("/") + "?ref=" + this.branch);
      if (r.status === 404) return { text: null, sha: null };
      if (!r.ok) throw new Error(ghErr(r.status));
      const j = await r.json();
      const bin = atob(j.content.replace(/\n/g, ""));
      return { text: new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))), sha: j.sha };
    },
    async list(dir) {    // -> [{name, type, path}] ; [] if the folder does not exist yet
      const r = await this.req("/contents/" + dir.split("/").map(encodeURIComponent).join("/") + "?ref=" + this.branch);
      if (r.status === 404) return [];
      if (!r.ok) throw new Error(ghErr(r.status));
      return r.json();
    },
    async put(file, text, msg, sha) {    // -> new sha. 409/422 = changed elsewhere since it was read
      return this.putBytes(file, new TextEncoder().encode(text), msg, sha);
    },
    async putBytes(file, u, msg, sha) {  // u = Uint8Array (5.5: pool .xlsx from the phone)
      let bin = ""; for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
      const body = { message: msg, content: btoa(bin), branch: this.branch }; if (sha) body.sha = sha;
      const r = await this.req("/contents/" + file.split("/").map(encodeURIComponent).join("/"), { method: "PUT", body: JSON.stringify(body) });
      if (!r.ok) throw new Error(r.status === 409 || r.status === 422 ? "the file changed on GitHub since this page read it. Reload and redo the change." : ghErr(r.status));
      return (await r.json()).content.sha;
    }
  };
  function ghErr(code) {
    return { 401: "token rejected (expired or mistyped). Paste it again on Settings.", 403: "token has no write access to nba.dfs (Contents: read and write).",
             404: "token cannot see ryanxib/nba.dfs (repository not selected on the token)." }[code] || "GitHub error " + code;
  }
  const nowIso = () => new Date().toISOString().slice(0, 19) + "Z";
  // CSV: small files we write ourselves, with quotes where needed
  const csvCell = v => { const t = v == null ? "" : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const toCSV = (cols, rows) => [cols.join(",")].concat(rows.map(r => cols.map(c => csvCell(r[c])).join(","))).join("\n") + "\n";
  function fromCSV(text) {
    const out = [], rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    const head = rows.shift() || [];
    rows.filter(r => r.length > 1 || r[0] !== "").forEach(r => { const o = {}; head.forEach((h, j) => { o[h] = r[j] ?? ""; }); out.push(o); });
    return out;
  }
  window.INSITE_CSV = { toCSV, fromCSV };    // for tests
  const OV_COLS = ["player", "status", "fp", "reason", "saved_utc"];
  const ovPath = id => "analysis/" + id + "/overrides.csv";
  const shPath = key => key === "s1" ? "data/raw/fanteam/s1_shortlist.csv" : "analysis/" + key + "/shortlist.csv";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const f1 = v => v == null ? "—" : Number(v).toFixed(1);
  const f2 = v => v == null ? "—" : Number(v).toFixed(2);
  const fpm = p => p.proj != null && p.price ? p.proj / p.price : null;
  const spm = p => p.avg != null && p.price ? p.avg / p.price : null;
  const dshort = iso => { if (!iso) return "—"; const d = new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso); return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }); };

  async function getJSON(path) {
    const r = await fetch(path, { cache: "no-cache" });
    if (!r.ok) throw new Error(path + " " + r.status);
    return r.json();
  }
  async function loadBase() {
    if (PLAYERS) return;
    if (B) { META = B.meta; PLAYERS = B.players; return; }
    [META, PLAYERS] = await Promise.all([getJSON("data/meta.json"), getJSON("data/players.json")]);
  }
  async function loadSlates() {
    if (SLATES) return SLATES;
    SLATES = B ? (B.slates || []) : await getJSON("data/slates.json");
    return SLATES;
  }
  async function loadSlate(id) {
    const k = "s:" + id;
    if (cache[k]) return cache[k];
    cache[k] = B ? B.s[id] : await getJSON("data/s/" + encodeURIComponent(id) + ".json");
    return cache[k];
  }
  let TEAMS = null;
  async function loadTeams() { if (!TEAMS) TEAMS = B ? B.teams : await getJSON("data/teams.json"); return TEAMS; }
  async function renderTeams() {     // P6d: site/teams.js (SAME FILE as euroleague-dfs) draws the page
    app.innerHTML = shell("teams", "Teams") + `<main class="wrap" id="tm"><p class="loading">Loading…</p></main>`;
    let D; try { D = await loadTeams(); } catch (e) { document.getElementById("tm").innerHTML = `<p>Could not load team totals (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (!window.INSITE_TEAMS) { document.getElementById("tm").innerHTML = "<p>teams.js did not load.</p>"; return; }
    window.INSITE_TEAMS.render(document.getElementById("tm"), D, store);
    if (D.roles.includes("?")) document.getElementById("tm").insertAdjacentHTML("beforeend", '<p class="note">Role ? = players who are in no FanTeam pool saved in the repo (ESPN box scores have only G / F / C). Never guessed.</p>');
    window.scrollTo(0, 0);
  }
  let M1 = null;
  async function renderMonthly() {   // PLAN 6.4a: site/monthly.js draws the page from data/m1.json
    app.innerHTML = shell("monthly", "Monthly") + `<main class="wrap" id="m1"><p class="loading">Loading…</p></main>`;
    try { if (!M1) M1 = B ? B.m1 : await getJSON("data/m1.json"); } catch (e) { document.getElementById("m1").innerHTML = `<p>Could not load the monthly data (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (!window.INSITE_M1) { document.getElementById("m1").innerHTML = "<p>monthly.js did not load.</p>"; return; }
    // 6.4b (9 Dec): Schedule (matrix, monthly.js) | Planner (plan simulator, m1plan.js)
    const t0 = store.get("m1tab", "matrix");
    const tab = t0 === "plan" && window.INSITE_M1PLAN ? "plan" : t0 === "abs" && window.INSITE_M1ABS ? "abs" : t0 === "short" && window.INSITE_M1SHORT ? "short" : t0 === "riv" && window.INSITE_M1RIV ? "riv" : "matrix";
    const box = document.getElementById("m1");
    box.innerHTML = `<div class="seg m1-tabs" id="m1tab"><button type="button" data-t="matrix" aria-pressed="${tab === "matrix"}">Schedule</button><button type="button" data-t="plan" aria-pressed="${tab === "plan"}">Planner</button><button type="button" data-t="abs" aria-pressed="${tab === "abs"}">Injuries</button><button type="button" data-t="short" aria-pressed="${tab === "short"}">Shortlist</button><button type="button" data-t="riv" aria-pressed="${tab === "riv"}">Contest</button></div><div id="m1body"></div>`;
    box.querySelector("#m1tab").onclick = e => { const b = e.target.closest("button[data-t]"); if (b) { store.set("m1tab", b.dataset.t); renderMonthly(); } };
    if (tab === "plan") window.INSITE_M1PLAN.render(document.getElementById("m1body"), M1, store, GH);
    else if (tab === "abs") window.INSITE_M1ABS.render(document.getElementById("m1body"), M1, store, GH);
    else if (tab === "short") window.INSITE_M1SHORT.render(document.getElementById("m1body"), M1, store, GH);
    else if (tab === "riv") window.INSITE_M1RIV.render(document.getElementById("m1body"), M1, store);   // 16 Dec, PLAN 6.10
    else window.INSITE_M1.render(document.getElementById("m1body"), M1, store);
    window.scrollTo(0, 0);
  }
  let INJ = null;
  async function loadInjuries() {
    if (INJ) return INJ;
    INJ = B ? B.inj : await getJSON("data/injuries.json");
    return INJ;
  }
  async function loadPlayer(id) {
    if (cache[id]) return cache[id];
    cache[id] = B ? B.p[id] : await getJSON("data/p/" + encodeURIComponent(id) + ".json");
    return cache[id];
  }

  function statusChip(p) {
    if (p.status === "Out") return `<span class="chip out">Out${p.ret ? " · " + esc(dshort(p.ret)) : ""}</span>`;
    if (p.status) return `<span class="chip dtd">${esc(p.status)}</span>`;
    return `<span class="chip ok">Available</span>`;
  }

  function shell(view, title) {
    const m = META;
    const fresh = m ? `Box scores to ${dshort(m.box_to)} · S1 prices ${dshort(m.pool_date)} · injuries ${esc(m.injuries_updated ? dshort(m.injuries_updated) + " " + m.injuries_updated.slice(11, 16) + "Z" : "—")} · built ${esc(m.built_utc)}` : "";
    const soon = "";
    const nav = [["home", "Home"], ["slate", "Slate"], ["injuries", "Injuries"], ["matrix", "Matrix"], ["opt", "Optimiser"], ["preview", "Preview"], ["build", "Build"], ["s1", "S1"], ["record", "Record"], ["history", "History"], ["teams", "Teams"], ["monthly", "Monthly"]].map(([v, l]) => `<a href="#${v}" class="${view === v ? "on" : ""}">${l}</a>`).join("");
    const gear = `<a href="#settings" class="${view === "settings" ? "on" : ""}" title="${GH.token() ? "Write-back on" : "Write-back off: add a token"}">Settings${GH.token() ? "" : "<small>no token</small>"}</a>`;
    document.title = title ? title + " · insite" : "insite";
    return `<header class="bar"><div class="wrap">
      <a class="brand" href="#home">insite<span>.</span></a>
      <div class="seg league" role="group" aria-label="League"><a href="./" aria-pressed="true" aria-current="page">NBA</a><a href="el/" aria-pressed="false">EuroLeague</a></div>
      <nav class="nav" aria-label="Main">${nav}${view === "player" ? `<a href="${esc(location.hash)}" class="on">Player</a>` : ""}${soon}${gear}</nav>
      <div class="fresh">${fresh}</div></div></header>`;
  }

  /* ---------- Player type and back-to-back flags (8 Nov, Ryan): shared by Home and Slate. Flags only: no projection uses them.
     Type = Star 35+ / Starter 20-35 / Role player under 20 FP per game: this season's average from 5 games, before that preseason consensus.
     Named 'Type' because 'Role' on both tabs already means the FanTeam position (PG, SG, SF, PF, C). ---------- */
  const TIER = { star: ["Star", "35+"], starter: ["Starter", "20-35"], role: ["Role player", "under 20"] };
  const tierChip = p => p.tier
    ? `<span class="chip tier-${p.tier}" title="${TIER[p.tier][0]}: ${p.ts === "avg" ? "this season's average" : "preseason consensus (fewer than 5 games this season)"} ${f1(p.tfp)} FP per game (${TIER[p.tier][1]})">${TIER[p.tier][0]}</span>` : "";
  const B2B_WHY = "Stars and starters sat about 5-6 pts more games on the second night of a back-to-back (2024-26: 8.8% and 7.5% v 3.7% and 2.8% with a day off). How they play when they do play is unchanged. Re-check status right before lock.";
  const b2bChip = (b, what, label) => b ? `<span class="chip b2b-chip" title="${esc(what)} ${esc(B2B_WHY)}">${esc(label || "B2B" + (b === "A" ? " away" : ""))}</span>` : "";
  const upChip = (boost, why) => boost != null && boost >= META.upside_boost ? `<span class="chip up-chip" title="${esc(why || "")}">upside +${f1(boost)}</span>` : "";
  // A line of chips under the player's name (the roster tables scroll sideways on a phone, so a column at the right would be out of sight).
  // Chip text says it all: a phone has no hover.
  const flagLine = parts => { const h = parts.filter(Boolean).join(" "); return h ? `<div class="fl">${h}</div>` : ""; };
  const homeFlags = p => flagLine([tierChip(p),
    p.nx && p.nx.b ? b2bChip(p.nx.b, `Next game ${dshort(p.nx.d)} ${p.nx.h ? "vs" : "at"} ${p.nx.o} is the second night of a back-to-back${p.nx.h ? "" : ", away"}.`, "B2B " + dshort(p.nx.d)) : "",
    upChip(p.up, p.upw)]);
  const slateTags = r => flagLine([tierChip(r),
    !r.out && r.b2b ? b2bChip(r.b2b, `${r.team} play the second night of a back-to-back${r.b2b === "A" ? ", away" : ", at home"}.`) : "",
    !r.out ? upChip(r.boost, r.why) : ""]);

  /* ---------- Home ---------- */
  const H = Object.assign({ src: "season", metric: "fp", q: "", team: "", role: "", pmin: "", pmax: "", fmin: "", fmax: "", avail: true, sort: "proj", dir: -1 },
                          store.get("home", {}));
  const save = () => store.set("home", { src: H.src, metric: H.metric, avail: H.avail, sort: H.sort, dir: H.dir });

  function topFive() {
    const minGp = META.min_gp_season || 3;
    const val = p => H.src === "season" ? (H.metric === "fp" ? p.avg : spm(p)) : (H.metric === "fp" ? p.proj : fpm(p));
    const ok = PLAYERS.filter(p => p.avail && (H.src !== "season" || p.gp >= minGp) && val(p) != null);
    return ROLES.map(r => {
      const top = ok.filter(p => p.pos === r).sort((a, b) => val(b) - val(a)).slice(0, 5);
      const rows = top.map((p, i) => `<li><a href="#player-${esc(p.id)}"><span class="rk">${i + 1}</span>
        <span class="nm">${esc(p.name)}<small>${esc(p.team)} · ${f1(p.price)}M${H.src === "season" ? " · " + p.gp + " GP" : ""}</small></span>
        <span class="v">${H.metric === "fp" ? f1(val(p)) : f2(val(p))}</span></a></li>`).join("");
      return `<div class="col"><h3>${r}<small>${H.metric === "fp" ? "FP / game" : "FP per M"}</small></h3><ol>${rows || '<li class="empty">No player qualifies yet.</li>'}</ol></div>`;
    }).join("");
  }

  const COLS = [
    ["name", "Player", 0], ["team", "Team", 0], ["pos", "Role", 0], ["price", "Price", 1], ["status", "Status", 0],
    ["afp", "Avg FP", 1], ["pfp", "Peak FP", 1], ["proj", "Preseason FP", 1], ["fpm", "Preseason FP/M", 1], ["avg", "Season avg (GP)", 1], ["props", "Props FP next", 1]
  ];
  function sortVal(p, k) { return k === "fpm" ? fpm(p) : k === "status" ? (p.status === "Out" ? 2 : p.status ? 1 : 0) : p[k]; }
  function filtered() {
    const q = H.q.trim().toLowerCase(), n = v => v === "" ? null : Number(v);
    const [pmin, pmax, fmin, fmax] = [n(H.pmin), n(H.pmax), n(H.fmin), n(H.fmax)];
    const rows = PLAYERS.filter(p => (!q || p.name.toLowerCase().includes(q)) && (!H.team || p.team === H.team) && (!H.role || p.pos === H.role)
      && (!H.avail || p.avail) && (pmin == null || p.price >= pmin) && (pmax == null || p.price <= pmax)
      && (fmin == null || (p.proj != null && p.proj >= fmin)) && (fmax == null || (p.proj != null && p.proj <= fmax)));
    return rows.sort((a, b) => {
      const x = sortVal(a, H.sort), y = sortVal(b, H.sort);
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * H.dir;
    });
  }
  function tableRows() {
    return filtered().map(p => `<tr><td class="pl"><a href="#player-${esc(p.id)}">${esc(p.name)}</a>${homeFlags(p)}</td><td>${esc(p.team)}</td>
      <td><span class="pos">${esc(p.pos)}</span></td><td class="n">${f1(p.price)}</td><td>${statusChip(p)}</td>
      <td class="n">${f1(p.afp)}</td><td class="n" title="${p.pt ? esc(p.pt) + (p.pb != null ? ", peak bonus " + f1(p.pb) : "") : ""}">${f1(p.pfp)}${p.pt === "PEAK" ? '<sup class="pk">▲</sup>' : p.pt === "STEADY" ? '<sup class="pk">▬</sup>' : ""}</td>
      <td class="n">${f1(p.proj)}</td><td class="n">${f2(fpm(p))}</td>
      <td class="n">${p.gp ? f1(p.avg) + ' <span class="dim">(' + p.gp + ")</span>" : '<span class="dim">— (0)</span>'}</td>
      <td class="n">${p.props != null ? f1(p.props) : '<span class="dim">—</span>'}</td></tr>`).join("");
  }
  function renderTable() {
    const list = filtered();
    document.getElementById("tb").innerHTML = tableRows();
    document.getElementById("cnt").textContent = `${PLAYERS.length} in pool · ${META.n_proj} with a projection · showing ${list.length}`;
    document.querySelectorAll("thead th").forEach(th => {
      if (th.dataset.k === H.sort) th.setAttribute("aria-sort", H.dir < 0 ? "descending" : "ascending"); else th.removeAttribute("aria-sort");
    });
  }

  function renderHome() {
    const teams = [...new Set(PLAYERS.map(p => p.team))].sort();
    const seg = (name, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-${name}="${v}" aria-pressed="${H[name] === v}">${l}</button>`).join("")}</div>`;
    app.innerHTML = shell("home") + `<main class="wrap">
      <section>
        <div class="sec-head"><div><h1>Top 5 by role</h1>
          <p class="sub">Season-game pool and S1 prices. Available players only (ESPN injury report: Out is hidden). This season needs ${META.min_gp_season}+ games played.</p></div>
          <div class="toggles">${seg("src", [["season", "This season"], ["proj", "Projected"]])}${seg("metric", [["fp", "Avg FP"], ["fpm", "FP per M"]])}</div></div>
        <div class="top5" id="top5">${topFive()}</div>
      </section>
      <section>
        <div class="sec-head"><h2>Player roster</h2><span class="count" id="cnt"></span></div>
        <form class="filters" id="flt" onsubmit="return false">
          <label class="grow">Search<input type="search" id="f-q" placeholder="Player name" value="${esc(H.q)}"></label>
          <label>Team<select id="f-team"><option value="">All</option>${teams.map(t => `<option${t === H.team ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
          <label>Role<select id="f-role"><option value="">All</option>${ROLES.map(r => `<option${r === H.role ? " selected" : ""}>${r}</option>`).join("")}</select></label>
          <label>Price (M)<span class="pair"><input type="number" id="f-pmin" step="0.5" min="0" value="${esc(H.pmin)}" aria-label="Price from"> to <input type="number" id="f-pmax" step="0.5" min="0" value="${esc(H.pmax)}" aria-label="Price to"></span></label>
          <label>Proj FP<span class="pair"><input type="number" id="f-fmin" step="1" min="0" value="${esc(H.fmin)}" aria-label="Projected FP from"> to <input type="number" id="f-fmax" step="1" min="0" value="${esc(H.fmax)}" aria-label="Projected FP to"></span></label>
          <label class="chk"><input type="checkbox" id="f-avail"${H.avail ? " checked" : ""}> Available only</label>
          <button type="button" id="f-reset">Clear filters</button>
        </form>
        <div class="tbl-wrap"><table><thead><tr>${COLS.map(([k, l, n]) => `<th data-k="${k}"${n ? ' class="n"' : ""}><button type="button">${l}</button></th>`).join("")}</tr></thead><tbody id="tb"></tbody></table></div>
        <p class="note">Chips under each name: <strong>Type</strong> = Star (35+), Starter (20-35) or Role player (under 20) by this season's FP per game once he has 5+ games; before that preseason consensus; no line and under 5 games = no type.
        <strong>B2B</strong> = his team's next game is the second night of a back-to-back (date shown). Stars and starters sat about 5-6 pts more often on those nights in 2024-26; how they play when they do play is unchanged. <strong>Upside</strong> = injury upside (the Injuries tab list). All flags only: no projection uses them.</p>
        <p class="note">Proj FP = preseason consensus FP per game (FantasyPros, 16 Oct). Our own model replaces it only once it beats consensus. Proj FP/M = Proj FP per million of S1 price.
        <strong>Avg FP</strong> = our in-season projection per game he plays (minutes x rates; the daily base). <strong>Peak FP</strong> = his expected best game in a 3-game week, with his own peak shape (▲ peak type, ▬ steady type; hover for the bonus): the S1 number, also a ceiling marker for daily GPP lineups. Preseason FP = the 16 Oct consensus.
        Season avg = FP per game played this season. Props FP shows only where a bookmaker line exists for a game that has not started (points, rebounds, assists, 3s; the rest from consensus). ${META.props_games ? META.props_games + " game(s) with props now." : "No upcoming games with props right now."}</p>
      </section></main>`;

    app.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => {
      const [k, v] = Object.entries(b.dataset)[0]; H[k] = v; save();
      app.querySelectorAll(`.seg button[data-${k}]`).forEach(x => x.setAttribute("aria-pressed", x.dataset[k] === v));
      document.getElementById("top5").innerHTML = topFive();
    }));
    const bind = (id, key, ev) => document.getElementById(id).addEventListener(ev || "input", e => { H[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value; if (key === "avail") save(); renderTable(); });
    bind("f-q", "q"); bind("f-team", "team", "change"); bind("f-role", "role", "change");
    ["pmin", "pmax", "fmin", "fmax"].forEach(k => bind("f-" + k, k)); bind("f-avail", "avail", "change");
    document.getElementById("f-reset").addEventListener("click", () => { Object.assign(H, { q: "", team: "", role: "", pmin: "", pmax: "", fmin: "", fmax: "", avail: true }); save(); renderHome(); });
    app.querySelectorAll("thead th button").forEach(b => b.addEventListener("click", () => {
      const k = b.parentElement.dataset.k;
      if (H.sort === k) H.dir = -H.dir; else { H.sort = k; H.dir = ["name", "team", "pos", "status"].includes(k) ? 1 : -1; }
      save(); renderTable();
    }));
    renderTable();
  }

  /* ---------- Player ---------- */
  function scatter(season, yMax, proj) {
    const W = 340, Ht = 190, x0 = 30, x1 = W - 8, top = 8, h = Ht - 30, maxN = 82;
    const Y = v => top + h - (v / yMax) * h, X = i => x0 + (i / (maxN - 1)) * (x1 - x0);
    const step = yMax > 100 ? 50 : 25, ticks = [];
    for (let v = 0; v <= yMax; v += step) ticks.push(v);
    const cur = season.s === "2026-27";
    const grid = ticks.map(v => `<line class="grid" x1="${x0}" x2="${x1}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axis" x="${x0 - 5}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${v}</text>`).join("");
    const xt = [1, 20, 40, 60, 82].map(n => `<text class="axis" x="${X(n - 1).toFixed(1)}" y="${Ht - 8}" text-anchor="middle">${n}</text>`).join("");
    const dots = season.g.map((v, i) => `<circle class="dot${cur ? " cur" : ""}" cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="${cur ? 3.6 : 2.6}"><title>Game ${i + 1}: ${v} FP</title></circle>`).join("");
    const avg = `<line class="avg" x1="${x0}" x2="${x1}" y1="${Y(season.fp).toFixed(1)}" y2="${Y(season.fp).toFixed(1)}"/>`;
    const pl = cur && proj ? `<line class="proj" x1="${x0}" x2="${x1}" y1="${Y(proj).toFixed(1)}" y2="${Y(proj).toFixed(1)}"/>` : "";
    return `<figure class="chart" style="margin:0"><h3>${season.s}<small>avg ${f1(season.fp)} · ${season.gp} games</small></h3>
      <svg viewBox="0 0 ${W} ${Ht}" role="img" aria-label="${season.s}: ${season.gp} games, average ${f1(season.fp)} FP">${grid}${xt}${avg}${pl}${dots}</svg></figure>`;
  }

  async function renderPlayer(id) {
    const p = PLAYERS.find(x => x.id === id);
    if (!p) { app.innerHTML = shell("player", "Not found") + `<main class="wrap"><p>No player with id "${esc(id)}" in the S1 pool. <a href="#home">Back to the roster</a></p></main>`; return; }
    app.innerHTML = shell("player", p.name) + `<main class="wrap"><p class="loading">Loading ${esc(p.name)}…</p></main>`;
    let d;
    try { d = await loadPlayer(id); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load this player's games (${esc(e.message)}). Reload the page to try again.</p>`; return; }
    if (location.hash !== "#player-" + id) return;

    const inj = d.inj ? `<div class="injury${d.inj.status === "Out" ? " out" : ""}"><strong>${esc(d.inj.status)}</strong>${d.inj.injury ? " · " + esc(d.inj.injury) : ""}${d.inj.ret ? " · ESPN return date " + esc(dshort(d.inj.ret)) : ""}${d.inj.comment ? "<br>" + esc(d.inj.comment) : ""}${d.inj.updated ? ` <span class="dim">(ESPN, ${esc(dshort(d.inj.updated))})</span>` : ""}</div>` : "";
    const tiles = [
      ["S1 price", f1(p.price) + "M", ""],
      ["Avg FP (ours, in-season)", f1(p.afp), p.afp != null ? "minutes x rates, the daily base" : "no projection"],
      ["Peak FP (best of 3 games)", f1(p.pfp), p.pt ? p.pt + (p.pb != null ? " · peak bonus " + (p.pb >= 0 ? "+" : "") + p.pb.toFixed(1) : "") : "—"],
      ["Projected FP/G (preseason)", f1(p.proj), p.proj != null ? "16 Oct consensus" : "no projection"],
      ["Season avg FP/G", p.gp ? f1(p.avg) : "—", p.gp ? `${p.gp} games · ${f1(p.mins)} min` : "no games yet"],
      ["GW1-10 outlook", p.outlook != null ? Math.round(p.outlook) : "—", "expected FP, best game per GW"],
      ["Props FP next game", f1(p.props), p.props != null ? "bookmaker lines" : "no line pulled"]
    ].map(([k, v, s]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join("");

    const row = (label, r, cls) => `<tr class="${cls || ""}"><td>${label}</td><td class="n">${r.gp}</td><td class="n">${f1(r.tot)}</td><td class="n">${f1(r.fp)}</td><td class="n">${f1(r.min)}</td><td class="n">${f1(r.pts)}</td><td class="n">${f1(r.reb)}</td><td class="n">${f1(r.ast)}</td><td class="n">${f1(r.tpm)}</td><td class="n">${f1(r.stl)}</td><td class="n">${f1(r.blk)}</td><td class="n">${f2(r.dd)}</td><td class="n">${f2(r.td)}</td></tr>`;
    const seasonRows = d.seasons.map(s => row(s.s, s, s.s === "2026-27" ? "cur" : "")).join("") + (d.proj ? row("2026-27 projection", d.proj, "proj") : "");

    const allG = d.seasons.flatMap(s => s.g);
    const yMax = Math.max(75, Math.ceil(Math.max(...allG, p.proj || 0) / 25) * 25);
    const charts = d.seasons.length ? d.seasons.map(s => scatter(s, yMax, p.proj)).join("") : '<p class="empty">No NBA games in 2024-25 to 2026-27.</p>';

    const log = d.log.slice().reverse().map(e => {
      const diff = e.fp != null && e.ours != null ? e.fp - e.ours : null;
      return `<tr><td>${esc(dshort(e.d))}</td><td>${esc(e.opp)}</td><td class="n">${e.min == null ? "—" : e.min}</td>
        <td class="n">${e.fp == null ? `<span class="dim">${esc(e.dnp === "COACH'S DECISION" ? "DNP coach" : e.dnp || "DNP")}</span>` : f2(e.fp)}</td>
        <td class="n">${e.ours == null ? '<span class="dim">—</span>' : f1(e.ours)}</td>
        <td class="n">${diff == null ? "" : `<span class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : ""}${f1(diff)}</span>`}</td></tr>`;
    }).join("");

    app.querySelector("main").innerHTML = `
      <a class="back" href="#home">← Back to roster</a>
      <section class="p-head"><h1>${esc(p.name)}</h1>
        <div class="meta"><span class="pos">${esc(p.pos)}</span><span>${esc(p.team)}</span>${statusChip(p)}${p.swing && p.swing !== "normal" ? `<span class="chip dtd">${esc(p.swing)} swing</span>` : ""}</div>${inj}</section>
      <section class="tiles">${tiles}</section>
      <section><div class="sec-head"><div><h2>Season stats</h2><p class="sub">Per game played. DD/G and TD/G = share of games with a double-double or triple-double (DD includes TD games). FanTeam does not pay the DD bonus on top of a TD. Projection row = consensus.</p></div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Season</th><th class="n">Games</th><th class="n">Total FP</th><th class="n">FP/G</th><th class="n">Min</th><th class="n">Pts</th><th class="n">Reb</th><th class="n">Ast</th><th class="n">3s</th><th class="n">Stl</th><th class="n">Blk</th><th class="n">DD/G</th><th class="n">TD/G</th></tr></thead><tbody>${seasonRows || '<tr><td colspan="13" class="dim">No games.</td></tr>'}</tbody></table></div></section>
      <section><div class="sec-head"><div><h2>Every game, by season</h2><p class="sub">Across = game number (games played). Up = FanTeam points. Dashed line = season average${p.proj != null ? "; dotted line on 2026-27 = projection" : ""}. Same scale on all charts.</p></div></div>
        <div class="charts">${charts}</div></section>
      <section><div class="sec-head"><div><h2>2026-27 game log</h2><p class="sub">Ours = our frozen daily projection for that night (only nights with a daily slate from 25 Oct, when slates started saving their date). Gap = FP minus ours.</p></div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Date (US)</th><th>Opp</th><th class="n">Min</th><th class="n">FP</th><th class="n">Ours</th><th class="n">Gap</th></tr></thead><tbody>${log || '<tr><td colspan="6" class="dim">No games yet this season.</td></tr>'}</tbody></table></div></section>`;
    window.scrollTo(0, 0);
  }

  /* ---------- shared for Slate + Matrix ---------- */
  const seg = (state, name, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-${name}="${esc(v)}" aria-pressed="${String(state[name]) === String(v)}">${l}</button>`).join("")}</div>`;
  const isLive = s => !!(s.live && s.live.state === "live" && s.live.lock && Date.now() < Date.parse(s.live.lock));
  const slateLabel = s => `${s.label} · ${dshort(s.us_date)} · ${s.n_games ? s.n_games + " game" + (s.n_games === 1 ? "" : "s") : s.n_usable + " usable"}${s.fmt === "captain" ? (Number(s.cap_mult) === 1 && Number(s.vc_mult) === 1 ? " · pick 6" : " · C/VC") : ""}${isLive(s) ? " · LIVE" : ""}`;
  const mt = iso => iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Malta" }) : "—";
  const byLabel = lab => SLATES.find(s => s.label.toLowerCase() === String(lab).toLowerCase());
  const plink = r => r.id ? `<a href="#player-${esc(r.id)}">${esc(r.name)}</a>` : esc(r.name);
  const sgn = v => v == null ? "" : `<span class="${v >= 0 ? "up" : "down"}">${v >= 0 ? "+" : ""}${f1(v)}</span>`;

  /* ---------- Used FP (Build B) ----------
     Used = what the build uses: Ryan's override, else Ours (model). Same rules as model/daily_proj.py +
     model/overrides.py: status out -> excluded; in -> plays (p_play 1, eligible); fp = his FP IF HE PLAYS, the safety
     net still applies: used = p_play x fp + (1 - p_play) x sub's FP. If the override on screen is the one the last run
     applied, Used = that run's number (exact). Otherwise the page works it out at once = estimate (est): exact after
     the re-run (another player's sub can shift when someone is made out or in). Returns {v, est, out}. */
  const ovKey = o => !o ? "" : [(o.status ?? o.st ?? "").toLowerCase(), o.fp === "" || o.fp == null ? "" : Number(o.fp).toFixed(2)].join("|");
  function usedFP(r, o) {
    const ran = r.ov ? { status: r.ov.st, fp: r.ov.fp } : null;
    if (ovKey(o) === ovKey(ran)) return { v: r.out ? null : r.q, est: false, out: !!r.out };
    const st = o ? String(o.status ?? o.st ?? "").toLowerCase() : "";
    const fpo = o && o.fp !== "" && o.fp != null ? Number(o.fp) : null;
    if (st === "out") return { v: null, est: true, out: true };
    // undoing a status the last run applied: the model's own p_play is not saved -> best guess, re-run gives the truth
    let pp = r.pp == null ? 1 : r.pp, el = r.el !== false;
    if (ran && ran.status === "out" && st !== "in") pp = 1;
    if (st === "in") { pp = 1; el = true; }
    const fp = fpo != null ? fpo : (r.pm ?? r.pick);
    if (!el || pp === 0 || fp == null) return { v: null, est: true, out: true };
    const v = pp >= 1 ? fp : pp * fp + (1 - pp) * (r.sp ?? 0);
    return { v, est: true, out: false };
  }
  window.INSITE_USED = usedFP;    // for tests

  /* Lock / Exclude (P6d, 5 Nov; same as EuroLeague 6a): one list per slate on this device, shared by Slate, Optimiser
     (Simulator removed 15 Nov). Stored with the Optimiser settings (key opt.<slate folder>). Lock = in every lineup; Excl = in none.
     They change which lineups you get only; whether a player plays and his FP are overrides (✎). */
  const pickKey = info => "opt." + info.id;
  const getPicks = info => { const c = store.get(pickKey(info), {}); return { locks: c.locks || [], bans: c.bans || [] }; };
  function togglePick(info, n, what) {   // what: lock | ban. A player is never locked and excluded at once.
    const c = store.get(pickKey(info), {}); c.locks = c.locks || []; c.bans = c.bans || [];
    const on = what === "lock" ? c.locks : c.bans, off = what === "lock" ? c.bans : c.locks;
    const i = on.indexOf(n); if (i >= 0) on.splice(i, 1); else { on.push(n); const j = off.indexOf(n); if (j >= 0) off.splice(j, 1); }
    store.set(pickKey(info), c);
  }
  window.INSITE_PICKS = { getPicks, togglePick };    // for tests
  // a daily slate's shortlist: this device key short.<label> (same as Matrix daily + Optimiser), repo analysis/<folder>/shortlist.csv
  const slShortKey = info => "short." + info.label;
  async function slShortSave(info) {    // throws with a plain message
    if (!GH.token()) throw new Error("no write-back token on this device (Settings)");
    const sh = SH[info.id]; if (!sh || sh.names === null) throw new Error("could not read the saved shortlist from the repo; reload and try again");
    const names = [...new Set(store.get(slShortKey(info), []))].sort(), t = nowIso();
    sh.sha = await GH.put(shPath(info.id), toCSV(["player", "saved_utc"], names.map(n => ({ player: n, saved_utc: t }))), `insite: ${info.label} shortlist (${names.length})`, sh.sha);
    sh.names = new Set(names);
  }

  /* ---------- Slate ---------- */
  const S = Object.assign({ q: "", team: "", role: "", type: "", b2b: false, props: "", all: false, sort: "used", dir: -1, metric: "fp", pmin: "", pmax: "" }, store.get("slate", {}), { open: null });
  const OVR = {};   // per slate id: {rows: {name: row}, sha, err, pend: Map(name -> row | null)}
  window.addEventListener("beforeunload", e => { if (Object.values(OVR).some(o => o.pend && o.pend.size)) { e.preventDefault(); e.returnValue = ""; } });
  const ovText = o => !o ? "" : [o.st === "out" || o.status === "out" ? "out" : o.st === "in" || o.status === "in" ? "in" : "", (o.fp ?? "") !== "" && o.fp != null ? f1(o.fp) : ""].filter(Boolean).join(" · ");
  const saveS = () => store.set("slate", { all: S.all, sort: S.sort, dir: S.dir, metric: S.metric });
  // Build C: one override source for Slate, Matrix and Optimiser (unsaved edits made on the Slate page count too)
  async function ovrLoad(info) {
    const O = OVR[info.id] || (OVR[info.id] = { rows: null, sha: null, err: null, pend: new Map() });
    if (GH.token() && O.rows === null) {
      try { const f = await GH.get(ovPath(info.id)); O.sha = f.sha; O.rows = {}; if (f.text) fromCSV(f.text).forEach(r => { O.rows[r.player] = r; }); O.err = null; }
      catch (e) { O.err = e.message; O.rows = null; }
    }
    return O;
  }
  // override shown per row: unsaved edit > repo file (live, with token) > what the frozen run applied
  const ovIn = (O, r) => O.pend.has(r.name) ? O.pend.get(r.name) : O.rows ? (O.rows[r.name] || null) : (r.ov ? { status: r.ov.st, fp: r.ov.fp, reason: r.ov.why } : null);

  function slateFlags(r) {
    const f = [];
    if (r.out) f.push(`<span class="chip out">${r.pp === 0 ? "Out" : r.el === false ? "Not eligible" : "Excluded"}</span>`);
    else if (r.pp != null && r.pp < 1) f.push(`<span class="chip dtd" title="Valued with the safety net: ${esc(r.sub || "")}">${esc(r.tag || r.espn || "listed")} · plays ${Math.round(r.pp * 100)}%</span>`);
    if (r.src === "hist") f.push('<span class="chip mute" title="No consensus line: base = his history">hist</span>');
    return f.join(" ");
  }

  async function renderSlate(lab) {
    await loadSlates();
    if (!SLATES.length) { app.innerHTML = shell("slate", "Slate") + `<main class="wrap"><p>No frozen daily slates yet.</p></main>`; return; }
    const info = lab ? byLabel(lab) : (SLATES.find(isLive) || SLATES[0]);   // Build B: the current slate first
    if (!info) { app.innerHTML = shell("slate", "Slate") + `<main class="wrap"><p>No slate "${esc(lab)}". <a href="#slate">Newest slate</a></p></main>`; return; }
    app.innerHTML = shell("slate", info.label) + `<main class="wrap"><p class="loading">Loading ${esc(info.label)}…</p></main>`;
    let d;
    try { d = await loadSlate(info.id); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load this slate (${esc(e.message)}). Reload the page to try again.</p>`; return; }
    const res = info.results;
    const L = info.live, lockAt = (L && L.lock) || info.lock_utc, live = isLive(info);
    const locked = !!(lockAt && Date.now() >= Date.parse(lockAt));
    const canEdit = !res && !locked;   // P6d: ✎ on every slate before lock, token or not; Save asks for the token
    const O = await ovrLoad(info);
    await shortLoad(info.id, slShortKey(info));
    const ovOf = r => ovIn(O, r);
    const picker = `<label class="pick">Slate<select id="s-pick">${SLATES.map(s => `<option value="${esc(s.label)}"${s.id === info.id ? " selected" : ""}>${esc(slateLabel(s))}</option>`).join("")}</select></label>`;
    const facts = [
      ["Contest", info.contest || "—"], ["US date", dshort(info.us_date)], ["Budget", info.budget != null ? info.budget + "M" : "—"],
      ["Field", info.field ?? "—"], ["Buy-in", info.buy_in != null ? "€" + Number(info.buy_in).toFixed(2) : "—"], ["Paid", info.paid ?? "—"],
      ["Usable", `${info.n_usable} of ${info.n_pool}`], ["Props lines", info.n_props]
    ].concat(info.fmt === "captain" ? [["Format", "C ×1.5 · VC ×1.2"]] : [])
     .concat(lockAt ? [["First tip", mt(lockAt) + " Malta"]] : []).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");

    const a = d.acc;
    const acc = a ? `<section><div class="sec-head"><div><h2>How the projection did</h2>
        <p class="sub">Average miss in FanTeam points (MAE) for players we kept who played. Lower is better. Same players in each column. Ours = frozen mean if he plays; Base = consensus (or history where no consensus line).</p></div></div>
        <div class="tiles">
          <div class="tile"><div class="k">Ours</div><div class="v">${f2(a.ours)}</div><div class="s">${a.n} players</div></div>
          <div class="tile"><div class="k">Base</div><div class="v">${f2(a.base)}</div><div class="s">${a.ours != null && a.base != null ? (a.ours < a.base ? "Ours better by " + f2(a.base - a.ours) : a.ours > a.base ? "Base better by " + f2(a.ours - a.base) : "tie") : ""}</div></div>
          <div class="tile"><div class="k">Props (subset)</div><div class="v">${a.n_props ? f2(a.props) : "—"}</div><div class="s">${a.n_props ? `${a.n_props} players · ours ${f2(a.ours_p)} · base ${f2(a.base_p)}` : "no props this slate"}</div></div>
          <div class="tile"><div class="k">Kept but DNP</div><div class="v">${a.dnp}</div><div class="s">not in the averages</div></div>
        </div><p class="note">One slate is noise. The verdict comes from many slates together (mid-December check).</p></section>` : "";

    const ups = d.rows.filter(r => !r.out && (r.boost || 0) >= META.upside_boost).sort((x, y) => y.boost - x.boost);
    const upside = `<section><div class="sec-head"><div><h2>Injury upside</h2>
        <p class="sub">Teammates of players who were out. Boost = his average FP change in past games without that teammate (2024-27 box scores). A flag, not added to Ours: boost ${META.upside_boost}+ beat Ours by 10+ FP in 26% of cases v 12% normally.</p></div></div>
        ${ups.length ? `<div class="tbl-wrap"><table><thead><tr><th>Player</th><th>Team</th><th>Role</th><th class="n">Price</th><th class="n">Ours</th><th class="n">Boost</th><th class="n">Upside FP</th>${res ? '<th class="n">Actual</th>' : ""}<th>Because out</th></tr></thead><tbody>
        ${ups.map(r => `<tr><td class="pl">${plink(r)}</td><td>${esc(r.team)}</td><td><span class="pos">${esc(r.pos)}</span></td><td class="n">${f1(r.price)}</td><td class="n">${f1(r.q)}</td><td class="n up">+${f1(r.boost)}</td><td class="n">${f1(r.q + r.boost)}</td>${res ? `<td class="n">${r.act != null ? f1(r.act) : '<span class="dim">' + esc(r.dnp ? "DNP" : "—") + "</span>"}</td>` : ""}<td class="why">${esc((r.why || "").split(";").join(" · "))}</td></tr>`).join("")}
        </tbody></table></div>` : `<p class="empty">${info.us_date < "2026-10-29" ? "The upside flag started on D13 (29 Oct). Earlier slates have none." : "No player with a boost of " + META.upside_boost + "+ on this slate."}</p>`}</section>`;

    const liveNote = !L ? "" : L.state === "missed" ? `<p class="note warn-t">Live slate missed: no run before first tip, so no frozen projection.</p>`
      : `<p class="note ${live ? "live-t" : ""}">${live ? `<strong>LIVE.</strong> Re-run after every injuries or props run and every override save. Last update ${mt(L.updated)} Malta (run ${L.runs}). Freezes at first tip, ${mt(lockAt)} Malta.`
        : `<strong>Frozen at first tip</strong> (${mt(lockAt)} Malta). Last update before lock: ${mt(L.frozen || L.updated)} Malta.`} Props lines for this date: ${L.n_props ?? "—"}.</p>`
      + (L.error ? `<p class="note warn-t">Last refresh failed, previous projection kept: ${esc(L.error)}</p>` : "")
      + (L.own_failed ? `<p class="note warn-t">Own projection failed on the last run: Ours fell back to the old method (base2).</p>` : "")
      + (L.warn || []).map(w => `<p class="note warn-t">${esc(w)}</p>`).join("");
    const capSec = info.fmt === "captain" ? `<section><div class="sec-head"><div><h2>Best lineups by mean (captain format)</h2>
        <p class="sub">Exact best 6-player lineups by Ours: Captain scores and costs ×1.5, Vice ×1.2. Mean only: no spread, no field, so not a cash or top-1% pick. Max 5 per team.</p></div></div>
        ${d.cap && d.cap.length ? `<div class="tbl-wrap"><table><thead><tr><th class="n">#</th><th>Captain</th><th>Vice</th><th>Other four</th><th class="n">Cost</th><th class="n">Mean FP</th></tr></thead><tbody>
        ${d.cap.map(c => `<tr><td class="n">${c.rank}</td><td class="pl">${esc(c.C)}</td><td>${esc(c.VC)}</td><td class="why">${esc(c.rest.join(" · "))}</td><td class="n">${f1(c.cost)}</td><td class="n">${f1(c.fp)}</td></tr>`).join("")}
        </tbody></table></div>` : `<p class="empty">No captain lineups saved for this slate.</p>`}</section>` : "";
    const ent = d.entries.length ? `<section><div class="sec-head"><div><h2>Suggested entries</h2>
        <p class="sub">What the pipeline suggested before lock. Not always what was entered: the Record tab holds what was played.</p></div></div>
        <div class="entries">${d.entries.map(e => `<div class="entry"><h3>${esc(e.e)}<small>${f1(e.price)}M · proj ${f1(e.q)}${e.act != null ? " · actual " + f2(e.act) : ""}</small></h3>
          <ul>${e.players.map(n => { const r = d.rows.find(x => x.name === n) || { name: n }; return `<li><span class="nm">${plink(r)}</span><span class="dim">${esc(r.pos || "")}</span><span class="n">${f1(r.q)}</span>${res ? `<span class="n">${r.act != null ? f1(r.act) : '<span class="dim">' + esc(r.dnp ? "DNP" : "—") + "</span>"}</span>` : ""}</li>`; }).join("")}</ul></div>`).join("")}</div></section>` : "";

    const teams = [...new Set(d.rows.map(r => r.team))].sort();
    const cols = [["name", "Player", 0], ["you", "You", 0], ["pick", "Pick", 0], ["team", "Team", 0], ["pos", "Role", 0], ["price", "Price", 1], ["sa", "Season (GP)", 1], ["l5", "Last 5", 1], ["base", "Base", 1], ["form", "Form (G)", 1], ["props", "Props FP", 1], ["q", "Ours", 1], ["used", "Used", 1], ["fpm", "Used/M", 1], ["flags", "Flags", 0]]
      .concat(res ? [["act", "Actual", 1], ["gap", "Gap", 1]] : []);
    app.querySelector("main").innerHTML = `
      <section><div class="sec-head"><div><h1>${esc(info.label)} slate</h1>
        <p class="sub">${live ? "Live projection, not frozen yet." : "Frozen before first tip."} ${res ? "Box scores are in: Actual and Gap shown. Overrides are closed for finished slates." : locked ? "Past first tip: overrides closed." : (live ? "Tap ✎ on a player to override. A saved override re-runs the projection (about 2-3 minutes, then reload)." : "Tap ✎ on a player to override. Saved overrides apply when the projection is re-run.") + (GH.token() ? "" : ' Saving needs the write-back token on this device: <a href="#settings">Settings</a>.')}</p></div>${picker}</div>
        ${liveNote}
        <dl class="facts">${facts}</dl>
        ${/assum|not seen/i.test(info.note) ? '<p class="note warn-t">Some contest settings were assumed before lock (budget, field, buy-in or paid places). The note below says which. The ledger holds the real figures.</p>' : ""}
        ${info.news_out.length || info.news_in.length ? `<p class="note">News applied by hand: ${info.news_out.length ? "out " + esc(info.news_out.join(", ")) : ""}${info.news_out.length && info.news_in.length ? "; " : ""}${info.news_in.length ? "in " + esc(info.news_in.join(", ")) : ""}.</p>` : ""}
        ${(info.b2b_teams || []).length ? `<p class="note">Second night of a back-to-back: ${info.b2b_teams.map(x => `<strong>${esc(x.t)}</strong> (${x.s === "A" ? "away" : "home"})`).join(", ")}. Their players carry a B2B chip under the name. Stars and starters sit more often on these nights, so re-check their status right before lock.</p>` : ""}
        <details class="raw"><summary>Pre-slate note (as frozen)</summary><p>${esc(info.note)}</p></details></section>
      <section><div class="sec-head"><div><h2>Player roster</h2><p class="sub">Base = consensus, or history where there is no consensus line. Form = our recent average (games). Ours = model projection, including the safety net for doubtful players. Used = your override, else Ours: this is what the projection and the Build tab use. Used/M = Used per million. Season (GP) = FanTeam points per game played this season (games in brackets); Last 5 = average of his last 5 games; both from today's box scores${res ? ", so they include games after this slate" : ""}. Pick: ☆ shortlist (the Optimiser reads it). Lock / exclude live on the Optimiser.${res ? " Gap = actual minus Ours." : ""}</p></div><span class="count" id="s-cnt"></span></div>
        <form class="filters" onsubmit="return false">
          <label class="grow">Search<input type="search" id="s-q" placeholder="Player name" value="${esc(S.q)}"></label>
          <label>Team<select id="s-team"><option value="">All</option>${teams.map(x => `<option${x === S.team ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <label>Role<select id="s-role"><option value="">All</option>${ROLES.map(x => `<option${x === S.role ? " selected" : ""}>${x}</option>`).join("")}</select></label>
          <label>Type<select id="s-type"><option value="">All</option>${[["star", "Star"], ["starter", "Starter"], ["role", "Role player"], ["upside", "Upside (injury)"]].map(([v, l]) => `<option value="${v}"${v === S.type ? " selected" : ""}>${l}</option>`).join("")}</select></label>
          <label>Props line<select id="s-props"><option value="">All</option>${[["no", "No props"], ["yes", "Has props"]].map(([v, l]) => `<option value="${v}"${v === S.props ? " selected" : ""}>${l}</option>`).join("")}</select></label>
          <label class="chk"><input type="checkbox" id="s-b2b"${S.b2b ? " checked" : ""}> B2B only</label>
          <label>Price (M)<span class="pair"><input type="number" id="s-pmin" step="0.5" min="0" value="${esc(S.pmin)}" aria-label="Price from"> to <input type="number" id="s-pmax" step="0.5" min="0" value="${esc(S.pmax)}" aria-label="Price to"></span></label>
          <label class="chk"><input type="checkbox" id="s-all"${S.all ? " checked" : ""}> Show excluded (out, not eligible)</label>
        </form>
        ${O.err ? `<p class="note warn-t">Could not read saved overrides from the repo: ${esc(O.err)}</p>` : ""}
        <div id="s-bar" class="savebar" hidden></div><div id="s-shbar" class="savebar" hidden></div>
        <div class="tbl-wrap"><table><thead><tr>${cols.map(([k, l, n]) => `<th data-k="${k}"${n ? ' class="n"' : ""}>${k === "flags" || k === "you" || k === "pick" ? l : `<button type="button">${l}</button>`}</th>`).join("")}</tr></thead><tbody id="s-tb"></tbody></table></div>
        <p class="note">Chips under each name: <strong>Type</strong> = Star (35+), Starter (20-35) or Role player (under 20) by this season's FP per game once he has 5+ games; before that preseason consensus; no line and under 5 games = no type. The Type filter also has <strong>Upside (injury)</strong>: players with the on/off upside flag. <strong>B2B</strong> = his team plays the second night of a back-to-back (away or at home). In 2024-26 stars and starters sat about 5-6 pts more often on those nights; how they play when they do play is unchanged. Flags only: Ours and Used do not use them.</p></section>
      ${upside}${capSec}${ent}${acc}`;

    const U = r => usedFP(r, ovOf(r));
    const val = (r, k) => k === "used" ? U(r).v : k === "fpm" ? (U(r).v != null && r.price ? U(r).v / r.price : null) : k === "gap" ? (r.act != null && r.q != null && !r.out ? r.act - r.q : null) : r[k];
    const usedCell = r => { const u = U(r); return u.out ? `<span class="dim">${u.est ? "out*" : "—"}</span>` : `<span class="${u.est ? "est" : ""}" title="${u.est ? "Worked out on this page from your override. Exact after the re-run." : ""}">${f1(u.v)}${u.est ? "*" : ""}</span>`; };
    function editor(r) {
      const o = ovOf(r) || {};
      const st = o.status ?? o.st ?? "", fp = o.fp ?? "";
      return `<tr class="ed"><td colspan="${cols.length}"><div class="editor" data-n="${esc(r.name)}">
        <p class="sub"><strong>${esc(r.name)}</strong> · model if he plays ${f1(r.pm ?? r.pick)} · plays ${r.pp != null ? Math.round(r.pp * 100) + "%" : "—"}${r.out ? " · now excluded" : ""}</p>
        <label>Plays?<select data-f="status"><option value=""${st === "" ? " selected" : ""}>Model decides</option><option value="out"${st === "out" ? " selected" : ""}>Out</option><option value="in"${st === "in" ? " selected" : ""}>In (plays)</option></select></label>
        <label>FP if he plays<input type="number" inputmode="decimal" step="0.5" min="0" max="150" data-f="fp" value="${esc(fp)}" placeholder="${f1(r.pm ?? r.pick)}"></label>
        <label class="grow">Reason<input type="text" maxlength="200" data-f="reason" value="${esc(o.reason || o.why || "")}" placeholder="e.g. starts for Brown (ESPN 20:10Z)"></label>
        <div class="btns"><button type="button" class="primary" data-a="apply">Apply</button>${ovOf(r) ? '<button type="button" data-a="clear">Remove override</button>' : ""}<button type="button" data-a="cancel">Cancel</button></div>
        <p class="note ed-msg" role="status"></p></div></td></tr>`;
    }
    function bindEditor() {
      app.querySelectorAll(".ed-b").forEach(b => b.addEventListener("click", () => { S.open = S.open === b.dataset.n ? null : b.dataset.n; rows(); }));
      const ed = app.querySelector(".editor"); if (!ed) return;
      const n = ed.dataset.n, get = f => ed.querySelector(`[data-f="${f}"]`).value.trim(), say = t => { ed.querySelector(".ed-msg").textContent = t; };
      ed.querySelectorAll("button[data-a]").forEach(b => b.addEventListener("click", () => {
        const a = b.dataset.a;
        if (a === "cancel") { S.open = null; rows(); return; }
        if (a === "clear") { if (O.rows && O.rows[n]) O.pend.set(n, null); else O.pend.delete(n); S.open = null; rows(); return; }
        const status = get("status"), fpS = get("fp"), reason = get("reason");
        const fp = fpS === "" ? "" : Number(fpS);
        if (status === "" && fp === "") { say("Set Out/In or a number, or press Remove."); return; }
        if (fp !== "" && (!isFinite(fp) || fp < 0 || fp > 150)) { say("FP must be a number from 0 to 150."); return; }
        if (status === "out" && fp !== "") { say("Out means he scores nothing here; leave FP blank."); return; }
        if (!reason) { say("Add a reason: every override is scored after the round."); return; }
        O.pend.set(n, { player: n, status, fp: fp === "" ? "" : fp, reason });
        S.open = null; rows();
      }));
    }
    function saveBar() {
      const bar = document.getElementById("s-bar"); if (!bar) return;
      if (!O.pend.size) { bar.hidden = true; bar.innerHTML = ""; return; }
      bar.hidden = false;
      bar.innerHTML = `<span><strong>${O.pend.size}</strong> change${O.pend.size === 1 ? "" : "s"} not saved</span><button type="button" class="primary" id="s-save">Save to repo</button><button type="button" id="s-undo">Discard</button><span class="note" id="s-msg" role="status"></span>`;
      document.getElementById("s-undo").addEventListener("click", () => { O.pend.clear(); rows(); });
      document.getElementById("s-save").addEventListener("click", async e => {
        const btn = e.target, m = document.getElementById("s-msg");
        if (!GH.token()) { m.innerHTML = '<span class="down">Not saved:</span> no write-back token on this device. Add it on <a href="#settings">Settings</a> (your edits stay on this page until you leave it).'; return; }
        if (lockAt && Date.now() >= Date.parse(lockAt)) { m.innerHTML = '<span class="down">Not saved:</span> first tip has passed.'; return; }
        btn.disabled = true; m.textContent = "Saving…";
        const merged = Object.assign({}, O.rows || {}), t = nowIso();
        O.pend.forEach((v, k) => { if (v === null) delete merged[k]; else merged[k] = Object.assign({}, v, { saved_utc: t }); });
        const list = Object.values(merged).sort((a, b) => a.player.localeCompare(b.player));
        try {
          O.sha = await GH.put(ovPath(info.id), toCSV(OV_COLS, list), `insite: ${info.label} overrides (${list.length} players)`, O.sha);
          O.rows = merged; O.pend.clear(); rows();
          const m2 = document.getElementById("s-bar"); m2.hidden = false;
          m2.innerHTML = `<span class="up">Saved ${esc(t.slice(11, 16))}Z.</span> <span>${list.length} override${list.length === 1 ? "" : "s"} in the repo. They change Ours when the projection is re-run (pre-slate chat now; Run button in 5.5).</span>`;
        } catch (err) { btn.disabled = false; m.innerHTML = `<span class="down">Not saved:</span> ${esc(err.message)}`; }
      });
    }
    function bindPicks() {
      app.querySelectorAll("#s-tb .star-b").forEach(b => b.addEventListener("click", () => { const s = new Set(store.get(slShortKey(info), [])), n = b.dataset.n; s.has(n) ? s.delete(n) : s.add(n); store.set(slShortKey(info), [...s]); rows(); }));
    }
    function shortBar() {     // shortlist + lock / exclude summary under the filters; save the shortlist to the repo from here
      const bar = document.getElementById("s-shbar"); if (!bar) return;
      const sh = SH[info.id], cur = new Set(store.get(slShortKey(info), []));
      const repo = sh && sh.names, unsaved = repo ? !sameSet(cur, repo) : false;
      if (!cur.size) { bar.hidden = true; bar.innerHTML = ""; return; }
      bar.hidden = false;
      bar.innerHTML = `<span>Shortlist ${cur.size}</span>`
        + (unsaved || (!GH.token() && cur.size) ? '<button type="button" class="primary" id="s-shsave">Save shortlist to repo</button>' : "")
        + (unsaved ? '<button type="button" id="s-shundo">Undo shortlist changes</button>' : "")
        + `<span class="note" id="s-shmsg" role="status">${!GH.token() ? 'Shortlist: this device only · <a href="#settings">add the token</a> to save it to the repo (the Optimiser reads it).' : sh && sh.err ? "Shortlist: repo read failed (" + esc(sh.err) + ")." : unsaved ? "" : cur.size ? "Shortlist saved in repo." : ""}</span>`;
      const sv = document.getElementById("s-shsave");
      if (sv) sv.addEventListener("click", async () => { const m = document.getElementById("s-shmsg"); sv.disabled = true; m.textContent = "Saving…";
        try { await slShortSave(info); rows(); } catch (e) { sv.disabled = false; m.innerHTML = `<span class="down">Not saved:</span> ${esc(e.message)}${GH.token() ? "" : ' <a href="#settings">Settings</a>'}`; } });
      const un = document.getElementById("s-shundo"); if (un) un.addEventListener("click", () => { store.set(slShortKey(info), [...sh.names]); rows(); });
    }
    function rows() {
      const q = S.q.trim().toLowerCase();
      const pn = v => v === "" || v == null ? null : Number(v), pmin = pn(S.pmin), pmax = pn(S.pmax);
      const list = d.rows.filter(r => (S.all || !U(r).out) && (!q || r.name.toLowerCase().includes(q)) && (!S.team || r.team === S.team) && (!S.role || r.pos === S.role)
          && (!S.type || (S.type === "upside" ? (!r.out && (r.boost || 0) >= META.upside_boost) : r.tier === S.type)) && (!S.b2b || r.b2b)
          && (!S.props || (S.props === "no") === (r.props == null))
          && (pmin == null || r.price >= pmin) && (pmax == null || r.price <= pmax))
        .sort((x, y) => { const u = val(x, S.sort), v = val(y, S.sort); if (u == null && v == null) return 0; if (u == null) return 1; if (v == null) return -1; return (typeof u === "string" ? u.localeCompare(v) : u - v) * S.dir; });
      const P_ = getPicks(info), SL = new Set(store.get(slShortKey(info), []));
      const pickCell = r => { const st = SL.has(r.name);
        return `<td class="lo pk"><button type="button" class="star-b" data-n="${esc(r.name)}" aria-pressed="${st}" aria-label="Shortlist ${esc(r.name)}">${st ? "★" : "☆"}</button></td>`; };
      document.getElementById("s-tb").innerHTML = list.map(r => `<tr class="${U(r).out ? "off" : ""}"><td class="pl">${plink(r)}${slateTags(r)}</td><td class="you">${(() => { const o = ovOf(r), t = ovText(o); return (t ? `<span class="chip yours${O.pend.has(r.name) ? " pend" : ""}" title="${esc(o.reason || o.why || "")}">${esc(t)}</span>` : (O.pend.has(r.name) ? '<span class="chip pend">removed</span>' : "")) + (canEdit ? ` <button type="button" class="ed-b" data-n="${esc(r.name)}" aria-label="Override ${esc(r.name)}">✎</button>` : ""); })()}</td>${pickCell(r)}<td>${esc(r.team)}</td><td><span class="pos">${esc(r.pos)}</span></td>
        <td class="n">${f1(r.price)}</td><td class="n">${r.sa != null ? f1(r.sa) + ' <span class="dim">(' + r.sg + ")</span>" : '<span class="dim">—</span>'}</td><td class="n">${r.l5 != null ? f1(r.l5) : '<span class="dim">—</span>'}</td><td class="n">${f1(r.base)}</td><td class="n">${r.form != null ? f1(r.form) + ' <span class="dim">(' + (r.fg ?? 0) + ")</span>" : '<span class="dim">—</span>'}</td>
        <td class="n">${r.props != null ? f1(r.props) : '<span class="dim">—</span>'}</td><td class="n">${r.out ? '<span class="dim">' + f1(r.q) + "</span>" : f1(r.q)}</td>
        <td class="n strong">${usedCell(r)}</td><td class="n">${f2(val(r, "fpm"))}</td><td>${slateFlags(r)}</td>
        ${res ? `<td class="n">${r.act != null ? f2(r.act) + ' <span class="dim">' + r.amin + "m</span>" : '<span class="dim">' + esc(r.dnp ? (r.dnp === "COACH'S DECISION" ? "DNP coach" : "DNP") : "no game") + "</span>"}</td><td class="n">${sgn(val(r, "gap"))}</td>` : ""}</tr>`
        + (canEdit && S.open === r.name ? editor(r) : "")).join("");
      bindEditor();
      bindPicks();
      saveBar();
      shortBar();
      document.getElementById("s-cnt").textContent = `showing ${list.length} of ${d.rows.length}`;
      app.querySelectorAll("thead th[data-k]").forEach(th => { if (th.dataset.k === S.sort) th.setAttribute("aria-sort", S.dir < 0 ? "descending" : "ascending"); else th.removeAttribute("aria-sort"); });
    }
    document.getElementById("s-pick").addEventListener("change", e => { location.hash = "slate-" + e.target.value.toLowerCase(); });
    const bind = (id, key, ev) => document.getElementById(id).addEventListener(ev || "input", e => { S[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value; saveS(); rows(); });
    bind("s-q", "q"); bind("s-team", "team", "change"); bind("s-role", "role", "change"); bind("s-type", "type", "change"); bind("s-props", "props", "change"); bind("s-b2b", "b2b", "change"); bind("s-all", "all", "change"); bind("s-pmin", "pmin"); bind("s-pmax", "pmax");
    app.querySelectorAll("thead th button").forEach(b => b.addEventListener("click", () => {
      const k = b.parentElement.dataset.k;
      if (S.sort === k) S.dir = -S.dir; else { S.sort = k; S.dir = ["name", "team", "pos"].includes(k) ? 1 : -1; }
      saveS(); rows();
    }));
    rows();
    window.scrollTo(0, 0);
  }

  /* ---------- Injuries (Build B) ----------
     ESPN report only (Ryan 1 Nov): Out / Day-To-Day, no Q/D status invented. 'Gains' = model/onoff.py upside flag. */
  const IJ = Object.assign({ scope: "slate", team: "", st: "" }, store.get("inj", {}));
  const saveIJ = () => store.set("inj", { scope: IJ.scope, st: IJ.st });
  const ago = iso => { if (!iso) return ""; const h = (Date.now() - Date.parse(iso)) / 36e5; return h < 1 ? Math.max(0, Math.round(h * 60)) + " min ago" : h < 48 ? Math.round(h) + " h ago" : Math.round(h / 24) + " days ago"; };
  async function renderInjuries() {
    app.innerHTML = shell("injuries", "Injuries") + `<main class="wrap"><p class="loading">Loading injuries…</p></main>`;
    let J;
    try { J = await loadInjuries(); await loadSlates(); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load the injury report (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (location.hash !== "#injuries") return;
    // current slate = an open live slate; its teams are the default scope
    const lv = SLATES.find(isLive);
    let slTeams = null;
    if (lv) { try { const d = await loadSlate(lv.id); slTeams = new Set(d.rows.map(r => r.team)); } catch (e) { slTeams = null; } }
    if (!slTeams && IJ.scope === "slate") IJ.scope = "all";
    const stale = J.pulled && (Date.now() - Date.parse(J.pulled)) > 6 * 36e5;
    const teams = [...new Set(J.rows.map(r => r.team))].sort();
    const facts = [["Last ESPN pull", J.pulled ? mt(J.pulled) + " Malta · " + ago(J.pulled) : "—"], ["Newest ESPN note", J.espn_newest ? mt(J.espn_newest) + " Malta" : "—"],
                   ["Out", J.n_out], ["Day-To-Day", J.n_dtd]].concat(lv ? [["Live slate", lv.label + " · first tip " + mt((lv.live && lv.live.lock) || lv.lock_utc)]] : [])
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");
    app.querySelector("main").innerHTML = `
      <section><div class="sec-head"><div><h1>Injuries</h1>
        <p class="sub">ESPN injury report, pulled by the injuries Action (08, 14, 17, 20, 23 UTC, and by hand). ESPN gives only Out and Day-To-Day; doubtful or questionable is only in the note text. Return dates are ESPN placeholders, often loose.</p></div></div>
        <dl class="facts">${facts}</dl>
        ${stale ? `<p class="note warn-t">Last pull is over 6 hours old. GitHub runs scheduled jobs late at times: run the injuries Action by hand before a deadline.</p>` : ""}
        <form class="filters" onsubmit="return false">
          ${slTeams ? `<div class="seg" role="group" aria-label="Teams">${[["slate", lv.label + " teams"], ["all", "All teams"]].map(([v, l]) => `<button type="button" data-scope="${v}" aria-pressed="${IJ.scope === v}">${esc(l)}</button>`).join("")}</div>` : `<p class="note">No live slate open: showing all teams.</p>`}
          <label>Team<select id="i-team"><option value="">All</option>${teams.map(t => `<option${t === IJ.team ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
          <div class="seg" role="group" aria-label="Status">${[["", "Both"], ["Out", "Out"], ["Day-To-Day", "Day-To-Day"]].map(([v, l]) => `<button type="button" data-st="${v}" aria-pressed="${IJ.st === v}">${l}</button>`).join("")}</div>
        </form></section>
      <section><div class="sec-head"><div><h2>Who gains (upside flag)</h2>
        <p class="sub">Teammates of Out players. Boost = his average FP change in past games without them (2024-27 box scores, small samples pulled toward 0), summed over all his Out teammates, capped at ${f1(J.cap)}. Shown from ${f1(J.boost_min)}+. A flag, not a forecast: boost 6+ beat our projection by 10+ FP in 26% of games v 12% normally, but on average it does not add to the projection.</p></div><span class="count" id="i-ucnt"></span></div>
        <div class="tbl-wrap"><table><thead><tr><th>Player</th><th class="n">Boost</th><th>Team</th><th>Role</th><th class="n">S1 price</th><th class="n">Proj</th><th>Because out</th></tr></thead><tbody id="i-up"></tbody></table></div></section>
      <section><div class="sec-head"><div><h2>Changes, last 48 hours</h2><p class="sub">From each ESPN pull: new on the report, off the report, status or return date changed. Note-only edits left out.</p></div><span class="count" id="i-ccnt"></span></div>
        <div class="tbl-wrap"><table><thead><tr><th>Seen (Malta)</th><th>Player</th><th>Team</th><th>Change</th></tr></thead><tbody id="i-chg"></tbody></table></div></section>
      <section><div class="sec-head"><div><h2>Out or Day-To-Day</h2><p class="sub">Gains = his teammates with the biggest boost when he is out (top 3, 2+ FP). Tap the injury for ESPN's note.</p></div><span class="count" id="i-cnt"></span></div>
        <div class="tbl-wrap"><table><thead><tr><th>Player</th><th>Team</th><th>Status</th><th>Return</th><th>Injury / note</th><th class="n">S1 price</th><th class="n">Proj</th><th>Gains</th><th>ESPN</th></tr></thead><tbody id="i-tb"></tbody></table></div></section>`;
    const lnk = (n, id) => id ? `<a href="#player-${esc(id)}">${esc(n)}</a>` : esc(n);
    function draw() {
      const keep = t => (IJ.scope !== "slate" || !slTeams || slTeams.has(t)) && (!IJ.team || t === IJ.team);
      const rows = J.rows.filter(r => keep(r.team) && (!IJ.st || r.st === IJ.st))
        .sort((a, b) => a.team.localeCompare(b.team) || (a.st === "Out" ? 0 : 1) - (b.st === "Out" ? 0 : 1) || (b.price || 0) - (a.price || 0));
      document.getElementById("i-tb").innerHTML = rows.map(r => {
        const g = (J.by_out[r.team + "|" + r.name] || []).filter(x => x.b >= 2).slice(0, 3);
        return `<tr><td class="pl">${lnk(r.name, r.id)}</td><td>${esc(r.team)}</td>
          <td><span class="chip ${r.st === "Out" ? "out" : "dtd"}">${esc(r.st)}</span></td><td>${esc(dshort(r.ret))}</td>
          <td class="why">${r.note ? `<details><summary>${esc(r.injury || "note")}</summary>${esc(r.note)}</details>` : esc(r.injury || "")}</td>
          <td class="n">${f1(r.price)}</td><td class="n">${f1(r.proj)}</td>
          <td class="why">${r.st === "Out" ? (g.map(x => `${lnk(x.name, x.id)} <span class="up">+${f1(x.b)}</span>`).join(" · ") || '<span class="dim">—</span>') : '<span class="dim">Out only</span>'}</td>
          <td class="dim">${esc(r.upd ? dshort(r.upd) : "—")}</td></tr>`;
      }).join("") || `<tr><td colspan="9" class="dim">Nobody on the report for this choice.</td></tr>`;
      document.getElementById("i-cnt").textContent = `${rows.length} shown`;
      const ch = J.changes.filter(c => keep(c.team));
      const txt = c => c.what === "new" ? `new: <span class="chip ${c.new === "Out" ? "out" : "dtd"}">${esc(c.new)}</span>`
        : c.what === "back" ? `off the report (was ${esc(c.old || "listed")})`
        : c.what === "status" ? `${esc(c.old || "—")} → <span class="chip ${c.new === "Out" ? "out" : "dtd"}">${esc(c.new)}</span>`
        : `return date now ${esc(dshort(c.ret))}`;
      document.getElementById("i-chg").innerHTML = ch.map(c => `<tr><td>${esc(mt(c.seen))}</td><td class="pl">${lnk(c.name, c.id)}</td><td>${esc(c.team)}</td><td>${txt(c)}</td></tr>`).join("")
        || `<tr><td colspan="4" class="dim">No changes for this choice.</td></tr>`;
      document.getElementById("i-ccnt").textContent = `${ch.length} change${ch.length === 1 ? "" : "s"}`;
      const up = J.upside.filter(u => keep(u.team));
      document.getElementById("i-up").innerHTML = up.map(u => `<tr><td class="pl">${lnk(u.name, u.id)}</td><td class="n up">+${f1(u.boost)}</td><td>${esc(u.team)}</td><td>${u.pos ? `<span class="pos">${esc(u.pos)}</span>` : '<span class="dim">—</span>'}</td>
          <td class="n">${f1(u.price)}</td><td class="n">${f1(u.proj)}</td><td class="why">${esc(u.why.map(w => w.out + " " + (w.b >= 0 ? "+" : "") + f1(w.b)).join(" · "))}</td></tr>`).join("")
        || `<tr><td colspan="7" class="dim">No teammate with a boost of ${f1(J.boost_min)}+ for this choice.</td></tr>`;
      document.getElementById("i-ucnt").textContent = `${up.length} player${up.length === 1 ? "" : "s"}`;
    }
    app.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => {
      const [k, v] = Object.entries(b.dataset)[0]; IJ[k] = v; saveIJ();
      app.querySelectorAll(`.seg button[data-${k}]`).forEach(x => x.setAttribute("aria-pressed", x.dataset[k] === v));
      draw();
    }));
    document.getElementById("i-team").addEventListener("change", e => { IJ.team = e.target.value; draw(); });
    draw();
    window.scrollTo(0, 0);
  }

  /* ---------- Matrix ---------- */
  const M = Object.assign({ mode: "s1", slate: "", role: "All", y: "outlook", view: "all", shown: [] }, store.get("matrix", {}), { shown: [] });
  const saveM = () => store.set("matrix", { mode: M.mode, slate: M.slate, role: M.role, y: M.y, view: M.view });
  const ENDS = 20;     // P6d 'Top 20 + worst 20 value' view
  const shortKey = () => "short." + (M.mode === "s1" ? "s1" : M.slate);
  const getShort = () => new Set(store.get(shortKey(), []));
  const setShort = s => store.set(shortKey(), [...s]);
  const SH = {};   // repo shortlist per key ('s1' or slate folder): {names: Set, sha, err}
  const repoKey = () => M.mode === "s1" ? "s1" : (byLabel(M.slate) || {}).id;
  const sameSet = (a, b) => a.size === b.size && [...a].every(x => b.has(x));
  // shortlist: rk = repo key ('s1' or slate folder), lk = this device's key. First load per page merges the repo file in.
  async function shortLoad(rk, lk) {
    if (GH.token() && rk && !SH[rk]) {
      try {
        const f = await GH.get(shPath(rk));
        SH[rk] = { names: new Set(f.text ? fromCSV(f.text).map(r => r.player).filter(Boolean) : []), sha: f.sha, err: null };
        store.set(lk, [...new Set([...store.get(lk, []), ...SH[rk].names])]);   // keep local stars too
      } catch (e) { SH[rk] = { names: null, sha: null, err: e.message }; }
    }
    return new Set(store.get(lk, []));
  }

  function fit(pts) {   // least squares FP = a + b x price
    const n = pts.length, mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    pts.forEach(p => { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; });
    const b = sxx ? sxy / sxx : 0;
    return { a: my - b * mx, b, r: sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0 };
  }
  const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const nice = (lo, hi, n) => { const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw); const out = []; for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) out.push(+v.toFixed(6)); return out; };

  async function renderMatrix() {
    await loadSlates();
    if (!M.slate || !byLabel(M.slate)) M.slate = SLATES.length ? SLATES[0].label : "";
    const lv = SLATES.find(isLive);   // Build A: an open live slate beats a remembered finished one (once per page load)
    if (lv && !M.liveSeen && !isLive(byLabel(M.slate) || {})) { M.slate = lv.label; }
    M.liveSeen = true;
    if (M.mode === "daily" && !SLATES.length) M.mode = "s1";
    let pts, yLab, sub, extra = "";
    if (M.mode === "s1") {
      const yk = M.y === "outlook" ? "outlook" : "proj";
      // no projection = outlook is pure safety-net value (gw_value no_proj): leave those players out
      pts = PLAYERS.filter(p => p.avail && p.proj != null && p[yk] != null && p.price).map(p => ({ id: p.id, name: p.name, team: p.team, pos: p.pos, x: p.price, y: p[yk] }));
      yLab = M.y === "outlook" ? "GW1-10 outlook (expected FP)" : "Projected FP per game";
      sub = `Season game (S1) pool at S1 prices (${dshort(META.pool_date)}). Projection = consensus. Out players and players with no projection hidden. Squads are picked on the GW1-10 outlook.`;
      extra = seg(M, "y", [["outlook", "GW1-10 outlook"], ["fp", "FP per game"]]);
    } else {
      const info = byLabel(M.slate);
      const d = await loadSlate(info.id);
      const O = await ovrLoad(info);   // Build C: y = Used FP (override else Ours), same as the Slate page
      pts = d.rows.map(r => ({ r, u: usedFP(r, ovIn(O, r)), o: ovIn(O, r) })).filter(z => !z.u.out && z.u.v != null && z.r.price)
        .map(({ r, u, o }) => ({ id: r.id, name: r.name, team: r.team, pos: r.pos, x: r.price, y: u.v, est: u.est, yours: !!o, act: r.act }));
      yLab = "Used FP (your override, else Ours)";
      sub = `${info.label} daily pool at that contest's prices${isLive(info) ? " (live slate)" : ""}. Usable players only. FP = your override where you set one, else Ours; * = override not re-run yet. Daily prices differ from S1 prices.`;
      extra = `<label class="pick">Slate<select id="m-slate">${SLATES.map(s => `<option value="${esc(s.label)}"${s.label === M.slate ? " selected" : ""}>${esc(slateLabel(s))}</option>`).join("")}</select></label>`;
    }
    if (M.role !== "All") pts = pts.filter(p => p.pos === M.role);
    const rk = repoKey();
    const short = await shortLoad(rk, shortKey());
    const repo = rk && SH[rk] && SH[rk].names;
    const unsaved = repo ? !sameSet(short, repo) : false;
    const shNote = !GH.token() ? `this device · <a href="#settings">add token</a> to save` : SH[rk] && SH[rk].err ? "repo read failed" : unsaved ? "not saved" : "saved in repo";
    app.innerHTML = shell("matrix", "Matrix") + `<main class="wrap">
      <section><div class="sec-head"><div><h1>Price v projection</h1><p class="sub">${sub} High FP at a low price sits top right. Tap a dot to show the name; tap again to hide.</p></div></div>
        <div class="toggles">${seg(M, "mode", [["s1", "Season game"], ["daily", "Daily slate"]])}${extra}${seg(M, "role", ["All"].concat(ROLES).map(r => [r, r]))}${seg(M, "view", [["all", "All players"], ["ends", `Top ${ENDS} + worst ${ENDS} value`]])}</div></section>
      <section id="m-body"></section></main>`;

    const body = document.getElementById("m-body");
    if (pts.length < 3) { body.innerHTML = '<p class="empty">Too few players with a projection here to fit a line.</p>'; }
    else {
      const f = fit(pts);
      pts.forEach(p => { p.fair = f.a + f.b * p.x; p.gap = p.y - p.fair; });
      const mp = median(pts.map(p => p.x)), mf = median(pts.map(p => p.y));   // line and medians: always on all players
      const nAll = pts.length, byGap = pts.slice().sort((a, b) => b.gap - a.gap);
      const best = byGap.slice(0, ENDS), worst = byGap.slice(-ENDS).reverse().filter(p => !best.includes(p));
      if (M.view === "ends") pts = best.concat(worst);
      const sm = window.innerWidth < 640, W = sm ? 380 : 720, Ht = sm ? 340 : 440, L = 38, Rr = 10, T = 12, Bt = 40;   // smaller viewBox on phones keeps labels readable
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      const xlo = Math.floor(Math.min(...xs)), xhi = Math.ceil(Math.max(...xs)), ylo = 0, yhi = Math.max(...ys) * 1.06;
      const X = v => L + (xhi - v) / (xhi - xlo || 1) * (W - L - Rr);    // high price left, cheap right
      const Y = v => T + (1 - (v - ylo) / (yhi - ylo)) * (Ht - T - Bt);
      const yt = nice(ylo, yhi, 5), xt = nice(xlo, xhi, sm ? 4 : 6).filter(v => v >= xlo && v <= xhi);
      const grid = yt.map(v => `<line class="grid" x1="${L}" x2="${W - Rr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axis" x="${L - 6}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${v}</text>`).join("")
        + xt.map(v => `<text class="axis" x="${X(v).toFixed(1)}" y="${Ht - Bt + 16}" text-anchor="middle">${v}</text>`).join("")
        + `<text class="axis lab" x="${(L + W - Rr) / 2}" y="${Ht - 6}" text-anchor="middle">Price (M), high → low</text>`;
      const quad = `<line class="med" x1="${X(mp).toFixed(1)}" x2="${X(mp).toFixed(1)}" y1="${T}" y2="${Ht - Bt}"/><line class="med" x1="${L}" x2="${W - Rr}" y1="${Y(mf).toFixed(1)}" y2="${Y(mf).toFixed(1)}"/>`;
      const fl = `<line class="fitl" x1="${X(xhi).toFixed(1)}" y1="${Y(f.a + f.b * xhi).toFixed(1)}" x2="${X(xlo).toFixed(1)}" y2="${Y(f.a + f.b * xlo).toFixed(1)}"/>`;
      const dots = pts.slice().sort((a, b) => a.gap - b.gap).map((p, i) => {
        const on = M.shown.includes(p.name), st = short.has(p.name);
        const cx = X(p.x), cy = Y(p.y), right = cx > W * 0.55;
        return `<g class="pt${p.gap >= 0 ? " above" : ""}${st ? " star" : ""}" data-n="${esc(p.name)}" tabindex="0" role="button" aria-label="${esc(p.name)}, ${f1(p.x)}M, ${f1(p.y)} FP">
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${st ? 6 : 4.6}"/><circle class="hit" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="11"/>
          ${on ? `<text class="lbl" x="${(cx + (right ? -9 : 9)).toFixed(1)}" y="${(cy - 7).toFixed(1)}" text-anchor="${right ? "end" : "start"}">${esc(p.name)} · ${f1(p.x)}M · ${f1(p.y)}${p.est ? "*" : ""}</text>` : ""}</g>`;
      }).join("");
      const top = M.view === "ends" ? best : pts.filter(p => p.gap > 0).sort((a, b) => b.gap - a.gap).slice(0, 12);
      const shortList = pts.filter(p => short.has(p.name)).sort((a, b) => b.gap - a.gap);
      const item = p => `<li><button type="button" class="star-b" data-n="${esc(p.name)}" aria-pressed="${short.has(p.name)}" aria-label="Shortlist ${esc(p.name)}">${short.has(p.name) ? "★" : "☆"}</button>
        <span class="nm">${p.id ? `<a href="#player-${esc(p.id)}">${esc(p.name)}</a>` : esc(p.name)}<small>${esc(p.pos)} · ${esc(p.team)} · ${f1(p.x)}M · ${f1(p.y)}${p.est ? "*" : ""} FP${p.yours ? " · yours" : ""}</small></span><span class="v ${p.gap >= 0 ? "up" : "down"}">${p.gap >= 0 ? "+" : ""}${f1(p.gap)}</span></li>`;
      body.innerHTML = `<div class="mx">
        <figure class="chart mx-chart"><h3>${esc(yLab)}<small>${M.view === "ends" ? `${pts.length} of ${nAll} shown (best and worst ${ENDS} by gap to the line; line fitted on all)` : `${nAll} players`} · r ${f.r.toFixed(2)} · ${f1(f.b)} FP per 1M</small></h3>
          <svg viewBox="0 0 ${W} ${Ht}" role="img" aria-label="Price against projection, ${pts.length} players">${grid}${quad}${fl}${dots}</svg>
          <p class="legend"><span><span class="k fitk"></span>fair-price line (fit)</span><span><span class="k medk"></span>median price / median FP</span><span><span class="k dk a"></span>above the line</span><span><span class="k dk"></span>below</span><span><span class="k dk s"></span>shortlisted</span></p></figure>
        <div class="mx-side">
          <div class="col"><h3>Best value<small>${M.view === "ends" ? `top ${ENDS} by FP above the line` : "FP above the line"}</small></h3><ol>${top.map(item).join("") || '<li class="empty">Nobody above the line.</li>'}</ol></div>
          ${M.view === "ends" ? `<div class="col"><h3>Worst value<small>${worst.length} furthest below the line</small></h3><ol>${worst.map(item).join("") || '<li class="empty">—</li>'}</ol></div>` : ""}
          <div class="col"><h3>Shortlist<small>${short.size} · ${shNote}</small></h3><ol>${shortList.map(item).join("") || `<li class="empty">${short.size ? "No shortlisted player in this view (role filter)." : "Tap ☆ to shortlist."}</li>`}</ol>
            ${unsaved ? '<div class="savebar in-col"><button type="button" class="primary" id="m-save">Save shortlist to repo</button><button type="button" id="m-undo">Undo changes</button><span class="note" id="m-msg" role="status"></span></div>' : ""}
            ${SH[rk] && SH[rk].err ? `<p class="note warn-t">${esc(SH[rk].err)}</p>` : ""}</div>
        </div></div>
        <p class="note">Price explains most of the projection (r = correlation, 1.00 = price explains it all), so the quadrants alone say little. The gap to the fair-price line is the signal. The line is refitted for the role shown. ${M.mode === "s1" ? "Projection is preseason consensus, not our own model yet." : "Ours includes the safety net for doubtful players; the on/off injury upside is not in it (see the Slate page). Overrides are set on the Slate page (✎). The shortlist feeds the Optimiser ('Shortlist only')."}</p>`;
      body.querySelectorAll("g.pt").forEach(g => { const tog = () => { const n = g.dataset.n, i = M.shown.indexOf(n); if (i >= 0) M.shown.splice(i, 1); else M.shown.push(n); renderMatrix(); };
        g.addEventListener("click", tog); g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tog(); } }); });
      body.querySelectorAll(".star-b").forEach(b => b.addEventListener("click", () => { const s = getShort(), n = b.dataset.n; s.has(n) ? s.delete(n) : s.add(n); setShort(s); renderMatrix(); }));
      const sv = document.getElementById("m-save");
      if (sv) sv.addEventListener("click", async () => {
        const m = document.getElementById("m-msg"); sv.disabled = true; m.textContent = "Saving…";
        const names = [...getShort()].sort(), t = nowIso();
        const label = M.mode === "s1" ? "S1" : M.slate;
        try {
          SH[rk].sha = await GH.put(shPath(rk), toCSV(["player", "saved_utc"], names.map(n => ({ player: n, saved_utc: t }))), `insite: ${label} shortlist (${names.length})`, SH[rk].sha);
          SH[rk].names = new Set(names); renderMatrix();
        } catch (e) { sv.disabled = false; m.innerHTML = `<span class="down">Not saved:</span> ${esc(e.message)}`; }
      });
      const un = document.getElementById("m-undo");
      if (un) un.addEventListener("click", () => { setShort(new Set(SH[rk].names)); renderMatrix(); });
    }
    app.querySelectorAll(".toggles .seg button").forEach(b => b.addEventListener("click", () => { const [k, v] = Object.entries(b.dataset)[0]; M[k] = v; M.shown = []; saveM(); renderMatrix(); }));
    const ms = document.getElementById("m-slate");
    if (ms) ms.addEventListener("change", e => { M.slate = e.target.value; M.shown = []; saveM(); renderMatrix(); });
  }


  /* ---------- Optimiser (Build C, 1 Nov) ----------
     Last season's captain optimiser (optimizer_2025.jsx) on a slate's own pool: 6 players, any role, C x1.5 / VC x1.2
     points and price, max 5 per team (METHOD D4), budget, chosen games, lock / out, top N. FP = Used FP (override else
     Ours, same as Slate and Matrix). Engine = site/opt.js (exact; same answers as model/captain.py). Mean only. */
  const OP = Object.assign({ slate: "", rows: "all", pool: "all", q: "" }, store.get("opt", {}), { q: "" });
  const saveOP = () => store.set("opt", { slate: OP.slate, rows: OP.rows, pool: OP.pool });
  async function renderOpt(lab) {
    await loadSlates();
    if (!SLATES.length) { app.innerHTML = shell("opt", "Optimiser") + `<main class="wrap"><p>No slate yet. A pre-slate chat commits the pool and creates one.</p></main>`; return; }
    // slate: the one in the address, else an open live slate, else the last one used, else the newest
    const info = (lab && byLabel(lab)) || SLATES.find(isLive) || (OP.slate && byLabel(OP.slate)) || SLATES[0];
    if (lab && !byLabel(lab)) { app.innerHTML = shell("opt", "Optimiser") + `<main class="wrap"><p>No slate "${esc(lab)}". <a href="#opt">Current slate</a></p></main>`; return; }
    OP.slate = info.label; saveOP();
    app.innerHTML = shell("opt", "Optimiser") + `<main class="wrap"><p class="loading">Loading ${esc(info.label)}…</p></main>`;
    let d;
    try { d = await loadSlate(info.id); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load this slate (${esc(e.message)}). Reload to try again.</p>`; return; }
    const O = await ovrLoad(info);
    const short = await shortLoad(info.id, "short." + info.label);
    const res = info.results, cap = info.fmt === "captain";
    const games = info.games && info.games.length ? info.games : [];
    const sk = "opt." + info.id;
    const noCap = cap && Number(info.cap_mult) === 1 && Number(info.vc_mult) === 1;   // 6 Dec: pick-N contest with no Captain / Vice (slate.json cap_mult = vc_mult = 1)
    const C = Object.assign({ budget: info.budget ?? "", n: cap ? (info.n_players || 6) : 6, cm: 1.5, vm: 1.2, maxTeam: info.max_team || 5, topN: 10, games: games.slice(), locks: [], bans: [] }, store.get(sk, {}));
    // 25 Dec: single-game house rules (model/captain.py RULES; analysis/2026-12-25_single_game). info.rules is null on every other slate.
    const RU = info.rules || null;
    if (RU) { const s = store.get(sk, {}); if (!s.ruled) { C.maxTeam = RU.max_per_team; C.ruled = 1; }
      if (C.minSt == null) C.minSt = RU.min_starters; if (C.maxCheap == null) C.maxCheap = RU.max_cheap; if (C.maxShared == null) C.maxShared = RU.max_shared; if (!C.rows) C.rows = "set"; if (!C.st) C.st = {}; }
    const rowsMode = () => RU ? C.rows : OP.rows;
    const isSt = r => RU && C.st[r.name] != null ? !!C.st[r.name] : !!r.st;
    if (noCap) { C.cm = 1; C.vm = 1; C.n = info.n_players || 6; C.maxTeam = info.max_team || 5; if (info.budget != null) C.budget = info.budget; OP.rows = "squad"; }
    C.games = C.games.filter(g => games.includes(g));
    if (!C.games.length) C.games = games.slice();
    const saveC = () => store.set(sk, C);
    // pool on Used FP
    const all = d.rows.map(r => { const o = ovIn(O, r), u = usedFP(r, o); return { r, u, o }; }).filter(z => !z.u.out && z.u.v != null && z.r.price);
    const facts = [["Contest", info.contest || "—"], ["US date", dshort(info.us_date)], ["Format", noCap ? `Pick ${info.n_players || 6}, any role, no Captain` : cap ? "Captain (C ×1.5 · VC ×1.2)" : "Classic pool"],
                   ["Slate budget", info.budget != null ? info.budget + "M" : "—"], ["Usable", `${all.length} of ${d.rows.length}`], ["Shortlist", short.size]]
      .concat(isLive(info) ? [["First tip", mt((info.live && info.live.lock) || info.lock_utc) + " Malta"]] : [])
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");
    const num = (id, l, v, st, mn, mx) => `<label>${l}<input type="number" inputmode="decimal" id="${id}" value="${esc(v)}" step="${st}" min="${mn}" max="${mx}"></label>`;
    app.innerHTML = shell("opt", "Optimiser") + `<main class="wrap">
      <section><div class="sec-head"><div><h1>Optimiser</h1>
        <p class="sub">Best lineups by mean projection ${noCap ? "for a pick-" + esc(C.n) + " contest: any role, no Captain or Vice, max " + esc(C.maxTeam) + " a team." : "for a captain contest: " + esc(C.n) + " players, any role, Captain scores and costs ×" + esc(C.cm) + ", Vice ×" + esc(C.vm) + "."} Exact: every lineup that could make the list is checked. FP = Used FP (your override, else Ours). Mean only: no spread, no field, so it is not a cash or top-1% pick.</p></div>
        <label class="pick">Slate<select id="o-pick">${SLATES.map(s => `<option value="${esc(s.label)}"${s.id === info.id ? " selected" : ""}>${esc(slateLabel(s))}</option>`).join("")}</select></label></div>
        <dl class="facts">${facts}</dl>
        ${cap ? "" : `<p class="note warn-t">This is a classic slate's pool. Captain contests have their own prices (Ryan, 1 Nov): for a captain contest, send its pool to a pre-slate chat. Classic lineups (7 players, positions) come from the Simulator, not here.</p>`}
        ${O.err ? `<p class="note warn-t">Could not read saved overrides from the repo: ${esc(O.err)}. Using the overrides the last run applied.</p>` : ""}
        ${res ? `<p class="note">Box scores are in: lineups show their actual score (C/VC multipliers applied; a DNP counts 0 here, the safety net is not applied).</p>` : ""}</section>
      <section><div class="sec-head"><div><h2>Settings</h2><p class="sub">Saved on this device for this slate. Lock = must be in every lineup; Out = left out. Same lists as Pick L / X on the Slate page.</p></div></div>
        <form class="filters" onsubmit="return false">
          ${num("o-budget", "Budget (M)", C.budget, 0.5, 0, 200)}${num("o-n", "Players", C.n, 1, 2, 9)}${noCap ? "" : num("o-cm", "Captain ×", C.cm, 0.1, 1, 3) + num("o-vm", "Vice ×", C.vm, 0.1, 1, 3)}
          ${num("o-mt", "Max per team", C.maxTeam, 1, 1, 9)}${num("o-top", "Show top", C.topN, 1, 1, 50)}
          ${RU ? num("o-ms", "Min starters", C.minSt, 1, 0, 6) + num("o-mc", "Max under " + RU.cheap_price + "M", C.maxCheap, 1, 0, 6) + num("o-sh", "Max shared", C.maxShared, 1, 1, 5) : ""}
          <div class="seg" role="group" aria-label="Players">${[["all", "All usable"], ["short", "Shortlist only"]].map(([v, l]) => `<button type="button" data-pool="${v}" aria-pressed="${OP.pool === v}">${l}</button>`).join("")}</div>
          <div class="seg" role="group" aria-label="Rows"${noCap ? " hidden" : ""}>${(RU ? [["set", "My entries (5)"]] : []).concat([["all", "Every C/VC"], ["squad", "Best C/VC per squad"]]).map(([v, l]) => `<button type="button" data-rows="${v}" aria-pressed="${rowsMode() === v}">${l}</button>`).join("")}</div>
        </form>
        ${RU ? `<p class="note">Single-game rules are on: at least ${esc(C.minSt)} starters, max ${esc(C.maxTeam)} from one team, max ${esc(C.maxCheap)} under ${esc(RU.cheap_price)}M. "My entries" = up to 5 lineups that share at most ${esc(C.maxShared)} players. Starters come from FanTeam's lineup status: fix them with Start in the pool below. A new starter under 9M has beaten our number by about 3 FP: raise him on the Slate page.</p><p class="note" id="o-st"></p>` : ""}
        ${games.length > 1 ? `<div class="games" role="group" aria-label="Games">${games.map(g => `<label class="chk"><input type="checkbox" data-g="${esc(g)}"${C.games.includes(g) ? " checked" : ""}> ${esc(g)}</label>`).join("")}</div>` : ""}
      </section>
      <section><div class="sec-head"><div><h2>Best lineups</h2><p class="sub" id="o-msg"></p></div></div><div id="o-res"></div></section>
      <section><div class="sec-head"><div><h2>Pool</h2><p class="sub">Players in the chosen games${OP.pool === "short" ? " on your shortlist (Matrix ☆)" : ""}, by Used FP. * = override not re-run yet.</p></div><span class="count" id="o-cnt"></span></div>
        <form class="filters" onsubmit="return false"><label class="grow">Search<input type="search" id="o-q" placeholder="Player name" value=""></label>
          <button type="button" id="o-clear">Clear locks and outs</button></form>
        <div class="tbl-wrap"><table><thead><tr><th>Player</th><th>Team</th><th>Role</th><th class="n">Price</th><th class="n">Used FP</th><th class="n">FP/M</th><th>Lock / Out</th>${res ? '<th class="n">Actual</th>' : ""}</tr></thead><tbody id="o-tb"></tbody></table></div></section></main>`;

    const inGames = z => !games.length || C.games.some(g => g.split("@").includes(z.r.team));
    const pool = () => all.filter(z => inGames(z) && (OP.pool !== "short" || short.has(z.r.name)));
    const byName = new Map(d.rows.map(r => [r.name, r]));
    const nm = n => { const z = all.find(x => x.r.name === n); return esc(n) + (z && z.u.est ? "*" : ""); };
    function run() {
      const P = pool();
      const players = P.map(z => ({ name: z.r.name, team: z.r.team, price: z.r.price, fp: z.u.v, st: isSt(z.r) }));
      const names = new Set(players.map(p => p.name));
      const lockOff = C.locks.filter(n => !names.has(n));
      const t0 = performance.now();
      const setMode = rowsMode() === "set";
      const R = window.INSITE_OPT[setMode ? "entrySet" : "optimise"]({ players, budget: Number(C.budget), n: Number(C.n), cm: Number(C.cm), vm: Number(C.vm), maxTeam: Number(C.maxTeam),
        topN: setMode ? Math.min(5, Number(C.topN)) : Number(C.topN), locks: C.locks.filter(n => names.has(n)), bans: C.bans, perSquad: rowsMode() === "squad",
        ...(RU ? { minStarters: Number(C.minSt), maxCheap: Number(C.maxCheap), cheapPrice: RU.cheap_price, maxShared: Number(C.maxShared) } : {}) });
      if (RU) { const by = new Map(info.games.join("@").split("@").map(t => [t, 0])); all.forEach(z => { if (isSt(z.r)) by.set(z.r.team, (by.get(z.r.team) || 0) + 1); });
        const bad = [...by.values()].some(v => v !== 5), e = document.getElementById("o-st");
        e.innerHTML = `Starters counted: ${[...by].map(([t, c]) => esc(t) + " " + c).join(" · ")}` + (bad ? ' · <span class="down">not 5 each: check the lineup news</span>' : ""); }
      const ms = Math.round(performance.now() - t0);
      const msg = document.getElementById("o-msg");
      msg.innerHTML = `${players.length} players · ${R.exact ? "exact" : '<span class="down">stopped early: not guaranteed best</span>'} · ${ms} ms`
        + (lockOff.length ? ` · <span class="down">locked but not in this pool: ${esc(lockOff.join(", "))}</span>` : "")
        + (OP.pool === "short" && !short.size ? ' · <span class="down">shortlist is empty: star players on the Matrix</span>' : "");
      const el = document.getElementById("o-res");
      if (R.error && !R.lineups.length) { el.innerHTML = `<p class="empty">${esc(R.error)}</p>`; return; }
      const act = l => { if (!res) return null; let s = 0; for (const n of l.players) { const r = byName.get(n), a = r && r.act != null ? r.act : 0; s += a * (n === l.C ? Number(C.cm) : n === l.VC ? Number(C.vm) : 1); } return s; };
      el.innerHTML = `<div class="tbl-wrap"><table class="opt"><thead><tr><th class="n">#</th><th class="n">Mean FP</th>${res ? '<th class="n">Actual</th>' : ""}${noCap ? `<th>Players (${Number(C.n)})</th>` : `<th>Captain</th><th>Vice</th><th>Other ${Number(C.n) - 2}</th>`}<th class="n">Cost</th><th class="n">Left</th><th>Teams</th>${RU ? '<th class="n">Starters</th>' : ""}</tr></thead><tbody>
        ${R.lineups.map(l => `<tr><td class="n">${l.rank}</td><td class="n strong">${f1(l.fp)}</td>${res ? `<td class="n">${f2(act(l))}</td>` : ""}${noCap ? `<td class="why">${[l.C, l.VC, ...l.rest].map(nm).join(" · ")}</td>` : `<td class="pl">${nm(l.C)}</td><td>${nm(l.VC)}</td><td class="why">${l.rest.map(nm).join(" · ")}</td>`}
          <td class="n">${f2(l.cost)}</td><td class="n">${f2(l.left)}</td><td class="dim">${esc(l.teams)}</td>${RU ? `<td class="n">${l.starters}</td>` : ""}</tr>`).join("")}</tbody></table></div>
        <p class="note">Ties on mean FP: more budget left ranks first (FanTeam's tie-break). Assumed (TBC): a C or VC who sits passes his multiplier to the safety-net sub.</p>
        ${exposure(R.lineups)}`;
      document.querySelectorAll("#o-res .lk").forEach(b => b.addEventListener("click", () => flip(b.dataset.n, b.dataset.a)));
    }
    function exposure(L) {    // P6d: every player in the lineups shown, how many of them he is in, how often as Captain
      if (!L.length) return "";
      const cnt = new Map(), cc = new Map();
      L.forEach(l => { l.players.forEach(n => cnt.set(n, (cnt.get(n) || 0) + 1)); cc.set(l.C, (cc.get(l.C) || 0) + 1); });
      const zOf = n => all.find(x => x.r.name === n);
      const rs = [...cnt.entries()].map(([n, c]) => ({ n, c, z: zOf(n) })).sort((a, b) => b.c - a.c || (b.z ? b.z.u.v : 0) - (a.z ? a.z.u.v : 0));
      return `<h3 class="sub-h">Players in these ${L.length} lineups</h3><div class="tbl-wrap"><table><thead><tr><th>Player</th><th>Team</th><th>Role</th><th class="n">Price</th><th class="n">Used FP</th><th class="n">In</th><th class="n">Share</th>${noCap ? "" : '<th class="n">As C</th>'}<th>Lock / Out</th></tr></thead><tbody>
        ${rs.map(x => { const r = x.z ? x.z.r : byName.get(x.n) || { name: x.n }, lk = C.locks.includes(x.n);
          return `<tr><td class="pl">${plink(r)}</td><td>${esc(r.team || "")}</td><td><span class="pos">${esc(r.pos || "")}</span></td><td class="n">${f1(r.price)}</td>
          <td class="n">${x.z ? f1(x.z.u.v) + (x.z.u.est ? "*" : "") : "—"}</td><td class="n strong">${x.c}</td><td class="n">${Math.round(100 * x.c / L.length)}%</td>${noCap ? "" : `<td class="n">${cc.get(x.n) || ""}</td>`}
          <td class="lo"><button type="button" class="lk" data-n="${esc(x.n)}" data-a="lock" aria-pressed="${lk}">Lock</button><button type="button" class="lk" data-n="${esc(x.n)}" data-a="ban" aria-pressed="false">Out</button></td></tr>`; }).join("")}</tbody></table></div>
        <p class="note">${rs.length} different players. A player in every lineup is a core pick on mean FP; one in a single lineup is a fringe call. ${rowsMode() === "all" ? "'Every C/VC' lists the same squad more than once (other Captain / Vice), so counts lean to that squad: switch to 'Best C/VC per squad' for one row per squad." : ""} Lock / Out here = the Slate page's L / X.</p>`;
    }
    function flip(n, a) { if (a === "start") { C.st[n] = isSt(byName.get(n)) ? 0 : 1; saveC(); table(); run(); return; }
      const on = a === "lock" ? C.locks : C.bans, off = a === "lock" ? C.bans : C.locks;
      const i = on.indexOf(n); if (i >= 0) on.splice(i, 1); else { on.push(n); const j = off.indexOf(n); if (j >= 0) off.splice(j, 1); }
      saveC(); table(); run(); }
    function table() {
      const q = OP.q.trim().toLowerCase();
      const P = pool().filter(z => !q || z.r.name.toLowerCase().includes(q)).sort((a, b) => b.u.v - a.u.v);
      const banned = all.filter(z => C.bans.includes(z.r.name) && inGames(z) && !P.includes(z));
      document.getElementById("o-tb").innerHTML = P.map(z => { const n = z.r.name, lk = C.locks.includes(n), bn = C.bans.includes(n);
        return `<tr class="${bn ? "off" : ""}"><td class="pl">${plink(z.r)}${z.o ? ' <span class="chip yours">yours</span>' : ""}</td><td>${esc(z.r.team)}</td><td><span class="pos">${esc(z.r.pos)}</span></td>
          <td class="n">${f1(z.r.price)}</td><td class="n strong">${f1(z.u.v)}${z.u.est ? "*" : ""}</td><td class="n">${f2(z.u.v / z.r.price)}</td>
          <td class="lo"><button type="button" class="lk" data-n="${esc(n)}" data-a="lock" aria-pressed="${lk}">Lock</button><button type="button" class="lk" data-n="${esc(n)}" data-a="ban" aria-pressed="${bn}">Out</button>${RU ? `<button type="button" class="lk" data-n="${esc(n)}" data-a="start" aria-pressed="${isSt(z.r)}">Start</button>` : ""}</td>
          ${res ? `<td class="n">${z.r.act != null ? f2(z.r.act) : '<span class="dim">' + (z.r.dnp ? "DNP" : "—") + "</span>"}</td>` : ""}</tr>`; }).join("")
        || `<tr><td colspan="8" class="dim">${OP.pool === "short" ? "No shortlisted player in these games." : "Nobody usable in these games."}</td></tr>`;
      document.getElementById("o-cnt").textContent = `${P.length} players` + (banned.length ? ` · ${banned.length} out not shown` : "");
      document.querySelectorAll("#o-tb .lk").forEach(b => b.addEventListener("click", () => flip(b.dataset.n, b.dataset.a)));
    }
    [["o-budget", "budget"], ["o-n", "n"], ["o-cm", "cm"], ["o-vm", "vm"], ["o-mt", "maxTeam"], ["o-top", "topN"], ["o-ms", "minSt"], ["o-mc", "maxCheap"], ["o-sh", "maxShared"]].forEach(([id, k]) =>
      document.getElementById(id) && document.getElementById(id).addEventListener("change", e => { const v = e.target.value; if (v === "" || !isFinite(Number(v))) return; C[k] = Number(v); saveC(); run(); }));
    app.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => {
      const [k, v] = Object.entries(b.dataset)[0]; if (k === "rows" && RU) { C.rows = v; saveC(); } else { OP[k] = v; saveOP(); }
      app.querySelectorAll(`.seg button[data-${k}]`).forEach(x => x.setAttribute("aria-pressed", x.dataset[k] === v));
      table(); run();
    }));
    app.querySelectorAll("input[data-g]").forEach(c => c.addEventListener("change", () => {
      C.games = [...app.querySelectorAll("input[data-g]:checked")].map(x => x.dataset.g); saveC(); table(); run();
    }));
    document.getElementById("o-q").addEventListener("input", e => { OP.q = e.target.value; table(); });
    document.getElementById("o-clear").addEventListener("click", () => { C.locks = []; C.bans = []; saveC(); table(); run(); });
    document.getElementById("o-pick").addEventListener("change", e => { location.hash = "opt-" + e.target.value.toLowerCase(); });
    table(); run();
    window.scrollTo(0, 0);
  }

  const names = t => String(t || "").split(/[,;\n]/).map(x => x.trim()).filter(Boolean);   // kept from the removed Simulator block (used by Optimiser / Matrix)

  /* ---------- Settings: token for write-back ---------- */
  function renderSettings(autoTest) {
    const has = !!GH.token();
    app.innerHTML = shell("settings", "Settings") + `<main class="wrap"><section>
      <div class="sec-head"><div><h1>Write-back</h1>
        <p class="sub">Lets this page save your overrides (Slate), shortlists (Matrix), requests and rebuilds to the private repo nba.dfs. Each save is one commit. The model reads overrides the next time the projection runs.</p></div></div>
      <div class="panel">
        <p><strong>Status on this device:</strong> ${has ? '<span class="chip ok">token saved</span>' : '<span class="chip dtd">no token</span>'}</p>
        <form id="t-form" class="filters" onsubmit="return false">
          <label class="grow">GitHub token (fine-grained, nba.dfs only)<input type="password" id="t-in" autocomplete="off" spellcheck="false" placeholder="${has ? "saved; paste a new one to replace it" : "github_pat_…"}"></label>
          <button type="submit" id="t-save" class="primary">Save and test</button>
          ${has ? '<button type="button" id="t-test">Test again</button><button type="button" id="t-del">Remove from this device</button>' : ""}
        </form>
        <p id="t-msg" class="note" role="status"></p>
      </div>
      <details class="raw" id="add-dev"${has ? "" : " open"}><summary>Add this device (about 3 minutes)</summary>
        <p class="note">Each phone, iPad or computer needs its own token. It is saved in that device's browser only, so a new device always starts with "no token" above.</p>
        <ol class="adddev">
          <li><b>Open insite on the new device</b> in one browser, and stay in that browser. A Home Screen icon can keep its own separate storage: add the token where you will actually use the page.</li>
          <li><b>Make a token on GitHub</b> (do this in any browser): your profile picture → Settings → Developer settings → Personal access tokens → <b>Fine-grained tokens</b> → Generate new token.</li>
          <li><b>Fill it in:</b> Name <em>insite iPad</em> (or the device name). Expiration: your choice. Repository access: <b>Only select repositories</b> → <b>ryanxib/nba.dfs</b>. Permissions → Repository permissions → <b>Contents: Read and write</b>. Nothing else.</li>
          <li><b>Generate token and copy it now.</b> GitHub shows it only once.</li>
          <li><b>Paste it in the box above</b> on the new device and tap <b>Save and test</b>. Wait for the green "token saved".</li>
          <li><b>Check it works:</b> open Build → pick the newest slate. The <b>Refresh injuries + rebuild</b> button should be there (it is hidden near lock).</li>
        </ol>
        <p class="note"><b>Do not reuse another device's token</b> or the insite deploy token. One token per device means a lost iPad can be cut off alone: GitHub → Developer settings → Fine-grained tokens → Delete. The other devices keep working.</p>
        <p class="note"><b>Two devices:</b> if you save the same thing on both within seconds, the second says "the file changed". Reload and redo it. Nothing is overwritten silently. Do not press Rebuild on two devices, or while a chat is building.</p>
      </details>
      <p class="note">Safety: the token stays in this browser only and is sent only to api.github.com. Anyone holding this device can use it. It needs repository <strong>nba.dfs</strong> only, permission Contents (read and write). Rebuild needs nothing more: saving its request starts the build Action. Not the <em>insite deploy</em> token. If a device is lost: delete the token on GitHub (Settings → Developer settings → Fine-grained tokens) and make a new one.</p>
    </section></main>`;
    const msg = document.getElementById("t-msg");
    async function test() {
      msg.textContent = "Testing…";
      try {
        const r = await GH.req("");
        if (!r.ok) throw new Error(ghErr(r.status));
        const j = await r.json();
        const w = j.permissions ? (j.permissions.push ? "write access confirmed" : "READ ONLY: saving will fail. Give the token Contents: read and write.") : "read works; write is checked on the first save";
        msg.innerHTML = `<span class="up">OK:</span> token sees ${esc(j.full_name)} (${j.private ? "private" : "public"}), ${esc(w)}.`;
      } catch (e) { msg.innerHTML = `<span class="down">Failed:</span> ${esc(e.message)}`; }
    }
    document.getElementById("t-save").addEventListener("click", () => {
      const v = document.getElementById("t-in").value.trim();
      if (!v) { msg.textContent = "Paste the token first."; return; }
      if (!/^(github_pat_|ghp_)/.test(v)) { msg.innerHTML = '<span class="down">That does not look like a GitHub token</span> (starts with github_pat_).'; return; }
      store.set("gh", v); renderSettings(true);
    });
    const tb = document.getElementById("t-test"); if (tb) tb.addEventListener("click", test);
    const db = document.getElementById("t-del"); if (db) db.addEventListener("click", () => { try { localStorage.removeItem("insite.gh"); } catch (e) { /* fine */ } renderSettings(); });
    if (autoTest) test();
  }

  /* ---------- Build tab B1 (PLAN 5.11, 14 Nov): the PROCESS.md files of a slate folder, read only ----------
     calls.json, build_check.txt, entries.csv (the declared 15), entry_pick.txt, entries_input*.md, BUILD_NOTES.md.
     Built by build_site.py into data/s/<folder>.json 'build'. Nothing is computed here except the layout. */
  function md(text) {     // small markdown: #-headings, | tables |, ``` fences, - lists, **bold**, `code`
    const inl = s => esc(s).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
    const L = String(text || "").split("\n"), out = [];
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      if (l.startsWith("```")) { const b = []; i++; while (i < L.length && !L[i].startsWith("```")) b.push(L[i++]); out.push(`<pre>${esc(b.join("\n"))}</pre>`); continue; }
      const h = l.match(/^(#{1,3})\s+(.*)/); if (h) { out.push(`<h${h[1].length + 2}>${inl(h[2])}</h${h[1].length + 2}>`); continue; }
      if (l.startsWith("|")) {
        const rows = []; while (i < L.length && L[i].startsWith("|")) rows.push(L[i++]); i--;
        const cells = r => r.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
        const body = rows.filter((r, k) => !(k === 1 && /^\|[\s:|-]+\|?$/.test(r)));
        out.push(`<div class="tbl-wrap"><table><thead><tr>${cells(body[0]).map(c => `<th>${inl(c)}</th>`).join("")}</tr></thead><tbody>${body.slice(1).map(r => `<tr>${cells(r).map(c => `<td>${inl(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
        continue;
      }
      if (l.startsWith("- ")) { const b = []; while (i < L.length && L[i].startsWith("- ")) b.push(L[i++].slice(2)); i--; out.push(`<ul>${b.map(x => `<li>${inl(x)}</li>`).join("")}</ul>`); continue; }
      if (l.trim()) out.push(`<p>${inl(l)}</p>`);
    }
    return out.join("");
  }
  const TIERB = { anchor: "Anchor", core: "Core", range: "Rotation", banned: "Banned", unnamed: "Other" };
  const BV = { typing: store.get("b.typing", "main"), full: store.get("b.full", false), opened: {}, review: {}, pool: {} };
  /* ---------- B3 Rebuild button (14 Nov): commits rebuild_request.json; the `build` Action (scripts/run_rebuild.py) refreshes
     ESPN injuries and runs daily_proj -> build_all -> entry_pick -> build_notes -> entry_input, then commits
     rebuild_result.json. Off from 5 min before lock (the Action refuses too). The page polls the result file. ---------- */
  const RB_MARGIN = 5 * 60e3;
  function rbSummary(r) {
    if (!r) return "";
    const when = r.finished_utc ? mt(r.finished_utc) + " Malta" : "";
    if (r.status !== "ok") return `<p class="note warn-t">Last rebuild ${esc(when)}: ${esc(r.status)}${r.error ? ": " + esc(r.error) : ""}</p>`;
    const sw = Object.entries(r.swaps || {}).map(([e, s]) => `<li>Entry ${esc(e)}: ${s.out.length ? "OUT " + esc(s.out.join(", ")) : ""}${s.inn.length ? " · IN " + esc(s.inn.join(", ")) : ""}</li>`).join("");
    return `<p class="note${r.result === "PASS" ? "" : " warn-t"}">Last rebuild ${esc(when)}: gates <b>${esc(r.result || "?")}</b>, ${r.n_changed ? `${r.n_changed} lineup(s) changed` : "the 15 did not change"}${r.injuries_file ? ` · injuries ${esc(r.injuries_file.slice(0, 16))}` : ""}.${r.result === "PASS" ? "" : " Do not enter from this set: open a chat."}</p>${sw ? `<ul class="swaps">${sw}</ul>` : ""}`;
  }
  function rbPanel(info, b, lock) {
    const off = !lock || Date.now() >= Date.parse(lock) - RB_MARGIN;
    const btn = !GH.token() ? `<p class="note">Add your token on <a href="#settings">Settings</a> to use Rebuild.</p>`
      : off ? `<p class="note">${lock ? "Locked: rebuild is off from 5 min before first tip." : "No lock time on this slate: rebuild off."}</p>`
      : `<button type="button" id="b-rb" class="primary">Refresh injuries + rebuild</button>`;
    return `<section id="rb"><div class="sec-head"><div><h2>Rebuild</h2><p class="sub">Pulls the ESPN injury report and re-runs the projection and the build with the same calls (about 3-5 min, then ~2 min for this page). The 15 change only if the new set is 1+ FP better or someone is now Out. Do not press while a chat is building.</p></div></div>
      ${btn}<div id="rb-msg">${rbSummary(b.rebuild)}</div></section>`;
  }
  async function rbStart(info, lab, confirmed) {
    const msg = document.getElementById("rb-msg"), btn = document.getElementById("b-rb");
    if (!confirmed && !confirm("Refresh injuries and rebuild the 15 for " + info.label + "? Lineups you already typed may change.")) return;
    const id = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const file = "analysis/" + info.id + "/rebuild_request.json";
    btn.disabled = true; msg.innerHTML = `<p class="note">Sending…</p>`;
    try {
      const cur = await GH.get(file);
      await GH.put(file, JSON.stringify({ id, requested_utc: nowIso(), by: "page", refresh_injuries: true }, null, 1) + "\n", "Rebuild request " + info.label + " (insite)", cur.sha);
    } catch (e) { msg.innerHTML = `<p class="note warn-t">Could not send: ${esc(e.message)}</p>`; btn.disabled = false; return; }
    const t0 = Date.now();
    const tick = async () => {
      if (!document.getElementById("rb-msg")) return;                       // left the page
      const min = Math.round((Date.now() - t0) / 60e3);
      let r = null;
      try { const g = await GH.get("analysis/" + info.id + "/rebuild_result.json"); r = g.text ? JSON.parse(g.text) : null; } catch (e) { /* keep polling */ }
      if (r && r.id === id) {
        document.getElementById("rb-msg").innerHTML = rbSummary(r) + `<p class="note">The lists above update when the site rebuild finishes (about 2 min). <a href="javascript:location.reload()">Reload</a></p>`;
        if (btn) btn.disabled = false; return;
      }
      if (Date.now() - t0 > 12 * 60e3) { document.getElementById("rb-msg").innerHTML = `<p class="note warn-t">No result after 12 min. Check the Actions tab (build) on GitHub.</p>`; if (btn) btn.disabled = false; return; }
      document.getElementById("rb-msg").innerHTML = `<p class="note">Running on GitHub… ${min} min (usually 3-5).</p>`;
      setTimeout(tick, 20e3);
    };
    setTimeout(tick, 30e3);
  }

  /* ---------- Roles (29 Nov, Ryan): set the composition (lineups of 15 per role) and place shortlisted players in a role.
     Save writes calls.json (status 'agreed': Ryan's own calls) and starts the rebuild. calls.json is read from GitHub when
     the section opens and saved against that version, so a chat's later edit is never overwritten. Keys this section does
     not show (notes, risks, checks, stacks, spend ...) are carried over unchanged. Closed from 5 min before lock. ---------- */
  const NE = 15, SLOTS = 7;
  const RL_ROLES = [["anchor", "Anchor"], ["core", "Core"], ["rotation", "Rotation"], ["other", "Other"], ["banned", "Banned"]];
  const roleName = r => RL_ROLES.find(x => x[0] === r)[1];
  const ranged = r => r === "anchor" || r === "core" || r === "rotation";
  function rlFrom(cj, sha) {   // editor state from calls.json
    const rmin = cj.rotation_min || {}, anc = cj.anchors || [], core = cj.core || [];
    const rot = Object.keys(rmin).filter(n => !anc.includes(n) && !core.includes(n));
    let rr = cj.rotation_range;
    if (!rr) {   // no default saved yet: the most common rotation range
      const c = {}; rot.forEach(n => { const k = rmin[n].join("-"); c[k] = (c[k] || 0) + 1; });
      const top = Object.keys(c).sort((a, b) => c[b] - c[a])[0];
      rr = top ? top.split("-").map(Number) : [2, 5];
    }
    const st = { cj, sha, ranges: { anchor: (cj.anchor_range || [11, 13]).slice(), core: (cj.core_range || [5, 9]).slice(), rotation: rr.slice() },
      other: cj.rotation_max != null ? cj.rotation_max : 6, p: new Map() };
    const put = (n, role, own) => { if (!st.p.has(n)) st.p.set(n, { role, own: own ? own.slice() : null }); };
    anc.forEach(n => put(n, "anchor", rmin[n]));
    core.forEach(n => put(n, "core", rmin[n]));
    rot.forEach(n => put(n, "rotation", rmin[n].join("-") === rr.join("-") ? null : rmin[n]));
    (cj.banned || []).forEach(n => put(n, "banned"));
    st.start = rlSnap(st);
    return st;
  }
  const rlRange = (st, x) => x.own || st.ranges[x.role];
  function rlSnap(st) {   // {player: "Role lo-hi"} for placed players, for the change list
    const o = {};
    st.p.forEach((x, n) => { if (x.role !== "other") o[n] = roleName(x.role) + (ranged(x.role) ? " " + rlRange(st, x).join("-") : ""); });
    return { players: o, ranges: JSON.stringify(st.ranges), other: st.other };
  }
  function rlChanges(st) {
    const now = rlSnap(st), was = st.start, out = [];
    const a = JSON.parse(was.ranges), z = st.ranges;
    ["anchor", "core", "rotation"].forEach(r => { if (a[r].join("-") !== z[r].join("-")) out.push(`${roleName(r)} range ${a[r].join("-")} → ${z[r].join("-")}`); });
    if (was.other !== now.other) out.push(`Other max ${was.other} → ${now.other}`);
    [...new Set([...Object.keys(was.players), ...Object.keys(now.players)])].sort().forEach(n => {
      if (was.players[n] !== now.players[n]) out.push(`${n}: ${was.players[n] || "Other"} → ${now.players[n] || "Other"}`);
    });
    return out;
  }
  function rlCheck(st, rowBy) {   // what can be known on the page; underdogs, price and stacks are only checked by the rebuild
    const err = [], warn = [];
    const okR = r => r.every(v => Number.isInteger(v) && v >= 0 && v <= NE) && r[0] <= r[1];
    ["anchor", "core", "rotation"].forEach(r => { if (!okR(st.ranges[r])) err.push(`${roleName(r)} range must be whole numbers 0-${NE}, min not above max.`); });
    if (!(Number.isInteger(st.other) && st.other >= 0 && st.other <= NE)) err.push(`Other max must be 0-${NE}.`);
    let lo = 0, hi = 0, nMin = 0; const n = { anchor: 0, core: 0, rotation: 0 };
    st.p.forEach((x, name) => {
      if (!ranged(x.role)) return;
      n[x.role]++;
      const r = rlRange(st, x), row = rowBy[name];
      if (x.own && !okR(x.own)) err.push(`${name}: bad range.`);
      const out = !row || row.out === true || (row.pp != null && row.pp <= 0) || row.el === false;
      if (out && r[0] > 0) err.push(`${name} is out or not usable on this slate but has a minimum of ${r[0]}. Move him or set his min to 0.`);
      else if (row && row.pp != null && row.pp < 1) warn.push(`${name}: ${Math.round(row.pp * 100)}% to play.`);
      if (!out) { lo += r[0]; hi += r[1]; if (r[0] > 0) nMin++; }
    });
    const others = Object.values(rowBy).filter(r => !(r.out === true || (r.pp != null && r.pp <= 0) || r.el === false) && !(st.p.has(r.name) && st.p.get(r.name).role !== "other")).length;
    const spots = NE * SLOTS;
    if (lo > spots) err.push(`Minimums add up to ${lo} roster spots; there are only ${spots}. Lower some minimums.`);
    if (hi + others * st.other < spots) err.push(`Maximums only reach ${hi + others * st.other} of ${spots} roster spots. Raise a maximum or Other.`);
    if (nMin > (st.cj.max_players || 24)) err.push(`${nMin} players have a minimum; the build allows ${st.cj.max_players || 24} players.`);
    if (!n.anchor) err.push("The build needs at least 1 anchor.");
    if (n.core < 2) err.push("The build needs at least 2 core players.");
    if (n.core > 4) warn.push(`${n.core} core players (usual is 2-4).`);
    if (n.anchor && (n.anchor < 3 || n.anchor > 4)) warn.push(`${n.anchor} anchor(s); rule R1 wants 3-4 on small slates.`);
    return { err, warn, lo, hi, n };
  }
  function rlApply(st, when) {   // the new calls.json object
    const d = JSON.parse(JSON.stringify(st.cj)), changes = rlChanges(st);
    const of = role => [...st.p].filter(([, x]) => x.role === role).map(([n]) => n);
    const keep = (old, now) => (old || []).filter(n => now.includes(n)).concat(now.filter(n => !(old || []).includes(n)));
    d.anchors = keep(d.anchors, of("anchor")); d.core = keep(d.core, of("core")); d.banned = keep(d.banned, of("banned"));
    d.anchor_range = st.ranges.anchor; d.core_range = st.ranges.core; d.rotation_range = st.ranges.rotation; d.rotation_max = st.other;
    d.rotation_min = {};
    st.p.forEach((x, n) => { if (x.role === "rotation") d.rotation_min[n] = rlRange(st, x).slice(); else if (ranged(x.role) && x.own) d.rotation_min[n] = x.own.slice(); });
    const now = rlSnap(st).players;
    [...new Set([...Object.keys(st.start.players), ...Object.keys(now)])].forEach(n => {
      const a = st.start.players[n], z = now[n];
      if (a === z) return;
      d.origin = d.origin || {}; d.origin[n] = "Ryan";
      d.notes = d.notes || {};
      d.notes[n] = `Ryan on insite ${when}: ${a || "Other"} → ${z || "Other"}.` + (d.notes[n] ? ` Earlier note: ${String(d.notes[n]).split(" Earlier note: ").pop()}` : "");
    });
    d.status = "agreed";
    d._why = (d._why ? d._why + " | " : "") + `${when} Malta, Ryan saved roles on insite: ` + (changes.length ? changes.join("; ") : "calls agreed as they were") + ".";
    return d;
  }
  /* Depth by position (30 Nov, Ryan): same counting rule as model/calls_coverage.py position_table. Named = anchor / core /
     rotation with a range max above 0 and usable (not Out, 25%+ to play). Covers = sum of max; every lineup needs 1 per position,
     so under 15 is short. 'Tight' (under TIGHT) is a display choice only. */
  const TIGHT = 23;
  function rlDepth(st, rowBy) {
    return ROLES.map(pos => {
      const players = [...st.p].filter(([n, x]) => x.role !== "banned" && rowBy[n] && rowBy[n].pos === pos).map(([n, x]) => {
        const row = rowBy[n], out = row.out === true || (row.pp != null && row.pp < 0.25) || row.el === false;
        const r = ranged(x.role) ? rlRange(st, x) : null, max = r && !out && Number.isInteger(r[1]) ? Math.max(0, Math.min(NE, r[1])) : 0;
        const min = max && Number.isInteger(r[0]) ? Math.max(0, Math.min(max, r[0])) : 0;
        return { name: n, role: x.role, price: row.price, out, max, min };
      }).sort((a, b) => ["anchor", "core", "rotation", "other"].indexOf(a.role) - ["anchor", "core", "rotation", "other"].indexOf(b.role) || (b.price || 0) - (a.price || 0));
      const named = players.filter(x => x.max > 0).length, covers = players.reduce((t, x) => t + x.max, 0);
      return { pos, players, named, covers, state: covers < NE ? "short" : covers < TIGHT ? "tight" : "ok" };
    });
  }
  function rlDepthHTML(st, rowBy) {
    const d = rlDepth(st, rowBy), total = d.reduce((t, x) => t + x.named, 0), short = d.filter(x => x.state === "short").map(x => x.pos);
    const chip = x => `<li class="dp-p r-${x.role}${x.out ? " out" : ""}">${esc(x.name)} <small>${x.price != null ? f1(x.price) : "?"}${x.out ? " · out" : x.role === "other" ? " · not placed" : " · ≤" + x.max}</small></li>`;
    return `<h3 class="h3">Depth by position</h3>
      <p class="note${short.length ? " down" : ""}">${short.length ? "✗ Short at " + short.join(", ") + ": the build would fill those spots with players you did not name." : "Every position can be covered."} Named players: <b>${total}</b> (rule: about 15 at most).</p>
      <div class="dp">${d.map(x => `<div class="dp-row ${x.state}" data-dp="${x.pos}"><div class="dp-head"><b>${x.pos}</b><span class="dp-state">${{ short: "Short", tight: "Tight", ok: "OK" }[x.state]}</span>
          <span class="dp-num">${x.named} named · covers ${x.covers} · need ${NE}</span></div>
        <div class="dp-bar"><i style="width:${Math.min(100, Math.round(100 * x.covers / (3 * NE)))}%"></i></div>
        ${x.players.length ? `<ul>${x.players.map(chip).join("")}</ul>` : `<p class="empty">Nobody.</p>`}</div>`).join("")}</div>
      <p class="legend dp-key"><span class="dp-p r-anchor">anchor</span><span class="dp-p r-core">core</span><span class="dp-p r-rotation">rotation</span><span class="dp-p r-other">not placed (not counted)</span></p>
      <p class="note">≤ = most lineups he can be in. Bar mark = the 15 needed. Tight = under ${TIGHT}. This checks positions only: price and the other limits are on the Preview tab and in the rebuild.</p>`;
  }
  // 30 Nov (Ryan): how much of each position's 15 the minimums (lower end of each range) already take
  function rlFillHTML(st, rowBy) {
    const d = rlDepth(st, rowBy);
    let all = 0; st.p.forEach((x, n) => { const r = rowBy[n]; if (ranged(x.role) && r && !(r.out === true || (r.pp != null && r.pp < 0.25) || r.el === false)) all += rlRange(st, x)[0] || 0; });
    // the 2 free slots a lineup (SLOTS - 5 positions): taken by minimums above 15 at a position
    const FREE = NE * (SLOTS - ROLES.length);
    const ex = d.map(x => ({ pos: x.pos, lo: Math.max(0, x.players.reduce((t, q) => t + q.min, 0) - NE), can: Math.max(0, Math.min(3 * NE, x.covers) - NE) }));
    const exLo = ex.reduce((t, x) => t + x.lo, 0), exCan = ex.reduce((t, x) => t + x.can, 0), exScale = Math.max(FREE, exLo);
    const exW = v => (100 * v / exScale).toFixed(2) + "%", exReach = Math.max(0, Math.min(FREE, exCan) - exLo);
    const free = `<div class="fl-row free" data-fl="free"><div class="dp-head"><b>2 free slots</b><span class="dp-num">${exLo} of ${FREE} taken · ${exLo > FREE ? (exLo - FREE) + " too many" : (FREE - exLo) + " open"} · can reach ${Math.min(FREE, exCan)}</span></div>
        <div class="fl-bar">${ex.filter(x => x.lo).map(x => `<i class="r-free" style="width:${exW(x.lo)}">${x.pos} ${x.lo}</i>`).join("")}${exReach ? `<i class="reach" style="width:${exW(exReach)}"></i>` : ""}${exScale > FREE ? `<em style="left:${exW(FREE)}"></em>` : ""}</div>
        <p class="fl-who">${exLo > FREE ? "✗ Minimums need more free slots than exist: lower some." : exLo ? "Used by: " + ex.filter(x => x.lo).map(x => `${x.pos} ${x.lo} (minimums above ${NE})`).join(" · ") : "No position's minimums go above 15, so all are open."}</p></div>`;
    return `<h3 class="h3">Filled by your minimums (of ${NE} per position + ${FREE} free)</h3>
      <div class="fl">${d.map(x => {
        const set = x.players.filter(q => q.min > 0), lo = set.reduce((t, q) => t + q.min, 0), scale = Math.max(NE, lo);
        const w = v => (100 * v / scale).toFixed(2) + "%";
        const reach = Math.max(0, Math.min(NE, x.covers) - lo);
        return `<div class="fl-row" data-fl="${x.pos}"><div class="dp-head"><b>${x.pos}</b><span class="dp-num">${lo} of ${NE} taken · ${lo < NE ? (NE - lo) + " open" : lo > NE ? (lo - NE) + " in a second slot" : "full"} · can reach ${x.covers}</span></div>
          <div class="fl-bar">${set.map(q => `<i class="r-${q.role}" style="width:${w(q.min)}" title="${esc(q.name)} ${q.min}">${q.min}</i>`).join("")}${reach ? `<i class="reach" style="width:${w(reach)}"></i>` : ""}${scale > NE ? `<em style="left:${w(NE)}"></em>` : ""}</div>
          <p class="fl-who">${set.length ? set.map(q => `${esc(q.name)} ${q.min}`).join(" · ") : "No minimum set."}</p></div>`;
      }).join("")}${free}</div>
      <p class="note">Each lineup = 1 PG, SG, SF, PF, C + 2 free (any position, max 3 of one). Solid = guaranteed by a minimum. Striped = could still be filled by your named players' upper ends. Empty = nobody you named can fill it. All positions: minimums take <b data-fl-all>${all}</b> of ${NE * SLOTS} spots.</p>`;
  }
  function rlRow(st, name, rowBy) {
    const x = st.p.get(name), row = rowBy[name] || {};
    const num = (i, label) => `<input type="number" inputmode="numeric" min="0" max="${NE}" data-rl-own="${i}" data-n="${esc(name)}" value="${x.own ? x.own[i] : ""}" placeholder="${st.ranges[x.role][i]}" aria-label="${esc(name)} ${label}">`;
    return `<li class="rl-p"><div class="rl-who"><button type="button" class="pn" data-pn="${esc(name)}">${esc(name)}</button>
        <small class="dim">${esc(row.team || "not in pool")}${row.price != null ? ` · ${f1(row.price)}M` : ""}${row.q != null ? ` · proj ${f1(row.q)}` : ""}${row.pp != null && row.pp < 1 ? ` · <b class="down">plays ${Math.round(row.pp * 100)}%</b>` : ""}</small></div>
      <div class="rl-set"><select data-rl-role data-n="${esc(name)}" aria-label="${esc(name)} role">${RL_ROLES.map(([k, l]) => `<option value="${k}"${k === x.role ? " selected" : ""}>${l}</option>`).join("")}</select>
        ${ranged(x.role) ? `<span class="rl-rng">${num(0, "min")}–${num(1, "max")}</span>` : ""}</div></li>`;
  }
  function rlHTML(st, rowBy) {
    const inp = (r, i) => `<input type="number" inputmode="numeric" min="0" max="${NE}" data-rl-r="${r}" data-i="${i}" value="${st.ranges[r][i]}" aria-label="${roleName(r)} ${i ? "max" : "min"}">`;
    const names = role => [...st.p].filter(([, x]) => x.role === role).map(([n]) => n)
      .sort((a, b) => ((rowBy[b] || {}).q || 0) - ((rowBy[a] || {}).q || 0));
    const list = role => names(role).length ? `<ul class="rl-list">${names(role).map(n => rlRow(st, n, rowBy)).join("")}</ul>` : `<p class="empty">Nobody.</p>`;
    const c = rlCheck(st, rowBy), ch = rlChanges(st);
    return `<fieldset class="rl-comp"><legend>Composition (lineups out of ${NE})</legend>
        ${["anchor", "core", "rotation"].map(r => `<label><span class="chip b-${r === "rotation" ? "range" : r}">${roleName(r)}</span> <span class="rl-rng">${inp(r, 0)}–${inp(r, 1)}</span></label>`).join("")}
        <label><span class="chip b-unnamed">Other</span> <span class="rl-rng">max <input type="number" inputmode="numeric" min="0" max="${NE}" id="rl-other" value="${st.other}" aria-label="Other max"></span></label></fieldset>
      ${rlDepthHTML(st, rowBy)}
      ${rlFillHTML(st, rowBy)}
      <p class="note">Each player follows his role's range. Fill his own two boxes only to differ; clear both to follow again.</p>
      ${[["anchor", "Anchors"], ["core", "Core"], ["rotation", "Rotation"]].map(([r, l]) => `<h3 class="h3">${l} (${names(r).length})</h3>${list(r)}`).join("")}
      <h3 class="h3">Other: shortlisted, not placed (${names("other").length})</h3>${list("other")}
      <details class="raw" data-rl-ban${st.banOpen ? " open" : ""}><summary>Banned (${names("banned").length})</summary>${list("banned")}</details>
      <form class="rq-add" onsubmit="return false"><label>Add another player from the pool <input id="rl-add" list="rl-dl" placeholder="start typing a name" autocomplete="off"></label>
        <datalist id="rl-dl">${Object.keys(rowBy).filter(n => !st.p.has(n)).sort().map(n => `<option value="${esc(n)}">`).join("")}</datalist><button type="button" id="rl-addb">Add</button></form>
      <p class="note">Minimums use <b>${c.lo}</b> of ${NE * SLOTS} roster spots.</p>
      ${c.err.map(x => `<p class="note down">✗ ${esc(x)}</p>`).join("")}${c.warn.map(x => `<p class="note warn-t">! ${esc(x)}</p>`).join("")}
      ${ch.length ? `<p class="note">Not saved: ${ch.map(esc).join("; ")}</p>` : ""}
      <p><button type="button" class="primary" id="rl-save"${c.err.length ? " disabled" : ""}>Save as agreed + rebuild</button>
        ${ch.length ? `<button type="button" id="rl-undo">Undo changes</button>` : ""} <span class="note" id="rl-msg" role="status">${esc(st.msg || "")}</span></p>
      <p class="note">Saving makes these your agreed calls: no chat checks them first. Price, underdog and stack limits are only checked by the rebuild; read Checks afterwards.</p>`;
  }
  async function rlMount(info, lab, rowBy, lock) {
    const el = document.getElementById("rl-body"); if (!el) return;
    const here = () => document.getElementById("rl-body") === el;
    if (!GH.token()) { el.innerHTML = `<p class="note">Add your token on <a href="#settings">Settings</a> to set roles.</p>`; return; }
    if (!lock || Date.now() >= Date.parse(lock) - RB_MARGIN) { el.innerHTML = `<p class="note">${lock ? "Roles are closed from 5 min before first tip." : "No lock time on this slate: roles are closed."}</p>`; return; }
    const file = "analysis/" + info.id + "/calls.json";
    BV.roles = BV.roles || {};
    let st = BV.roles[info.id];
    try {
      if (!st || !rlChanges(st).length) {   // nothing unsaved: read the latest calls
        const g = await GH.get(file);
        if (!g.text) { if (here()) el.innerHTML = `<p class="empty">No calls.json yet: the first calls of a slate are drafted in a chat.</p>`; return; }
        const added = st ? st.added : [], msg = st ? st.msg : "";
        st = BV.roles[info.id] = rlFrom(JSON.parse(g.text), g.sha); st.added = added || []; st.msg = msg;
      }
      const stars = await shortLoad(info.id, slShortKey(info));
      [...stars, ...(st.added || [])].forEach(n => { if (rowBy[n] && !st.p.has(n)) st.p.set(n, { role: "other", own: null }); });
      if (SH[info.id] && SH[info.id].err) st.msg = "Could not read the shortlist: " + SH[info.id].err;
    } catch (e) { if (here()) el.innerHTML = `<p class="note warn-t">Could not read calls.json: ${esc(e.message)} Reload to try again.</p>`; return; }
    if (!here()) return;
    const draw = () => {
      const y = window.scrollY;
      el.innerHTML = rlHTML(st, rowBy); window.scrollTo(0, y);
      const int = v => v === "" ? NaN : Number(v);
      el.querySelectorAll("[data-rl-r]").forEach(x => x.addEventListener("change", () => { st.ranges[x.dataset.rlR][+x.dataset.i] = int(x.value); draw(); }));
      el.querySelector("#rl-other").addEventListener("change", ev => { st.other = int(ev.target.value); draw(); });
      el.querySelectorAll("[data-rl-role]").forEach(x => x.addEventListener("change", () => { st.p.set(x.dataset.n, { role: x.value, own: null }); st.msg = ""; draw(); }));
      el.querySelectorAll("[data-rl-own]").forEach(x => x.addEventListener("change", () => {
        const p = st.p.get(x.dataset.n), i = +x.dataset.rlOwn;
        const two = [...el.querySelectorAll("[data-rl-own]")].filter(y2 => y2.dataset.n === x.dataset.n);
        if (two.every(t => t.value === "")) p.own = null;
        else { p.own = (p.own || st.ranges[p.role]).slice(); p.own[i] = x.value === "" ? st.ranges[p.role][i] : int(x.value); }
        draw();
      }));
      el.querySelector("[data-rl-ban]").addEventListener("toggle", ev => { st.banOpen = ev.target.open; });
      el.querySelector("#rl-addb").addEventListener("click", () => {
        const v = el.querySelector("#rl-add").value.trim();
        if (!rowBy[v]) { el.querySelector("#rl-msg").textContent = "Pick a name from the list (the pool for this slate)."; return; }
        if (!st.p.has(v)) st.p.set(v, { role: "other", own: null });
        (st.added = st.added || []).push(v); draw();
      });
      const undo = el.querySelector("#rl-undo"); if (undo) undo.addEventListener("click", () => { BV.roles[info.id] = null; rlMount(info, lab, rowBy, lock); });
      el.querySelector("#rl-save").addEventListener("click", async () => {
        const ch = rlChanges(st);
        if (!confirm(`Save as your agreed calls and rebuild the 15 for ${info.label}?\n\n${ch.length ? ch.join("\n") : "No changes: this agrees the calls as they are."}\n\nLineups you already typed may change.`)) return;
        const btn = el.querySelector("#rl-save"), msg = el.querySelector("#rl-msg");
        btn.disabled = true; msg.textContent = "Saving…";
        try {
          const d = rlApply(st, mt(nowIso()));
          const sha = await GH.put(file, JSON.stringify(d, null, 1) + "\n", `insite: ${info.label} roles (${ch.length} change(s), agreed)`, st.sha);
          const added = st.added;
          st = BV.roles[info.id] = rlFrom(d, sha); st.added = added; st.msg = "Saved. Rebuild started: see Rebuild above.";
          added.concat(store.get(slShortKey(info), [])).forEach(n => { if (rowBy[n] && !st.p.has(n)) st.p.set(n, { role: "other", own: null }); });
        } catch (e) { msg.textContent = "Not saved: " + e.message; btn.disabled = false; return; }
        draw();
        const rb = document.getElementById("rb"); if (rb) rb.scrollIntoView({ block: "start" });
        rbStart(info, lab, true);
      });
    };
    draw();
  }

  /* ---------- S2 (PLAN 5.12, 15 Nov): Ryan's requests on the Build tab -> analysis/<slate>/review.json ----------
     More / Less / Remove on the 15, Include on 'considered' or any pool player, a roster box. Requests queue on this device
     (storage) until Send to chat; Send reads review.json again and appends, so a verdict the chat wrote is never lost.
     A pre-slate chat checks each one (model/review.py) and writes the verdict; the page reads review.json from GitHub
     when it has a token (a verdict shows at once, not after the next site build). Direct edits are in Roles (above). */
  const RQ_KIND = { more: "More", less: "Less", remove: "Remove", include: "Include", roster: "Roster" };
  const rqKey = info => "b.q." + info.id;
  const rqFile = info => "analysis/" + info.id + "/review.json";
  const rqQueue = info => store.get(rqKey(info), []);
  function rqVerdict(r) {
    const v = r.verdict;
    if (!v) return `<span class="chip dtd">waiting for chat</span>`;
    const c = { agree: ["ok", "agree"], half: ["dtd", "half"], disagree: ["out", "disagree"] }[v.call] || ["mute", esc(v.call)];
    return `<span class="chip ${c[0]}">${c[1]}${v.lo != null ? " " + v.lo + "-" + v.hi : ""}</span>`;
  }
  function rqList(info, b) {
    const rv = BV.review[info.id] || b.review || { requests: [], problems: [] };
    const q = rqQueue(info);
    const sent = (rv.requests || []).slice().reverse().map(r => `<li class="rq"><div><b>${RQ_KIND[r.kind] || esc(r.kind)}${r.player ? " " + esc(r.player) : ""}</b> ${rqVerdict(r)}</div>
        ${r.note ? `<small class="dim">You: ${esc(r.note)}</small>` : ""}${r.verdict ? `<small class="rsn">${esc(r.verdict.reason)}</small>` : ""}<small class="dim">${esc(mt(r.at))} Malta</small></li>`).join("");
    const queued = q.map((r, i) => `<li class="rq q"><div><b>${RQ_KIND[r.kind]}${r.player ? " " + esc(r.player) : ""}</b> <span class="chip mute">not sent</span> <button type="button" class="lnk" data-rqdel="${i}">remove</button></div>${r.note ? `<small class="dim">You: ${esc(r.note)}</small>` : ""}</li>`).join("");
    return `${(rv.problems || []).map(x => `<p class="note warn-t">${esc(x)}</p>`).join("")}
      ${queued ? `<ul class="rqs">${queued}</ul>` : ""}${sent ? `<h3 class="h3">Sent</h3><ul class="rqs">${sent}</ul>` : ""}
      ${!queued && !sent ? `<p class="empty">No requests yet.</p>` : ""}`;
  }
  function rqPanel(info, b, lock, locked, res) {
    if (res || locked) return `<section id="b-req" class="bsec"><div class="sec-head"><div><h2>Your requests</h2><p class="sub">${res ? "Games played." : "Locked."} Requests are closed.</p></div></div><div id="rq-list">${rqList(info, b)}</div></section>`;
    const inUse = new Set(b.calls.filter(c => c.used > 0).map(c => c.name));
    const pool = (BV.pool[info.id] || []).filter(n => !inUse.has(n));
    const q = rqQueue(info);
    return `<section id="b-req" class="bsec"><div class="sec-head"><div><h2>Your requests</h2>
      <p class="sub">For a second opinion: a chat checks each request against the data and answers here (agree / half / disagree + a range). To change the calls yourself, use Roles. Tap More / Less / Remove in The ${b.n_entries} above, Include on a 'considered' player, or add one below.</p></div></div>
      ${!GH.token() ? `<p class="note">Add your token on <a href="#settings">Settings</a> to send requests.</p>` : ""}
      <form class="rq-add" onsubmit="return false"><label>Include a player from the pool <input id="rq-pl" list="rq-dl" placeholder="start typing a name" autocomplete="off"></label>
        <datalist id="rq-dl">${pool.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
        <button type="button" id="rq-inc">Include…</button></form>
      <form class="rq-add" onsubmit="return false"><label>Roster comment (teams, games, stacks) <textarea id="rq-ro" rows="2" placeholder="e.g. too many from DEN-MIN; want one more from OKC"></textarea></label>
        <button type="button" id="rq-roadd">Add comment</button></form>
      <div id="rq-list">${rqList(info, b)}</div>
      <p><button type="button" class="primary" id="rq-send"${q.length && GH.token() ? "" : " disabled"}>Send to chat${q.length ? " (" + q.length + ")" : ""}</button> <span id="rq-msg" class="note"></span></p>
      <p class="note">A request waits until a chat reads it (pre-slate step 5). Near lock, ask in the chat as well.</p></section>`;
  }
  function rqAsk(info, kind, player, rerender) {   // small dialog in #pp: note, then queue
    const pp = document.getElementById("pp");
    const title = kind === "include" ? `Include ${esc(player)}` : `${RQ_KIND[kind]} ${esc(player)}`;
    const hint = { more: "How many more lineups, and why?", less: "How many fewer, and why?", remove: "Why take him out?", include: "How many lineups (of 15), and why?" }[kind];
    pp.innerHTML = `<div class="pp-card" role="dialog" aria-modal="true" aria-label="${title}"><div class="pp-h"><div><h2>${title}</h2><p class="sub">Queued on this device until you press Send to chat.</p></div><button type="button" class="pp-x" data-ppx aria-label="Close">✕</button></div>
      <label class="rq-lab">${hint}<textarea id="rq-note" rows="3"></textarea></label>
      <p><button type="button" class="primary" id="rq-ok">Add request</button> <button type="button" data-ppx>Cancel</button></p></div>`;
    pp.hidden = false;
    document.getElementById("rq-note").focus();
    document.getElementById("rq-ok").addEventListener("click", () => {
      const q = rqQueue(info).filter(r => !(r.kind === kind && r.player === player));
      q.push({ kind, player, note: document.getElementById("rq-note").value.trim(), by: "Ryan", at: nowIso() });
      store.set(rqKey(info), q); pp.hidden = true; pp.innerHTML = ""; rerender();
    });
  }
  async function rqSend(info, rerender) {
    const q = rqQueue(info), msg = document.getElementById("rq-msg"), btn = document.getElementById("rq-send");
    if (!q.length) return;
    btn.disabled = true; msg.textContent = "Saving…";
    try {
      const cur = await GH.get(rqFile(info));
      const d = cur.text ? JSON.parse(cur.text) : { slate: info.id, requests: [] };
      if (!Array.isArray(d.requests)) throw new Error("review.json on GitHub is not in the expected shape. Open a chat.");
      const stamp = nowIso().replace(/[-:]/g, "");
      q.forEach((r, i) => d.requests.push({ id: `r-${stamp}-${d.requests.length + 1}`, kind: r.kind, player: r.player || null, note: r.note || "", by: "Ryan", at: r.at, status: "open", verdict: null }));
      await GH.put(rqFile(info), JSON.stringify(d, null, 1) + "\n", `insite: ${info.label} requests (${q.length})`, cur.sha);
      BV.review[info.id] = { requests: d.requests, problems: [] };
      store.set(rqKey(info), []);
      rerender();
    } catch (e) { msg.textContent = "Not saved: " + e.message + " Your requests are still here."; btn.disabled = false; }
  }
  async function rqRefresh(info, b, rerenderList) {   // verdicts from GitHub, not the site build
    if (!GH.token()) return;
    try {
      const f = await GH.get(rqFile(info));
      if (f.text) { const d = JSON.parse(f.text); if (Array.isArray(d.requests)) { BV.review[info.id] = { requests: d.requests, problems: [] }; rerenderList(); } }
    } catch (e) { /* offline or no access: the site copy stays */ }
  }

  /* ---------- Preview (28 Nov, Ryan): PREVIEW.md from model/slate_preview.py = slate type, build guidance, fixtures,
     Claude's proposals by role (reason + risk), checks for Ryan, the 15 against the type. Read only. */
  async function renderPreview(lab) {
    await loadSlates();
    const withP = SLATES.filter(s => s.preview);
    if (!withP.length) { app.innerHTML = shell("preview", "Preview") + `<main class="wrap"><p>No slate preview yet. A pre-slate chat runs model/slate_preview.py and pushes PREVIEW.md.</p></main>`; return; }
    if (lab && !byLabel(lab)) { app.innerHTML = shell("preview", "Preview") + `<main class="wrap"><p>No slate "${esc(lab)}". <a href="#preview">Current slate</a></p></main>`; return; }
    const info = (lab && byLabel(lab)) || withP.find(isLive) || withP[0];
    app.innerHTML = shell("preview", "Preview") + `<main class="wrap"><p class="loading">Loading ${esc(info.label)}…</p></main>`;
    let d;
    try { d = await loadSlate(info.id); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load this slate (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (location.hash !== "#preview" && location.hash !== "#preview-" + String(lab || "").toLowerCase()) return;
    const picker = `<label class="pick">Slate<select id="pv-pick">${SLATES.filter(s => s.preview).map(s => `<option value="${esc(s.label)}"${s.id === info.id ? " selected" : ""}>${esc(slateLabel(s))}</option>`).join("")}</select></label>`;
    app.innerHTML = shell("preview", "Preview " + info.label) + `<main class="wrap"><section><div class="sec-head"><div><h1>Preview ${esc(info.label)}</h1>
      <p class="sub">Slate type, build guidance, fixtures and Claude's proposals, as the last pre-slate chat saved them (PREVIEW.md). Ryan decides every call.</p></div>${picker}</div>
      <div class="md">${d.preview ? md(d.preview) : '<p class="empty">No preview for this slate.</p>'}</div></section></main>`;
    const sel = document.getElementById("pv-pick");
    if (sel) sel.addEventListener("change", () => { location.hash = "#preview-" + sel.value.toLowerCase(); });
  }

  async function renderBuild(lab) {
    await loadSlates();
    const withB = SLATES.filter(s => s.build);
    if (!withB.length) { app.innerHTML = shell("build", "Build") + `<main class="wrap"><p>No slate with a build yet. A pre-slate chat writes calls.json and runs build_all (PROCESS.md).</p></main>`; return; }
    if (lab && !byLabel(lab)) { app.innerHTML = shell("build", "Build") + `<main class="wrap"><p>No slate "${esc(lab)}". <a href="#build">Current slate</a></p></main>`; return; }
    const info = (lab && byLabel(lab)) || withB.find(isLive) || withB[0];
    app.innerHTML = shell("build", "Build") + `<main class="wrap"><p class="loading">Loading ${esc(info.label)}…</p></main>`;
    let d;
    try { d = await loadSlate(info.id); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load this slate (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (location.hash !== "#build" && location.hash !== "#build-" + String(lab || "").toLowerCase()) return;
    const b = d.build;
    const picker = `<label class="pick">Slate<select id="b-pick">${SLATES.map(s => `<option value="${esc(s.label)}"${s.id === info.id ? " selected" : ""}>${esc(slateLabel(s))}${s.build ? "" : " · no build"}</option>`).join("")}</select></label>`;
    const head = `<section><div class="sec-head"><div><h1>Build ${esc(info.label)}</h1>
      <p class="sub">The PROCESS.md files for this slate, as the last chat saved them. Calls are drafted in the pre-slate chat; you can change them in Roles. Rebuild re-runs them on fresh injury news.</p></div>${picker}</div>`;
    if (!b) {
      app.innerHTML = shell("build", "Build " + info.label) + `<main class="wrap">${head}<p class="empty">No calls.json or entry list in this slate folder (before the PROCESS.md workflow, or not built yet).</p></section></main>`;
      bindPick(); return;
    }
    const res = info.results, lock = (info.live && info.live.lock) || info.lock_utc;
    const locked = lock && Date.now() >= Date.parse(lock);
    const ck = b.check;
    const toLock = lock ? Date.parse(lock) - Date.now() : null;
    const gate = !ck ? `<span class="chip mute">no check</span>` : `<span class="chip ${ck.ok ? "ok" : "out"}">${ck.ok ? "passed" : "FAILED"}</span>`;
    const st = b.status === "agreed" ? `<span class="chip ok">agreed</span>` : b.status ? `<span class="chip dtd">${esc(b.status)}</span>` : "—";
    const facts = [["Calls", st], ["Checks", gate], ["Checked", ck && ck.stamp ? esc(mt(ck.stamp)) + " Malta" : "—"],
                   ["Lock", lock ? esc(mt(lock)) + " Malta" : "—"], ["Lineups", b.n_entries], ["Players", b.n_players]]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
    // S1 (15 Nov): one status line in plain words, then only the warnings it does not already say
    const hm = ms => { const m = Math.max(0, Math.round(ms / 60e3)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
    const hasTy = Object.keys(b.typing || {}).length > 0;
    const status = res ? ["done", "Games played. Actual scores are shown next to the projections."]
      : locked ? ["done", `Locked ${esc(mt(lock))} Malta. Nothing can change now.`]
      : ck && !ck.ok ? ["bad", "Checks FAILED. Do not enter from this set: open a chat to fix it."]
      : b.status !== "agreed" ? ["wait", `Draft. Waiting for your review: the calls are not agreed yet${b.status ? ` (status '${esc(b.status)}')` : ""}.`]
      : !ck ? ["wait", "Calls agreed. Checks not run yet."]
      : !hasTy ? ["wait", "Calls agreed, checks passed. Typing list not written yet."]
      : ["go", `Calls agreed, checks passed: ready to enter.${toLock != null ? ` Lock in ${hm(toLock)} (${esc(mt(lock))} Malta).` : ""}`];
    const warns = [];
    if (ck && ck.after_lock) warns.push(`The check record was written after lock: it does not show the state at lock. Check LOG.md.`);
    if (!locked && lock && toLock < 3 * 3600e3 && status[0] !== "bad") warns.push(`Lock in ${hm(toLock)}. Re-check news (PROCESS step 7): press Rebuild or open a chat.`);

    const pn = (n, extra) => `<button type="button" class="pn" data-pn="${esc(n)}">${esc(n)}</button>${extra || ""}`;
    // typing list: the chat's entries_input*.md, step by step
    const tags = Object.keys(b.typing || {});
    if (!tags.includes(BV.typing)) BV.typing = tags[0];
    const ty = b.typing[BV.typing];
    const steps = !ty ? `<p class="empty">No entries_input.md yet: a chat runs model/entry_input.py once the calls are locked.</p>` : `
      ${ty.intro.filter(x => !x.startsWith("Slots:")).map(x => `<p class="note">${esc(x)}</p>`).join("")}
      <ol class="steps">${ty.steps.map(s => {
        const ln = b.lineups.find(l => l.e === s.entry);
        const full = BV.full || s.n === 1;
        return `<li class="step${s.enter ? " enter" : ""}"><div class="st-h"><b>Step ${s.n} · Entry ${s.entry}</b>${s.enter ? ` <span class="chip ok">ENTER</span>` : ""}<span class="dim">${esc(s.head)}${ln && res && ln.act != null ? ` · actual ${f1(ln.act)}` : ""}</span></div>
          ${s.n === 1 ? `<p class="dim">Full lineup.</p>` : `<div class="chg">${s.out.map(x => `<span class="c-out">OUT ${esc(x)}</span>`).join("")}${s.inn.map(x => `<span class="c-in">IN ${esc(x)}</span>`).join("")}${s.move.map(x => `<span class="c-mv">MOVE ${esc(x)}</span>`).join("")}${!s.out.length && !s.inn.length && !s.move.length ? `<span class="dim">${esc(s.change)}</span>` : ""}</div>`}
          ${full ? `<table class="slots"><tbody>${s.slots.map(x => `<tr><th>${x.slot}</th><td>${pn(x.name)}</td><td class="dim">${esc(x.team)} · ${esc(x.pos)}</td><td class="n">${f1(x.price)}</td></tr>`).join("")}</tbody></table>` : ""}</li>`;
      }).join("")}</ol>${ty.total ? `<p class="note">${esc(ty.total)}</p>` : ""}`;
    const tySeg = tags.length > 1 ? `<div class="seg" role="group" aria-label="Comp">${tags.map(t => `<button type="button" data-ty="${esc(t)}" aria-pressed="${t === BV.typing}">${esc(t === "main" ? "Main comp" : t[0].toUpperCase() + t.slice(1))}</button>`).join("")}</div>` : "";
    const fullBtn = `<label class="chk"><input type="checkbox" id="b-full"${BV.full ? " checked" : ""}> Full lineup at every step</label>`;

    // the 15: exposure bars against the call ranges
    const N = b.n_entries || 1;
    const canAsk = !res && !locked;
    const xrows = b.calls.filter(c => c.used > 0 || c.tier === "anchor" || c.tier === "core").sort((x, y) => y.used - x.used || x.name.localeCompare(y.name));
    const bar = c => { const lo = c.lo == null ? null : c.lo / N * 100, hi = c.hi == null ? null : c.hi / N * 100;
      return `<span class="xbar" title="${c.used} of ${N}${c.lo != null ? `; range ${c.lo}-${c.hi}` : ""}">${lo != null ? `<i class="rng" style="left:${lo}%;width:${Math.max(hi - lo, 1)}%"></i>` : ""}<i class="fill t-${c.tier}" style="width:${c.used / N * 100}%"></i></span>`; };
    const expo = `<div class="tbl-wrap"><table><thead><tr><th>Player</th><th class="n">In</th><th>Share</th><th class="n">Proj</th>${res ? '<th class="n">Actual</th>' : ""}${canAsk ? "<th>Ask</th>" : ""}</tr></thead><tbody>
      ${xrows.map(c => `<tr><td><span class="chip b-${c.tier}" title="${TIERB[c.tier]}">${TIERB[c.tier][0]}</span> ${pn(c.name, c.origin === "Ryan" ? ` <small class="dim">· Ryan</small>` : "")}</td>
        <td class="n${c.ok === false ? " bad-t" : ""}">${c.used}${c.lo != null ? `<small class="dim"> ${c.lo}-${c.hi}</small>` : ""}</td><td>${bar(c)}</td><td class="n">${f1(c.q)}</td>${res ? `<td class="n">${c.act == null ? "—" : f1(c.act)}</td>` : ""}${canAsk ? `<td class="ask">${c.used > 0 ? ["more", "less", "remove"].map(k => `<button type="button" class="rqb" data-rq="${k}" data-rqp="${esc(c.name)}">${RQ_KIND[k]}</button>`).join("") : `<button type="button" class="rqb" data-rq="include" data-rqp="${esc(c.name)}">Include</button>`}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
    const lineups = `<div class="entries">${b.lineups.map(l => `<div class="entry${l.enter ? " on" : ""}"><h3><span>Entry ${l.e}${l.enter ? ` <span class="chip ok">enter</span>` : ""}</span><small class="dim">${f1(l.price)}M · proj ${f1(l.q)}${res && l.act != null ? ` · <b>${f1(l.act)}</b>` : ""}</small></h3>
      <ol>${l.players.map(p => `<li>${pn(p.name)} <span class="dim">${esc(p.pos)} ${esc(p.team)} ${f1(p.price)}</span>${res ? ` <span class="num">${p.act == null ? (p.dnp ? "DNP" : "—") : f1(p.act)}</span>` : ""}</li>`).join("")}</ol></div>`).join("")}</div>`;

    // by game (S1): roster spots of the n x 7 per game, against the market
    const fav = g => g.spread == null ? "—" : g.spread === 0 ? "even" : g.spread > 0 ? `${esc(g.away)} by ${f1(g.spread)}` : `${esc(g.home)} by ${f1(-g.spread)}`;
    const games = b.games || [], spots = b.lineups.reduce((a, l) => a + l.players.length, 0);
    const byGame = !games.length ? `<p class="empty">No games list.</p>` : `<div class="tbl-wrap"><table class="bg"><thead><tr><th>Game</th><th class="n">Spots</th><th>Market</th></tr></thead><tbody>
      ${games.map(g => `<tr><td><b>${esc(g.away)} @ ${esc(g.home)}</b>${g.tip ? ` <small class="dim">${esc(g.tip)}</small>` : ""}<br><small class="dim">${esc(g.away)} ${g.n_away} · ${esc(g.home)} ${g.n_home}</small></td>
        <td class="n"><b>${g.n}</b> <small class="dim">${Math.round(g.share)}%</small><br><span class="xbar"><i class="fill" style="width:${g.share}%"></i></span></td>
        <td>${g.total == null ? "—" : `total ${f1(g.total)}`}<br><small>${fav(g)}</small>${g.flag ? `<br><small class="dim">${esc(g.flag)}</small>` : ""}</td></tr>`).join("")}</tbody></table></div>
      <p class="note">Spots = players from that game across all ${N} lineups (${spots} spots). An even split would be ${games.length ? Math.round(100 / games.length) : "—"}% a game. Market = the game's total points and the favourite (betting lines).</p>`;

    // calls table
    const R = b.rules || {};
    const rl = [R.anchor_range && `anchors ${R.anchor_range.join("-")}`, R.core_range && `core ${R.core_range.join("-")}`, R.rotation_max != null && `other max ${R.rotation_max}`,
                R.max_players && `max ${R.max_players} players`, R.min_one_offs && `${R.min_one_offs}+ one-offs`,
                R.underdog_per_team_max != null && `underdogs ${R.underdog_per_team_max} per team, ${R.underdog_total_max} total`].filter(Boolean).join(" · ");
    const nt = (b.not_together || []).map(x => Array.isArray(x) ? x.join(" + ") : String(x)).join("; ");
    const callRows = b.calls.filter(c => c.tier !== "unnamed");
    const whyLine = c => c.why ? `<small class="rsn">${esc(c.why)}${c.why_src === "auto" ? ` <i class="dim">(auto)</i>` : ""}</small>` : "";
    const calls = `<p class="note">${esc(rl)}${nt ? ` · never together: ${esc(nt)}` : ""}${R.shape_override ? ` · shape override: ${esc(JSON.stringify(R.shape_override))}` : ""}</p>
      <div class="tbl-wrap"><table class="calls"><thead><tr><th>Player</th><th>Call</th><th class="n">Range</th><th class="n">Used</th><th>From</th><th class="n">Proj</th></tr></thead><tbody>
      ${callRows.map(c => `<tr class="${c.tier === "banned" ? "dim" : ""}"><td>${pn(c.name)}${whyLine(c)}</td><td><span class="chip b-${c.tier}">${TIERB[c.tier]}</span>${c.own_range ? ` <small class="dim">own range</small>` : ""}</td>
        <td class="n">${c.lo == null ? "—" : c.lo + "-" + c.hi}</td><td class="n${c.ok === false ? " bad-t" : ""}">${c.used}</td><td>${esc(c.origin || "Claude")}</td><td class="n">${f1(c.q)}</td></tr>`).join("")}</tbody></table></div>
      ${(b.considered || []).length ? `<h3 class="h3">Considered, not used</h3><div class="tbl-wrap"><table class="calls"><thead><tr><th>Player</th><th class="n">Price</th><th class="n">Proj</th>${canAsk ? "<th>Ask</th>" : ""}</tr></thead><tbody>
        ${b.considered.map(c => `<tr><td>${pn(c.name)}${c.why ? `<small class="rsn">${esc(c.why)}</small>` : ""}</td><td class="n">${f1(c.price)}</td><td class="n">${f1(c.q)}</td>${canAsk ? `<td class="ask"><button type="button" class="rqb" data-rq="include" data-rqp="${esc(c.name)}">Include</button></td>` : ""}</tr>`).join("")}</tbody></table></div>` : ""}
      <p class="note">Reasons marked (auto) come from the build notes. A chat writes its own reason per player into calls.json ('notes').</p>
      ${b.why ? `<details class="raw"><summary>The chat's full reasoning (calls.json _why)</summary><p class="why">${esc(b.why).split(" | ").join("<br><br>")}</p></details>` : ""}`;
    const chkList = c => `<ul class="ck">${c.lines.map(x => `<li class="k-${x.k}">${esc(x.t)}</li>`).join("")}</ul>`;
    const plain = (b.plain || []).length ? `<ul class="plain">${b.plain.map(x => `<li class="p-${x.k}"><span aria-hidden="true">${x.k === "ok" ? "✓" : x.k === "warn" ? "!" : "✗"}</span> ${esc(x.t)}</li>`).join("")}</ul>` : "";
    const gates = !ck ? `<p class="empty">No checks yet (build_check.txt).</p>` : `${plain}
      <details class="raw"><summary>Full check log (build_all ${esc(ck.stamp ? mt(ck.stamp) + " Malta" : "")}: ${esc(ck.result || "")})</summary>${chkList(ck)}</details>
      ${b.check_after ? `<details class="raw"><summary>Re-check after lock (${esc(b.check_after.stamp ? mt(b.check_after.stamp) : "")}): ${esc(b.check_after.result || "")}</summary><p class="note">build_all --check-only on post-lock news. A record only: it never changes the 15.</p>${chkList(b.check_after)}</details>` : ""}`;

    const legend = `<p class="b-legend"><b>Anchor</b> = in almost every lineup · <b>Core</b> = about half · <b>Rotation</b> = min-max we set · <b>Other</b> = not named, max ${R.rotation_max != null ? R.rotation_max : 3} · <b>Banned</b> = never. Tap a name for his data.</p>`;
    const secs = (res || locked ? [] : [["b-roles", "Roles"]]).concat([["b-calls", "Calls"], ["b-15", `The ${b.n_entries || 15}`], ["b-games", "By game"], ["b-req", "Requests"], ["b-checks", "Checks"], ["b-typing", "Typing list"]])
      .concat(b.pick ? [["b-pick-sec", "Entry pick"]] : []).concat(b.notes ? [["b-notes", "Notes"]] : []);
    const jump = `<nav class="jump" aria-label="Jump to">${secs.map(([id, l]) => `<button type="button" data-jump="${id}">${l}</button>`).join("")}</nav>`;

    app.innerHTML = shell("build", "Build " + info.label) + `<main class="wrap">${head}
      <p class="status s-${status[0]}" id="b-status">${status[1]}</p>
      <dl class="facts">${facts}</dl>${warns.map(w => `<p class="note warn-t">${w}</p>`).join("")}</section>
      ${jump}${legend}
      ${rbPanel(info, b, lock)}
      ${res || locked ? "" : `<section id="b-roles" class="bsec"><div class="sec-head"><div><h2>Roles</h2><p class="sub">Set how many of the 15 each role gets, then put your shortlisted players in a role.</p></div></div><div id="rl-body"><p class="loading">Loading…</p></div></section>`}
      <section id="b-calls" class="bsec"><div class="sec-head"><div><h2>Calls</h2><p class="sub">calls.json${b.status ? " · " + esc(b.status) : ""}. From = whose call (Ryan or Claude). Under each name: the reason.</p></div></div>${calls}</section>
      <section id="b-15" class="bsec"><div class="sec-head"><div><h2>The ${b.n_entries}</h2><p class="sub">Players by lineups used, against the call range. A / C / R / O = anchor, core, rotation, other; grey band = range. Red = outside its range.</p></div></div>${expo}
        <details class="raw"><summary>All ${b.n_entries} lineups</summary>${lineups}</details></section>
      <section id="b-games" class="bsec"><div class="sec-head"><div><h2>By game</h2><p class="sub">Where the ${spots} roster spots go, next to each game's total points and favourite (betting lines).</p></div></div>${byGame}</section>
      ${rqPanel(info, b, lock, locked, res)}
      <section id="b-checks" class="bsec"><div class="sec-head"><div><h2>Checks</h2><p class="sub">The three checks the build must pass before you enter.</p></div></div>${gates}</section>
      <section id="b-typing" class="bsec"><div class="sec-head"><div><h2>Typing list</h2><p class="sub">Copy the previous lineup, then make only the swaps shown. Slots PG, SG, SF, PF, C, FLEX, FLEX.</p></div>${tySeg}</div>
        <form class="filters" onsubmit="return false">${fullBtn}</form>${steps}</section>
      ${b.pick ? `<section id="b-pick-sec" class="bsec"><div class="sec-head"><div><h2>Entry pick</h2></div></div><pre class="pre">${esc(b.pick)}</pre></section>` : ""}
      ${b.notes ? `<section id="b-notes" class="bsec"><details class="raw md"><summary>Build notes (BUILD_NOTES.md)</summary>${md(b.notes)}</details></section>` : ""}</main>
      <div id="pp" class="pp" hidden></div>`;
    bindPick();
    const hdr = document.querySelector("header.bar"); if (hdr) document.documentElement.style.setProperty("--hdr", hdr.offsetHeight + "px");
    const go = id => { const el = document.getElementById(id); if (el) el.scrollIntoView({ block: "start" }); };
    app.querySelectorAll("[data-jump]").forEach(x => x.addEventListener("click", () => go(x.dataset.jump)));
    // open on Calls before the calls are agreed, on the Typing list from 2 h before lock (once per slate per page load)
    if (!BV.opened[info.id]) {
      BV.opened[info.id] = true;
      const target = res || locked ? null : b.status !== "agreed" ? "b-calls" : (toLock != null && toLock < 2 * 3600e3 && hasTy) ? "b-typing" : null;
      if (target) requestAnimationFrame(() => go(target));
    }
    const rbb = document.getElementById("b-rb"); if (rbb) rbb.addEventListener("click", () => rbStart(info, lab));
    app.querySelectorAll("[data-ty]").forEach(x => x.addEventListener("click", () => { BV.typing = x.dataset.ty; store.set("b.typing", BV.typing); renderBuild(lab); }));
    const fb = document.getElementById("b-full"); if (fb) fb.addEventListener("change", () => { BV.full = fb.checked; store.set("b.full", BV.full); renderBuild(lab); });
    // S2: requests
    BV.pool[info.id] = (d.rows || []).map(r => r.name).filter(Boolean).sort();
    const rerenderAll = () => renderBuild(lab);
    const rerenderList = () => { const el = document.getElementById("rq-list"); if (el) { el.innerHTML = rqList(info, b); rqBindList(); } };
    function rqBindList() {
      app.querySelectorAll("[data-rqdel]").forEach(x => x.addEventListener("click", () => { const q = rqQueue(info); q.splice(+x.dataset.rqdel, 1); store.set(rqKey(info), q); rerenderAll(); }));
    }
    rqBindList();
    app.querySelectorAll("[data-rq]").forEach(x => x.addEventListener("click", () => rqAsk(info, x.dataset.rq, x.dataset.rqp, rerenderAll)));
    const rqInc = document.getElementById("rq-inc");
    if (rqInc) rqInc.addEventListener("click", () => {
      const v = document.getElementById("rq-pl").value.trim();
      if (!(BV.pool[info.id] || []).includes(v)) { document.getElementById("rq-msg").textContent = "Pick a name from the list (the pool for this slate)."; return; }
      rqAsk(info, "include", v, rerenderAll);
    });
    const rqRo = document.getElementById("rq-roadd");
    if (rqRo) rqRo.addEventListener("click", () => {
      const t = document.getElementById("rq-ro").value.trim(); if (!t) return;
      const q = rqQueue(info); q.push({ kind: "roster", player: null, note: t, by: "Ryan", at: nowIso() }); store.set(rqKey(info), q); rerenderAll();
    });
    const rqS = document.getElementById("rq-send"); if (rqS) rqS.addEventListener("click", () => rqSend(info, rerenderAll));
    rqRefresh(info, b, rerenderList);
    // player panel (S1): tap any name
    const rowBy = {}; (d.rows || []).forEach(r => { rowBy[r.name] = r; });
    rlMount(info, lab, rowBy, lock);
    const pp = document.getElementById("pp");
    const closeP = () => { pp.hidden = true; pp.innerHTML = ""; };
    BV.openP = openP; BV.closeP = closeP;
    if (!BV.bound) {   // one listener for the page; it calls the panel of the slate now on screen
      BV.bound = true;
      app.addEventListener("click", e => {
        if (!BV.openP || !document.getElementById("pp")) return;
        const t = e.target.closest("[data-pn]"); if (t) { e.preventDefault(); BV.openP(t.dataset.pn); return; }
        if (e.target.closest("[data-ppx]") || e.target.id === "pp") BV.closeP();
      });
      document.addEventListener("keydown", e => { const q = document.getElementById("pp"); if (e.key === "Escape" && q && !q.hidden) BV.closeP(); });
    }
    function openP(name) {
      const r = rowBy[name] || {}, c = b.calls.find(x => x.name === name), cn = (b.considered || []).find(x => x.name === name);
      const G = (b.g5 || {})[name] || {}, g5 = G.g || [];
      const stat = [r.espn && `ESPN: ${esc(r.espn)}`, r.tag && esc(r.tag), r.pp != null && r.pp < 1 && `chance he plays ${Math.round(r.pp * 100)}%`,
                    r.b2b && `2nd night of a back-to-back (${r.b2b === "H" ? "home" : "away"})`].filter(Boolean);
      const sub = r.pp != null && r.pp < 1 && r.sub ? `If he sits, FanTeam puts in ${esc(r.sub)}${r.sp != null ? ` (sub value ${f1(r.sp)} FP)` : ""}.` : "";
      const call = c ? `<span class="chip b-${c.tier}">${TIERB[c.tier]}</span> ${c.lo == null ? "" : `range ${c.lo}-${c.hi} · `}in ${c.used} of ${N} · from ${esc(c.origin || "Claude")}`
        : cn ? `Considered, not used` : `Not in the calls`;
      const why = c ? c.why : cn ? cn.why : null;
      pp.innerHTML = `<div class="pp-card" role="dialog" aria-modal="true" aria-label="${esc(name)}">
        <div class="pp-h"><div><h2>${esc(name)}</h2><p class="sub">${esc(r.pos || (c && c.team) || "")} · ${esc(r.team || (c && c.team) || (cn && cn.team) || "")} · ${f1(r.price != null ? r.price : (c && c.price))}M${r.out ? ` · <span class="chip out">Out</span>` : ""}</p></div><button type="button" class="pp-x" data-ppx aria-label="Close">✕</button></div>
        <p class="pp-call">${call}</p>${why ? `<p class="rsn-b">${esc(why)}${c && c.why_src === "auto" ? ` <i class="dim">(auto)</i>` : ""}</p>` : ""}
        <dl class="facts pp-f"><div><dt>Ours</dt><dd>${f1(r.q)}</dd></div><div><dt>Props</dt><dd>${f1(r.props)}</dd></div><div><dt>Consensus</dt><dd>${f1(r.base)}</dd></div>
          <div><dt>Season${G.sg ? ` (${G.sg})` : ""}</dt><dd>${f1(G.sa)}</dd></div><div><dt>Last 5</dt><dd>${f1(G.l5)}</dd></div>${res ? `<div><dt>Actual</dt><dd>${r.act != null ? f1(r.act) + (r.amin != null ? ` <small>${r.amin}m</small>` : "") : r.dnp ? "DNP" : "—"}</dd></div>` : ""}</dl>
        <p class="note">Ours = our projection with his chance to play counted. Props = the bookmakers' lines in FanTeam points. Season and last 5 = before this slate.</p>
        ${stat.length || sub ? `<p class="note${r.pp != null && r.pp < 0.6 ? " warn-t" : ""}">${stat.join(" · ")}${stat.length && sub ? ". " : ""}${sub}</p>` : ""}
        ${(r.boost || 0) >= 6 && r.why ? `<p class="note">Upside flag: teammates out (${esc(r.why)}). A flag only, not in the projection.</p>` : ""}
        <h3 class="h3">Last ${g5.length || 5} games before this slate</h3>
        ${g5.length ? `<table class="slots"><thead><tr><th>Date</th><th>Opp</th><th class="n">Min</th><th class="n">FP</th></tr></thead><tbody>${g5.map(g => `<tr><td>${esc(g.d)}</td><td>${g.h ? "" : "@"}${esc(g.opp)}</td><td class="n">${g.m}</td><td class="n">${f1(g.fp)}</td></tr>`).join("")}</tbody></table>` : `<p class="empty">No games this season.</p>`}
        ${r.id ? `<p><a href="#player-${esc(r.id)}">Full player page →</a></p>` : `<p class="dim">No full player page (not in the season-game pool).</p>`}</div>`;
      pp.hidden = false;
      const x = pp.querySelector(".pp-x"); if (x) x.focus();
    }
    function bindPick() { const s = document.getElementById("b-pick"); if (s) s.addEventListener("change", e => { location.hash = "build-" + e.target.value.toLowerCase(); }); }
  }

  /* ---------- Record tab (PLAN 5.14, 23 Nov): the portfolio ledger. Real money = ENTERED rows only; SHADOW (never entered) and DECLARED
     (our declared 15, Ryan's real set unknown or different) are shown but never added into the real figure. Data: data/record.json. ---------- */
  let REC = null;
  async function loadRecord() { if (!REC) REC = B ? B.record : await getJSON("data/record.json"); return REC; }
  const RC = { basis: "ENTERED" };
  const m2 = v => v == null ? "—" : (v >= 0 ? "+" : "-") + Math.abs(v).toFixed(2);
  const rtone = v => v == null ? "" : v > 0.004 ? "up" : v < -0.004 ? "down" : "";
  const REVIEW_URL = f => "https://github.com/ryanxib/nba.dfs/blob/main/review/" + encodeURIComponent(f);
  const inBasis = (r, b) => b === "ALL" || (b === "ENTERED" ? r.basis === "ENTERED" : r.basis !== "ENTERED");
  function cumChart(rows) {          // cumulative net over the slates shown, one inline SVG (no library)
    if (!rows.length) return `<p class="empty">No slates on this basis.</p>`;
    let c = 0; const pts = rows.map(r => ({ s: r.slate, v: (c += r.net) }));
    const W = 360, H = 150, L = 8, Rr = 8, T = 14, Bt = 24;
    const lo = Math.min(0, ...pts.map(p => p.v)), hi = Math.max(0, ...pts.map(p => p.v)), span = (hi - lo) || 1;
    const x = i => L + (pts.length === 1 ? (W - L - Rr) / 2 : i * (W - L - Rr) / (pts.length - 1)), y = v => T + (hi - v) * (H - T - Bt) / span;
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ");
    const last = pts[pts.length - 1], first = pts[0];
    return `<div class="chart rec-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative net by slate, ${esc(rows.map(r => r.slate).join(", "))}">
      <line class="grid" x1="${L}" x2="${W - Rr}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"></line>
      <path class="cumline" d="${line}" fill="none"></path>
      ${pts.map((p, i) => `<circle class="dot" cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3"><title>${esc(p.s)}: ${m2(p.v)}</title></circle>`).join("")}
      <text class="axis" x="${L}" y="${H - 8}">${esc(first.s)}</text><text class="axis" x="${W - Rr}" y="${H - 8}" text-anchor="end">${esc(last.s)}</text>
      <text class="axis lab" x="${Math.min(W - Rr, x(pts.length - 1)).toFixed(1)}" y="${Math.max(10, y(last.v) - 7).toFixed(1)}" text-anchor="end">${m2(last.v)}</text>
      <text class="axis" x="${L}" y="${(y(0) - 3).toFixed(1)}">0</text></svg></div>`;
  }

  /* ---------- History (28 Nov, Ryan): past slates by type (model/slate_history.py -> data/clean/slate_history.json).
     Per slate type: the shape of the top 1%, the cashing lineups and the field, and Ryan's lineups beside them. Read only. */
  let HIST = null;
  const HS = { g: "all", s: "all" };
  async function loadHistory() { if (!HIST) HIST = B ? B.history : await getJSON("data/history.json"); return HIST; }
  const GT = { small: "Small (1-5 games)", medium: "Medium (6-8)", big: "Big (9+)" };
  // lineup columns: key, header, decimals, plain meaning
  const HCOLS = [["score", "Score", 1, "Fantasy points the lineup scored (average of the group)."],
    ["z", "z", 2, "How far above or below the average lineup that night, in 'spreads' of the field. 0 = average, +1 = clearly above, +2.5 = top 1% territory. Lets you compare nights with high and low scores."],
    ["b18", "18M+", 2, "How many of the 7 players cost 18M or more (the top stars)."],
    ["b15", "15-18M", 2, "Players costing 15 to 18M (expensive, just under the stars)."],
    ["b12", "12-15M", 2, "Players costing 12 to 15M (good starters)."],
    ["b9", "9-12M", 2, "Players costing 9 to 12M (mid-priced)."],
    ["b7", "7-9M", 2, "Players costing 7 to 9M (cheaper role players)."],
    ["b0", "<7M", 2, "Players under 7M (the cheapest fillers). The six price columns add up to 7."],
    ["stack", "Stack %", 0, "Share of lineups with 3 or more players from the same NBA team."],
    ["own", "Own %", 0, "The 7 players' ownership added up: how popular the lineup was. 7 players at 30% each = 210%. Higher = more 'chalk'."],
    ["left", "Left M", 2, "Salary left unspent, in millions. 0 = the whole budget used."],
    ["topstar", "Top star %", 0, "Share of lineups holding the night's most-owned 18M+ star."]];
  // 15-entry set columns
  const SCOLS = [["n", "Sets", 0, "How many 15-lineup sets are in the group (over all the slates of this type)."],
    ["zmean", "Mean z", 2, "Average z of the set's 15 lineups: how good the set was overall."],
    ["zmax", "Best z", 2, "z of the set's best lineup. Prizes are top-heavy, so the best lineup is what wins money."],
    ["anchors", "Anchors", 2, "Players used in 10 or more of the 15 lineups."],
    ["core", "Core", 2, "Players used in 6 to 9 of the 15."],
    ["rotation", "Rotation", 2, "Players used in 2 to 5 of the 15."],
    ["oneoff", "One-offs", 2, "Players used in only 1 lineup."],
    ["distinct", "Players", 2, "Different players used across the 15 lineups. Fewer = a tighter set."],
    ["shared", "Shared", 2, "On average, how many players any two of the 15 lineups have in common (out of 7). Higher = the lineups look alike."],
    ["stacks", "Stacks /15", 2, "Lineups (of 15) with 3+ players from one team."],
    ["s18", "18M+", 1, "Roster spots at 18M+ across the 15 lineups (out of 105 = 15 x 7)."],
    ["s15", "15-18M", 1, "Spots at 15-18M (of 105)."], ["s12", "12-15M", 1, "Spots at 12-15M (of 105)."], ["s9", "9-12M", 1, "Spots at 9-12M (of 105)."],
    ["s7", "7-9M", 1, "Spots at 7-9M (of 105)."], ["s0", "<7M", 1, "Spots under 7M (of 105)."],
    ["topstar", "Top star /15", 1, "Lineups (of 15) holding the night's most-owned 18M+ star."],
    ["left", "Left M", 2, "Salary left unspent a lineup, in millions."],
    ["cashes", "Cashes /15", 2, "Lineups (of 15) that won a prize."],
    ["net", "Net €", 2, "Prizes minus cost (15 x 2.30 = 34.50) for one set."]];
  const fmtN = (v, d, k) => v == null ? "—" : ((k === "z" || k === "zmean" || k === "zmax" || k === "net") && v > 0 ? "+" : "") + Number(v).toFixed(d);
  const thx = c => `<th class="n" title="${esc(c[3])}">${c[1]}</th>`;
  function hShapeTable(rows) {
    return `<div class="tbl-wrap"><table><thead><tr><th>Lineups</th>${HCOLS.map(thx).join("")}</tr></thead><tbody>${
      rows.filter(r => r[1]).map(([lab, s, cls]) => `<tr class="${cls || ""}"><td class="pl">${lab}</td>${HCOLS.map(([k, , d]) => `<td class="n">${fmtN(s[k], d, k)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  function hSetTable(S) {
    if (!S || !(S.good || S.rest || S.you)) return `<p class="note">No 15-lineup sets on these slates.</p>`;
    const rows = [["Good players", S.good], ["Other 15-sets", S.rest], ["You", S.you, "you"]].filter(r => r[1]);
    return `<div class="tbl-wrap"><table><thead><tr><th>15-lineup sets</th>${SCOLS.map(thx).join("")}</tr></thead><tbody>${
      rows.map(([lab, s, cls]) => `<tr class="${cls || ""}"><td class="pl">${lab}</td>${SCOLS.map(([k, , d]) => `<td class="n">${fmtN(s[k], d, k)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  function hStandsOut(top, field, you) {   // plain words: where the top 1% differs from the field, and you from the top 1%
    const T = [["stack", 10, "stacked lineups", 0, "%"], ["b18", 0.2, "18M+ players", 2, ""], ["b15", 0.2, "15-18M players", 2, ""], ["b12", 0.25, "12-15M players", 2, ""],
               ["b9", 0.25, "9-12M players", 2, ""], ["b7", 0.25, "7-9M players", 2, ""], ["b0", 0.2, "players under 7M", 2, ""], ["own", 15, "own % a lineup", 0, ""],
               ["topstar", 10, "lineups with the top-owned star", 0, "%"]];
    const diff = (a, b) => T.filter(([k, th]) => a && b && Math.abs(a[k] - b[k]) >= th)
      .map(([k, , lab, d, u]) => `${a[k] > b[k] ? "more" : "fewer"} ${lab} (${Number(a[k]).toFixed(d)}${u} v ${Number(b[k]).toFixed(d)}${u})`);
    const a = diff(top, field), b = you ? diff(you, top) : [];
    return `<ul class="note">${a.length ? `<li><b>Top 1% v field:</b> ${esc(a.join("; "))}.</li>` : "<li><b>Top 1% v field:</b> no clear shape difference.</li>"}${
      you ? (b.length ? `<li><b>You v top 1%:</b> ${esc(b.join("; "))}.</li>` : "<li><b>You v top 1%:</b> same shape.</li>") : ""}</ul>`;
  }
  function hSetWords(S) {   // plain words: good players v other sets, and you v good players
    if (!S || !S.good) return "";
    const T = [["anchors", 0.5, "anchors", 1], ["rotation", 1.5, "rotation players", 1], ["distinct", 1.5, "players used", 1], ["shared", 0.3, "players shared a pair", 1],
               ["stacks", 1, "stacked lineups", 1], ["s18", 2, "18M+ spots", 0], ["s15", 2, "15-18M spots", 0], ["s12", 3, "12-15M spots", 0], ["s9", 3, "9-12M spots", 0],
               ["s7", 3, "7-9M spots", 0], ["s0", 2, "under-7M spots", 0], ["topstar", 1, "lineups with the top star", 1]];
    const diff = (a, b) => T.filter(([k, th]) => a && b && Math.abs(a[k] - b[k]) >= th).map(([k, , lab, d]) => `${a[k] > b[k] ? "more" : "fewer"} ${lab} (${Number(a[k]).toFixed(d)} v ${Number(b[k]).toFixed(d)})`);
    const a = diff(S.good, S.rest), b = S.you ? diff(S.you, S.good) : [];
    return `<ul class="note"><li><b>Good players v other sets:</b> ${a.length ? esc(a.join("; ")) : "no clear difference"}. Mean z ${fmtN(S.good.zmean, 2, "z")} v ${fmtN(S.rest && S.rest.zmean, 2, "z")}.</li>${
      S.you ? `<li><b>You v good players:</b> ${b.length ? esc(b.join("; ")) : "same build"}. Your mean z ${fmtN(S.you.zmean, 2, "z")}.</li>` : ""}</ul>`;
  }
  const legend = (title, cols) => `<details class="note h-legend"><summary>${title}</summary><dl>${cols.map(c => `<dt>${c[1]}</dt><dd>${esc(c[3])}</dd>`).join("")}</dl></details>`;
  /* ---------- Lineup shapes (3 Dec, Ryan): data/clean/shape_study.json (model/shape_study.py), inside the History tab. Read only. */
  const LSH = { t: "all", size: "15", all: false };
  const shN = (v, d = 1) => v == null ? "—" : Number(v).toFixed(d);
  const shNc = (pct, n) => `${shN(pct)}<small class="dim"> (${n})</small>`;
  const shTbl = (cls, head, rows) => `<div class="tbl-wrap"><table class="sh ${cls}"><thead><tr>${head.map((h, i) => `<th class="${i ? "n" : ""}">${h}</th>`).join("")}</tr></thead><tbody>${
    rows.map(r => `<tr class="${r.cls || ""}">${r.c.map((v, i) => `<td class="${i ? "n" : "pl"}">${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  function shapeSection(S) {
    if (!S) return "";
    const t = S.tiers.typical, P = S.portfolios, seg = (id, cur, opts) => `<div class="seg" role="group" id="${id}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join("")}</div>`;
    const WL = [["all", "All multi-entrants"], ["named", "Named skilled"], ["same_size", "All, same set size"], ["full15", "All, 15-sets only"], ["me", "You"]];
    const rng = x => x && x.users > 1 ? `${shN(x.lo)} to ${shN(x.hi)}` : "—";
    const within = WL.map(([k, l]) => { const w = P.within[k]; if (!w || !w.users) return { c: [l, "0", "—", "—", "—", "—", "—"] };
      return { c: [l, w.users, shN(w.beat.mean), rng(w.beat), shN(w.top1.mean, 2), rng(w.top1), `${w.beat.better} / ${w.beat.worse}`] }; });
    const mix = d => d ? ["P", "U", "M", "V"].map(k => Math.round(d[k])).join("/") : "—";
    const anch = P.anchors.filter(a => a.size === "15").map(a => ({ c: [a.anchors, a.skilled ? `${shN(a.skilled.shapes)}<small class="dim"> (${a.skilled.sets})</small>` : "—",
      a.other ? `${shN(a.other.shapes)}<small class="dim"> (${a.other.sets})</small>` : "—", a.skilled ? shN(a.skilled.main, 0) : "—", a.other ? shN(a.other.main, 0) : "—"] }));
    const users = P.named.map(u => `<details class="h-slate"><summary><b>${esc(u.name)}${u.me ? " (you)" : ""}</b> <span class="chip">${esc(u.kind)}</span>
        <span class="h-sum">main shape ${shN(u.main, 0)}% (random ${shN(u.rmain, 0)}%) · ${shN(u.shapes)} shapes a slate · main changed ${u.changes} of ${u.pairs} · ${u.slates} slates</span></summary>
      <p class="note">${u.lineups} lineups, ${shN(u.n)} a set. Shapes used v random draws: ${shN(u.ratio, 2)}. Slates with one shape only: ${u.one_slates}. Average lineup beat ${shN(u.beat, 0)}% of the field; ${shN(u.top1)}% in the top 1%.</p>
      <h4>Main shape by slate type</h4>${shTbl("", ["Type", "Shape", "% of lineups", "Slates"], u.by_type.map(b => ({ c: [esc(b.type), b.shape, shN(b.pct, 0), b.slates] })))}
      <h4>Slate by slate</h4>${shTbl("", ["Slate", "Main", "Main %", "Shapes", "Lineups", "Beat %", "Type"], u.per_slate.slice().reverse().map(r => ({ c: [r.D + (r.skilled ? "" : " °"), r.main, shN(r.pct, 0), r.shapes, r.n, shN(r.beat, 0), esc(r.type)] })))}</details>`).join("");
    return `<section id="sh"><div class="sec-head"><div><h2>Lineup shapes</h2>
        <p class="sub">${S.n_slates} slates (${esc(S.first)}-${esc(S.last)}), ${S.n_lineups.toLocaleString("en-GB")} lineups, made ${esc(S.made_utc)}. Description only: no build rule comes from this.</p></div></div>
      <p class="note">A shape is <b>P-U-M-V</b>: how many of the 7 sit in each price tier. Slot = cap / 7. At a ${t.cap.toFixed(0)}M cap: <b>P</b> ${t.P}M+, <b>U</b> ${t.U}-${t.P}, <b>M</b> ${t.M}-${t.U}, <b>V</b> under ${t.M}. The cuts move with the cap. ${S.tiers.n_shapes} shapes seen.</p>
      <details class="note h-legend"><summary>How to read it</summary><ul>
        <li><b>Top 1%</b>: share of the top 1% lineups with this shape (count in brackets). <b>Cash</b>: paid but not top 1%. <b>Field</b>: all lineups.</li>
        <li><b>O/E</b>: top 1% lineups seen / expected for lineups just as popular. 1 = as expected. <b>Pulled</b> drags small counts toward 1: (O+${S.pull})/(E+${S.pull}); the ${S.pull} is assumed.</li>
        <li><b>Range</b>: where pulled O/E falls in 90% of reshuffles of whole slates. If it includes 1, it can easily be luck. With ~25 rows, 2 or 3 miss 1 by luck alone.</li>
        <li>Grey rows rest on fewer than 10 top 1% lineups: do not read their top 1% figure.</li></ul></details>
      <div class="h-filters"><select id="sh-t">${S.types.map(x => `<option value="${esc(x.key)}">${esc(x.label)} (${x.slates})</option>`).join("")}</select></div>
      <div id="sh-q1"></div>
      <details class="h-slate"><summary><b>Coarser view: how many from one tier</b> <span class="h-sum">all slates, more lineups a row</span></summary>${
        shTbl("", ["Count", "Top 1% O/E", "Cash O/E", "Top 1% n", "Field n", "Top range", "Cash range"], S.by_tier.flatMap(b => b.rows).map(r => ({ cls: r.few ? "few" : "", c: [r.shape, shN(r.pulled, 2), shN(r.cash_pulled, 2), r.top1, r.field, `${shN(r.lo, 2)}-${shN(r.hi, 2)}`, `${shN(r.cash_lo, 2)}-${shN(r.cash_hi, 2)}`] })))}</details>
      <details class="h-slate"><summary><b>Cash line and top 1% score, per slate</b></summary>${
        shTbl("", ["Slate", "Cash line", "Top 1%", "Lineups", "Paid", "Type"], S.slates.slice().reverse().map(s => ({ c: [s.D, shN(s.cash_line, 2), shN(s.top1_line, 2), s.N, s.paid, esc(`${s.games_t} / ${s.stars_t}`)] })))}</details>

      <h3>Portfolios: one shape or many?</h3>
      <p class="note">A set = one user's lineups on one slate (5+). <b>Skilled</b> = top third by how their sets scored on <i>other</i> slates (3+). <b>Random</b> = the same number of lineups drawn blind from that night's field.</p>
      <div class="h-filters">${seg("sh-size", LSH.size, [["5-9", "5-9"], ["10-14", "10-14"], ["15", "15"]])}</div>
      <div id="sh-q2"></div>
      <h4>Named skilled users <small>skilled on ${P.named_min}+ slates; all their sets. ° = a slate where he was not in the skilled third</small></h4>
      <p class="note">For scale: the field's most common shape changed on ${P.field_mode_changes} of ${P.field_mode_pairs} slate-to-slate steps.</p>
      ${users}
      <h4>Same user: concentrated slates (main shape 50%+) minus mixed slates</h4>
      <p class="note">Plus = he did better when concentrated. Beat = % of the field an average lineup finished above (points). Top 1% = points of top 1% rate. Range = 90%.</p>
      ${shTbl("", ["Who", "Users", "Beat", "Beat range", "Top 1%", "Top 1% range", "Better / worse"], within)}
      <h4>15-sets with the same number of anchors <small>anchor = player in 10+ of the 15</small></h4>
      ${shTbl("", ["Anchors", "Skilled shapes (sets)", "Others shapes (sets)", "Skilled main %", "Others main %"], anch)}
      <h4>Tier mix of skilled sets by slate type <small>% of the 7 spots, P/U/M/V</small></h4>
      ${shTbl("", ["Type", "Skilled", "Field", "You", "Slates"], P.mix.map(m => ({ cls: m.record_only ? "few" : "", c: [esc(m.type) + (m.record_only ? " *" : ""), mix(m.skilled), mix(m.field), mix(m.me), m.slates] })))}
      <p class="note">* fewer than 5 slates: a record, not a pattern. Skipped contests: ${esc(S.skipped.map(s => `${s.why} (${s.n})`).join("; "))}. Lineups dropped inside used slates: ${S.n_bad_lineups}.</p></section>`;
  }
  function wireShapes(S) {
    if (!S) return;
    const q1 = () => {
      const x = S.types.find(y => y.key === LSH.t) || S.types[0], rows = x.rows.filter(r => LSH.all || r.field_pct >= 2);
      document.getElementById("sh-q1").innerHTML = `${x.record_only ? `<p class="note"><span class="warn-t">Only ${x.slates} slate${x.slates > 1 ? "s" : ""}: a record, not a pattern.</span></p>` : ""}
        <p class="note">${x.lineups} lineups, ${x.top1} in the top 1%, ${x.cashed} cashed below it, ${x.n_shapes} shapes.</p>
        ${shTbl("sh-main", ["Shape", "Top 1% (n)", "O/E pulled", "Cash O/E", "Field % (n)", "Cash % (n)", "O/E raw", "Top range", "Cash range"], rows.map(r => ({ cls: r.few ? "few" : "",
          c: [r.shape, shNc(r.top1_pct, r.top1), shN(r.pulled, 2), shN(r.cash_pulled, 2), shNc(r.field_pct, r.field), shNc(r.cashed_pct, r.cashed), shN(r.oe, 2), r.lo == null ? "—" : `${shN(r.lo, 2)}-${shN(r.hi, 2)}`, r.cash_lo == null ? "—" : `${shN(r.cash_lo, 2)}-${shN(r.cash_hi, 2)}`] })))}
        <p class="note"><button type="button" class="sh-more" id="sh-more">${LSH.all ? "Show shapes in 2%+ of the field" : `Show all ${x.n_shapes} shapes`}</button></p>`;
      document.getElementById("sh-more").onclick = () => { LSH.all = !LSH.all; q1(); };
    };
    const q2 = () => {
      const b = S.portfolios.by_size.find(y => y.size === LSH.size);
      document.querySelectorAll("#sh-size button").forEach(e => e.setAttribute("aria-pressed", String(e.dataset.v === LSH.size)));
      document.getElementById("sh-q2").innerHTML = shTbl("", ["Group", "Shapes", "Random", "Main %", "Rand. main %", "Used / random", "One shape %", "Anchors", "Sets", "Users"],
        [["Skilled", b.skilled], ["Others", b.other], ["You", b.me, "you"]].filter(r => r[1]).map(([l, g, c]) => ({ cls: c || "", c: [l, shN(g.shapes), shN(g.exp), shN(g.main, 0), shN(g.rmain, 0), shN(g.ratio, 2), shN(g.one_pct), shN(g.anchors), g.sets, g.users] })));
    };
    const sel = document.getElementById("sh-t"); sel.value = LSH.t; sel.onchange = () => { LSH.t = sel.value; q1(); };
    document.getElementById("sh-size").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { LSH.size = b.dataset.v; q2(); } });
    q1(); q2();
  }
  /* ---------- Gainer log (20 Dec, Ryan; PLAN 4.29): data/clean/gainer_table.json (model/gainer_log.py), inside the History tab. Read only, FLAG ONLY. */
  function gainerSection(G) {
    if (!G || !G.sections) return "";
    const pct = v => v == null ? "—" : `${Math.round(v * 100)}%`, sg = (v, d = 1) => v == null ? "—" : `${v >= 0 ? "+" : ""}${Number(v).toFixed(d)}`;
    const mk = (m, inv) => { const good = /\+/.test(m || "") !== !!inv; const c = /solid/.test(m || "") ? (good ? "up" : "down") : "dim"; return `<small class="${c}">${esc(m || "")}</small>`; };
    const tbl = S => {
      const keys = S.by.filter(k => k !== "has_line");
      const head = [...keys.map(k => ({ tier: "Tier", absence: "Absence", all: "", price_band: "Price" }[k] || k)), "Line", "Played", "Slates", "Error v used FP (ctrl)", "Beat price (ctrl)", "Beat pick by 10+ (ctrl)", "Did not play (ctrl)"];
      const rows = S.rows.map(r => ({ c: [...keys.map(k => esc(String(r[k]))), r.has_line ? "yes" : "no", r.n, r.slates,
        `${sg(r.err)} (${sg(r.err_ctrl)}) ${mk(r.err_mark)}`, `${pct(r.bp)} (${pct(r.bp_ctrl)}) ${mk(r.bp_mark)}`,
        `${pct(r.b10)} (${pct(r.b10_ctrl)}) ${mk(r.b10_mark)}`, `${pct(r.dnp)} (${pct(r.dnp_ctrl)}) ${mk(r.dnp_mark, true)}`] }));
      return `<h4>${esc(S.title)}</h4>${shTbl("", head, rows)}`;
    };
    const dc = G.double_count || [];
    const dct = dc.length ? `<h4>5. Is the boost already in a long-absence replacement's numbers?</h4>${shTbl("", ["Absence", "Line", "Played", "Mean boost", "Mean error", "Error / boost", "Slope of error on boost (90% range)"],
      dc.map(r => ({ c: [r.absence, r.has_line ? "yes" : "no", r.n, shN(r.boost), sg(r.err), sg(r.ratio, 2), `${sg(r.slope, 2)}${r.slope_lo == null ? "" : ` (${sg(r.slope_lo, 2)} to ${sg(r.slope_hi, 2)})`}`] })))}` : "";
    const first = G.sections.filter(S => /^(0|1|3)\./.test(S.title)), rest = G.sections.filter(S => !/^(0|1|3)\./.test(S.title));
    return `<section id="gl"><div class="sec-head"><div><h2>Gainer log <small class="dim">(flag only)</small></h2>
      <p class="sub">Every player the injury model flagged as a gainer (boost 3+ or minutes gain 1.5+), scored after the games, against ordinary players on the same slates with the same line status and price band (in brackets). ${G.slates} slates, ${G.flagged} flagged, ${G.played} played. Nothing here changes the projection or the calls.</p></div></div>
      <p class="note">Error = actual minus our used FP. Marks: <b>solid</b> = 2+ standard errors from the ordinary players, <b>lead</b> = 1 to 2, otherwise noise. Slates are the unit, so one slate counts once. Many cells are shown: a few solid marks are expected by chance, only repeats count. Absence new = the Out player missed 3 team games or fewer.</p>
      ${first.map(tbl).join("")}
      <details class="note"><summary>More cuts: tier x absence age, price band, double-count check</summary>${rest.map(tbl).join("")}${dct}</details></section>`;
  }
  async function renderHistory() {
    app.innerHTML = shell("history", "History") + `<main class="wrap"><p class="loading">Loading past slates…</p></main>`;
    let D; try { D = await loadHistory(); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load the history (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (location.hash !== "#history") return;
    if (D.missing) { app.querySelector("main").innerHTML = `<h1>History</h1><p>${esc(D.missing)}</p>`; return; }
    const seg = (id, key, opts) => `<div class="seg" role="group" id="${id}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${HS[key] === v}">${l}</button>`).join("")}</div>`;
    app.querySelector("main").innerHTML = `
      <section><div class="sec-head"><div><h1>History</h1>
        <p class="sub">Past slates by type: what the top 1% and the cashing lineups looked like, how the good 15-lineup players built their sets, and your lineups beside them. ${D.slates.length} slates, made ${esc(D.made_utc)}.</p></div></div>
        <div class="h-filters">${seg("h-g", "g", [["all", "All"], ["small", "Small"], ["medium", "Medium"], ["big", "Big"]])}
          ${seg("h-s", "s", [["all", "All stars"], ["0-1 stars", "0-1"], ["2 stars", "2"], ["3+ stars", "3+"]])}</div>
        <details class="note h-legend" open><summary>What the groups mean</summary><ul>
          <li><b>Top 1%</b>: the best 1% of lineups that night. <b>Cash</b>: every lineup that won a prize. <b>Field</b>: every lineup. <b>You</b>: your lineups.</li>
          <li><b>Slate type</b>: Small = 1-5 games, Medium = 6-8, Big = 9+; stars = how many 18M+ players were playing.</li>
          <li><b>Good players</b>: players who enter 15 lineups and whose sets scored best on <i>other</i> slates (top third, at least 3 other slates), so one lucky night does not count.</li>
          <li>Open the two keys below for what each column means (on a computer you can also hover a column name). Numbers are averages; each slate counts once.</li></ul></details>
        ${legend("Key: lineup columns", HCOLS)}${legend("Key: 15-lineup set columns", SCOLS)}
        ${D.shapes ? `<p class="note"><button type="button" class="sh-more" id="sh-jump">Go to lineup shapes ↓</button></p>` : ""}</section>
      <section><div class="sec-head"><div><h2>By slate type</h2></div></div><div id="h-cats"></div></section>
      ${shapeSection(D.shapes)}
      ${gainerSection(D.gainers)}
      <section><div class="sec-head"><div><h2>Slates</h2></div></div><div id="h-slates"></div></section>`;
    wireShapes(D.shapes);
    const jump = document.getElementById("sh-jump"); if (jump) jump.onclick = () => document.getElementById("sh").scrollIntoView({ behavior: "smooth" });
    const ok = x => (HS.g === "all" || x.games_t === HS.g) && (HS.s === "all" || x.stars_t === HS.s);
    function draw() {
      document.querySelectorAll("#h-g button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === HS.g)));
      document.querySelectorAll("#h-s button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === HS.s)));
      const cats = D.categories.filter(ok), sl = D.slates.filter(ok).slice().reverse();
      document.getElementById("h-cats").innerHTML = cats.map(c => {
        const m = c.mine;
        return `<div class="h-cat"><h3>${esc(GT[c.games_t] || c.games_t)} · ${esc(c.stars_t)} <small>${c.n} slate${c.n > 1 ? "s" : ""}: ${esc(c.slates.join(", "))}</small></h3>
          <p class="note">Cash line <b>+${c.cash_line.toFixed(0)}</b> FP over the field average · top 1% line <b>+${c.top1_line.toFixed(0)}</b>.${c.n < 3 ? ` <span class="warn-t">Only ${c.n} slate${c.n > 1 ? "s" : ""}: a guide, not a pattern.</span>` : ""}</p>
          <h4>Lineups: top 1%, cash, field, you</h4>
          ${hShapeTable([["Top 1%", c.top1], ["Cash", c.cash], ["Field", c.field], ["You", m && m.shape, "you"]])}
          ${m ? `<p class="note">You: ${m.cashes} cashes from ${m.lineups} lineups (${(100 * m.cashes / m.lineups).toFixed(0)}%), ${m.top1} in the top 1%, ${m.slates} slate${m.slates > 1 ? "s" : ""}${m.net_slates ? ` · net <b class="${rtone(m.net)}">${m2(m.net)}</b> (${m.net_slates} entered slate${m.net_slates > 1 ? "s" : ""})` : ""}.</p>` : `<p class="note">You have no lineups in these fields.</p>`}
          ${hStandsOut(c.top1, c.field, m && m.shape)}
          <h4>How the 15 are built</h4>
          ${hSetTable(c.sets)}${hSetWords(c.sets)}</div>`;
      }).join("") || `<p class="empty">No slate of this type yet.</p>`;
      document.getElementById("h-slates").innerHTML = sl.map(s => {
        const m = s.mine;
        const you = m ? `you: best rank ${m.best_rank} (top ${m.best_pct}%), ${m.cashes} cash${m.cashes === 1 ? "" : "es"}${m.net != null ? `, net ${m2(m.net)}` : ""}` : "you: no lineups";
        return `<details class="h-slate"><summary><b>${esc(s.D)}</b> <span class="dim">${esc(dshort(s.us_date))}</span> <span class="chip">${esc(s.games_t)} ${s.games}g</span> <span class="chip">${esc(s.stars_t)}</span>
            <span class="h-sum">cash line ${s.cash_line.toFixed(1)} · top 1% ${s.top1_line.toFixed(1)} · field ${s.field_mean.toFixed(1)} · ${esc(you)}</span></summary>
          <p class="note">${s.N} lineups, ${s.paid} paid, winner ${s.win.toFixed(2)}. Stars: ${s.stars.length ? esc(s.stars.map(x => `${x.name} ${x.price.toFixed(1)}M`).join(", ")) : "none 18M+"}${s.topstar ? ` · most-owned star ${esc(s.topstar)} (${s.topstar_own}%)` : ""}.</p>
          ${hShapeTable([["Top 1%", s.top1], ["Cash", s.cash], ["Field", s.field], ["You", m && m.shape, "you"]])}
          <p class="note"><b>Most used in the top 1%:</b> ${esc(s.key_players.map(k => `${k.name} (${k.team} ${k.price.toFixed(1)}M) ${k.top_pct}% v field ${k.own}%`).join("; "))}.</p>
          ${hStandsOut(s.top1, s.field, m && m.shape)}
          <h4>How the 15 are built${s.sets ? ` <small>${s.sets.n_sets} sets of 15</small>` : ""}</h4>${hSetTable(s.sets)}${hSetWords(s.sets)}</details>`;
      }).join("") || `<p class="empty">No slate of this type yet.</p>`;
    }
    document.getElementById("h-g").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { HS.g = b.dataset.v; draw(); } });
    document.getElementById("h-s").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { HS.s = b.dataset.v; draw(); } });
    draw();
  }

  async function renderRecord() {
    app.innerHTML = shell("record", "Record") + `<main class="wrap"><p class="loading">Loading the record…</p></main>`;
    let D; try { D = await loadRecord(); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load the record (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (location.hash !== "#record") return;
    const T = D.totals.real, ent = D.rows.filter(r => r.basis === "ENTERED"), last5 = ent.slice(-5).reduce((a, r) => a + r.net, 0);
    const rc = D.reconcile, swap = ent.filter(r => r.decl_differs).map(r => r.slate).join(", ");
    const tiles = [["Net", m2(T.net), `staked ${T.staked.toFixed(2)} · won ${T.won.toFixed(2)} · last 5 slates ${m2(Math.round(last5 * 100) / 100)}`, rtone(T.net)],
                   ["ROI", T.roi == null ? "—" : (T.roi >= 0 ? "+" : "") + (T.roi * 100).toFixed(1) + "%", "net / staked", rtone(T.roi)],
                   ["Cashes v expected", `${T.cashes} v ${T.expected.toFixed(1)}`, "expected = entries x paid share", ""],
                   ["Slates", String(T.slates), `${T.entries} entries`, ""]]
      .map(([k, v, s2, c]) => `<div class="tile"><div class="k">${k}</div><div class="v ${c}">${esc(v)}</div><div class="s">${esc(s2)}</div></div>`).join("");
    app.querySelector("main").innerHTML = `
      <section><div class="sec-head"><div><h1>Record</h1>
        <p class="sub">One row per classic slate from the portfolio ledger. Only lineups Ryan entered count as real money.</p></div></div>
        <p class="rec-lab" id="rec-lab"><b>ENTERED only</b> · real money · Shadow and Declared rows are never added in</p>
        <div class="tiles" id="rec-tiles">${tiles}</div>
        <p class="note" id="rec-walk">Was ${m2(D.old_total)} before the 23 Nov fix, now ${m2(rc.real)}. Cost fix (2.30 a lineup = buy-in 1.98 + rake 0.32; 29 Nov) ${m2(rc.buy_in_fix)}; slates since then${rc.new_list ? " (" + esc(rc.new_list.join(", ")) + ")" : ""} ${m2(rc.new_slates)} (declared 15); not Ryan's money taken out ${m2(rc.moved_out)} (${esc(D.shadow_slates.join(", "))}); his real lineups instead of the declared 15 ${m2(rc.real_swap)} (${esc(swap)}).</p></section>
      <section><div class="sec-head"><div><h2 id="rec-h">Slates</h2></div>
        <div class="seg" role="group" aria-label="Basis" id="rec-seg">${[["ENTERED", "Entered"], ["SHADOW", "Shadow"], ["ALL", "All"]].map(([v, l]) => `<button type="button" data-b="${v}" aria-pressed="${RC.basis === v}">${l}</button>`).join("")}</div></div>
        <div id="rec-body"></div></section>
      <section><div class="sec-head"><div><h2>Five skilled players, same slates</h2></div></div><div id="rec-sk"></div></section>`;
    const body = document.getElementById("rec-body"), sk = document.getElementById("rec-sk");
    function draw() {
      const rows = D.rows.filter(r => inBasis(r, RC.basis)), tot = D.totals[RC.basis === "ENTERED" ? "real" : RC.basis === "SHADOW" ? "shadow" : "all"];
      document.querySelectorAll("#rec-seg button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.b === RC.basis)));
      document.getElementById("rec-h").textContent = { ENTERED: "Entered slates (real money)", SHADOW: "Shadow and declared slates (NOT real money)", ALL: "All slates (real + shadow mixed)" }[RC.basis];
      const cashes = r => `${r.cashes} v ${r.expected_cashes.toFixed(1)}`;
      const basisChip = r => `<span class="chip basis-${r.basis.toLowerCase()}">${r.basis}</span>`;
      const star = r => r.decl_differs ? `<sup title="Ryan's real lineups differ from the declared 15: money is his real result; v field / v 15-sets still describe the declared 15">*</sup>` : "";
      const fl = r => r.flag ? `<sup class="rec-flag" title="${esc(r.flag)}">!</sup>` : "";
      const link = (r, inner) => r.review ? `<a class="rec-row" href="${REVIEW_URL(r.review)}" target="_blank" rel="noopener" aria-label="${esc(r.slate)} review file">${inner}</a>` : `<div class="rec-row">${inner}</div>`;
      const cards = rows.map(r => link(r, `
        <span class="rc-top"><b>${esc(r.slate)}</b><span class="dim">${esc(dshort(r.us_date))}</span>${basisChip(r)}<span class="chip std-${r.standard.toLowerCase()}">${r.standard}</span>${fl(r)}<span class="n ${rtone(r.net)} rc-net">${m2(r.net)}${star(r)}</span></span>
        <span class="rc-sub">cashes ${cashes(r)} · best rank ${r.best_rank == null ? "—" : r.best_rank} of ${r.field} · line ${r.cash_line.toFixed(2)}</span>
        <span class="rc-sub">v field ${m2(r.mean_v_field)} · v 15-sets ${m2(r.mean_v_sets15)}</span>`)).join("");
      const trs = rows.map(r => `<tr class="${r.review ? "tap" : ""}" data-slate="${esc(r.slate)}"${r.review ? ` data-href="${REVIEW_URL(r.review)}" tabindex="0" role="link"` : ""}>
        <td class="pl"><b>${esc(r.slate)}</b>${fl(r)}<small>${esc(dshort(r.us_date))}</small></td><td class="n">${r.field}</td><td class="n">${r.cash_line.toFixed(2)}</td><td class="n">${cashes(r)}</td>
        <td class="n">${r.best_rank == null ? "—" : r.best_rank}</td><td class="n ${rtone(r.net)}">${m2(r.net)}${star(r)}</td><td class="n">${m2(r.mean_v_field)}</td><td class="n">${m2(r.mean_v_sets15)}</td>
        <td>${basisChip(r)}</td><td>${r.standard}</td></tr>`).join("");
      const flags = rows.filter(r => r.flag).map(r => `<li><b>${esc(r.slate)}</b> ${esc(r.flag)}</li>`).join("");
      body.innerHTML = `${RC.basis === "ENTERED" ? "" : `<p class="note warn-t">${RC.basis === "SHADOW" ? "Never entered, or our declared 15 where Ryan's real set is unknown or different. Hypothetical money." : "Real and hypothetical money mixed. Use Entered for the real figure."}</p>`}
        ${cumChart(rows)}
        <p class="count">Total on this view: net ${m2(tot.net)} · ROI ${tot.roi == null ? "—" : (tot.roi * 100).toFixed(1) + "%"} · cashes ${tot.cashes} v ${tot.expected.toFixed(1)} · ${tot.slates} slates</p>
        <div class="rec-cards">${cards}</div>
        <div class="tbl-wrap rec-table"><table><thead><tr><th>D</th><th class="n">Field</th><th class="n">Cash line</th><th class="n">Cashes v exp</th><th class="n">Best rank</th><th class="n">Net</th><th class="n">v field</th><th class="n">v 15-sets</th><th>Basis</th><th>Standard</th></tr></thead><tbody>${trs}</tbody></table></div>
        <p class="note">Tap a row to open its review file on GitHub. * = Ryan's real lineups differ from the declared 15 (money is his real result). v field and v 15-sets = average score of the declared 15 against the whole field and against other users' 15-entry sets. Cash line = lowest paying score. Buy-in 1.98 from D40, 2.30 before.</p>
        ${flags ? `<ul class="rec-flags">${flags}</ul>` : ""}`;
      body.querySelectorAll("tr.tap").forEach(tr => { const go = () => window.open(tr.dataset.href, "_blank", "noopener"); tr.addEventListener("click", go); tr.addEventListener("keydown", e => { if (e.key === "Enter") go(); }); });
      // skilled players, same slates: net on their entries at the slate's buy-in; blank = did not enter
      const P = D.skilled.players, S = D.skilled.by_slate;
      const sum = n => rows.reduce((a, r) => a + ((S[r.slate] || {})[n] ? S[r.slate][n].net : 0), 0);
      sk.innerHTML = `<div class="tbl-wrap"><table class="rec-sk"><thead><tr><th>D</th>${P.map(n => `<th class="n">${esc(n)}</th>`).join("")}</tr></thead><tbody>
        ${rows.map(r => `<tr><td class="pl"><b>${esc(r.slate)}</b></td>${P.map(n => { const q = (S[r.slate] || {})[n]; return q ? `<td class="n ${rtone(q.net)}" title="${q.n} entries, ${q.cashes} cashes, won ${q.won.toFixed(2)}, best rank ${q.best}">${m2(q.net)}</td>` : `<td class="n dim">—</td>`; }).join("")}</tr>`).join("")}
        <tr class="tot"><td class="pl"><b>Total</b></td>${P.map(n => { const v = Math.round(sum(n) * 100) / 100; return `<td class="n ${rtone(v)}"><b>${m2(v)}</b></td>`; }).join("")}</tr></tbody></table></div>
        <p class="note">Net of each player's entries on the slate: payouts minus entries x buy-in, from the pulled contest standings. Dash = did not enter. Tap or hover a number for entries, cashes and best rank.</p>`;
    }
    document.getElementById("rec-seg").addEventListener("click", e => { const b = e.target.closest("button[data-b]"); if (b) { RC.basis = b.dataset.b; store.set("rec.basis", RC.basis); draw(); } });
    draw();
    const nv = document.querySelector(".nav"), on = nv && nv.querySelector("a.on"); if (on) nv.scrollLeft = Math.max(0, on.getBoundingClientRect().left - nv.getBoundingClientRect().left + nv.scrollLeft - (nv.clientWidth - on.offsetWidth) / 2);   // phone: the swipeable top bar shows this tab
    window.scrollTo(0, 0);
  }


  /* ---------- S1 rivals (PLAN 1.10, 23 Nov): data/s1.json from model/s1_rivals.py ---------- */
  let S1D = null;
  async function loadS1() { if (!S1D) S1D = B ? B.s1 : await getJSON("data/s1.json"); return S1D; }
  const s1pc = v => v == null ? "—" : Math.round(v * 100) + "%";
  const s1f = v => v == null ? "—" : Number(v).toFixed(1);
  const S1S = { e: 0, p: "PG" };
  function s1list(L, kind) {
    if (!L || !L.length) return `<p class="note">No rows (squad, pool or data missing).</p>`;
    const tag = t => (t.template ? `<span class="chip tier-star">template</span>` : "") + (t.differential ? `<span class="chip up-chip">diff</span>` : "");
    return `<ol class="s1-tr">${L.map(t => `<li><span class="s1-io"><span class="down">${esc(t.out)}</span> → <span class="up">${esc(t.in)}</span> <small class="dim">${esc(t.pos)} ${esc(t.in_team)} ${s1f(t.out_price)}→${s1f(t.in_price)} · bank after ${s1f(t.bank_after)}</small></span>
      <span class="s1-num">${kind === "season" ? `best/GW <span class="n">${s1f(t.out_best)}→${s1f(t.in_best)}</span> <span class="n">${m2(t.best_gain)}</span> <small class="dim">· model ${m2(t.gain)}</small>` : `model <span class="n">${m2(t.gain)}</span> <small class="dim">· best/GW ${m2(t.best_gain)}</small>`}
        <small class="dim">· swing</small> <span class="n">${m2(kind === "season" ? t.swing_best : t.swing)}</span> <small class="dim">rivals own ${s1pc(t.in_own_rivals)}</small> ${tag(t)}</span></li>`).join("")}</ol>`;
  }
  async function renderS1() {
    app.innerHTML = shell("s1", "S1") + `<main class="wrap"><p class="loading">Loading S1…</p></main>`;
    let D; try { D = await loadS1(); } catch (e) { app.querySelector("main").innerHTML = `<p>Could not load S1 (${esc(e.message)}). Reload to try again.</p>`; return; }
    if (location.hash !== "#s1") return;
    const main = app.querySelector("main");
    if (!D || D.missing) { main.innerHTML = `<h1>S1 rivals</h1><p class="note">${esc((D && D.missing) || "no data")}</p>`; return; }
    const E = D.entries, lab = i => "E" + (i + 1);
    const gap = e => e.gap_cash == null ? "cash line missing" : e.gap_cash > 0 ? `${e.gap_cash.toFixed(2)} behind the cash line` : `inside the cash line by ${(-e.gap_cash).toFixed(2)}`;
    const tag = t => (t.template ? `<span class="chip tier-star">template</span>` : "") + (t.differential ? `<span class="chip up-chip">diff</span>` : "");
    const ent = E.map((e, i) => `
      <div class="s1-ent tile">
        <div class="s1-eh"><b>${lab(i)}</b><span class="dim">#${e.fantasyTeamId}</span><span class="s1-rank">rank ${e.rank}</span></div>
        <div class="s1-score n">${e.score.toFixed(2)}</div>
        <div class="s ${e.inside_cash ? "up" : "down"}">${esc(gap(e))}</div>
        <div class="s">${e.gap_top.toFixed(2)} behind rank 1 · bank ${e.bank == null ? "missing" : e.bank.toFixed(1)} · free transfers GW${D.gw_target}: ${esc(e.free_T)} · wildcards left: ${esc(e.wc_left)}${e.wc_used_gw ? ` (used GW${esc(e.wc_used_gw)})` : ""}</div>
        <p class="note s1-rule">Rule of thumb (not enforced): <b>${esc(e.rule)}</b></p>
        <h3>Top 5 transfers, GW${D.gw_target} (in-season model + peak)</h3>${s1list(e.top5, "model")}
        <h3>Cross-check: top 5 on raw best game per GW so far</h3>${s1list(e.top5_season, "season")}
        ${[["Best template cover", e.best_template], ["Best differential", e.best_differential], ["Best to chase (swing +)", e.best_chase], ["Best to protect (swing −)", e.best_protect]].filter(([, x]) => x && x.length)
            .map(([k, x]) => `<p class="s">${k}: ${esc(x[0].out)} → ${esc(x[0].in)} (gain ${m2(x[0].gain)}, swing ${m2(x[0].swing)})</p>`).join("")}
        <p class="s"><b>Template he lacks</b> (top-50 own 50%+): ${e.template_lacking.length ? e.template_lacking.map(x => `${esc(x.player)} ${s1pc(x.own_top50)}`).join(" · ") : "none"}</p>
        <p class="s"><b>His differentials</b> (own under 15%): ${e.differentials.length ? e.differentials.map(x => `${esc(x.player)} ${s1pc(x.own_all)}`).join(" · ") : "none"}</p>
        ${e.missing.length ? `<p class="note warn-t">Missing: ${e.missing.map(x => esc(x.out + ": " + x.note)).join("; ")}</p>` : ""}
      </div>`).join("");
    const top = D.top10.map(t => `<tr><td class="n">${t.rank}</td><td class="pl">${esc(t.userName)}</td><td class="n">${t.score.toFixed(2)}</td><td class="n">${t.payout ? Number(t.payout).toFixed(2) : "—"}</td></tr>`).join("");
    main.innerHTML = `
      <section><div class="sec-head"><div><h1>S1 rivals</h1>
        <p class="sub">Season game 1147449 · squads after GW${D.gw_squads} (${esc(D.squads_stage)}) · planning GW${D.gw_target}</p></div></div>
        <p class="note">Standings ${esc(D.standings_fetched)} · squads ${esc(D.squads_fetched)} · ${D.n_squads} of ${D.entrants} squads read${D.squads_missing && D.squads_missing.length ? ` · <b>${D.squads_missing.length} missing</b>` : ""} · ${D.paid} paid · cash line ${D.cash_score == null ? "missing" : D.cash_score.toFixed(2)} · rank 1 ${D.top_score.toFixed(2)}</p>
        <div class="s1-ents">${ent}</div></section>
      <section><div class="sec-head"><div><h2>Values, GW${D.gw_target}</h2><p class="sub">Best 12 per position on GW${D.gw_target} expected best game. Avg = per game; Peak = best of 3; G = games in GW${D.gw_target}.</p></div>
        <div class="seg" role="group" aria-label="Position" id="s1-pos">${["PG", "SG", "SF", "PF", "C"].map(p => `<button type="button" data-p="${p}" aria-pressed="${S1S.p === p}">${p}</button>`).join("")}</div></div>
        <div class="tbl-wrap"><table class="s1-val"><thead><tr><th>Player</th><th class="n">GW${D.gw_target}</th><th class="n">Peak</th><th class="n">Avg</th><th class="n">G</th><th class="n">Price</th><th class="n">/M</th><th class="n">Own</th></tr></thead><tbody id="s1-val"></tbody></table></div>
        <p class="note">▲ peak type, ▬ steady type. Out = likely to miss the whole GW: his number is his safety-net sub. back = Out now, ESPN return date inside the GW (games before it count as missed). DTD = day-to-day on ESPN (not discounted after GW1).</p></section>
      <section><div class="sec-head"><div><h2>Top 10</h2></div></div>
        <div class="tbl-wrap"><table><thead><tr><th class="n">Rank</th><th>User</th><th class="n">Score</th><th class="n">Payout</th></tr></thead><tbody>${top}
        <tr class="tot"><td class="n">${D.paid}</td><td class="pl">cash line (last paid)</td><td class="n">${D.cash_score == null ? "—" : D.cash_score.toFixed(2)}</td><td></td></tr>
        ${E.map((e, i) => `<tr class="mine"><td class="n">${e.rank}</td><td class="pl"><b>${lab(i)}</b> Xibs</td><td class="n">${e.score.toFixed(2)}</td><td></td></tr>`).join("")}</tbody></table></div></section>
      <section><div class="sec-head"><div><h2>Ownership</h2><p class="sub">Share of entries holding him, GW${D.gw_squads}. Rivals = within 40 places of the chosen entry.</p></div>
        <div class="seg" role="group" aria-label="Entry" id="s1-seg">${E.map((e, i) => `<button type="button" data-e="${i}" aria-pressed="${S1S.e === i}">${lab(i)}</button>`).join("")}</div></div>
        <div class="tbl-wrap"><table class="s1-own"><thead><tr><th>Player</th><th class="n">All</th><th class="n">Top 50</th><th class="n">Rivals</th><th class="n">Peak</th><th class="n">GW${D.gw_target}</th></tr></thead><tbody id="s1-own"></tbody></table></div>
        <p class="note">✓ = in the chosen entry. Peak = expected best game in a 3-game week (in-season, own peak shape). GW${D.gw_target} = expected best game that GW (his games, availability, safety net). FanTeam's own 'selected by' matches All when every squad is read.</p></section>
      <section><div class="sec-head"><div><h2>Transfers made for GW${D.gw_squads}</h2></div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Player</th><th class="n">In (all)</th><th class="n">Out (all)</th><th class="n">In (rivals)</th><th class="n">Out (rivals)</th></tr></thead><tbody>
        ${D.transfers.map(t => `<tr><td class="pl">${esc(t.player || t.id)}</td><td class="n">${t.in_all}</td><td class="n">${t.out_all}</td><td class="n">${t.in_riv}</td><td class="n">${t.out_riv}</td></tr>`).join("")}</tbody></table></div>
        <p class="note">Wildcards left, all ${D.chips.entries} entries: ${Object.entries(D.chips.wc_left_counts).map(([k, v]) => `${esc(k)} left: ${v}`).join(" · ")}${E.map((e, i) => { const r = (D.chips.rivals_wc_left || {})[e.fantasyTeamId] || {}; return ` · ${lab(i)} rivals: ${Object.entries(r).map(([k, v]) => `${esc(k)} left ${v}`).join(", ")}`; }).join("")}</p></section>
      <section><h2>How to read this</h2><ul class="note">${D.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul></section>`;
    function drawOwn() {
      const e = E[S1S.e], rc = "own_riv_" + e.fantasyTeamId, ic = "in_" + e.fantasyTeamId;
      document.querySelectorAll("#s1-seg button").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.e === S1S.e)));
      document.getElementById("s1-own").innerHTML = D.ownership.map(o => `<tr class="${o[ic] ? "mine" : ""}"><td class="pl">${o[ic] ? "✓ " : ""}${esc(o.player)} <small class="dim">${esc(o.pos)} ${esc(o.team)} ${s1f(o.price)}</small></td>
        <td class="n">${s1pc(o.own_all)}</td><td class="n">${s1pc(o.own_top50)}</td><td class="n">${s1pc(o[rc])}</td><td class="n">${s1f(o.peak_fp)}</td><td class="n">${s1f(o.exp_T)}</td></tr>`).join("");
    }
    function drawVal() {
      document.querySelectorAll("#s1-pos button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.p === S1S.p)));
      const L = (D.values || {})[S1S.p] || [], mineIds = new Set(E.flatMap(e => e.squad.map(x => x.id)));
      const st = v => v.espn_status === "Out" ? (v.p0 != null && v.p0 >= 0.5 ? ' <span class="chip out">Out</span>' : ` <span class="chip dtd">back ${esc(dshort(v.return_date))}</span>`) : v.espn_status ? ' <span class="chip dtd">DTD</span>' : "";
      const pk = t => t === "PEAK" ? '<sup class="pk">▲</sup>' : t === "STEADY" ? '<sup class="pk">▬</sup>' : "";
      document.getElementById("s1-val").innerHTML = L.map(v => `<tr class="${mineIds.has(v.id) ? "mine" : ""}"><td class="pl">${esc(v.player)}${pk(v.type)}${st(v)} <small class="dim">${esc(v.team)}</small></td>
        <td class="n"><b>${s1f(v.exp_T)}</b></td><td class="n">${s1f(v.peak_fp)}</td><td class="n">${s1f(v.avg_fp)}</td><td class="n">${v.games == null ? "—" : v.games}</td><td class="n">${s1f(v.price)}</td><td class="n">${v.per_m == null ? "—" : v.per_m.toFixed(2)}</td><td class="n">${s1pc(v.own_all)}</td></tr>`).join("");
    }
    document.getElementById("s1-pos").addEventListener("click", ev => { const b = ev.target.closest("button[data-p]"); if (b) { S1S.p = b.dataset.p; drawVal(); } });
    drawVal();
    document.getElementById("s1-seg").addEventListener("click", ev => { const b = ev.target.closest("button[data-e]"); if (b) { S1S.e = +b.dataset.e; drawOwn(); } });
    drawOwn();
    const nv = document.querySelector(".nav"), on = nv && nv.querySelector("a.on"); if (on) nv.scrollLeft = Math.max(0, on.getBoundingClientRect().left - nv.getBoundingClientRect().left + nv.scrollLeft - (nv.clientWidth - on.offsetWidth) / 2);
    window.scrollTo(0, 0);
  }

  async function route() {
    try { await loadBase(); } catch (e) {
      app.innerHTML = `<main class="wrap"><h1>insite</h1><p>Could not load the data files (${esc(e.message)}). The nightly build may still be running; reload in a few minutes.</p></main>`;
      return;
    }
    const h = location.hash.slice(1);
    try {
      if (h.startsWith("player-")) await renderPlayer(h.slice(7));
      else if (h === "slate" || h.startsWith("slate-")) await renderSlate(h.slice(6));
      else if (h === "matrix") await renderMatrix();
      else if (h === "opt" || h.startsWith("opt-")) await renderOpt(h.slice(4));
      else if (h === "build" || h.startsWith("build-")) await renderBuild(h.slice(6));
      else if (h === "preview" || h.startsWith("preview-")) await renderPreview(h.slice(8));
      else if (h === "sim" || h.startsWith("sim-")) location.replace("#build");   // Simulator removed 15 Nov (B5)
      else if (h === "settings") renderSettings();
      else if (h === "injuries") await renderInjuries();
      else if (h === "teams") await renderTeams();
      else if (h === "monthly") await renderMonthly();
      else if (h === "record") await renderRecord();
      else if (h === "history") await renderHistory();
      else if (h === "s1") await renderS1();
      else renderHome();
    } catch (e) {
      app.innerHTML = shell("") + `<main class="wrap"><p>Could not load this page (${esc(e.message)}). Reload to try again.</p></main>`;
    }
  }
  window.addEventListener("hashchange", route);
  let wasSm = window.innerWidth < 640;
  window.addEventListener("resize", () => { const sm = window.innerWidth < 640; if (sm !== wasSm && location.hash === "#matrix") renderMatrix(); wasSm = sm; });
  route();
})();
