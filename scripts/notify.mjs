import path from "node:path";
import { readJson, writeJson } from "./lib/io.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SITE = path.join(ROOT, "data", "site.json");
const EVENT = path.join(ROOT, "config", "event.json");
const STATE = path.join(ROOT, "data", "notify-state.json");
const WEBHOOK = process.env.DISCORD_WEBHOOK_URL ?? "";
const dry = process.argv.includes("--dry") || !WEBHOOK;
const maxMessages = Number(process.env.NOTIFY_MAX_MESSAGES ?? 8);
const maxPosition = Number(process.env.NOTIFY_MAX_POSITION ?? 15);

const DEFAULT_ARROWS = {
  "narrow arrow": "🏹",
  "energy arrow": "⚡",
  "speedy arrow": "💨",
};

const time = (value) => value.toFixed(3);
const signed = (value) => `${value > 0 ? "+" : ""}${value.toFixed(3)}`;

function arrowEmoji(arrow, event) {
  const key = String(arrow ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return event?.discord?.arrows?.[key] ?? DEFAULT_ARROWS[key] ?? "🏹";
}

async function post(payload) {
  const response = await fetch(WEBHOOK, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
  });
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after") ?? 5);
    await new Promise((resolve) => setTimeout(resolve, Math.min(retry, 30) * 1000));
    return post(payload);
  }
  if (!response.ok) throw new Error(`discord ${response.status}: ${await response.text()}`);
}

function render(event) {
  const emoji = arrowEmoji(event.arrow, event.config);
  if (event.kind === "record") {
    const delta = event.previous === null ? "" : ` [WR ${signed(event.time - event.previous)}]`;
    return `${emoji} ${event.player} beat the World Record on ${event.map} with ${time(event.time)}${delta}`;
  }
  const delta = event.worldRecord === null ? "" : ` [WR ${signed(event.time - event.worldRecord)}]`;
  return `${emoji} ${event.player} took position ${event.position} on ${event.map} with ${time(event.time)}${delta}`;
}

async function main() {
  const site = await readJson(SITE, null);
  if (!site) {
    console.log("no site.json yet — nothing to notify");
    return;
  }
  const config = await readJson(EVENT, {});
  const previous = await readJson(STATE, null);
  const firstRun = !previous || previous.version !== 2;

  const state = { version: 2, maps: {} };
  const events = [];

  for (const map of site.maps) {
    const rows = (map.rows ?? []).filter((row) => typeof row.time === "number");
    if (rows.length === 0) continue;

    const leader = rows[0];
    const before = previous?.maps?.[map.id];
    const players = {};

    for (const row of rows) {
      players[row.username] = { time: row.time, runId: row.runId, position: row.rank };
      if (firstRun || !before) continue;
      if (row.rank > maxPosition) continue;

      const old = before.players?.[row.username];
      if (old && row.time >= old.time) continue;

      const oldRecord = before.worldRecord;
      const beatRecord = row.rank === 1 && oldRecord !== undefined && (!oldRecord || row.time < oldRecord.time);

      events.push({
        kind: beatRecord ? "record" : "position",
        map: map.name,
        player: row.username,
        time: row.time,
        position: row.rank,
        arrow: row.arrow,
        previous: beatRecord ? oldRecord?.time ?? null : null,
        worldRecord: leader.time,
        config,
      });
    }

    state.maps[map.id] = {
      name: map.name,
      status: map.status,
      worldRecord: { time: leader.time, username: leader.username, runId: leader.runId },
      players,
    };
  }

  await writeJson(STATE, state);

  if (firstRun) {
    console.log("seeded notify state — no messages sent on the first run");
    return;
  }
  if (events.length === 0) {
    console.log("no new records");
    return;
  }

  const messages = events.map(render);
  const batch =
    messages.length > maxMessages
      ? [{ content: messages.join("\n") }]
      : messages.map((content) => ({ content }));

  for (const message of batch) {
    if (dry) {
      console.log(`[dry run] ${message.content}`);
      continue;
    }
    await post(message);
    console.log(`posted: ${message.content.split("\n")[0]}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
