import assert from "node:assert/strict";
import { flagEmoji, formatResults, aggregate, pointsForRank, scoreMap, scoreWeek } from "./lib/scoring.mjs";

const event = {
  placementPoints: [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
  hardMapBonus: 10,
  hardMapGrantsPlacement: false,
  windowRule: "before-close",
  tieMode: "position",
  countryScoreMode: "sum",
  countryBestN: 3,
  countries: [
    { code: "US", name: "United States", color: "#4c8bf5" },
    { code: "SK", name: "Slovakia", color: "#f55c4c" },
  ],
  players: { Polar: "US", che: "US", SK: "SK" },
};

const map = {
  id: "TESTMAP",
  name: "Test Map",
  type: "standard",
  releasedAt: "2026-11-22T18:00:00Z",
  closesAt: "2026-11-29T18:00:00Z",
};

const run = (username, time, createdAt, extra = {}) => ({
  username,
  completion_time: time,
  created_at: createdAt,
  run_id: extra.run_id ?? Math.round(time * 1000),
  ...extra,
});

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("placement table pays 15 down to 1", () => {
  assert.equal(pointsForRank(1, event.placementPoints), 15);
  assert.equal(pointsForRank(8, event.placementPoints), 8);
  assert.equal(pointsForRank(15, event.placementPoints), 1);
});

test("16th and below score nothing", () => {
  assert.equal(pointsForRank(16, event.placementPoints), 0);
  const runs = Array.from({ length: 20 }, (_, index) =>
    run(`p${index + 1}`, 10 + index, "2026-11-25T12:00:00Z")
  );
  const rows = scoreMap({ runs, map, event });
  assert.equal(rows.length, 20);
  assert.equal(rows.filter((row) => row.points > 0).length, 15);
  assert.equal(rows.find((row) => row.username === "p16").points, 0);
});

test("only a player's best run counts", () => {
  const rows = scoreMap({
    runs: [
      run("Polar", 12.5, "2026-11-25T12:00:00Z", { run_id: 1 }),
      run("Polar", 11.1, "2026-11-26T12:00:00Z", { run_id: 2 }),
      run("Polar", 13.9, "2026-11-27T12:00:00Z", { run_id: 3 }),
      run("che", 11.8, "2026-11-25T12:00:00Z", { run_id: 4 }),
    ],
    map,
    event,
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].username, "Polar");
  assert.equal(rows[0].time, 11.1);
  assert.equal(rows[0].points, 15);
  assert.equal(rows[1].points, 14);
});

test("a run set after the close is ignored", () => {
  const rows = scoreMap({
    runs: [
      run("Polar", 12.0, "2026-11-29T17:59:59Z"),
      run("che", 9.0, "2026-11-29T18:00:00Z"),
      run("Buhaca", 8.0, "2026-11-30T09:00:00Z"),
    ],
    map,
    event,
  });
  assert.deepEqual(rows.map((row) => row.username), ["Polar"]);
});

test("a run set before the map existed still counts", () => {
  const rows = scoreMap({
    runs: [run("RedLeaf", 12.87, "2026-09-13T10:00:00Z")],
    map,
    event,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].points, 15);
});

test("release-to-close mode drops pre-release runs", () => {
  const rows = scoreMap({
    runs: [run("RedLeaf", 12.87, "2026-09-13T10:00:00Z"), run("Polar", 13.0, "2026-11-23T10:00:00Z")],
    map,
    event: { ...event, windowRule: "release-to-close" },
  });
  assert.deepEqual(rows.map((row) => row.username), ["Polar"]);
});

test("equal times take separate positions, earliest run first", () => {
  const rows = scoreMap({
    runs: [
      run("Paul", 11.0, "2026-11-23T10:19:54Z", { run_id: 2 }),
      run("pepperonijail77", 11.0, "2026-11-22T19:08:12Z", { run_id: 1 }),
    ],
    map,
    event,
  });
  assert.equal(rows[0].username, "pepperonijail77");
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[0].points, 15);
  assert.equal(rows[1].username, "Paul");
  assert.equal(rows[1].rank, 2);
  assert.equal(rows[1].points, 14);
  assert.equal(rows[0].tied, true);
  assert.equal(rows[1].tied, true);
});

