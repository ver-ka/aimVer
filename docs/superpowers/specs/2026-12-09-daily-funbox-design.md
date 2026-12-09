# Daily challenge and funbox: design

Date: 2026-12-09. Status: approved by the owner in chat (chose each part below: "unlimited tries", "yes do that").

## Why
The owner's list (2026-12-07) asked for a daily challenge ("Wordle for aim") and challenge modes such as flashlight. A daily gives players a reason to come back every day and a shared moment to compare; funbox modes add variety without new drills.

## Owner decisions
- **Unlimited tries;** the day's best score counts.
- **Auto-picked daily:** each UTC day the server's rules pick a drill, a length and one twist; everyone gets the same seed (same targets in the same order). Example label: `daily #12 · gridshot · 30 s · shrinking targets`.
- **A daily board** that resets at 00:00 UTC, a **daily streak** (consecutive UTC days with a counted daily run), and a **share result** (`aimVer daily #12 · 8,450 · #3 of 41`) through the existing share menu.
- **Funbox:** the twists are also playable any time from a funbox picker.

## Goals
1. **Daily definition, deterministic:** from the UTC date alone (no stored schedule), a pure function gives `{ number, drill, durationMs, twist, seed }`. `number` counts days since launch (day 1 = launch day). The same function runs in the browser, the fake and the server; a test pins several dates. Consecutive days avoid repeating the same drill or twist.
2. **Daily runs are ranked runs:** started with a ticket the server mints for today's daily (seed and twist fixed by the server, not the client), replay-verified like any ranked run, so the daily board can't be faked. A daily run started before midnight and finished after counts for the day it started (ticket date).
3. **Daily board:** best counted daily run per player for a given daily number; today's board on a daily page and in a home card; past dailies' boards viewable by number. Reads stay one query per view, like the existing boards; the board auto-refresh pattern from BoardsClient applies.
4. **Daily streak:** shown on the daily page and home card (current and best); computed on the server from counted daily runs (UTC days, consecutive).
5. **Twists** — only ones the server's replay can verify go on the daily (they change the simulation or the input it replays):
   - shrinking targets (existing `shrinkTo`)
   - moving targets (existing `moveDegPerSec`)
   - short-lived targets (existing `lifetimeMs`)
   - one miss ends the run (existing `suddenDeath`)
   - tiny targets (a size multiplier, new; target radius in the sim)
   - mirrored aim (horizontal input inverted, new; applied in the sim's input step so replay sees it)
   Funbox-only (visual; unranked, never on the daily): **flashlight** (only a circle around the crosshair is lit; the rest of the arena dark). The render change is limited to this mode and costs nothing when it's off.
6. **Funbox picker:** from the home page, pick a drill, length and one funbox twist and play; funbox runs are local practice (history, not boards), labelled with the twist in history and on the result screen.
7. **Home:** a daily card (today's number, drill, twist, your best and rank today, streak, play button) placed prominently; a funbox entry beside custom.
8. **Share:** the result screen's share menu, on a daily run, offers the daily message; never in the DOM as text (existing rule).
9. Copy lowercase except proper nouns; shared Button/IconButton; contrast in all 8 themes.

## Non-goals
- Badges for dailies (badges are ayk's; can be added later).
- Push notifications or emails for the daily.
- Hand-curated dailies.
- Flashlight on the daily or on any board.

## Anti-goals
- A daily anyone can game by choosing their seed or twist client-side.
- Any cost on a normal run's frames (the framerate pass holds; twists add work only when on).
- A daily board read heavier than today's boards.

## Constraints
- Supabase: new migration(s) after the latest number; the live push is the owner's step (before merging the code that needs it), like badges. Note the badges branch also adds migration 000020 and is not merged: pick a number that won't collide (coordinate: use the next free number after the highest on main and on the badges branch).
- The in-browser fake mirrors the server rules.
- `src/sim` and `src/render` may change only for the new twists (tiny, mirrored in sim; flashlight in render), guarded so existing modes are pixel- and replay-identical (look check and replay tests).

## Approaches
1. **Daily as ranked runs on a daily board, twists verified by replay (picked).** Fair and unforgeable, reuses tickets/replay/boards.
2. Daily as local-only scores shared by message: no board, trivially faked. Rejected (the owner wants a board).
3. Daily from a stored schedule table: needs someone to fill it. Rejected (owner chose auto-picked).

## Left to the builder
The day-picking algorithm details (within goal 1), twist parameters (how much shrink, how tiny), the flashlight radius and falloff, page layout, the home card design, the daily page route, and migration naming.

## Answers to the builder check (2026-12-09, Claude's calls, told to the owner)
- **Daily #1** is the UTC day the feature goes live: a single constant (`DAILY_EPOCH`) set as the last step before merging; tests don't depend on its value.
- **Seeds are secret until the day starts.** The number, drill, length and twist come from the date alone (anyone may know them), but the seed is an HMAC of the date with a server secret (the fake uses its own test secret). The server hands today's seed out from 00:00 UTC: on the daily ticket for signed-in players, and from a public "today's daily" endpoint for everyone else; never a future day's. The play page must not accept a client `seed` for a ranked daily.
- **Signed-out players or players without a handle** play the daily unranked (seed from the public endpoint), with a local best kept in the browser; the home card and daily page show a sign-in prompt for the board and streak; their share message has no rank.
- **Held daily runs count toward the streak** (it measures showing up), stay off the daily board until released.
- Daily runs stay off the regular drill boards (they are modified). Pooled tickets minted before 00:00 UTC are discarded for the daily. Twists apply only where the sim supports them (tracking and clusters get only the twists that make sense for them; the picker never offers an unsupported pair). Migration number: `20261204000021` (main ends at 000019; the unmerged badges branch adds 000020).

## Additions (owner: "whatever else you think is good", inspired by other games; Claude's picks, told to the owner)
- **Share grid (Wordle):** the daily share message adds one row of 10 coloured squares (🟩 strong / 🟨 okay / 🟥 weak slice of the run, from the run's per-slice rate against its own average), e.g. `aimVer daily #12 · 8,450 · #3 of 41` then `🟩🟩🟨🟩🟥🟩🟩🟩🟨🟩`. Pure function, tested; never in the DOM as text (existing share rule).
- **Past-dailies calendar (Trackmania / GeoGuessr):** the daily page shows a month calendar of daily numbers: days you played marked with your rank, today highlighted; click a day to open its board.
- **Combo flashlight (osu!):** in funbox, the flashlight's lit circle shrinks as the hit streak grows and resets on a miss (bounded min/max radius).
- **Funbox picker like Monkeytype's:** each twist is a row with its name and a one-line description; pick drill and length, then play.
