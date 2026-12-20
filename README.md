# NACW — Narrow Arrow Country Wars

The site for [Narrow Arrow](https://narrowarrow.xyz) Country Wars: three maps a week, points on every map, country standings, and a locked record of every finished week.

Brand: the server icon lives in `assets/nacw-logo.png` (favicon and header mark). The palette and the starfield come from it — black base, blue → violet → magenta gradient, Archivo for display, JetBrains Mono for every number.

Static site, no dependencies, no build framework. Node 18+ for the scripts.

```bash
npm run data     # fetch the boards and score the configured maps -> data/site.json
npm run serve    # preview on http://localhost:12000
npm test         # 21 scoring checks
```

## Pages

| Route | What it shows |
| --- | --- |
| `#/` | Season totals: every point from every week, added up |
| `#/weeks` | The weeks in the season |
| `#/week/<id>` | One week, map by map: the per-map columns that make the total |
| `#/maps`, `#/map/<id>` | Every map, its window, and its board |
| `#/roster`, `#/rules`, `#/admin` | Roster, rules, PIN-gated admin |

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
  "week": "61",
  "motw": 3,
  "slot": "fri",
  "releasedAt": "2026-11-27T18:00:00Z",
  "closesAt": "2026-11-29T18:00:00Z"
}
```

`motw` is the map number inside the week (1-3, used in results posts and column headers); `slot` is `mon` / `sun` / `tue` / `fri` for the schedule. A map can override the event-wide window rule with `"windowRule": "release-to-close"` — useful when a hard map is an old community level and you only want runs set during its own week. `type` is `standard` or `hard` (hard = the hard map of the week, which drops Monday 6pm UK).
Every map in a week shares the same `closesAt`: the next Sunday at 18:00 UK.

2. **Rebuild.** `npm run data` — fetches each level's board and geometry, scores it, writes `data/site.json` and `data/levels/<id>.json`.

3. **Push.** The site reads the committed JSON, so the deploy is just the commit.

4. **Close the week.** Once `closesAt` has passed:

```bash
npm run lock -- --week 2026-W48    # refuses while a map is still open
npm run data                       # rebuild from the locks
```

Locks are plain JSON in `config/locks/` and are the permanent record: late runs, deleted runs and board reshuffles cannot rewrite a closed week. `--force` locks a map that is still open (useful for fixing a mistake, not for normal play).

## Results posts

Every map page has a **Discord post** panel with the exact text the results channel gets, and **Copy results** copies it:

```
# Week 61, MOTW 1 - Squarefall
<:1st:1363649721897324614>.  [🇸🇾] <@1509618168921063506> - 15 points
<:2nd:1363649933432852732>.  [🇫🇷] <@756552602002391092> - 14 points
<:3rd:1363650053402525929>.  [🇸🇮] <@1425085877511520276> - 13 points
4. [🇳🇱] <@1245914183036440596> - 12 points
15. [] sqm - 1 point
```

Three things feed it: `map.motw` for the `MOTW n` label (hard maps print `HMOTW`), the country code for the flag (two-letter ISO, editable in the admin panel), and `event.discord.players` for mentions — in-game name to Discord id:

```json
"discord": {
  "medals": { "1st": "1363649721897324614", "2nd": "1363649933432852732", "3rd": "1363650053402525929" },
  "players": { "che": "1509618168921063506", "Buhaca": "756552602002391092" }
}
```

A player with no link prints their in-game name instead of a mention, and a player with no country prints `[]`, so a post can go out before either list is finished.

## Record alerts

`npm run notify` posts to Discord as runs land. The refresh workflow runs it every 10 minutes, so a time appears in the channel within ten minutes of being set.

Two message shapes, both prefixed with the arrow's emoji:

```
⚡ che beat the World Record on Esh we miss you with 9.338 [WR -0.062]
🏹 Gurtram took position 15 on Esh we miss you with 18.550 [WR +9.212]
```

The bracket is the gap to the world record: negative when the record itself falls, positive when a player slots in behind it. It tracks `data/notify-state.json` — every player's best time and position per map — so a run only announces once, and a slower repeat stays quiet. Positions below 15 are ignored, since they score nothing.

Arrow emoji live in `config/event.json` and can be swapped for custom ones:

```json
"discord": { "arrows": { "narrow arrow": "🏹", "energy arrow": "⚡", "speedy arrow": "💨" } }
```

Setup is one secret. Create a webhook in the target channel (Channel settings → Integrations → Webhooks → New Webhook → Copy URL), then add it to the repo:

- Settings → Secrets and variables → Actions → New repository secret
- Name: `DISCORD_WEBHOOK_URL`, value: the webhook URL

Without the secret the step still runs, prints what it *would* have sent, and posts nothing. Messages never ping (`allowed_mentions` is `{"parse": []}`). More than eight runs in one cycle get rolled into a single message instead of a burst.

Local dry run:

```bash
npm run notify -- --dry
```

The first run only seeds the state file, so turning this on never replays every record that already exists.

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
