import path from "node:path";
import { readJson, writeJson } from "./lib/io.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SITE = path.join(ROOT, "data", "site.json");
const STATE = path.join(ROOT, "data", "notify-state.json");
const WEBHOOK = process.env.DISCORD_WEBHOOK_URL ?? "";
const dry = process.argv.includes("--dry") || !WEBHOOK;
const maxMessages = Number(process.env.NOTIFY_MAX_MESSAGES ?? 4);

const fmtTime = (value) => (typeof value === "number" ? value.toFixed(3) : String(value));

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

function recordMessage(event) {
  const delta = event.previous ? ` — old best ${fmtTime(event.previous.time)} by ${event.previous.username}` : "";
  return {
    content: `**New record on ${event.map}** — ${event.player} set **${fmtTime(event.time)}**${delta}`,
  };
}

function digestMessage(events) {
  const lines = events.map(
    (event) => `· ${event.map}: ${event.player} ${fmtTime(event.time)}${
      event.previous ? ` (was ${fmtTime(event.previous.time)} by ${event.previous.username})` : ""
    }`
  );
  return { content: `**${events.length} records this cycle**\n${lines.join("\n")}` };
}

async function main() {
  const site = await readJson(SITE, null);
  if (!site) {
    console.log("no site.json yet — nothing to notify");
    return;
  }

  const previous = await readJson(STATE, null);
  const state = { maps: {} };
  const events = [];

  for (const map of site.maps) {
    const rows = (map.rows ?? []).filter((row) => typeof row.time === "number");
    const best = {};
    for (const row of rows) {
      if (!best[row.username] || row.time < best[row.username].time) {
        best[row.username] = { time: row.time, runId: row.runId, createdAt: row.createdAt };
      }
    }
    const leader = rows[0] ?? null;
    state.maps[map.id] = { name: map.name, status: map.status, leader: leader?.username ?? null, best };

    if (!previous) continue;
    if (map.status !== "open" && map.status !== "closed") continue;

    const before = previous.maps?.[map.id];
    if (!before) continue;

    if (leader) {
      const oldLeader = before.leader ? before.best?.[before.leader] : null;
      const improved = !oldLeader || leader.time < oldLeader.time;
      const changed = before.leader !== leader.username;
      if (improved && changed) {
        events.push({
          type: "record",
          map: map.name,
          player: leader.username,
          time: leader.time,
          previous: oldLeader ? { time: oldLeader.time, username: before.leader } : null,
        });
      } else if (improved && !changed && leader.runId !== oldLeader?.runId) {
        events.push({
          type: "record",
          map: map.name,
          player: leader.username,
          time: leader.time,
          previous: null,
        });
      }
    }
  }

  await writeJson(STATE, state);

  if (previous === null) {
    console.log("seeded notify state — no messages sent on the first run");
    return;
  }
  if (events.length === 0) {
    console.log("no new records");
    return;
  }

  const batch = events.length > maxMessages ? [digestMessage(events)] : events.map(recordMessage);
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