test("a tie pays the same total as a clean order", () => {
  const rows = scoreMap({
    runs: [
      run("a", 1.0, "2026-11-25T12:00:00Z"),
      run("b", 1.0, "2026-11-25T12:00:00Z"),
      run("c", 2.0, "2026-11-25T12:00:00Z"),
    ],
    map,
    event,
  });
  assert.deepEqual(
    rows.map((row) => row.rank),
    [1, 2, 3]
  );
  assert.deepEqual(
    rows.map((row) => row.points),
    [15, 14, 13]
  );
  assert.equal(rows.reduce((total, row) => total + row.points, 0), 42);
});

test("share mode still gives a tie the higher place", () => {
  const rows = scoreMap({
    runs: [
      run("a", 1.0, "2026-11-25T12:00:00Z"),
      run("b", 1.0, "2026-11-26T12:00:00Z"),
      run("c", 2.0, "2026-11-25T12:00:00Z"),
    ],
    map,
    event: { ...event, tieMode: "share" },
  });
  assert.deepEqual(
    rows.map((row) => row.rank),
    [1, 1, 3]
  );
  assert.deepEqual(
    rows.map((row) => row.points),
    [15, 15, 13]
  );
});

test("the hard map pays the flat bonus and nothing else by default", () => {
  const rows = scoreMap({
    runs: [run("Polar", 30.0, "2026-11-25T12:00:00Z"), run("che", 40.0, "2026-11-25T12:00:00Z")],
    map: { ...map, type: "hard" },
    event,
  });
  assert.equal(rows[0].points, 10);
  assert.equal(rows[1].points, 10);
  assert.equal(rows[0].placement, 15);
});

test("the hard map pays every finisher, however far down", () => {
  const runs = Array.from({ length: 20 }, (_, index) =>
    run(`p${index + 1}`, 30 + index, "2026-11-25T12:00:00Z")
  );
  const rows = scoreMap({ runs, map: { ...map, type: "hard" }, event });
  assert.equal(rows.length, 20);
  assert.deepEqual(
    rows.map((row) => row.points),
    Array(20).fill(10)
  );
});

test("the hard map can also rank when the flag is on", () => {
  const rows = scoreMap({
    runs: [run("Polar", 30.0, "2026-11-25T12:00:00Z"), run("che", 40.0, "2026-11-25T12:00:00Z")],
    map: { ...map, type: "hard" },
    event: { ...event, hardMapGrantsPlacement: true },
  });
  assert.equal(rows[0].points, 25);
  assert.equal(rows[1].points, 24);
});

const weekResults = scoreWeek({
  maps: [map, { ...map, id: "MAP2", name: "Map 2" }],
  runsByMap: {
    TESTMAP: [run("Polar", 11.0, "2026-11-25T12:00:00Z"), run("che", 12.0, "2026-11-25T12:00:00Z")],
    MAP2: [run("che", 9.0, "2026-11-25T12:00:00Z"), run("SK", 10.0, "2026-11-25T12:00:00Z")],
  },
  event,
});

test("country score sums every player", () => {
  const standings = aggregate({ weekResults, event });
  const us = standings.countries.find((country) => country.code === "US");
  assert.equal(us.points, 15 + 14 + 15);
  assert.equal(standings.countries[0].code, "US");
});

test("country score can be limited to the best N players", () => {
  const standings = aggregate({ weekResults, event: { ...event, countryScoreMode: "bestN", countryBestN: 1 } });
  const us = standings.countries.find((country) => country.code === "US");
  assert.equal(us.countedPoints, 29);
  assert.equal(us.points, 44);
});

test("players without a country fall into the unassigned pool", () => {
  const standings = aggregate({
    weekResults: scoreWeek({
      maps: [map],
      runsByMap: { TESTMAP: [run("stranger", 5.0, "2026-11-25T12:00:00Z")] },
      event,
    }),
    event,
  });
  assert.equal(standings.unassigned.players.length, 1);
  assert.equal(standings.players[0].country, null);
  assert.equal(standings.countries.length, 2);
});

test("a lock freezes the map against later runs", () => {
  const lock = {
    mapId: "TESTMAP",
    lockedAt: "2026-11-29T18:05:00Z",
    rows: [{ rank: 1, username: "che", time: 12.0, points: 15, runId: 1, createdAt: "2026-11-25T12:00:00Z" }],
  };
  const [result] = scoreWeek({
    maps: [map],
    runsByMap: {
      TESTMAP: [
        run("Polar", 1.0, "2026-11-25T12:00:00Z"),
        run("che", 12.0, "2026-11-25T12:00:00Z"),
      ],
    },
    locks: { TESTMAP: lock },
    event,
  });
  assert.equal(result.locked, true);
  assert.equal(result.source, "lock");
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].username, "che");
  assert.equal(result.rows[0].points, 15);
});

