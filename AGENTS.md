# AGENTS.md

Weekly points ladder for the game Narrow Arrow. Static site + Node scripts, no dependencies.

## Commands

```bash
npm run data                      # fetch boards -> data/site.json + data/levels/*.json
npm run lock -- --week 2026-W48   # freeze a closed week into config/locks/
npm run lock -- <mapId> --force   # freeze a map that is still open
npm test                          # 15 scoring checks (no network)
npm run serve                     # preview, PORT=12000
```

## Layout

- `lib/engine.js` — the whole scoring engine, pure functions, imported by **both** the browser and the scripts. Never duplicate scoring logic; the admin preview and the published numbers must come from this file.
- `scripts/lib/scoring.mjs` re-exports it (keeps old import paths working).
- `scripts/fetch-data.mjs` — fetch + score + write `data/site.json`.
- `scripts/lock.mjs` — writes `config/locks/<mapId>.json`.
- `config/event.json` — rules, countries, player→country map.
- `config/maps.json` — the season's maps with explicit windows.
- `index.html` / `app.js` / `styles.css` — hash-routed SPA (standings, maps, map, country, roster, rules, admin).
- `data/` — generated, committed (the deploy is a plain static host).

## Invariants worth protecting

- **Window**: a run counts iff `created_at < closesAt`. Pre-release runs count (`windowRule: "before-close"`); the alternative is `"release-to-close"`. Never score a run set after the close.
- **Ranking**: competition ranking (`1 + number of strictly faster players`), so ties share a place and the next player skips. This is why a tied week can pay 361 instead of 360.
- **Hard map**: flat `hardMapBonus`, no placement points, unless `hardMapGrantsPlacement`.
- **Locks beat live data**: `scoreWeek` uses `lock.rows` verbatim when a lock exists. Country totals are computed from those rows + the current roster, so roster edits still move points between countries.
- **Roster**: exact-username keys in `event.players`, case-insensitive resolution. Unknown players land in the `Unassigned` bucket, which is never ranked as a country.

## Gotchas

- The dev server sends `cache-control: no-store`; without it the browser serves stale `app.js` and CSS after edits.
- `data/site.json` is generated — change `config/` and rebuild, never hand-edit `data/`.
- Admin edits live in `localStorage` (`na-ladder-roster-draft`) until copied into `config/event.json`. The PIN gate compares a SHA-256 in `app.js` (`PIN_HASH`); it is a UI lock only.
- The map preview draws the real obstacle geometry from `/level-details`; y is mirrored (`py = minY + maxY - y`) because the game's y axis points up.
- Week ids look like `2026-W48`; labels strip the year and the `W` (`weekLabel`).

## Style

Editorial/telemetry look: Fraunces display serif, Archivo body, JetBrains Mono numerals, ink background, lime signal colour, hairline rules, ghost numerals. Keep new views to the same primitives (`page-head`, `stats`, `board`, `panel`, `pill`).
