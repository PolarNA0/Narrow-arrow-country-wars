# Narrow Arrow Ladder

Weekly ladder for [narrowarrow.xyz](https://narrowarrow.xyz): three maps a week, points on every map, country standings, and a locked record of every finished week.

Static site, no dependencies, no build framework. Node 18+ for the scripts.

```bash
npm run data     # fetch the boards and score the configured maps -> data/site.json
npm run serve    # preview on http://localhost:12000
npm test         # 15 scoring checks
```

## The rules it enforces

| Rule | Where it lives |
| --- | --- |
| Three maps a week Sun / Tue / Fri, hard map Monday, all 6pm UK | `config/maps.json` (`releasedAt`, `closesAt`) |
| Top 15 score: 1st = 15 … 15th = 1, 16th+ = 0 | `placementPoints` in `config/event.json` |
| Best run per player counts | `lib/engine.js` |
| A run counts if it was set **before the close** — even months before the map was announced | `windowRule: "before-close"` |
| Hard map pays a flat 10 to every completion, no placement points | `hardMapBonus`, `hardMapGrantsPlacement` |
| Equal times take separate places — the run set first ranks higher | `tieMode: "position"` |
| Country = sum of its players' points | `countryScoreMode: "sum"` (or `"bestN"` + `countryBestN`) |
| A closed week never changes | `config/locks/<mapId>.json` |

## The weekly routine

1. **Add the maps.** Append three entries to `config/maps.json`:

```json
{
  "id": "8F9E1698",
  "name": "Tessellation",
  "type": "standard",
  "week": "2026-W48",
  "slot": "fri",
  "releasedAt": "2026-11-27T18:00:00Z",
  "closesAt": "2026-11-29T18:00:00Z"
}
```

`slot` is `mon` / `sun` / `tue` / `fri` (labels only). `type` is `standard` or `hard` (hard = the hard map of the week, which drops Monday 6pm UK).
Every map in a week shares the same `closesAt`: the next Sunday at 18:00 UK.

2. **Rebuild.** `npm run data` — fetches each level's board and geometry, scores it, writes `data/site.json` and `data/levels/<id>.json`.

3. **Push.** The site reads the committed JSON, so the deploy is just the commit.

4. **Close the week.** Once `closesAt` has passed:

```bash
npm run lock -- --week 2026-W48    # refuses while a map is still open
npm run data                       # rebuild from the locks
```

Locks are plain JSON in `config/locks/` and are the permanent record: late runs, deleted runs and board reshuffles cannot rewrite a closed week. `--force` locks a map that is still open (useful for fixing a mistake, not for normal play).

## Admin panel

`#/admin`, PIN-gated. Assign players to countries one at a time, or paste a block:

```
United States: Polar, che, Paul
Slovakia: SK, KXE
Germany: polyp15, Ch4mpY
```

Unknown countries are created with their own colour and code. Edits stay in the browser as a draft — the standings and roster views update live so you can check the result — then **Copy config** and paste the `countries` / `players` blocks into `config/event.json`, run `npm run data`, commit.

The PIN is a UI lock (SHA-256 compared in the browser), not encryption. Everything it edits is public config.

## Notes on data

- Boards come from `https://api.narrowarrow.xyz/leaderboard?levelId=…`, which returns every finisher, plus `/level-details/<id>` for the name, creator and obstacle geometry.
- Player identity is the exact username on the board. Roster lookups are case-insensitive, scoring is not.
- Country totals are **not** frozen by a lock: move a player to another country and their points travel with them. Only per-map points are frozen.
- `data/site.json` is generated. Edit `config/`, not `data/`.
