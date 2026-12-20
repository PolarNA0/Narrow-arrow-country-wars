# AGENTS.md

NACW — Narrow Arrow Country Wars. Weekly points site for the game Narrow Arrow: static site + Node scripts, no dependencies.

Design lives in `styles.css` (single file, CSS custom properties at the top: `--void`, `--violet`, `--grad`, `--r`). Brand mark: `assets/nacw-logo.png`. Display type is Archivo with `font-stretch`; numbers are always `--mono`.

## Commands

```bash
npm run data                      # fetch boards -> data/site.json + data/levels/*.json
npm run lock -- --week 2026-W48   # freeze a closed week into config/locks/
npm run lock -- <mapId> --force   # freeze a map that is still open
npm test                          # 21 scoring checks (no network)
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
- **Ranking**: one position per row. Equal times are ordered by `createdAt` (earliest run first), then `runId`, then username, and points follow the position — so a full week pays exactly 360, never 361. `tieMode: "share"` restores the old "both get the higher place" behaviour and is only kept for reference.
- **Hard map**: flat `hardMapBonus` (10) to *every* completion, whatever the position, no placement points, unless `hardMapGrantsPlacement`. The hard map drops Monday 6pm UK.
- **Locks beat live data**: `scoreWeek` uses `lock.rows` verbatim when a lock exists. Country totals are computed from those rows + the current roster, so roster edits still move points between countries.
- **Roster**: exact-username keys in `event.players`, case-insensitive resolution. Unknown players land in the `Unassigned` bucket, which is never ranked as a country.

## Gotchas

- The dev server sends `cache-control: no-store`; without it the browser serves stale `app.js` and CSS after edits.
- `data/site.json` is generated — change `config/` and rebuild, never hand-edit `data/`.
- Admin edits live in `localStorage` (`na-ladder-roster-draft`) until copied into `config/event.json`. The PIN gate compares a SHA-256 in `app.js` (`PIN_HASH`); it is a UI lock only.
- The map preview draws the real obstacle geometry from `/level-details`; y is mirrored (`py = minY + maxY - y`) because the game's y axis points up.
- Week ids are the community's plain numbers (`61`); `weekLabel` also accepts `2026-W48` style and strips the year and `W`.
- Results posts come from `formatResults` in `lib/engine.js` (shared, so the browser preview and any script agree). Medals, mention ids and flags all come from `config/event.json`; unknown links print the in-game name, unknown countries print `[]`.
- A tied row carries `tied: true` and the map view renders a small `=` next to the time. Ties are not "shared points": position decides.

## Style

Editorial/telemetry look: Fraunces display serif, Archivo body, JetBrains Mono numerals, ink background, lime signal colour, hairline rules, ghost numerals. Keep new views to the same primitives (`page-head`, `stats`, `board`, `panel`, `pill`).

## Reply format

Always include the site links in replies to the owner:

- Site: https://polarna0.github.io/Narrow-arrow-country-wars/
- Admin: https://polarna0.github.io/Narrow-arrow-country-wars/#/admin (PIN 6741)
