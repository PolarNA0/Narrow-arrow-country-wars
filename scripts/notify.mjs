import path from "node:path";
import { readJson, writeJson } from "./lib/io.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SITE = path.join(ROOT, "data", "site.json");
const EVENT = path.join(ROOT, "config", "event.json");
const NOTIFY = path.join(ROOT, "config", "notify.json");
const STATE = path.join(ROOT, "data", "notify-state.json");

const dry = process.argv.includes("--dry");

const FALLBACK = {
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
};

const DEFAULT_ARROWS = {
  "narrow arrow": "<:narrow:1461468006428311654>",
  "energy arrow": "<:energy:1461467893895004200>",
  "speedy arrow": "<:speedy:1461467948634865809>",
};

const fixed = (value) => value.toFixed(3);
const signed = (value) => `${value > 0 ? "+" : ""}${value.toFixed(3)}`;

function arrowEmoji(arrow, arrows) {
  const key = String(arrow ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return arrows[key] ?? "<:narrow:1461468006428311654>";
}

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    values[key] === undefined || values[key] === null ? match : String(values[key])
  );
}

function pickTemplate(templates, kind, position) {
  if (kind === "record") return templates.record ?? templates.rest;
  if (position === 1) return templates[1] ?? templates["1"] ?? templates.rest;
  if (position === 2) return templates[2] ?? templates["2"] ?? templates.rest;
  if (position === 3) return templates[3] ?? templates["3"] ?? templates.rest;
  return templates.rest;
}

async function post(webhook, payload) {
  const response = await fetch(webhook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
  });
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after") ?? 5);
    await new Promise((resolve) => setTimeout(resolve, Math.min(retry, 30) * 1000));
    return post(webhook, payload);
  }
  if (!response.ok) throw new Error(`discord ${response.status}: ${await response.text()}`);
}

async function main() {
  const site = await readJson(SITE, null);
  if (!site) {
    console.log("no site.json yet — nothing to notify");
    return;
  }

  const event = await readJson(EVENT, {});
  const settings = await readJson(NOTIFY, {});
  const fallback = process.env.DISCORD_WEBHOOK_URL || settings.webhook || "";
  const webhooks = {
    motw: process.env.DISCORD_WEBHOOK_URL_MOTW || settings.webhooks?.motw || fallback,
    hmotw: process.env.DISCORD_WEBHOOK_URL_HMOTW || settings.webhooks?.hmotw || fallback,
  };
  const maxPerCycle = Number(settings.maxPerCycle ?? 8);
  const maxPosition = Number(settings.maxPosition ?? 100);
  const templates = { motw: settings.templates?.motw ?? FALLBACK.motw, hmotw: settings.templates?.hmotw ?? FALLBACK.hmotw };
  const arrows = { ...DEFAULT_ARROWS, ...(event.discord?.arrows ?? {}), ...(settings.arrows ?? {}) };
  const isDry = dry || (!webhooks.motw && !webhooks.hmotw);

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
      const beatRecord = row.rank === 1;

      events.push({
        kind: beatRecord ? "record" : "position",
        type: map.type === "hard" ? "hmotw" : "motw",
        map: map.name,
        week: map.week,
        player: row.username,
        time: row.time,
        position: row.rank,
        arrow: row.arrow,
        points: row.points,
        previous: beatRecord ? oldRecord?.time ?? null : null,
        worldRecord: leader.time,
      });
    }

    state.maps[map.id] = {
      name: map.name,
      status: map.status,
      worldRecord: { time: leader.time, username: leader.username, runId: leader.runId },
      players,
    };
  }

  if (firstRun) {
    await writeJson(STATE, state);
    console.log("seeded notify state — no messages sent on the first run");
    return;
  }
  if (events.length === 0) {
    await writeJson(STATE, state);
    console.log("no new runs");
    return;
  }

  const grouped = { motw: [], hmotw: [] };
  for (const event_ of events) {
    const template = pickTemplate(templates[event_.type], event_.kind, event_.position);
    grouped[event_.type].push(
      fill(template, {
        arrow: arrowEmoji(event_.arrow, arrows),
        player: event_.player,
        map: event_.map,
        week: event_.week,
        position: event_.position,
        points: event_.points,
        time: fixed(event_.time),
        wr: fixed(event_.worldRecord),
        delta:
          event_.kind === "record"
            ? event_.previous === null
              ? ""
              : signed(event_.time - event_.previous)
            : signed(event_.time - event_.worldRecord),
        gap: fixed(event_.time - event_.worldRecord),
      })
    );
  }

  const missing = Object.entries(webhooks)
    .filter(([, hook]) => !hook)
    .map(([type]) => type.toUpperCase());
  if (missing.length > 0) {
    console.log(`::warning::No webhook set for ${missing.join(" and ")} — those messages were not posted.`);
  }

  let failed = false;

  for (const type of ["motw", "hmotw"]) {
    const contents = grouped[type];
    if (contents.length === 0) continue;
    const hook = webhooks[type];
    const batch =
      contents.length > maxPerCycle
        ? [{ content: contents.join("\n") }]
        : contents.map((content) => ({ content }));

    for (const message of batch) {
      if (isDry || !hook) {
        console.log(`[dry run${hook ? "" : ` · no ${type} webhook`}] ${message.content.split("\n")[0]}`);
        continue;
      }
      try {
        await post(hook, message);
        console.log(`posted ${type}: ${message.content.split("\n")[0]}`);
      } catch (error) {
        failed = true;
        console.error(`failed ${type}: ${error.message}`);
      }
    }
  }

  if (failed) {
    console.error("state not advanced — the next cycle retries these runs");
    process.exitCode = 1;
    return;
  }

  await writeJson(STATE, state);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
