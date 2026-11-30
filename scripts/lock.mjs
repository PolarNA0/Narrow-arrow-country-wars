import path from "node:path";
import { scoreMap } from "./lib/scoring.mjs";
import { LOCKS_DIR, apiGet, loadEvent, loadMaps, statusOf, writeJson } from "./lib/io.mjs";

const args = process.argv.slice(2);
const force = args.includes("--force");
const weekFlag = args.indexOf("--week");
const week = weekFlag >= 0 ? args[weekFlag + 1] : null;
const ids = args.filter((arg) => !arg.startsWith("--") && arg !== week);

async function lockMap(map, event) {
  const status = statusOf(map);
  if (status !== "closed" && !force) {
    console.error(
      `${map.id} is still ${status} (closes ${map.closesAt}). Re-run with --force to freeze it anyway.`
    );
    return false;
  }
  const runs = await apiGet(`/leaderboard?levelId=${encodeURIComponent(map.id)}`);
  const rows = scoreMap({ runs: Array.isArray(runs) ? runs : [], map, event });
  const lock = {
    mapId: map.id,
    name: map.name ?? null,
    type: map.type ?? "standard",
    week: map.week ?? null,
    releasedAt: map.releasedAt,
    closesAt: map.closesAt,
    lockedAt: new Date().toISOString(),
    windowRule: event.windowRule ?? "before-close",
    rows: rows.map((row) => ({
      rank: row.rank,
      username: row.username,
      time: row.time,
      placement: row.placement,
      tied: Boolean(row.tied),
      points: row.points,
      counted: row.points > 0,
      runId: row.runId,
      createdAt: row.createdAt,
      arrow: row.arrow,
    })),
  };
  await writeJson(path.join(LOCKS_DIR, `${map.id}.json`), lock);
  const total = lock.rows.reduce((sum, row) => sum + row.points, 0);
  console.log(`locked ${map.id} ${lock.name ?? ""} — ${lock.rows.length} players, ${total} points`);
  return true;
}

async function main() {
  const event = await loadEvent();
  const maps = await loadMaps();
  const targets = maps.filter((map) =>
    week ? map.week === week : ids.length === 0 ? false : ids.includes(map.id)
  );

  if (targets.length === 0) {
    console.error("Nothing to lock. Pass map ids, or --week <id>.");
    console.error(`Known maps: ${maps.map((map) => `${map.id} (${map.week})`).join(", ") || "none"}`);
    process.exit(1);
  }

  let changed = 0;
  for (const map of targets) {
    if (await lockMap(map, event)) changed += 1;
  }
  if (changed > 0) console.log("\nNow run: npm run data");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