test("country points follow the roster, not the lock", () => {
  const locked = scoreWeek({
    maps: [map],
    locks: {
      TESTMAP: {
        mapId: "TESTMAP",
        lockedAt: "2026-11-29T18:05:00Z",
        rows: [{ rank: 1, username: "che", time: 12.0, points: 15 }],
      },
    },
    event,
  });
  const before = aggregate({ weekResults: locked, event });
  assert.equal(before.countries.find((country) => country.code === "US").points, 15);
  const after = aggregate({
    weekResults: locked,
    event: { ...event, players: { che: "SK" } },
  });
  assert.equal(after.countries.find((country) => country.code === "SK").points, 15);
});

test("the results post matches the community format", () => {
  const rows = [
    { rank: 1, username: "che", points: 15, time: 10.454 },
    { rank: 2, username: "Buhaca", points: 14, time: 10.588 },
    { rank: 3, username: "Polar", points: 13, time: 10.771 },
    { rank: 4, username: "Paul", points: 12, time: 10.9 },
    { rank: 15, username: "sqm", points: 1, time: 18.38 },
    { rank: 16, username: "Ch4mpY", points: 0, time: 19.0 },
  ];
  const discord = {
    ...event,
    countries: [
      { code: "SY", name: "Syria" },
      { code: "US", name: "United States" },
    ],
    players: { che: "SY", Polar: "US" },
    discord: {
      medals: { "1st": "111", "2nd": "222", "3rd": "333" },
      players: { che: "1509618168921063506" },
    },
  };
  const text = formatResults({
    map: { name: "Squarefall", motw: 1, week: "61", type: "standard" },
    rows,
    event: discord,
  });
  const lines = text.split("\n");
  assert.equal(lines[0], "# Week 61, MOTW 1 - Squarefall");
  assert.equal(lines[1], "<:1st:111>.  [🇸🇾] <@1509618168921063506> - 15 points");
  assert.equal(lines[2], "<:2nd:222>.  [] Buhaca - 14 points");
  assert.equal(lines[3], "<:3rd:333>.  [🇺🇸] Polar - 13 points");
  assert.equal(lines[4], "4. [] Paul - 12 points");
  assert.equal(lines[5], "15. [] sqm - 1 point");
  assert.equal(lines.length, 6, "16th place is not posted");
});

test("the hard map post says HMOTW and pays every finisher", () => {
  const rows = [
    { rank: 1, username: "che", points: 10 },
    { rank: 2, username: "Buhaca", points: 10 },
    { rank: 9, username: "sqm", points: 10 },
  ];
  const text = formatResults({
    map: { name: "Wheel of vosmic", type: "hard", week: "56" },
    rows,
    event,
  });
  const lines = text.split("\n");
  assert.equal(lines[0], "# Week 56, HMOTW - Wheel of vosmic");
  assert.deepEqual(lines.slice(1), ["1. [🇺🇸] che - 10 points", "2. [] Buhaca - 10 points", "9. [] sqm - 10 points"]);
});

test("country codes turn into flags", () => {
  assert.equal(flagEmoji("SY"), "🇸🇾");
  assert.equal(flagEmoji("nl"), "🇳🇱");
  assert.equal(flagEmoji("US"), "🇺🇸");
  assert.equal(flagEmoji("SLO"), "");
  assert.equal(flagEmoji(""), "");
});

test("a map can narrow the window to its own release", () => {
  const runs = [
    { run_id: 1, username: "old", completion_time: 10, created_at: "2026-04-18T12:00:00Z" },
    { run_id: 2, username: "inside", completion_time: 11, created_at: "2026-11-24T12:00:00Z" },
  ];
  const base = { id: "hard", name: "Circles", type: "hard", releasedAt: "2026-11-23T18:00:00Z", closesAt: "2026-11-29T18:00:00Z" };
  const wide = scoreMap({ runs, map: base, event });
  assert.equal(wide.length, 2, "before-close counts the April run");
  const narrow = scoreMap({ runs, map: { ...base, windowRule: "release-to-close" }, event });
  assert.deepEqual(narrow.map((row) => row.username), ["inside"]);
  assert.equal(narrow[0].points, 10);
});

let failed = 0;
for (const { name, fn } of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`);
  }
}

console.log(`\n${tests.length - failed}/${tests.length} scoring checks pass`);
process.exit(failed === 0 ? 0 : 1);
