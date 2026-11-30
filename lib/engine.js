export const DEFAULT_PLACEMENT = [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

export const UNASSIGNED = { code: "—", name: "Unassigned", color: "#6f7368" };

export function pointsForRank(rank, table = DEFAULT_PLACEMENT) {
  if (!Number.isFinite(rank) || rank < 1) return 0;
  return table[rank - 1] ?? 0;
}

/**
 * A run counts when it was set before the map closed, whatever its date.
 * Runs set before the map was even announced still count (rule: "always count
 * runs from before the week starts but never after it ends").
 */
export function isRunInWindow(run, map, event = {}) {
  const at = Date.parse(run.created_at ?? run.createdAt);
  const closes = Date.parse(map.closesAt);
  if (!Number.isFinite(at) || !Number.isFinite(closes)) return false;
  if (at >= closes) return false;
  if ((map.windowRule ?? event.windowRule) === "release-to-close") {
    const released = Date.parse(map.releasedAt);
    if (!Number.isFinite(released) || at < released) return false;
  }
  return true;
}

export function bestRunPerPlayer(runs, map, event) {
  const best = new Map();
  for (const run of runs) {
    if (!isRunInWindow(run, map, event)) continue;
    const name = run.username;
    const time = Number(run.completion_time);
    if (!name || !Number.isFinite(time)) continue;
    const current = best.get(name);
    const better =
      !current ||
      time < current.time ||
      (time === current.time && (run.run_id ?? 0) < (current.runId ?? 0));
    if (better) {
      best.set(name, {
        username: name,
        time,
        runId: run.run_id ?? null,
        createdAt: run.created_at ?? run.createdAt ?? null,
        arrow: run.arrow_name ?? run.arrow ?? null,
      });
    }
  }
  return [...best.values()];
}

const setAt = (run) => {
  const at = Date.parse(run.createdAt);
  return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
};

/**
 * Equal times are ranked by who set it first, so every row takes exactly one
 * position and points follow the position (`tieMode: "position"`). The older
 * `"share"` mode gives both rows the higher place instead.
 */
export function rankRuns(players, event = {}) {
  const share = (event.tieMode ?? "position") === "share";
  const sorted = [...players].sort(
    (a, b) =>
      a.time - b.time ||
      setAt(a) - setAt(b) ||
      (a.runId ?? 0) - (b.runId ?? 0) ||
      String(a.username).localeCompare(String(b.username))
  );
  const rows = [];
  let place = 0;
  let previous = null;
  sorted.forEach((player, index) => {
    const tiedWithPrevious = previous !== null && player.time === previous;
    if (!share || !tiedWithPrevious) place = index + 1;
    previous = player.time;
    rows.push({ ...player, rank: place, position: index + 1 });
  });
  rows.forEach((row, index) => {
    row.tied =
      (index > 0 && rows[index - 1].time === row.time) ||
      (index < rows.length - 1 && rows[index + 1].time === row.time);
  });
  return rows;
}

export function scoreMap({ runs = [], map, event = {} }) {
  const table = event.placementPoints ?? DEFAULT_PLACEMENT;
  const isHard = map.type === "hard";
  const bonus = event.hardMapBonus ?? 10;
  return rankRuns(bestRunPerPlayer(runs, map, event), event).map((row) => {
    const placement = pointsForRank(row.rank, table);
    const points = isHard
      ? event.hardMapGrantsPlacement
        ? placement + bonus
        : bonus
      : placement;
    return { ...row, placement, points, counted: points > 0 };
  });
}

/** A locked map is scored from its frozen rows, never from live board data. */
export function scoreWeek({ maps, runsByMap = {}, locks = {}, event = {} }) {
  return maps.map((map) => {
    const lock = locks[map.id];
    if (lock) {
      return {
        map,
        rows: lock.rows.map((row) => ({ ...row })),
        locked: true,
        lockedAt: lock.lockedAt ?? null,
        source: "lock",
      };
    }
    return {
      map,
      rows: scoreMap({ runs: runsByMap[map.id] ?? [], map, event }),
      locked: false,
      lockedAt: null,
      source: "live",
    };
  });
}

export function normaliseCountries(event = {}) {
  return (event.countries ?? []).map((country) =>
    typeof country === "string" ? { code: country, name: country, color: "#8d907f" } : country
  );
}

export function resolveCountry(event, username) {
  const countries = normaliseCountries(event);
  const players = event.players ?? {};
  const key = Object.keys(players).find(
    (name) => name.toLowerCase() === String(username).toLowerCase()
  );
  if (!key) return null;
  const wanted = String(players[key]).toLowerCase();
  return (
    countries.find(
      (country) =>
        country.code.toLowerCase() === wanted || country.name.toLowerCase() === wanted
    ) ?? null
  );
}

export function aggregate({ weekResults, event = {} }) {
  const players = new Map();

  for (const result of weekResults) {
    for (const row of result.rows) {
      const entry =
        players.get(row.username) ?? {
          name: row.username,
          points: 0,
          finishes: 0,
          wins: 0,
          bestTime: null,
          maps: {},
        };
      entry.points += row.points;
      entry.finishes += 1;
      if (row.rank === 1 && row.counted) entry.wins += 1;
      if (entry.bestTime === null || row.time < entry.bestTime) entry.bestTime = row.time;
      entry.maps[result.map.id] = {
        points: row.points,
        rank: row.rank,
        time: row.time,
        counted: row.counted,
      };
      players.set(row.username, entry);
    }
  }

  const playerList = [...players.values()].map((player) => {
    const country = resolveCountry(event, player.name);
    return { ...player, country: country ? country.code : null, countryName: country ? country.name : UNASSIGNED.name };
  });

  playerList.sort(
    (a, b) =>
      b.points - a.points ||
      b.wins - a.wins ||
      (a.bestTime ?? Infinity) - (b.bestTime ?? Infinity) ||
      a.name.localeCompare(b.name)
  );
  playerList.forEach((player, index) => {
    player.rank = index + 1;
  });

  const mode = event.countryScoreMode ?? "sum";
  const bestN = event.countryBestN ?? 3;
  const byCode = new Map();
  for (const country of normaliseCountries(event)) {
    byCode.set(country.code, { ...country, players: [], points: 0, countedPoints: 0 });
  }
  const unassigned = { ...UNASSIGNED, players: [], points: 0, countedPoints: 0 };

  for (const player of playerList) {
    const bucket = player.country ? byCode.get(player.country) : unassigned;
    bucket.players.push(player);
  }

  for (const bucket of [...byCode.values(), unassigned]) {
    bucket.players.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
    const scores = bucket.players.map((player) => player.points);
    bucket.points = scores.reduce((total, score) => total + score, 0);
    bucket.countedPoints =
      mode === "bestN" ? scores.slice(0, bestN).reduce((total, score) => total + score, 0) : bucket.points;
    bucket.activePlayers = bucket.players.filter((player) => player.points > 0).length;
  }

  const countries = [...byCode.values()].sort(
    (a, b) =>
      b.countedPoints - a.countedPoints ||
      b.activePlayers - a.activePlayers ||
      a.name.localeCompare(b.name)
  );
  countries.forEach((country, index) => {
    country.rank = index + 1;
  });

  return { players: playerList, countries, unassigned, totals: totalsFor(playerList, weekResults) };
}

function totalsFor(players, weekResults) {
  const awarded = weekResults.reduce(
    (total, result) => total + result.rows.reduce((sum, row) => sum + row.points, 0),
    0
  );
  const finishers = weekResults.reduce((total, result) => total + result.rows.length, 0);
  return {
    awarded,
    finishers,
    scoredPlayers: players.filter((player) => player.points > 0).length,
    maps: weekResults.length,
  };
}

/** ISO 3166-1 alpha-2 -> regional-indicator flag. Empty string when unknown. */
export function flagEmoji(code) {
  const iso = String(code ?? "").trim();
  if (!/^[A-Za-z]{2}$/.test(iso)) return "";
  return String.fromCodePoint(...[...iso.toUpperCase()].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
}

const MEDAL_KEYS = ["1st", "2nd", "3rd"];

/**
 * The results post, in the shape the community bot uses:
 *
 *   # Week 61, MOTW 1 - Squarefall
 *   <:1st:123>.  [🇸🇾] <@456> - 15 points
 *   4. [🇳🇱] <@789> - 12 points
 *
 * Mentions come from `event.discord.players` (in-game name -> Discord id) and
 * fall back to the in-game name, so a post can go out before the links exist.
 */
export function formatResults({ map, rows = [], event = {}, week = null }) {
  const medals = event.discord?.medals ?? {};
  const mentions = event.discord?.players ?? {};
  const label = map.type === "hard" ? "HMOTW" : `MOTW ${map.motw ?? ""}`.trim();
  const scored = rows.filter((row) => row.points > 0);
  const lines = [`# Week ${week ?? map.week ?? ""}, ${label} - ${map.name ?? map.id}`];

  for (const row of scored) {
    const country = resolveCountry(event, row.username);
    const flag = country ? flagEmoji(country.code) : "";
    const who = mentions[row.username] ? `<@${mentions[row.username]}>` : row.username;
    const medal = MEDAL_KEYS[row.rank - 1] ? medals[MEDAL_KEYS[row.rank - 1]] : null;
    const prefix = medal ? `<:${MEDAL_KEYS[row.rank - 1]}:${medal}>.  ` : `${row.rank}. `;
    lines.push(`${prefix}[${flag}] ${who} - ${row.points} point${row.points === 1 ? "" : "s"}`);
  }

  return lines.join("\n");
}
