import { aggregate, flagEmoji, formatResults, normaliseCountries } from "./lib/engine.js";

const DRAFT_KEY = "na-ladder-roster-draft";
const PIN_HASH = "ff9d27a58b7bc55adad6a33b619ac4817bc83a819e71d2c5215a545aa842171b";
const UNLOCK_KEY = "na-ladder-admin-unlocked";
const NOTIFY_DRAFT_KEY = "nacw-notify-draft-v2";

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );

const fmtTime = (time) => (Number.isFinite(Number(time)) ? Number(time).toFixed(3) : "—");
const fmtPoints = (points) => (points > 0 ? String(points) : "·");

const ordinal = (rank) => {
  if (!Number.isFinite(rank)) return "";
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${rank}th`;
  return `${rank}${["th", "st", "nd", "rd"][rank % 10] ?? "th"}`;
};

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const fmtDate = (iso) => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${dateFmt.format(date)} UK`;
};

const shortFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" });
const fmtShort = (iso) => (iso ? shortFmt.format(new Date(iso)) : "—");

const countdown = (target) => {
  const diff = Date.parse(target) - Date.now();
  if (!Number.isFinite(diff)) return null;
  if (diff <= 0) return "closed";
  const minutes = Math.floor(diff / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
  return `${mins}m`;
};

const SLOT_LABEL = { mon: "Mon", sun: "Sun", tue: "Tue", fri: "Fri" };
const weekLabel = (id) => String(id ?? "").replace(/^(hmotw-|\d{4}-W?)/, "");
const isHardWeek = (id) => String(id ?? "").startsWith("hmotw-");
const weekTitle = (id) => `${isHardWeek(id) ? "HMOTW" : "Week"} ${weekLabel(id)}`;
const sortWeeks = (weeks) =>
  [...weeks].sort(
    (a, b) =>
      Number(isHardWeek(a.id)) - Number(isHardWeek(b.id)) ||
      Number(weekLabel(b.id)) - Number(weekLabel(a.id))
  );
const mapLabel = (map) => (map.type === "hard" ? "HMOTW" : map.motw ? `MOTW ${map.motw}` : (SLOT_LABEL[map.slot] ?? "Map"));

const state = {
  site: null,
  levels: new Map(),
  tab: null,
  query: "",
  draft: null,
  unlocked: false,
  flash: "",
};

/* ---------- roster draft ---------- */

function readDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeDraft(draft) {
  state.draft = draft;
  try {
    if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage full or blocked: keep the draft in memory only */
  }
}

function committedRoster() {
  return {
    countries: normaliseCountries({ countries: state.site.event.countries }),
    players: { ...state.site.event.players },
  };
}

function activeRoster() {
  return state.draft ?? committedRoster();
}

function rosterEvent() {
  const roster = activeRoster();
  return { ...state.site.event, countries: roster.countries, players: roster.players };
}

const NOTIFY_DEFAULTS = {
  webhooks: { motw: "", hmotw: "" },
  maxPerCycle: 8,
  maxPosition: 100,
  arrows: {
    "narrow arrow": "<:narrow:1461468006428311654>",
    "energy arrow": "<:energy:1461467893895004200>",
    "speedy arrow": "<:speedy:1461467948634865809>",
  },
  templates: {
    motw: {
      record: "{arrow} {player} beat the World Record on {map} with {time} [WR {delta}]",
      1: "{arrow} {player} took position 1 on {map} with {time} [WR {delta}]",
      2: "{arrow} {player} took position 2 on {map} with {time} [WR {delta}]",
      3: "{arrow} {player} took position 3 on {map} with {time} [WR {delta}]",
      rest: "{arrow} {player} took position {position} on {map} with {time} [WR {delta}]",
    },
    hmotw: {
      record: "{player} Completed this week's HMOTW - {map} at position 1 with {time} [WR {delta}]",
      1: "{player} Completed this week's HMOTW - {map} at position 1 with {time} [WR {delta}]",
      2: "{player} Completed this week's HMOTW - {map} at position 2 with {time} [WR {delta}]",
      3: "{player} Completed this week's HMOTW - {map} at position 3 with {time} [WR {delta}]",
      rest: "{player} Completed this week's HMOTW - {map} at position {position} with {time} [WR {delta}]",
    },
  },
};

function readNotifyDraft() {
  try {
    const raw = localStorage.getItem(NOTIFY_DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeNotifyDraft(draft) {
  state.notifyDraft = draft;
  try {
    if (draft) localStorage.setItem(NOTIFY_DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(NOTIFY_DRAFT_KEY);
  } catch {
    /* keep in memory only */
  }
}

function committedNotify() {
  const stored = state.notify ?? {};
  const templates = stored.templates ?? {};
  return {
    webhooks: {
      motw: stored.webhooks?.motw ?? stored.webhook ?? NOTIFY_DEFAULTS.webhooks.motw,
      hmotw: stored.webhooks?.hmotw ?? stored.webhook ?? NOTIFY_DEFAULTS.webhooks.hmotw,
    },
    maxPerCycle: stored.maxPerCycle ?? NOTIFY_DEFAULTS.maxPerCycle,
    maxPosition: stored.maxPosition ?? NOTIFY_DEFAULTS.maxPosition,
    arrows: {
      ...NOTIFY_DEFAULTS.arrows,
      ...(state.site.event?.discord?.arrows ?? {}),
      ...(stored.arrows ?? {}),
    },
    templates: {
      motw: { ...NOTIFY_DEFAULTS.templates.motw, ...(templates.motw ?? {}) },
      hmotw: { ...NOTIFY_DEFAULTS.templates.hmotw, ...(templates.hmotw ?? {}) },
    },
  };
}

function activeNotify() {
  const base = committedNotify();
  const draft = state.notifyDraft;
  if (!draft) return base;
  return {
    ...base,
    ...draft,
    webhooks: { ...base.webhooks, ...(draft.webhooks ?? {}) },
    arrows: { ...base.arrows, ...(draft.arrows ?? {}) },
    templates: {
      motw: { ...base.templates.motw, ...(draft.templates?.motw ?? {}) },
      hmotw: { ...base.templates.hmotw, ...(draft.templates?.hmotw ?? {}) },
    },
  };
}

function fillTemplate(template, values) {
  return String(template ?? "").replace(/\{(\w+)\}/g, (match, key) =>
    values[key] === undefined || values[key] === null ? match : String(values[key])
  );
}

function pickTemplate(templates, kind, position) {
  if (kind === "record") return templates.record ?? templates.rest;
  if (position <= 3) return templates[position] ?? templates[String(position)] ?? templates.rest;
  return templates.rest;
}

function notifyPreviewLines(notify) {
  const rows = (map) => (map?.rows ?? []).filter((row) => typeof row.time === "number");
  const motw = state.site.maps.find((map) => map.type !== "hard" && rows(map).length > 1);
  const hard = state.site.maps.find((map) => map.type === "hard" && rows(map).length > 1);
  const lines = [];

  const sample = (map, row, kind, extra = {}) => {
    const best = rows(map)[0];
    const resolved = row.rank === 1 ? "record" : kind;
    const values = {
      arrow: arrowGlyph(map.rows.find((entry) => entry.username === row.username)?.arrow),
      player: row.username,
      map: map.name,
      week: map.week,
      position: row.rank,
      points: row.points,
      time: row.time.toFixed(3),
      wr: best.time.toFixed(3),
      delta: resolved === "record" ? "-0.062" : `${row.time - best.time >= 0 ? "+" : ""}${(row.time - best.time).toFixed(3)}`,
      gap: (row.time - best.time).toFixed(3),
      ...extra,
    };
    return fillTemplate(
      pickTemplate(notify.templates[map.type === "hard" ? "hmotw" : "motw"], resolved, row.rank),
      values
    );
  };

  if (motw) {
    const ranked = rows(motw);
    lines.push(sample(motw, ranked[0], "record"));
    if (ranked[1]) lines.push(sample(motw, ranked[1], "position"));
    if (ranked[6]) lines.push(sample(motw, ranked[6], "position"));
  }
  if (hard) {
    const ranked = rows(hard);
    lines.push(sample(hard, ranked[0], "position"));
    if (ranked[3]) lines.push(sample(hard, ranked[3], "position"));
  }
  return lines;
}

function arrowGlyph(arrow) {
  const key = String(arrow ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return activeNotify().arrows?.[key] ?? NOTIFY_DEFAULTS.arrows[key] ?? "🏹";
}

const weekMaps = (weekId = null) =>
  weekId === null ? state.site.maps : state.site.maps.filter((map) => String(map.week) === String(weekId));

function standingsFor(maps) {
  const weekResults = maps.map((map) => ({
    map: { id: map.id, type: map.type, releasedAt: map.releasedAt, closesAt: map.closesAt },
    rows: map.rows,
  }));
  return aggregate({ weekResults, event: rosterEvent() });
}

const standings = (weekId = null) => standingsFor(weekMaps(weekId));

const seasonMaps = () => {
  const start = state.site.event.seasonStartWeek;
  if (!start) return state.site.maps;
  return state.site.maps.filter((map) => Number(weekLabel(map.week)) >= Number(start));
};

/* ---------- small render helpers ---------- */

const countryOf = (code) => {
  if (!code) return null;
  return activeRoster().countries.find((country) => country.code === code) ?? null;
};

const playerLink = (name) =>
  `<a class="player" href="#/player/${encodeURIComponent(name)}"><span>${esc(name)}</span></a>`;

const countryChip = (code) => {
  const country = countryOf(code);
  if (!country) return `<span class="chip faint"><span class="dot"></span>Unassigned</span>`;
  return `<span class="chip"><span class="dot" style="background:${esc(country.color)}"></span>${esc(
    country.name
  )} <span class="code">${esc(country.code)}</span></span>`;
};

const statusPill = (map) => {
  if (map.locked) return `<span class="pill is-locked">Locked</span>`;
  if (map.status === "open") return `<span class="pill is-open">Open</span>`;
  if (map.status === "scheduled") return `<span class="pill">Scheduled</span>`;
  return `<span class="pill is-closed">Closed</span>`;
};

const typePill = (map) =>
  map.type === "hard" ? `<span class="pill is-hard">Hard map</span>` : `<span class="pill">Standard</span>`;

function pageHead({ eyebrow, title, lede, meta = [], right = "" }) {
  return `
    <header class="page-head">
      <div class="eyebrow">${esc(eyebrow)}</div>
      <div class="head-row">
        <h1>${title}</h1>
        <div class="head-meta">${meta.join("")}${right}</div>
      </div>
      ${lede ? `<p class="lede">${lede}</p>` : ""}
    </header>`;
}

function statsStrip(items) {
  return `<div class="stats">${items
    .map(
      (item) => `<div class="stat">
        <span class="stat-value">${esc(item.value)}</span>
        <span class="stat-label">${esc(item.label)}</span>
      </div>`
    )
    .join("")}</div>`;
}

/* ---------- geometry ---------- */

const WALL_COLORS = {
  normal: "#b9b2d8",
  boost: "#c6f24e",
  bouncy: "#ffb057",
  death: "#fb7185",
  finish: "#c6f24e",
};

const ZONE_COLORS = {
  ice: "#59c2ff",
  boost: "#c6f24e",
  nosteer: "#fb7185",
  rail: "#a855f7",
};

function geometrySvg(level, { padding = 24, grid = true, fit = "meet" } = {}) {
  if (!level?.obstacles?.length) {
    return `<svg viewBox="0 0 100 60" role="img" aria-label="No geometry available"></svg>`;
  }
  const { bounds } = level;
  const width = Math.max(bounds.maxX - bounds.minX, 1) + padding * 2;
  const height = Math.max(bounds.maxY - bounds.minY, 1) + padding * 2;
  const minX = bounds.minX - padding;
  const minY = bounds.minY - padding;
  // Game coordinates have -y as "up"; mirror them so the map reads upright.
  const py = (y) => bounds.minY + bounds.maxY - y;

  const parts = [];
  if (grid) {
    const step = 60;
    const lines = [];
    for (let x = Math.floor(minX / step) * step; x <= minX + width; x += step) {
      lines.push(`<line x1="${x}" y1="${minY}" x2="${x}" y2="${minY + height}" />`);
    }
    for (let y = Math.floor(minY / step) * step; y <= minY + height; y += step) {
      lines.push(`<line x1="${minX}" y1="${y}" x2="${minX + width}" y2="${y}" />`);
    }
    parts.push(
      `<g stroke="rgba(236,232,219,0.06)" stroke-width="1" vector-effect="non-scaling-stroke">${lines.join("")}</g>`
    );
  }

  for (const obstacle of [...level.obstacles].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    const points = obstacle.points
      .map(([x, y]) => `${x},${py(y)}`)
      .join(" ");
    if (obstacle.type === "zone") {
      const color = ZONE_COLORS[obstacle.zoneType] ?? "#93958a";
      parts.push(
        `<polygon points="${points}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-opacity="0.45" stroke-width="1.5" />`
      );
    } else if (obstacle.type === "portal") {
      const [a, b] = obstacle.points;
      const color = "#b79bff";
      parts.push(
        `<line x1="${a[0]}" y1="${py(a[1])}" x2="${b[0]}" y2="${py(b[1])}" stroke="${color}" stroke-width="3" stroke-dasharray="6 6" stroke-linecap="round" />`
      );
    } else {
      const color = WALL_COLORS[obstacle.wallType] ?? WALL_COLORS.normal;
      const thickness = obstacle.thickness || 6;
      const dash = obstacle.wallType === "finish" ? ` stroke-dasharray="8 6"` : "";
      parts.push(
        `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="${thickness}" stroke-linejoin="round" stroke-linecap="round" stroke-opacity="${
          obstacle.wallType === "normal" ? 0.85 : 1
        }"${dash} />`
      );
    }
  }

  return `<svg viewBox="${minX} ${minY} ${width} ${height}" preserveAspectRatio="xMidYMid ${fit}" role="img" aria-label="Map geometry">${parts.join(
    ""
  )}</svg>`;
}

async function loadLevel(id) {
  if (state.levels.has(id)) return state.levels.get(id);
  try {
    const response = await fetch(`./data/levels/${encodeURIComponent(id)}.json`);
    if (!response.ok) throw new Error(String(response.status));
    const level = await response.json();
    state.levels.set(id, level);
    return level;
  } catch {
    state.levels.set(id, null);
    return null;
  }
}

/* ---------- views ---------- */

function viewStandings() {
  const table = standings();
  const weeks = state.site.weeks;
  const maps = state.site.maps;
  const tab = state.tab ?? (table.countries.length > 0 ? "countries" : "players");
  state.tab = tab;

  const openMap = maps.find((map) => map.status === "open");
  const latest = weeks.filter((week) => !isHardWeek(week.id)).at(-1);
  const locked = weeks.length > 0 && weeks.every((week) => week.locked);

  const head = pageHead({
    eyebrow: ["Season totals", weeks.length ? `${weeks.length} week${weeks.length === 1 ? "" : "s"}` : null, latest ? `through week ${weekLabel(latest.id)}` : null]
      .filter(Boolean)
      .join(" · "),
    title: "Country Wars",
    lede: `Every point from every map of the season, added up. Open a week to see the map-by-map scoring that made it.`,
    meta: [
      locked ? `<span class="pill is-locked">All weeks locked</span>` : "",
      openMap ? `<span class="pill is-open">Map open</span>` : "",
      `<span class="pill">${maps.length} maps</span>`,
    ],
  });

  const stats = statsStrip([
    { value: String(table.totals.awarded), label: "season points" },
    { value: String(table.totals.scoredPlayers), label: "players scored" },
    { value: String(table.totals.finishers), label: "finishes counted" },
    { value: String(table.countries.length), label: "countries" },
  ]);

  const tabs = `
    <div class="tabs" role="tablist" aria-label="Season standings">
      <button class="tab" role="tab" data-tab="countries" aria-selected="${tab === "countries"}">Countries</button>
      <button class="tab" role="tab" data-tab="players" aria-selected="${tab === "players"}">Players</button>
    </div>`;

  const body = tab === "countries" ? countriesBoard(table) : seasonPlayersBoard(table);

  return `${head}${stats}${tabs}${body}${weekStrip(weeks)}${foot()}`;
}

function weekStrip(weeks) {
  if (weeks.length === 0) return "";
  const cards = sortWeeks(weeks)
    .map(
      (week) => `
      <a class="week-card" href="#/week/${esc(String(week.id))}">
        <span class="wk-id">${esc(weekTitle(week.id))}</span>
        <span class="wk-meta">${week.maps.length} map${week.maps.length === 1 ? "" : "s"} · ${week.pointsTotal} pts</span>
        <span class="pill ${week.locked ? "is-locked" : week.status === "open" ? "is-open" : "is-closed"}">${
          week.locked ? "Locked" : week.status
        }</span>
      </a>`
    )
    .join("");
  return `
    <section class="section">
      <h2 class="section-title">Weeks <span class="mono faint">map-by-map points</span></h2>
      <div class="week-strip">${cards}</div>
    </section>`;
}

function seasonPlayersBoard(table) {
  if (table.players.length === 0) {
    return `<div class="empty"><h3>No runs counted yet</h3><p>Nothing has been scored. Add maps to <span class="mono">config/maps.json</span> and run <span class="mono">npm run data</span>.</p></div>`;
  }

  const rows = table.players
    .map((player) => {
      const scored = Object.values(player.maps).filter((entry) => entry.points > 0).length;
      const country = countryOf(player.country);
      return `
        <tr class="${player.rank <= 3 ? "is-top" : ""}">
          <td class="rank">${player.rank}</td>
          <td>
            <a class="player" href="#/player/${encodeURIComponent(player.name)}">
              <span class="country-bar" style="background:${esc(country?.color ?? "#6f7368")}"></span>
              <span>${esc(player.name)}</span>
            </a>
          </td>
          <td class="hide-sm">${country ? countryChip(player.country) : `<span class="faint mono" style="font-size:11px">—</span>`}</td>
          <td class="num mono hide-sm" style="font-size:12px">${scored}</td>
          <td class="num mono hide-sm" style="font-size:12px">${player.wins}</td>
          <td class="num total">${player.points}</td>
        </tr>`;
    })
    .join("");

  return `
    ${podium(table.players, {
      name: (player) => playerLink(player.name),
      sub: (player) => countryChip(player.country),
      points: (player) => `${player.points} pts`,
    })}
    <div class="board-wrap">
      <table class="board">
        <caption>Season player standings · ${table.players.length} players · all weeks added up</caption>
        <thead>
          <tr>
            <th>#</th>
            <th>Player</th>
            <th class="hide-sm">Country</th>
            <th class="num hide-sm">Maps</th>
            <th class="num hide-sm">Wins</th>
            <th class="num">Total</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function viewWeeks() {
  const weeks = state.site.weeks;
  const head = pageHead({
    eyebrow: "Season",
    title: "Weeks",
    lede: "Each week pays its own points: three standard maps, plus the hard map. Open a week to see who took what on every map.",
    meta: [`<span class="pill">${weeks.length} weeks</span>`],
  });
  if (weeks.length === 0) {
    return `${head}<div class="empty"><h3>No weeks yet</h3><p>Add maps to <span class="mono">config/maps.json</span>, then run <span class="mono">npm run data</span>.</p></div>${foot()}`;
  }
  return `${head}${weekStrip(weeks)}${foot()}`;
}

function viewWeek(id) {
  const week = state.site.weeks.find((entry) => String(entry.id) === String(id));
  if (!week) {
    return `${pageHead({ eyebrow: "Week", title: "Not found", lede: "That week is not in this build." })}<div class="empty"><h3>No such week</h3><p>Pick a week from the list.</p><div><a class="btn primary" href="#/weeks">All weeks</a></div></div>${foot()}`;
  }

  const maps = weekMaps(week.id);
  const table = standings(week.id);
  const tab = state.tab ?? (table.countries.length > 0 ? "countries" : "players");
  state.tab = tab;

  const head = pageHead({
    eyebrow: [isHardWeek(week.id) ? "Hard map" : "Week", weekTitle(week.id).toLowerCase(), `${fmtShort(week.releasedAt)} – ${fmtShort(week.closesAt)}`]
      .filter(Boolean)
      .join(" · "),
    title: weekTitle(week.id),
    lede: `Map-by-map points for this week. Every map pays the top 15, best run counts, and the hard map pays a flat bonus.`,
    meta: [
      week.locked ? `<span class="pill is-locked">Locked</span>` : `<span class="pill is-${week.status === "open" ? "open" : "closed"}">${week.status}</span>`,
      `<span class="pill">${maps.length} maps</span>`,
      `<span class="pill">${week.pointsTotal} pts</span>`,
    ],
    right: `<a class="btn" href="#/">Season table</a>`,
  });

  const stats = statsStrip([
    { value: String(table.totals.awarded), label: "points this week" },
    { value: String(table.totals.scoredPlayers), label: "players scored" },
    { value: String(table.totals.finishers), label: "finishes counted" },
    { value: String(table.countries.length), label: "countries" },
  ]);

  const tabs = `
    <div class="tabs" role="tablist" aria-label="Week standings">
      <button class="tab" role="tab" data-tab="countries" aria-selected="${tab === "countries"}">Countries</button>
      <button class="tab" role="tab" data-tab="players" aria-selected="${tab === "players"}">Players</button>
    </div>`;

  const body = tab === "countries" ? countriesBoard(table) : playersBoard(table, maps);

  const chips = `
    <section class="section">
      <h2 class="section-title">Maps <span class="mono faint">this week</span></h2>
      <div class="map-chips">
        ${maps
          .map(
            (map) => `
          <a class="map-chip" href="#/map/${esc(map.id)}">
            <span class="mc-label">${esc(mapLabel(map))}</span>
            <span class="mc-name">${esc(map.name)}</span>
            ${statusPill(map)}
          </a>`
          )
          .join("")}
      </div>
    </section>`;

  return `${head}${stats}${tabs}${body}${chips}${foot()}`;
}

function podium(entries, { name, sub, points }) {
  if (entries.length === 0) return "";
  const order = entries.slice(0, 3);
  const classes = { 1: "first", 2: "second", 3: "third" };
  return `<div class="podium">${order
    .map(
      (entry) => `
      <div class="slab ${classes[entry.rank] ?? ""}">
        <span class="ghost-rank" aria-hidden="true">${entry.rank}</span>
        <span class="slab-rank">${entry.rank === 1 ? "Leader" : `Place ${entry.rank}`}</span>
        <span class="slab-name">${name(entry)}</span>
        <span class="slab-sub">${sub(entry)}<span class="slab-points">${esc(points(entry))}</span></span>
      </div>`
    )
    .join("")}</div>`;
}

function countriesBoard(table) {
  if (table.countries.length === 0) {
    return `<div class="empty">
      <h3>No countries assigned yet</h3>
      <p>Every player's points roll up into their country, but nobody is on a roster yet. Assign players in the admin panel — one line per country, or one dropdown at a time — then copy the config into <span class="mono">config/event.json</span>.</p>
      <div><a class="btn primary" href="#/admin">Open admin panel</a></div>
    </div>`;
  }

  const max = table.countries[0].countedPoints || 1;
  const rows = table.countries
    .map(
      (country) => `
      <tr class="${country.rank <= 3 ? "is-top" : ""}">
        <td class="rank">${country.rank}</td>
        <td>
          <a class="player" href="#/country/${esc(country.code)}">
            <span class="country-bar" style="background:${esc(country.color)}"></span>
            <span>${esc(country.name)}</span>
            <span class="mono faint" style="font-size:10px">${esc(country.code)}</span>
          </a>
        </td>
        <td class="num mono">${country.activePlayers}</td>
        <td class="hide-sm mono faint" style="font-size:12px">${esc(country.players[0]?.name ?? "—")}</td>
        <td style="width:26%"><div class="bar"><span style="width:${Math.round(
          (country.countedPoints / max) * 100
        )}%;background:${esc(country.color)}"></span></div></td>
        <td class="num total">${country.countedPoints}</td>
      </tr>`
    )
    .join("");

  return `
    ${podium(
      table.countries,
      {
        name: (country) => esc(country.name),
        sub: (country) => `<span>${country.activePlayers} scoring player${country.activePlayers === 1 ? "" : "s"}</span>`,
        points: (country) => `${country.countedPoints} pts`,
      }
    )}
    <div class="board-wrap">
      <table class="board">
        <caption>Country standings · ${table.countries.length} countries · ${
          state.site.event.countryScoreMode === "bestN"
            ? `best ${state.site.event.countryBestN} players count`
            : "every player's points count"
        }</caption>
        <thead>
          <tr>
            <th>#</th>
            <th>Country</th>
            <th class="num">Players</th>
            <th class="hide-sm">Best</th>
            <th>Share</th>
            <th class="num">Points</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function playersBoard(table, maps) {
  if (table.players.length === 0) {
    return `<div class="empty"><h3>No runs counted yet</h3><p>Nothing has been scored for this week. Add maps to <span class="mono">config/maps.json</span> and run <span class="mono">npm run data</span>.</p></div>`;
  }

  const header = maps
    .map(
      (map) =>
        `<th class="num" title="${esc(map.name)} · closes ${esc(fmtDate(map.closesAt))}">
          <span class="mono">${esc(mapLabel(map))}</span>
          <span class="mono" style="display:block;font-weight:400;letter-spacing:.04em;color:var(--paper-dim)">${esc(
            map.name.length > 14 ? `${map.name.slice(0, 13)}…` : map.name
          )}</span>
        </th>`
    )
    .join("");

  const rows = table.players
    .map((player) => {
      const cells = maps
        .map((map) => {
          const entry = player.maps[map.id];
          if (!entry) return `<td class="num cell-points zero">·</td>`;
          return `<td class="num cell-points ${entry.points > 0 ? "" : "zero"}">${fmtPoints(
            entry.points
          )}<span class="cell-rank">${ordinal(entry.rank)}</span></td>`;
        })
        .join("");
      const country = countryOf(player.country);
      return `
        <tr class="${player.rank <= 3 ? "is-top" : ""}">
          <td class="rank">${player.rank}</td>
          <td>
            <a class="player" href="#/player/${encodeURIComponent(player.name)}">
              <span class="country-bar" style="background:${esc(country?.color ?? "#6f7368")}"></span>
              <span>${esc(player.name)}</span>
            </a>
          </td>
          <td class="hide-sm">${country ? countryChip(player.country) : `<span class="faint mono" style="font-size:11px">—</span>`}</td>
          ${cells}
          <td class="num total">${player.points}</td>
        </tr>`;
    })
    .join("");

  return `
    ${podium(
      table.players,
      {
        name: (player) => playerLink(player.name),
        sub: (player) => countryChip(player.country),
        points: (player) => `${player.points} pts`,
      }
    )}
    <div class="board-wrap">
      <table class="board">
        <caption>Player standings · ${table.players.length} players · best run per map · equal times rank by first set</caption>
        <thead>
          <tr>
            <th>#</th>
            <th>Player</th>
            <th class="hide-sm">Country</th>
            ${header}
            <th class="num">Total</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function viewPlayer(rawName) {
  const name = rawName;
  const all = standings();
  const season = standingsFor(seasonMaps());
  const player = all.players.find((entry) => entry.name === name);

  if (!player) {
    return `${pageHead({
      eyebrow: "Player",
      title: "Not found",
      lede: "Nobody by that name is on the boards yet.",
    })}<div class="empty"><h3>No such player</h3><p>Names come straight from the game's leaderboards.</p><div><a class="btn primary" href="#/">Season table</a></div></div>${foot()}`;
  }

  const seasonPlayer = season.players.find((entry) => entry.name === name) ?? player;
  const country = countryOf(player.country);
  const entries = Object.entries(player.maps)
    .map(([id, entry]) => ({ ...entry, map: state.site.maps.find((map) => map.id === id) }))
    .filter((entry) => entry.map)
    .sort((a, b) => Date.parse(b.map.closesAt) - Date.parse(a.map.closesAt) || a.rank - b.rank);

  const best = entries.reduce((top, entry) => (!top || entry.rank < top.rank ? entry : top), null);
  const wins = entries.filter((entry) => entry.rank === 1).length;
  const podiums = entries.filter((entry) => entry.rank <= 3).length;
  const oneSeason = all.players.length === season.players.length && seasonPlayer.points === player.points;

  const head = pageHead({
    eyebrow: ["Player", country ? country.name : "Unassigned", `${entries.length} map${entries.length === 1 ? "" : "s"} played`]
      .filter(Boolean)
      .join(" · "),
    title: esc(player.name),
    lede: `Season rank ${ordinal(seasonPlayer.rank)} of ${season.players.length} on ${
      seasonPlayer.points
    } points. All-time rank ${ordinal(player.rank)} of ${all.players.length} on ${player.points} points.`,
    meta: [
      `<span class="pill">${seasonPlayer.points} pts this season</span>`,
      country ? `<span class="pill" style="border-color:${esc(country.color)}">${esc(country.name)}</span>` : "",
    ],
    right: `<a class="btn" href="#/">Season table</a>`,
  });

  const stats = statsStrip([
    { value: `#${seasonPlayer.rank}`, label: "season position" },
    { value: `#${player.rank}`, label: oneSeason ? "all-time (one season)" : "all-time position" },
    { value: String(player.points), label: "points ever" },
    { value: String(player.wins), label: player.wins === 1 ? "win" : "wins" },
  ]);

  const bestCard = best
    ? `<div class="fact"><span class="fact-label">Best placement</span><span class="fact-value">${ordinal(
        best.rank
      )}</span><span class="fact-sub">${esc(best.map.name)} · ${fmtTime(best.time)} · ${best.points} pts</span></div>`
    : "";

  const facts = `
    <div class="fact-grid">
      ${bestCard}
      <div class="fact"><span class="fact-label">Podiums</span><span class="fact-value">${podiums}</span><span class="fact-sub">top 3 finishes</span></div>
      <div class="fact"><span class="fact-label">Maps played</span><span class="fact-value">${entries.length}</span><span class="fact-sub">${player.finishes} finishes counted</span></div>
      <div class="fact"><span class="fact-label">Best time</span><span class="fact-value">${fmtTime(player.bestTime)}</span><span class="fact-sub">across every map</span></div>
    </div>`;

  const rows = entries
    .map(
      (entry) => `
      <tr class="${entry.rank <= 3 ? "is-top" : ""}">
        <td class="mono faint" style="font-size:11px">${esc(weekTitle(entry.map.week))}</td>
        <td><a class="player" href="#/map/${esc(entry.map.id)}"><span>${esc(entry.map.name)}</span></a></td>
        <td>${typePill(entry.map)}</td>
        <td class="rank">${entry.rank}</td>
        <td class="num mono">${fmtTime(entry.time)}</td>
        <td class="num total">${fmtPoints(entry.points)}</td>
      </tr>`
    )
    .join("");

  return `${head}${stats}${facts}
    <div class="board-wrap">
      <table class="board">
        <caption>${esc(player.name)} · every map, best run only</caption>
        <thead>
          <tr>
            <th>Week</th>
            <th>Map</th>
            <th>Type</th>
            <th class="num">Place</th>
            <th class="num">Time</th>
            <th class="num">Points</th>
          </tr>
        </thead>
        <tbody>${rows || `<tr class="empty-row"><td colspan="6">No scored runs yet.</td></tr>`}</tbody>
      </table>
    </div>
    ${foot()}`;
}

function viewMaps() {
  const maps = state.site.maps;
  const head = pageHead({
    eyebrow: "Schedule",
    title: "Maps",
    lede: "Every map in the season, its window, and what it paid. A map scores from any run set before it closes — including runs set months earlier.",
    meta: [`<span class="pill">${maps.length} maps</span>`],
  });

  if (maps.length === 0) {
    return `${head}<div class="empty"><h3>No maps yet</h3><p>Add the week's three map ids to <span class="mono">config/maps.json</span>, then run <span class="mono">npm run data</span>.</p></div>${foot()}`;
  }

  const weeks = [...new Set(maps.map((map) => map.week))];
  const sections = weeks
    .map((week) => {
      const weekMaps = maps.filter((map) => map.week === week);
      const weekMeta = state.site.weeks.find((entry) => entry.id === week);
      return `
        <div class="week-head">
          <h2>${esc(weekTitle(week))}</h2>
          <span class="mono faint" style="font-size:11px">
            ${weekMeta?.status === "closed" ? "closed" : weekMeta?.status ?? ""} · ${weekMaps.length} maps ·
            ${weekMaps.reduce((total, map) => total + map.pointsTotal, 0)} pts
          </span>
        </div>
        <div class="cards">
          ${weekMaps.map(mapCard).join("")}
        </div>`;
    })
    .join("");

  return `${head}${sections}${foot()}`;
}

function mapCard(map) {
  return `
    <a class="card" href="#/map/${esc(map.id)}">
      <div class="card-head">
        <div>
          <div class="card-title">${esc(map.name)}</div>
          <div class="card-id">${esc(map.id)} · ${esc(mapLabel(map))}</div>
        </div>
        ${statusPill(map)}
      </div>
      <div class="card-thumb" data-thumb="${esc(map.id)}"></div>
      <div class="card-rows">
        <div><span class="k">Window</span><span>${esc(fmtDate(map.releasedAt))} → ${esc(
          fmtDate(map.closesAt)
        )}</span></div>
        <div><span class="k">Winner</span><span>${
          map.winner ? `${esc(map.winner.username)} · ${fmtTime(map.winner.time)}` : "—"
        }</span></div>
      </div>
      <div class="card-foot">
        ${typePill(map)}
        <span class="mono faint" style="font-size:11px">${map.pointsTotal} pts · ${
          map.rows.filter((row) => row.points > 0).length
        } scored</span>
      </div>
    </a>`;
}

function viewMap(id) {
  const map = state.site.maps.find((entry) => entry.id === id);
  if (!map) {
    return `${pageHead({ eyebrow: "Map", title: "Unknown map", lede: "That map is not part of this season." })}${foot()}`;
  }

  const head = pageHead({
    eyebrow: `${mapLabel(map)} · ${map.week ? weekTitle(map.week).toLowerCase() : "no week"}`,
    title: esc(map.name),
    lede: map.locked
      ? `Frozen on ${esc(fmtDate(map.lockedAt))}. Runs after the close can no longer change this table — play the map anyway, it just will not count.`
      : `Scores update from the live board until the map closes on ${esc(fmtDate(map.closesAt))}.`,
    meta: [statusPill(map), typePill(map), `<span class="mono faint" style="font-size:11px">${esc(map.id)}</span>`],
    right: `<button class="btn" data-copy-results="${esc(map.id)}">Copy results</button>`,
  });

  const resultsText = formatResults({ map, rows: map.rows, event: state.site.event, week: map.week });

  const scoringNote =
    map.type === "hard"
      ? `<div class="scoring-note">Hard map: finishing inside the window pays a flat <strong>${
          map.scoring?.bonus ?? 10
        } points</strong>${
          map.scoring?.mode === "placement+bonus" ? ", plus the normal placement points" : ", with no placement points on top"
        }.</div>`
      : `<div class="scoring-note">Placement points: 1st pays <strong>${
          map.scoring?.table?.[0] ?? 15
        }</strong> down to 15th, which pays <strong>1</strong>. Equal times take separate places — the run set first ranks higher.</div>`;

  const rows = map.rows
    .map(
      (row) => `
      <tr class="${row.rank <= 3 && row.counted ? "is-top" : ""}">
        <td class="rank">${row.rank}</td>
        <td><span class="player">${esc(row.username)}</span></td>
        <td class="num mono">${fmtTime(row.time)}${
          row.tied
            ? ` <span class="tie" title="Same time as the neighbouring place — the earlier run ranks higher">=</span>`
            : ""
        }</td>
        <td class="hide-sm mono faint" style="font-size:11px">${esc(row.arrow ?? "—")}</td>
        <td class="num total">${fmtPoints(row.points)}</td>
      </tr>`
    )
    .join("");

  return `${head}
    <div class="map-layout">
      <div>
        <div class="geometry" data-geometry="${esc(map.id)}"></div>
        <div class="legend">
          <span><i style="background:#b9b2d8"></i>wall</span>
          <span><i style="background:#c6f24e"></i>boost / finish</span>
          <span><i style="background:#ffb057"></i>bouncy</span>
          <span><i style="background:#fb7185"></i>death</span>
          <span><i style="background:#59c2ff"></i>ice</span>
          <span><i style="background:#a855f7"></i>portal</span>
        </div>
        ${scoringNote}
      </div>
      <div>
        <div class="map-meta">
          <div><span class="k">Creator</span><span>${esc(map.creator ?? "—")}</span></div>
          <div><span class="k">Opens</span><span class="mono">${esc(fmtDate(map.releasedAt))}</span></div>
          <div><span class="k">Closes</span><span class="mono">${esc(fmtDate(map.closesAt))}</span></div>
          <div><span class="k">Finishers</span><span class="mono">${map.finishers ?? map.rows.length}</span></div>
          <div><span class="k">World record</span><span class="mono">${
            map.worldRecord ? `${fmtTime(map.worldRecord.completion_time)} · ${esc(map.worldRecord.username ?? "")}` : "—"
          }</span></div>
          <div><span class="k">Points paid</span><span class="mono">${map.pointsTotal}</span></div>
        </div>
        <div class="panel" style="margin-top:14px">
          <h3>Fastest<span class="mono faint" style="font-size:9px">top 3</span></h3>
          <div class="player-list">
            ${map.rows
              .slice(0, 3)
              .map(
                (row) => `
              <div class="player-row">
                <span class="pr-rank">${row.rank}</span>
                <span>${esc(row.username)}</span>
                <span class="pr-points">${fmtTime(row.time)}</span>
              </div>`
              )
              .join("") || `<p class="hint">No runs yet.</p>`}
          </div>
        </div>
        <div class="panel" style="margin-top:14px">
          <h3>Discord post<span class="mono faint" style="font-size:9px">results channel</span></h3>
          <pre class="results-text" id="results-text">${esc(resultsText)}</pre>
        </div>
      </div>
    </div>
    <div class="board-wrap">
      <table class="board">
        <caption>Every counted run · ${map.rows.length} players · ${map.pointsTotal} points</caption>
        <thead>
          <tr><th>#</th><th>Player</th><th class="num">Time</th><th class="hide-sm">Arrow</th><th class="num">Points</th></tr>
        </thead>
        <tbody>${rows || `<tr class="empty-row"><td colspan="5">No runs before the close.</td></tr>`}</tbody>
      </table>
    </div>
    ${foot()}`;
}

function viewCountry(code) {
  const table = standings();
  const country = table.countries.find((entry) => entry.code === code);
  if (!country) {
    return `${pageHead({ eyebrow: "Country", title: "Unknown country", lede: "That country is not on the roster yet." })}${foot()}`;
  }

  const maps = state.site.maps;
  const head = pageHead({
    eyebrow: `Country · place ${country.rank} of ${table.countries.length}`,
    title: `<span style="color:${esc(country.color)}">${esc(country.name)}</span>`,
    lede: `${country.players.length} player${country.players.length === 1 ? "" : "s"} on the roster, ${
      country.activePlayers
    } scoring this week. Points are the sum of every player's points.`,
    meta: [`<span class="pill">${country.code}</span>`, `<span class="pill">${country.countedPoints} pts</span>`],
  });

  const rows = country.players
    .map(
      (player) => `
      <tr class="${player.rank <= 3 ? "is-top" : ""}">
        <td class="rank">${player.rank}</td>
        <td><a class="player" href="#/player/${encodeURIComponent(player.name)}"><span>${esc(player.name)}</span></a></td>
        ${maps
          .map((map) => {
            const entry = player.maps[map.id];
            if (!entry) return `<td class="num cell-points zero">·</td>`;
            return `<td class="num cell-points ${entry.points > 0 ? "" : "zero"}">${fmtPoints(
              entry.points
            )}<span class="cell-rank">${entry.rank}</span></td>`;
          })
          .join("")}
        <td class="num total">${player.points}</td>
      </tr>`
    )
    .join("");

  return `${head}
    <div class="board-wrap">
      <table class="board">
        <caption>${esc(country.name)} · ${country.points} points from ${
          country.players.length
        } players</caption>
        <thead>
          <tr>
            <th>#</th>
            <th>Player</th>
            ${maps
              .map(
                (map) =>
                  `<th class="num" title="${esc(map.name)} · ${esc(fmtDate(map.closesAt))}">${esc(
                    mapLabel(map)
                  )}</th>`
              )
              .join("")}
            <th class="num">Total</th>
          </tr>
        </thead>
        <tbody>${rows || `<tr class="empty-row"><td colspan="${maps.length + 3}">Nobody assigned yet.</td></tr>`}</tbody>
      </table>
    </div>
    ${foot()}`;
}

function viewRoster() {
  const table = standings();
  const query = state.query.trim().toLowerCase();
  const matches = (player) => !query || player.name.toLowerCase().includes(query);

  const groups = [
    ...table.countries.map((country) => ({
      name: country.name,
      code: country.code,
      color: country.color,
      players: country.players.filter(matches),
      points: country.countedPoints,
    })),
    {
      name: "Unassigned",
      code: "—",
      color: "#6f7368",
      players: table.unassigned.players.filter(matches),
      points: table.unassigned.points,
    },
  ].filter((group) => group.players.length > 0);

  const head = pageHead({
    eyebrow: "Roster",
    title: "Who plays for whom",
    lede: "Every player who has set a counted run. Assignments live in <span class='mono'>config/event.json</span> and can be edited in the admin panel.",
    meta: [`<span class="pill">${table.players.length} players</span>`],
    right: `<a class="btn" href="#/admin">Assign</a>`,
  });

  return `${head}
    <div style="margin-top:22px;max-width:340px">
      <input class="search" id="roster-search" type="search" placeholder="Search players…" value="${esc(
        state.query
      )}" aria-label="Search players" />
    </div>
    <div class="split">
      ${groups
        .map(
          (group) => `
        <section class="panel">
          <h3>
            <span class="chip"><span class="dot" style="background:${esc(group.color)}"></span>${esc(group.name)}</span>
            <span class="mono faint" style="font-size:10px">${group.players.length} · ${group.points} pts</span>
          </h3>
          <div class="player-list ${group.players.length > 14 ? "is-scroll" : ""}">
            ${group.players
              .map(
                (player) => `
              <div class="player-row is-roster">
                <span class="pr-rank">${player.rank}</span>
                <a class="player" href="#/player/${encodeURIComponent(player.name)}"><span>${esc(player.name)}</span></a>
                <span class="pr-points">${player.points}</span>
                <span class="pr-maps">${state.site.maps
                  .map((map) => {
                    const entry = player.maps[map.id];
                    return `<span class="pr-map">${esc(
                      mapLabel(map)
                    )} <b>${entry ? entry.points : "·"}</b></span>`;
                  })
                  .join("")}</span>
              </div>`
              )
              .join("")}
          </div>
        </section>`
        )
        .join("")}
    </div>
    ${foot()}`;
}

function viewRules() {
  const event = state.site.event;
  const points = event.placementPoints ?? [];
  const head = pageHead({
    eyebrow: "Rules",
    title: "How it works",
    lede: "Three maps a week, one hard map on Monday, points on every map. Everything below is enforced by the scorer, not by hand.",
  });

  const rule = (num, title, body) => `
    <div class="rule">
      <span class="rule-num">${String(num).padStart(2, "0")}</span>
      <div><h3>${title}</h3>${body}</div>
    </div>`;

  return `${head}
    <div class="rules">
      ${rule(
        1,
        "Three maps a week, plus a hard map",
        `<p>Map 1 drops <strong>Sunday 6pm UK</strong>, map 2 <strong>Tuesday 6pm UK</strong>, map 3 <strong>Friday 6pm UK</strong>, and the hard map of the week drops <strong>Monday 6pm UK</strong>. Releases are announced in the maps channel.</p>`
      )}
      ${rule(
        2,
        "Points on every map, top 15 only",
        `<p>First place takes <strong>${points[0] ?? 15}</strong>, then it counts down one point per place, so fifteenth takes <strong>${
          points[points.length - 1] ?? 1
        }</strong>. Sixteenth and below score nothing.</p>
         <div class="kv mono faint" style="font-size:11px">${points
           .map((value, index) => `${index + 1}→${value}`)
           .join(" · ")}</div>`
      )}
      ${rule(
        3,
        "Your best run counts",
        `<p>One run per player per map — the fastest one. Extra attempts do not stack.</p>`
      )}
      ${rule(
        4,
        "The window runs to the close, not the release",
        `<p>Any run set <strong>before the map closes</strong> counts, even one set months before the map was announced. A run set after the close never counts, however fast it is — play it anyway, it just will not score.</p>`
      )}
      ${rule(
        5,
        "The hard map pays a flat 10",
        `<p>The hard map is a separate pool: <strong>any</strong> completion inside the window takes <strong>${
          event.hardMapBonus ?? 10
        } points</strong>, whatever your position on the board — first and last are paid the same. Winning it earns a country thrust of your choice.</p>`
      )}
      ${rule(
        6,
        "You play for yourself and your country",
        `<p>Every player's points are also added to their country's total, so a country with more active players climbs faster. A player with no country shows up under Unassigned until an admin assigns one.</p>`
      )}
      ${rule(
        7,
        "Equal times are ranked by who set it first",
        `<p>Points follow the position, not the clock. Two identical times take consecutive places and the run set earlier takes the higher one, so a map always pays exactly <strong>${points.reduce(
          (total, value) => total + value,
          0
        )} points</strong> across the week.</p>`
      )}
      ${rule(
        8,
        "A closed week is frozen",
        `<p>When a week closes its tables are locked to a file in <span class="mono">config/locks/</span>. Late runs, deleted runs and board reshuffles cannot rewrite history. Country totals are not frozen — move a player to another country later and their points travel with them.</p>`
      )}
      ${rule(
        9,
        "Where results go",
        `<p>Map results are posted in the results channel, hard map results in their own channel, and the standings live on this site. Points only count for the week the map belongs to.</p>`
      )}
    </div>
    ${foot()}`;
}

/* ---------- admin ---------- */

function notifyPanel() {
  const notify = activeNotify();
  const tpl = notify.templates;
  const field = (group, key, label) => `
    <label class="field tpl-field">
      <span class="eyebrow" style="margin-bottom:4px">${label}</span>
      <input class="tpl-input" data-notify="templates.${group}.${key}" value="${esc(tpl[group][key] ?? "")}" spellcheck="false" />
    </label>`;
  return `
  <section class="panel panel-notify">
    <h3>Record alerts<span class="mono faint" style="font-size:9px">Discord messages</span></h3>
    <p class="hint">The tracker posts these as runs land. Edit here, then copy the config into <span class="mono">config/notify.json</span>.</p>
    <div class="notify-row">
      <label class="field">
        <span class="eyebrow" style="margin-bottom:4px">MOTW webhook</span>
        <input class="tpl-input" data-notify="webhooks.motw" value="${esc(notify.webhooks.motw)}" placeholder="https://discord.com/api/webhooks/..." spellcheck="false" />
        <span class="hint">Or the repo secret <span class="mono">DISCORD_WEBHOOK_URL_MOTW</span> — this file is public.</span>
      </label>
      <label class="field">
        <span class="eyebrow" style="margin-bottom:4px">HMOTW webhook</span>
        <input class="tpl-input" data-notify="webhooks.hmotw" value="${esc(notify.webhooks.hmotw)}" placeholder="https://discord.com/api/webhooks/..." spellcheck="false" />
        <span class="hint">Or the repo secret <span class="mono">DISCORD_WEBHOOK_URL_HMOTW</span>.</span>
      </label>
      <label class="field tpl-narrow">
        <span class="eyebrow" style="margin-bottom:4px">Max per cycle</span>
        <input class="tpl-input" type="number" min="1" max="30" data-notify="maxPerCycle" value="${esc(notify.maxPerCycle)}" />
      </label>
      <label class="field tpl-narrow">
        <span class="eyebrow" style="margin-bottom:4px">Deepest position</span>
        <input class="tpl-input" type="number" min="1" max="100" data-notify="maxPosition" value="${esc(notify.maxPosition)}" />
      </label>
    </div>
    <div class="notify-row">
      ${Object.keys(notify.arrows)
        .map(
          (name) => `
        <label class="field tpl-narrow">
          <span class="eyebrow" style="margin-bottom:4px">${esc(name)}</span>
          <input class="tpl-input" data-notify="arrows.${esc(name)}" value="${esc(notify.arrows[name])}" spellcheck="false" />
        </label>`
        )
        .join("")}
    </div>
    <div class="tpl-grid">
      <div>
        <h4>Standard maps</h4>
        ${field("motw", "record", "World record")}
        ${field("motw", "1", "1st place")}
        ${field("motw", "2", "2nd place")}
        ${field("motw", "3", "3rd place")}
        ${field("motw", "rest", "4th – 100th")}
      </div>
      <div>
        <h4>Hard maps (HMOTW)</h4>
        ${field("hmotw", "record", "World record")}
        ${field("hmotw", "1", "1st place")}
        ${field("hmotw", "2", "2nd place")}
        ${field("hmotw", "3", "3rd place")}
        ${field("hmotw", "rest", "4th – 100th")}
      </div>
    </div>
    <p class="hint">Placeholders: <span class="mono">{arrow} {player} {map} {position} {time} {wr} {delta} {gap} {points} {week}</span>. Arrow fields accept a custom server emoji such as <span class="mono">&lt;:narrow:123456789&gt;</span>.</p>
    <h4>Preview</h4>
    <pre class="notify-preview" id="notify-preview">${esc(notifyPreviewLines(notify).join("\n"))}</pre>
    <div class="admin-bar">
      <span class="mono" id="notify-status" style="font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--paper-dim)">
        ${state.notifyDraft ? "unsaved draft" : "matches config/notify.json"}
      </span>
      <span class="spacer"></span>
      <button class="btn primary" data-admin="notify-save">Save</button>
      <button class="btn" data-admin="notify-copy">Copy notify config</button>
      <button class="btn" data-admin="notify-download">Download notify.json</button>
      <button class="btn ghost" data-admin="notify-reset" ${state.notifyDraft ? "" : "disabled"}>Reset</button>
    </div>
  </section>`;
}

function viewAdmin() {
  const head = pageHead({
    eyebrow: "Admin",
    title: "Roster &amp; countries",
    lede: "Assign players to countries, then copy the config into <span class='mono'>config/event.json</span>. Nothing is published until you paste it and run <span class='mono'>npm run data</span>.",
  });

  if (!state.unlocked) {
    return `${head}
      <form class="gate" id="gate-form" autocomplete="off">
        <label class="field">
          <span class="eyebrow" style="margin-bottom:4px">Admin PIN</span>
          <input class="pin-input" id="pin" type="password" inputmode="numeric" maxlength="8" aria-label="Admin PIN" />
        </label>
        <div class="gate-error" id="gate-error" role="status"></div>
        <button class="btn primary" type="submit">Unlock</button>
        <p class="hint">The PIN keeps the panel out of the way on a public site. It is a UI lock, not encryption — the roster itself is public.</p>
      </form>${foot()}`;
  }

  const roster = activeRoster();
  const table = standings();
  const draft = state.draft;
  const dirty = Boolean(draft);

  const options = (selected) =>
    [`<option value="">— Unassigned</option>`]
      .concat(
        roster.countries.map(
          (country) =>
            `<option value="${esc(country.code)}" ${selected === country.code ? "selected" : ""}>${esc(
              country.name
            )}</option>`
        )
      )
      .join("");

  const assignRows = table.players
    .map(
      (player) => `
      <div class="assign-row">
        <span class="ar-rank">${player.rank}</span>
        <span class="ar-name">
          <span>${esc(player.name)}</span>
          <span class="ar-points">${player.points}</span>
        </span>
        <select data-assign="${esc(player.name)}" aria-label="Country for ${esc(player.name)}">
          ${options(player.country)}
        </select>
      </div>`
    )
    .join("");

  const countryCards = roster.countries
    .map((country) => {
      const players = table.players.filter((player) => player.country === country.code);
      return `
        <div class="country-card" data-country="${esc(country.code)}">
          <div class="cc-head">
            <input type="color" value="${esc(country.color)}" data-color="${esc(country.code)}" aria-label="Colour for ${esc(
        country.name
      )}" />
            <span class="cc-name">${esc(country.name)}</span>
            <span class="cc-flag" title="Flag comes from the country code">${flagEmoji(country.code) || "··"}</span>
            <input class="cc-code-input" data-country-code="${esc(country.code)}" value="${esc(
              country.code
            )}" maxlength="2" aria-label="ISO code for ${esc(country.name)}" title="Two-letter ISO code, used for the flag" />
            <span style="margin-left:auto"></span>
            <button class="btn ghost" data-remove-country="${esc(country.code)}" title="Remove country">Remove</button>
          </div>
          <div class="chips">
            ${
              players.length
                ? players
                    .map(
                      (player) =>
                        `<button class="chip-btn" data-unassign="${esc(player.name)}" title="Unassign ${esc(
                          player.name
                        )}">${esc(player.name)} ×</button>`
                    )
                    .join("")
                : `<span class="hint">No players yet.</span>`
            }
          </div>
        </div>`;
    })
    .join("");

  const json = JSON.stringify({ countries: roster.countries, players: roster.players }, null, 2);

  return `${head}
    <div class="admin-bar">
      <span class="mono" style="font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--paper-dim)">
        ${roster.countries.length} countries · ${Object.keys(roster.players).length} assigned · ${
          table.unassigned.players.length
        } unassigned
      </span>
      ${dirty ? `<span class="dirty">unsaved draft</span>` : `<span class="mono faint" style="font-size:10px">matches config</span>`}
      ${state.flash ? `<span class="admin-flash">${esc(state.flash)}</span>` : ""}
      <span class="spacer"></span>
      <button class="btn primary" data-admin="save-roster">Save</button>
      <button class="btn" data-admin="copy">Copy config</button>
      <button class="btn" data-admin="download">Download</button>
      <button class="btn ghost" data-admin="reset" ${dirty ? "" : "disabled"}>Reset draft</button>
      <button class="btn ghost" data-admin="lock">Lock panel</button>
    </div>

    <div class="admin-grid">
      <section class="panel panel-bulk">
        <h3>Bulk assign<span class="mono faint" style="font-size:9px">one country per line</span></h3>
        <div class="field">
          <textarea id="bulk" spellcheck="false" placeholder="United States: Polar, che&#10;Slovakia: SK, KXE&#10;Germany: Paul"></textarea>
          <p class="hint">Format <span class="mono">Country: player, player</span>. Unknown countries are created with their own colour. Lines without a colon assign nothing.</p>
          <button class="btn primary" data-admin="bulk">Apply bulk assign</button>
        </div>
      </section>

      <section class="panel panel-players">
        <h3>Players by points<span class="mono faint" style="font-size:9px">${table.players.length} players</span></h3>
        <div class="assign-table">${assignRows || `<div class="hint" style="padding:12px">No players scored yet.</div>`}</div>
      </section>

      <section class="panel panel-countries">
        <h3>Countries<span class="mono faint" style="font-size:9px">${roster.countries.length}</span></h3>
        <div class="country-cards">${countryCards || `<p class="hint">No countries yet. Bulk assign creates them, or add one below.</p>`}</div>
        <form id="add-country" class="field" style="margin-top:12px">
          <label for="new-country">Add a country</label>
          <div style="display:flex;gap:8px">
            <input id="new-country" type="text" placeholder="Country name" />
            <button class="btn" type="submit">Add</button>
          </div>
        </form>
      </section>

      <section class="panel panel-config">
        <h3>Config output<span class="mono faint" style="font-size:9px">paste into config/event.json</span></h3>
        <textarea class="out" id="config-out" readonly>${esc(json)}</textarea>
        <p class="hint">Replace the <span class="mono">countries</span> and <span class="mono">players</span> keys in <span class="mono">config/event.json</span> with these two, run <span class="mono">npm run data</span>, and commit.</p>
      </section>

      ${notifyPanel()}
    </div>
    ${foot()}`;
}

/* ---------- chrome ---------- */

function nav() {
  const table = standings();
  const items = [
    ["#/", "Standings", String(table.players.length)],
    ["#/weeks", "Weeks", String(state.site.weeks.length)],
    ["#/maps", "Maps", String(state.site.maps.length)],
    ["#/roster", "Roster", String(table.players.length)],
    ["#/rules", "Rules", ""],
    ["#/admin", "Admin", state.draft ? "draft" : ""],
  ];
  const current = location.hash || "#/";
  $("#nav").innerHTML = items
    .map(
      ([href, label, count]) => `
      <a href="${href}" ${current === href || (href !== "#/" && current.startsWith(href)) ? 'aria-current="page"' : ""}>
        ${label}${count ? `<span class="nav-count">${count}</span>` : ""}
      </a>`
    )
    .join("");
}

function renderLive() {
  const maps = state.site.maps;
  const open = maps.find((map) => map.status === "open");
  const scheduled = maps
    .filter((map) => map.status === "scheduled")
    .sort((a, b) => Date.parse(a.releasedAt) - Date.parse(b.releasedAt))[0];
  const nextClose = maps
    .filter((map) => map.status === "open")
    .sort((a, b) => Date.parse(a.closesAt) - Date.parse(b.closesAt))[0];

  const target = open ? nextClose : scheduled;
  const when = target ? (open ? target.closesAt : target.releasedAt) : null;
  const remaining = when ? countdown(when) : null;

  if (!target || !remaining || remaining === "closed") {
    const lastWeek = state.site.weeks.at(-1);
    $("#live").innerHTML = `<span class="live-label">Week ${
      lastWeek ? esc(weekLabel(lastWeek.id)) : ""
    }</span><span class="live-value">Closed</span>`;
    return;
  }

  $("#live").innerHTML = `<span class="live-label">${open ? "Closes in" : "Next map in"}</span><span class="live-value">${esc(
    remaining
  )}</span><span class="live-label" style="letter-spacing:.1em">${esc(target.name)}</span>`;
}

function foot() {
  return `<footer class="foot">
    <span>NACW · data from narrowarrow.xyz · built ${esc(fmtDate(state.site.generatedAt))}</span>
    <span><a href="#/rules">Rules</a> · <a href="#/admin">Admin</a></span>
  </footer>`;
}

/* ---------- admin actions ---------- */

function ensureDraft() {
  if (!state.draft) writeDraft(committedRoster());
  return state.draft;
}

function countryCode(name) {
  const roster = ensureDraft();
  const words = name.trim().split(/\s+/).filter(Boolean);
  let base = (words.length > 1 ? words.map((word) => word[0]).join("") : name.slice(0, 2)).toUpperCase();
  base = base.replace(/[^A-Z]/g, "").slice(0, 2) || "XX";
  let code = base;
  let index = 1;
  while (roster.countries.some((country) => country.code === code)) {
    code = `${base.slice(0, 1)}${index}`;
    index += 1;
  }
  return code;
}

function addCountry(name) {
  const roster = ensureDraft();
  const clean = name.trim();
  if (!clean) return null;
  const existing = roster.countries.find(
    (country) => country.name.toLowerCase() === clean.toLowerCase() || country.code.toLowerCase() === clean.toLowerCase()
  );
  if (existing) return existing;
  const palette = ["#d8fb5d", "#7fb3ff", "#ffa347", "#ff6250", "#b79bff", "#5ce1c4", "#ff8ac0", "#f2e14c"];
  const country = {
    code: countryCode(clean),
    name: clean,
    color: palette[roster.countries.length % palette.length],
  };
  roster.countries.push(country);
  writeDraft(roster);
  return country;
}

function assignPlayer(player, code) {
  const roster = ensureDraft();
  const key = Object.keys(roster.players).find((name) => name.toLowerCase() === player.toLowerCase());
  if (code) roster.players[key ?? player] = code;
  else if (key) delete roster.players[key];
  writeDraft(roster);
}

function bulkAssign(text) {
  const roster = ensureDraft();
  let assigned = 0;
  const created = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([^:]+):\s*(.+)$/);
    if (!match) continue;
    const country = addCountry(match[1].trim());
    if (!country) continue;
    if (!created.includes(country.name)) created.push(country.name);
    for (const raw of match[2].split(",")) {
      const name = raw.trim();
      if (!name) continue;
      const key = Object.keys(roster.players).find((entry) => entry.toLowerCase() === name.toLowerCase());
      roster.players[key ?? name] = country.code;
      assigned += 1;
    }
  }
  writeDraft(roster);
  return { assigned, created };
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  // Fallback for non-secure contexts (plain http on a LAN address).
  return fnvHex(bytes);
}

function fnvHex(bytes) {
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv${hash.toString(16)}`;
}

/* ---------- router ---------- */

const views = {
  standings: viewStandings,
  weeks: viewWeeks,
  week: viewWeek,
  player: viewPlayer,
  maps: viewMaps,
  map: viewMap,
  country: viewCountry,
  roster: viewRoster,
  rules: viewRules,
  admin: viewAdmin,
};

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [name, param] = raw.split("/");
  return { name: name || "standings", param: decodeURIComponent(param ?? "") };
}

function render() {
  const route = parseRoute();
  const view = views[route.name] ?? viewStandings;
  const host = $("#view");
  host.innerHTML = view(route.param);
  [...host.children].forEach((child, index) => child.style.setProperty("--i", String(index)));
  nav();
  renderLive();
  decorate();
  const titles = { standings: "Season standings", weeks: "Weeks", week: weekTitle(route.param), player: route.param };
  document.title = `${titles[route.name] ?? route.name[0].toUpperCase() + route.name.slice(1)} · NACW`;
}

async function decorate() {
  for (const node of document.querySelectorAll("[data-geometry]")) {
    const level = await loadLevel(node.dataset.geometry);
    if (level) node.innerHTML = geometrySvg(level);
    else node.innerHTML = `<p class="hint" style="padding:18px">Geometry unavailable for this map.</p>`;
  }
  for (const node of document.querySelectorAll("[data-thumb]")) {
    const level = await loadLevel(node.dataset.thumb);
    if (level) node.innerHTML = geometrySvg(level, { padding: 14, grid: false, fit: "meet" });
  }
}

/* ---------- events ---------- */

document.addEventListener("click", async (event) => {
  const target = event.target?.closest?.("[data-tab], [data-copy-results], [data-admin], [data-unassign], [data-remove-country]");
  if (!target) return;

  if (target.dataset.tab) {
    state.tab = target.dataset.tab;
    render();
    return;
  }

  if (target.dataset.copyResults) {
    const map = state.site.maps.find((entry) => entry.id === target.dataset.copyResults);
    if (!map) return;
    const text = formatResults({ map, rows: map.rows, event: state.site.event, week: map.week });
    await navigator.clipboard?.writeText(text).catch(() => {});
    target.textContent = "Copied";
    setTimeout(() => {
      target.textContent = "Copy results";
    }, 1600);
    return;
  }

  if (target.dataset.unassign) {
    assignPlayer(target.dataset.unassign, null);
    render();
    return;
  }

  if (target.dataset.removeCountry) {
    const roster = ensureDraft();
    const code = target.dataset.removeCountry;
    roster.countries = roster.countries.filter((country) => country.code !== code);
    for (const [player, assigned] of Object.entries(roster.players)) {
      if (assigned === code) delete roster.players[player];
    }
    writeDraft(roster);
    render();
    return;
  }

  const action = target.dataset.admin;
  if (action === "copy") {
    const roster = activeRoster();
    await navigator.clipboard
      ?.writeText(JSON.stringify({ countries: roster.countries, players: roster.players }, null, 2))
      .catch(() => {});
    target.textContent = "Copied";
    setTimeout(() => {
      target.textContent = "Copy config";
    }, 1600);
  }
  if (action === "download") {
    const roster = activeRoster();
    const blob = new Blob([`${JSON.stringify({ countries: roster.countries, players: roster.players }, null, 2)}\n`], {
      type: "application/json",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "roster.json";
    link.click();
    URL.revokeObjectURL(link.href);
  }
  if (action === "reset") {
    writeDraft(null);
    render();
  }
  if (action === "notify-save" || action === "save-roster") {
    const isNotify = action === "notify-save";
    const payload = isNotify
      ? activeNotify()
      : { countries: activeRoster().countries, players: activeRoster().players };
    const file = isNotify ? "config/notify.json" : "config/event.json";
    const copied = await navigator.clipboard?.writeText(`${JSON.stringify(payload, null, 2)}\n`).then(
      () => true,
      () => false
    );
    window.open(`https://github.com/polarna0/Narrow-arrow-country-wars/edit/main/${file}`, "_blank", "noopener");
    state.flash = copied
      ? `copied ${file} — paste over the file on GitHub and commit`
      : `select all in the ${file} tab and paste the downloaded config`;
    render();
    setTimeout(() => {
      state.flash = "";
      render();
    }, 8000);
    return;
  }

  if (action === "notify-copy") {
    const notify = activeNotify();
    await navigator.clipboard?.writeText(`${JSON.stringify(notify, null, 2)}\n`).catch(() => {});
    target.textContent = "Copied";
    setTimeout(() => {
      target.textContent = "Copy notify config";
    }, 1600);
  }
  if (action === "notify-download") {
    const blob = new Blob([`${JSON.stringify(activeNotify(), null, 2)}\n`], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "notify.json";
    link.click();
    URL.revokeObjectURL(link.href);
  }
  if (action === "notify-reset") {
    writeNotifyDraft(null);
    render();
  }
  if (action === "lock") {
    sessionStorage.removeItem(UNLOCK_KEY);
    state.unlocked = false;
    render();
  }
  if (action === "bulk") {
    const text = $("#bulk")?.value ?? "";
    const result = bulkAssign(text);
    state.flash = `assigned ${result.assigned} players · ${result.created.length} new countries`;
    render();
    setTimeout(() => {
      state.flash = "";
    }, 6000);
  }
});

function setNotifyValue(path, value) {
  const draft = state.notifyDraft ? JSON.parse(JSON.stringify(state.notifyDraft)) : committedNotify();
  const parts = path.split(".");
  let node = draft;
  for (const part of parts.slice(0, -1)) {
    node[part] = node[part] ?? {};
    node = node[part];
  }
  const last = parts.at(-1);
  node[last] = path === "maxPerCycle" || path === "maxPosition" ? Number(value) || 0 : value;
  writeNotifyDraft(draft);
}

document.addEventListener("input", (event) => {
  const field = event.target?.closest?.("[data-notify]");
  if (!field) return;
  setNotifyValue(field.dataset.notify, field.value);
  const preview = $("#notify-preview");
  if (preview) preview.textContent = notifyPreviewLines(activeNotify()).join("\n");
  const status = $("#notify-status");
  if (status) status.textContent = "unsaved draft";
});

document.addEventListener("change", (event) => {
  const select = event.target?.closest?.("[data-assign]");
  if (select) {
    assignPlayer(select.dataset.assign, select.value);
    render();
    return;
  }
  const codeInput = event.target?.closest?.("[data-country-code]");
  if (codeInput) {
    const roster = ensureDraft();
    const country = roster.countries.find((entry) => entry.code === codeInput.dataset.countryCode);
    const next = codeInput.value.trim().toUpperCase();
    if (country && /^[A-Z]{2}$/.test(next) && !roster.countries.some((entry) => entry.code === next)) {
      const previous = country.code;
      country.code = next;
      for (const [player, assigned] of Object.entries(roster.players)) {
        if (assigned === previous) roster.players[player] = next;
      }
    }
    writeDraft(roster);
    render();
    return;
  }

  const color = event.target?.closest?.("[data-color]");
  if (color) {
    const roster = ensureDraft();
    const country = roster.countries.find((entry) => entry.code === color.dataset.color);
    if (country) country.color = color.value;
    writeDraft(roster);
    render();
  }
});

document.addEventListener("input", (event) => {
  if (event.target.id === "roster-search") {
    state.query = event.target.value;
    const position = event.target.selectionStart;
    render();
    const input = $("#roster-search");
    if (input) {
      input.focus();
      input.setSelectionRange(position, position);
    }
  }
});

document.addEventListener("submit", async (event) => {
  if (event.target.id === "gate-form") {
    event.preventDefault();
    const value = $("#pin").value;
    const hash = await sha256Hex(value);
    if (hash === PIN_HASH) {
      state.unlocked = true;
      sessionStorage.setItem(UNLOCK_KEY, "1");
      render();
    } else {
      $("#gate-error").textContent = "Wrong PIN";
      $("#pin").value = "";
    }
    return;
  }
  if (event.target.id === "add-country") {
    event.preventDefault();
    const input = $("#new-country");
    addCountry(input.value);
    render();
  }
});

window.addEventListener("hashchange", render);

/* ---------- boot ---------- */

async function boot() {
  const response = await fetch("./data/site.json", { cache: "no-cache" });
  if (!response.ok) {
    $("#view").innerHTML = `<div class="empty"><h3>No data yet</h3><p>Run <span class="mono">npm run data</span> to build <span class="mono">data/site.json</span>.</p></div>`;
    return;
  }
  state.site = await response.json();
  state.notify = await fetch("./config/notify.json", { cache: "no-cache" })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  state.draft = readDraft();
  state.notifyDraft = readNotifyDraft();
  state.unlocked = sessionStorage.getItem(UNLOCK_KEY) === "1";
  render();
  setInterval(renderLive, 30000);
}

boot();
