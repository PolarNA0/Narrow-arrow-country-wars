import path from "node:path";
import { aggregate, scoreWeek } from "./lib/scoring.mjs";
import {
  DATA_DIR,
  LEVELS_DIR,
  apiGet,
  geometryOf,
  loadEvent,
  loadLocks,
  loadMaps,
  readJson,
  statusOf,
  writeJson,
} from "./lib/io.mjs";

const unique = (values) => [...new Set(values)];

async function fetchMap(map) {
  const [board, level] = await Promise.all([
    apiGet(`/leaderboard?levelId=${encodeURIComponent(map.id)}`),
    apiGet(`/level-details/${encodeURIComponent(map.id)}?isCustomLevel=true`),
  ]);
  const info = level?.levelInfo ?? level ?? {};
  return {
    runs: Array.isArray(board) ? board : [],
    level: {
      name: info.name ?? map.name ?? map.id,
      creator: info.author ?? null,
      finishers: info.medals?.finisherCount ?? null,
      worldRecord: level?.worldRecord ?? null,
      runCount: level?.runCount ?? null,
    },
    geometry: geometryOf(level),
  };
}

function summarise(map, result, fetched, event, now) {
  const rows = result.rows;
  const pointsTotal = rows.reduce((total, row) => total + row.points, 0);
  return {
    id: map.id,
    name: map.name ?? fetched?.level?.name ?? map.id,
    type: map.type ?? "standard",
    week: map.track === "hmotw" ? `hmotw-${map.week}` : map.week ?? null,
    track: map.track ?? "motw",
    slot: map.slot ?? null,
    motw: map.motw ?? null,
    releasedAt: map.releasedAt,
    closesAt: map.closesAt,
    status: result.locked ? "closed" : statusOf(map, now),
    locked: result.locked,
    lockedAt: result.lockedAt,
    source: result.source,
    creator: fetched?.level?.creator ?? null,
    finishers: fetched?.level?.finishers ?? null,
    worldRecord: fetched?.level?.worldRecord ?? null,
    pointsTotal,
    winner: rows.find((row) => row.rank === 1) ?? null,
    scoredPlayers: rows.filter((row) => row.points > 0).length,
    rows,
    scoring:
      (map.type ?? "standard") === "hard"
        ? {
            mode: event.hardMapGrantsPlacement ? "placement+bonus" : "bonus",
            bonus: event.hardMapBonus ?? 10,
          }
        : { mode: "placement", table: event.placementPoints ?? [] },
  };
}

async function main() {
  const now = Date.now();
  const [event, maps, locks] = await Promise.all([loadEvent(), loadMaps(), loadLocks()]);

  const fetched = new Map();
  const runsByMap = {};
  for (const map of maps) {
    try {
      const data = await fetchMap(map);
      fetched.set(map.id, data);
      runsByMap[map.id] = data.runs;
      await writeJson(path.join(LEVELS_DIR, `${map.id}.json`), data.geometry);
      console.log(
        `fetched ${map.id.padEnd(16)} ${String(data.runs.length).padStart(4)} runs  ${data.level.name}`
      );
    } catch (error) {
      console.error(`failed ${map.id}: ${error.message}`);
      runsByMap[map.id] = [];
    }
  }

  const weekResults = scoreWeek({ maps, runsByMap, locks, event });
  const summaries = weekResults.map((result, index) =>
    summarise(maps[index], result, fetched.get(maps[index].id), event, now)
  );

  const weeks = unique(summaries.map((map) => map.week)).map((week) => {
    const weekMaps = summaries.filter((map) => map.week === week);
    return {
      id: week,
      maps: weekMaps.map((map) => map.id),
      closesAt: weekMaps.reduce(
        (latest, map) => (Date.parse(map.closesAt) > Date.parse(latest) ? map.closesAt : latest),
        weekMaps[0]?.closesAt ?? null
      ),
      releasedAt: weekMaps.reduce(
        (earliest, map) =>
          Date.parse(map.releasedAt) < Date.parse(earliest) ? map.releasedAt : earliest,
        weekMaps[0]?.releasedAt ?? null
      ),
      locked: weekMaps.every((map) => map.locked),
      status: weekMaps.every((map) => map.status === "closed")
        ? "closed"
        : weekMaps.some((map) => map.status === "open")
          ? "open"
          : "scheduled",
      pointsTotal: weekMaps.reduce((total, map) => total + map.pointsTotal, 0),
    };
  });

  const standings = aggregate({ weekResults, event });

  const site = {
    generatedAt: new Date(now).toISOString(),
    event: {
      name: event.name,
      season: event.season ?? null,
      timezone: event.timezone ?? "Europe/London",
      releaseHour: event.releaseHour ?? 18,
      placementPoints: event.placementPoints,
      hardMapBonus: event.hardMapBonus ?? 10,
      hardMapGrantsPlacement: Boolean(event.hardMapGrantsPlacement),
      windowRule: event.windowRule ?? "before-close",
      countryScoreMode: event.countryScoreMode ?? "sum",
      countryBestN: event.countryBestN ?? 3,
      countries: event.countries ?? [],
      players: event.players ?? {},
      discord: event.discord ?? {},
    },
    maps: summaries,
    weeks,
    standings,
  };

  const target = path.join(DATA_DIR, "site.json");
  const previous = await readJson(target, null);
  const strip = (value) => JSON.stringify({ ...value, generatedAt: null });
  if (previous && strip(previous) === strip(site)) {
    console.log(`\n${summaries.length} maps · ${standings.totals.awarded} points awarded · ${standings.players.length} players · ${standings.countries.length} countries`);
    console.log("no score changes");
    return;
  }

  await writeJson(target, site);

  console.log(
    `\n${summaries.length} maps · ${standings.totals.awarded} points awarded · ${standings.players.length} players · ${standings.countries.length} countries`
  );
  console.log(`wrote data/site.json at ${site.generatedAt}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
