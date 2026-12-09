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
- **Past-dailies calendar (Trackmania / GeoGuessr):** the daily page shows a month calendar of daily numbers: days you played marked with your rank, today highlighted; click a day to open its board.
- **Combo flashlight (osu!):** in funbox, the flashlight's lit circle shrinks as the hit streak grows and resets on a miss (bounded min/max radius).
- **Funbox picker like Monkeytype's:** each twist is a row with its name and a one-line description; pick drill and length, then play.

- **Dropped (owner, 2026-12-09: "dont do the wordle i just want aim related stuff"):** the emoji share grid. The daily share message stays `aimVer daily #12 · 8,450 · #3 of 41`.

## As built
Branch `daily-funbox`, 2026-12-09 (commits d2c1d4e..ac03e04 on top of the plan, then this note). Not pushed, not deployed, migration not applied to the live project: the owner's checklist is at the end of this section.

### Against each goal
1. **Daily definition.** `dailyFor(date, epoch)` (`src/daily/def.ts`) gives `{ number, date, drill, durationMs, twist }` from the UTC date alone; `DAILY_EPOCH` (provisional `2026-12-01`, set to the go-live date in the last commit) only numbers the days and never moves a pick, because the pick is keyed on the absolute day index `k` (days since 1970-01-01).
   - **Drill:** 5-day blocks; block `b` is a seeded Fisher–Yates shuffle (`mulberry32`) of the five drills, and a block never starts with the drill the previous block ended on (swap of positions 0 and 1). So each drill plays once per 5 days and no drill repeats on neighbouring days.
   - **Twist:** even days draw from shrinking / short-lived / tiny, odd days from moving / one miss / mirrored, filtered to what the drill takes (tracking and clusters take only tiny and mirrored), so neighbouring days never share a twist.
   - **Length:** one of the board lengths (15, 30, 60 s) drawn first, then the twist; clusters is always its 150 kills.
   - Pinned (recorded under epoch 2026-12-01, never regenerated): 2026-12-09 clusters tiny, 2026-12-10 flicks 15 s one miss, 2026-12-31 flicks 60 s tiny, 2027-01-01 gridshot 30 s one miss, 2027-02-28 flicks 30 s mirrored, 2028-02-29 precision 15 s mirrored. Over 1000 days each drill plays 190–210 times.
   - **Seed:** secret. `dailySeed(key, date)` (`src/daily/seed.ts`) is the first 4 bytes of HMAC-SHA256(`daily.v1.<date>`) under a key derived from `aimver-daily-v1:<AIMVER_DAILY_SECRET>` (at least 32 characters; read only in `src/server/env.ts`, its name only under `src/server/`; unset, empty or short means `daily: null` and every daily route answers 503 `unconfigured`). The shared modules (def, twists, label, streak) never import seed.ts (secret.test walks the import graph, with a positive control). No route or function ever hands out a future day's seed.
2. **Daily runs are ranked runs.** A daily ticket is a v2 ticket that signs the day: `v2.<id>.<uid>.<drill>.<ms>.<seed>.<iat>.<daily>` (v1 board tickets sign exactly as before; a literal v1 signature is pinned). `POST /api/tickets` with `{ daily: true, count: 1..3 }` mints today's (order: auth → handle → banned → body → 503 → 404 → mint). `handleSubmitAs` refuses a daily label on a board ticket and a board label on a daily ticket (403 `ticket`), then sends a daily ticket to `judgeDaily` (`src/server/daily.ts`):
   - the day `d` is rebuilt from the ticket's signed day (`dailyDate` → `dailyFor` → `dailySeed`), never from the server's "today" or the client;
   - `verifyDailyRun` (`src/account/verify.ts`) compares the **log's** config with `d`: drill, length, seed, default params, modifiers and variant resolving exactly to the twist's, and the summary's `daily`/`twist` labels; anything else is `ineligible:daily` (or `ticket_mismatch` for a changed seed/drill/length);
   - a run started before midnight counts for its ticket's day, but only until that day's end **+ 15 minutes** (`DAILY_GRACE_MS`): later it is unverified `daily_closed`, so a ticket minted at 23:59 cannot keep improving a closed board for the ticket's 2 h life;
   - an inhuman log or a score over the day's top is held (`daily_runs.held`); a run id that already has a verdict of another day, or that `writeRun` refuses (a pruned submission id reused), answers `ticket_used` and writes nothing; a retry is answered from the stored verdict.
   - **Storage (ruling):** the run is written to `runs` as **unverified** with its daily label (so history syncs it and no drill board, best, season, banner or badge sees it), with **no log** (`logPath` null) and therefore **no run page**; the verdict goes to `daily_runs`. History shows it with a `daily #n · <twist>` tag but does not mark it ranked.
3. **Daily board.** `daily_page(day, limit, offset)` returns board_page's 12 columns (has_log always false): best row per shown player of that day that is not held and whose run is neither hidden nor verified, by score desc, at, run_id. `/daily` shows today's board, `/daily?day=n` any past one (a bad `n`, 0, a future day, `012`, `1.5` or `x` show a not-found block). Scores are plain text (`BoardTable runLinks={false}`), since there is no run page. The board re-reads like BoardsClient (logic moved to `src/app/leaderboards/useBoardRefresh.ts`: on a matching counted run, on return after STALE_MS, every REFRESH_MS). A view makes two reads, `daily_page` and `daily_me`, like a board view; signed in, the calendar adds one `daily_days` read per month shown.
4. **Streak.** `daily_streak` (internal) is gaps and islands over the distinct days of a player's daily rows whose run is not hidden, **held days included**; banned or profile-less players get `(0, null, 0)`. `daily_me` returns it as raw facts `{best, last_day, last_run}` and the **browser** works out "current" against today's number (`currentStreak`, `src/daily/streak.ts`), so the SQL needs no epoch. One rule, `STREAK_CASES` (11 cases), runs on the TS rule, the fake and the SQL.
5. **Twists** (`src/daily/twists.ts`; names exact, lowercase):
   - shrinking targets: `shrinkTo 0.4`, lifetime the default 1500 ms;
   - moving targets: `moveDegPerSec 12`;
   - short-lived targets: `lifetimeMs 1200`;
   - one miss ends the run: `suddenDeath`;
   - tiny targets: `variant.sizeMul 0.6` (new; radius fields times the multiplier, floored at the minimum radius; bounds 0.3–0.9);
   - mirrored aim: `variant.mirror` (new; `Run.move` turns by `dx * xSign`, so the replay sees it; the waiting frame draws mirrored too);
   - flashlight: funbox only (`DAILY_TWISTS` is the first six), sets nothing in the config.
   - `RunConfig.variant` is optional and a plain config has no `variant` key, so plain logs, presets and their hashes are byte-identical; `src/sim` changed only in types, params, run, log, index (+ params.test, the new variant.test); `unmodified.test.ts` unchanged.
   - A board run with any variant or twist label is `ineligible:modifiers`.
   - **The flashlight** is a DOM mask (`.flashlight` in `Stage`, between the canvas and the crosshair), not a renderer change: `src/render` is untouched, which is the strictest way to keep every normal run's pixels and frames identical. A radial gradient, clear within `FLASHLIGHT_DEG` = 6° of the crosshair (`flashlightScale` maps it to the view's vertical fov, so the lit angle is the same at any fov), fading to a fixed `rgb(0 0 0 / 0.94)` at `FLASHLIGHT_EDGE` = 1.4 times that; fixed dark, not themed, like the arena inks; the stage is forced `data-sky="dark"` while it shows and restored at the result. **Combo flashlight:** the lit radius closes in with the hit streak, evenly to `FLASHLIGHT_MIN` 0.55 at `FLASHLIGHT_STREAK` 20 hits, and opens again on a miss (an expired target counts as a miss); written as `--flash-c` only when the streak changes, eased over 160 ms (no easing under reduced motion). Tracking has no hits, so its flashlight never closes in (its picker line says `only the crosshair is lit`). Only funbox runs ever show it.
6. **Funbox picker** `/funbox` (title `funbox · aimVer`), Monkeytype-style: drill and length as `.seg` groups (clusters shows `150 kills`), then one row per twist with its name, a one-line note and the device's best with that twist at that drill and length. A drill that does not take the current twist falls back to its first. `play` goes to `/play/<drill>?twist=<id>&len=<s>`; the pick is remembered in `aimver.funbox.v1` and the controls stay hidden until it is read (no flash of defaults). A funbox run never takes a ticket, never submits to a board and keeps its own best under `drill:ms:twist`; its result and history row say `30 s · tiny targets`.
7. **Home.** The **daily card** is its own section, the first card under the week strip: the drill's colour and still, `daily #n`, drill / length / twist tags, `your best`, `rank today` (`#13 of 31`), `streak` and `best streak`, `play` (→ `/play/daily`) and `board` (→ `/daily`). Signed out it shows `sign in for the board and streak`; signed in without a handle `claim a handle for the board and streak`. No card when there is no daily or the read fails. The **funbox card** sits after custom in the tools grid, which went from 3 across to 2×2 (finder, custom / funbox, convert); it shows the last pick, or `7 twists` before a first pick.
8. **Share.** On a ranked daily the result's share menu (S) uses the daily message `aimVer daily #12 · 8,450 · #3 of 41` (thousands grouped for points drills only), or without a rank `aimVer daily #12 · 8,450` for an unranked daily, linking to `/daily?day=n`. The message is never page text. No emoji grid (owner).
9. **Copy and contrast.** All new copy is lowercase and passes `noSentences`; buttons are the shared ones; clarity.spec checks the new screens (home-daily, daily, daily-play, daily-result, funbox, home-funbox) in all 8 themes, text ≥ 4.5 and icons ≥ 3. The privacy page lists the new public data (daily score and rank, the days played, the streak).

### The daily in the browser
- **Today's daily:** `GET /api/daily` (nodejs, `force-dynamic`, no query read) answers `{ number, date, drill, durationMs, twist, seed }` with `cache-control: public, max-age=0, s-maxage=<min(300, ceil(seconds to 00:00 UTC), at least 1)>`; 404 `no_daily` before day 1 and 503 `unconfigured`/`failed` are `no-store`.
- **`/play/daily`** (static segment beside `[drill]`, prerendered; `DailyPlayClient` → `PlayClient` with a `daily` prop, one start flow shared with board and funbox runs). The URL's `seed`, `ms` and `twist` are never read. The heading is `daily #n`, the note `gridshot · 15 s · tiny targets`.
- **Signed out or no handle:** the daily plays **unranked** on the public seed from `/api/daily`; the local best is kept under `daily:<n>`; no board line; the share has no rank.
- **Daily ticket pool** (`src/sync/tickets.ts`, `src/sync/play.ts`), apart from the boards': a pooled daily ticket is taken only while it is still on its own UTC day by the server's clock (`iat + (now − receivedAt)`, so a device clock offset cancels), so a start at 00:00:05 never takes yesterday's ticket.
- **Closed day:** when a mint returns only other days' tickets, that day is marked closed (`closedDays`) and stops asking for tickets. A page open across midnight does not start yesterday's daily on today's ticket: it returns to the overlay, reads `daily()` again and remounts on the new number under `a new daily is up`. If the re-read still answers the old number it retries once after 2 s, then shows `failed` with `retry`, so a click is never dead. A start that cannot rank made after the day's end by the device clock also offers the new daily.
- **The past-dailies calendar** on `/daily`: a month grid from Monday, each daily linking to its board, today ringed, the shown day selected; days you played show your rank (podium colours), a day whose runs are all held shows a dot. Signed in only, from `daily_days(p_user, p_from, p_to)`, which answers **only for the caller** (`p_user = auth.uid()`, else no rows; anon has no execute), at most 42 days; it ranks each played day by counting better bests through the board index rather than building each board (31 boards of 20000 players plus 1M drill runs in about 0.86 s in PGlite), reading hidden runs through the new partial index `runs_hidden`.

### Tables and functions (migration `supabase/migrations/20261204000021_daily.sql`, additive only)
- Table `public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360, held)`, primary key `(user_id, run_id)`, foreign key to `runs (user_id, id)` on delete cascade; RLS on, all grants revoked, no policies. Indexes `daily_runs_board (day, user_id, score desc, at, run_id) where not held`, `daily_runs_user (user_id, day)`, and on runs `runs_hidden (user_id, id) where hidden`.
- Public (anon, authenticated): `daily_page(int, int, int)`, `daily_me(int, uuid)`. Authenticated only, caller only: `daily_days(uuid, int, int)`. Service role: `daily_write`, `daily_top`, `daily_best`, `daily_verdict`, `daily_rank`. Internal: `daily_window`, `daily_streak`. All `security definer`, `search_path = ''`, revoked by name. No existing function replaced.
- App side: `Backend.daily()`, `dailyTickets`, `dailyBoard`, `dailyMe`, `dailyDays` (fake and Supabase, one contract); `ServerStore.writeDaily`, `dailyTop`, `dailyBest`, `dailyVerdict`, `dailyRankOf`.

### Routes
`/daily`, `/daily?day=n`, `/play/daily`, `/funbox`, `/play/<drill>?twist=<id>&len=<s>`, `GET /api/daily`, and `POST /api/tickets` with `{ daily: true, count }`.

### Owner decisions as built
Unlimited tries (the day's best counts; mints are limited only by the existing 1000/board/hour); auto-picked dailies; no emoji share grid; no mobile optimisation (desktop only: no phone layout work, assertions or screenshots in this plan; existing phone tests still pass).

### Rulings and departures from the design
- **Daily runs live in `runs` as unverified rows, verdicts in `daily_runs`** (rather than ranked runs on the runs table): no drill board, best, season or badge can see them. Cost: no log is kept, there is no daily run page, and history does not mark a daily as ranked.
- **Flashlight as a DOM mask**, `src/render` untouched (the design allowed a render change): the strictest guard for normal runs. It may look slightly different from a renderer effect.
- **15-minute grace** after a day's end (`daily_closed`), beyond the design's "counts for the day it started".
- **Seed split:** pure `dailyFor` for everyone, server-only `dailySeed` (HMAC) per the design's answers; the fake uses its own test secret.
- **Current streak in the browser** from the server's raw facts.
- **Three reads** on a signed-in `/daily` view with the calendar (board, own row + streak, and the month's days once per month), two otherwise; the design said one per view, as boards (boards also make two).
- **`daily_days` answers only the caller** (security review): the calendar shows only your own days.
- **Held daily runs are released by the owner in SQL** (no review UI, no stored log); they count toward the streak meanwhile.
- **A board ticket reusing an old daily run's id** after pruning is left alone: only the player's own random UUIDs can collide, so it only costs that player their own daily row.
- **The overlay best** for a signed-in player with a handle is the board row's score, falling back to the device's daily best when there is no row.
- **`PlayClient` reads the query with `useSearchParams()`** rather than `location.search` (a client navigation from the picker made the latter stale).
- **Home tools 2×2** to fit the funbox card.

### Known gaps
- **Export:** `exportAll` does not include the `daily_runs` verdicts (clients have no grant). The daily scores are exported as `runs` rows labelled with day and twist.
- **Held daily runs** need the owner's SQL to release (step 7 below); there is no log to review.
- **No daily run page** and no log (follow-up if wanted).
- **Tracking's flashlight never closes in** (no hits); tying it to on-target time would be a follow-up.
- **The calendar** is not re-read by the board refresh, so a new rank today shows after a reload or a day change.
- **Fixture daily seeds** in the fake are drawn numbers, not HMACs (no fixture run is replayed).
- **The live contract suite** (`npm run live`) needs `AIMVER_DAILY_SECRET` in its env and waits one daily length per played case.
- **Merge with badges:** heavy textual overlap; whoever merges second resolves it and reruns the full check; the `daily_page`/`board_page` column-parity test follows any board_page change; migrations need `--include-all` if 000021 lands first.
- **Drifted SCREENS-only specs** (opt-in, fail only with `SCREENS` set, unrelated to this branch; recorded since Task 8): account-screens "no map theme reaches the profile or the boards" (old body colour), screens.spec results / new-best cases (`result-diff`) and "home" (expects 5 `.mode` cards), ui-screens "finder dashboard, mixed results" (`finder-go`). On the backlog.

### Final check (Task 13, on ac03e04)
- `npx tsc --noEmit` and `npm run lint`: clean.
- `npx vitest run` (supabase/tests included): 195 files passed, 2 skipped; 3412 tests passed, 30 skipped.
- Full Playwright suite (2 workers, port 3100): 776 passed, 207 skipped (the SCREENS-only sheets), 1 failed: clarity "contrast of home under frost" read a `-` placeholder at 2.63 under load; rerun alone it passed 3 times out of 3. None of the drifted SCREENS-only specs ran (they skip without `SCREENS`).
- `npm run build`: passes; `/api/daily` dynamic (ƒ), `/daily`, `/funbox` and `/play/daily` static (○).
- Look check: `npm run look -- compare .superpowers/look/cp-before .superpowers/look/daily-after` exits 0, 0 changed pixels on all 56 stills.
- Since main (4c0fea7): `src/render`, `vercel.json` and `src/app/u/og.ts` unchanged; `src/sim` only types, params, run, log, index, params.test and the new variant.test; `src/sim/unmodified.test.ts` unchanged; `e2e/determinism.spec.ts` additions only (+57/−0); `supabase/migrations` only `20261204000021_daily.sql` added.

### The owner's check
Screenshots at 1440 px in ice (aimVer dark) and frost (aimVer light), under `.superpowers/look/daily-final/<theme>/` (not committed). One line each for the owner's verdict:
- home with the daily card (`home-daily`): 
- home signed out (`home-daily-out`): 
- `/daily` with the calendar (`daily`): 
- a past daily (`daily-past`): 
- `/daily` signed out (`daily-out`): 
- a daily result with share open (`daily-result`): 
- a signed-out daily result (`daily-unranked`): 
- the funbox picker (`funbox`): 
- a flashlight run (`flashlight-run`): 

### Live-deploy checklist (the owner's steps; none was run on this branch)
Do them in this order. Nothing here was run against the live project or Vercel.

1. **The secret (owner).** Make one of at least 32 characters, for example `openssl rand -base64 48`, and add it as `AIMVER_DAILY_SECRET` in Vercel → Project → Settings → Environment Variables → Production (and Preview too if previews should have the daily; without it a preview's `/api/daily` answers 503 `unconfigured` and its daily views show `failed`, the rest of the site works). Never commit it, never put it in a `NEXT_PUBLIC_` variable. Change it only at 00:00 UTC: tickets already issued keep their seed, but the public seed of the current day changes with it.
2. **DAILY_EPOCH, in a final commit.** Set `DAILY_EPOCH` in `src/daily/def.ts` (now the provisional `2026-12-01`) to the go-live UTC date: that day is daily #1. Run `npx vitest run src/daily` (the pinned picks do not depend on it) and `npx tsc --noEmit`, and commit (`chore: the daily starts on <date>`). The picks for each date stay the same; only the numbers move.
3. **The migration, BEFORE merging.** First, in the SQL editor, `select count(*) from public.runs;`: the migration builds the index `runs_hidden` on `public.runs` inside its transaction (not `concurrently`), which holds a SHARE lock on `runs` for the whole scan, so run submissions and sync pushes wait until it commits. At today's size that is a moment; if the count is large (in the millions), apply it off-peak (`lock_timeout` only bounds getting the lock, not how long it is held). Then, from the repo, `supabase db push` (or paste `supabase/migrations/20261204000021_daily.sql` into the SQL editor; it is one transaction, with `lock_timeout = '5s'`, so a lock it cannot get fails it cleanly, rerun then). If the badges migration `20261204000020` is not on the remote yet, the CLI will later refuse to apply 000020 after 000021: when badges ships, use `supabase db push --include-all`. Both migrations only add (new tables, functions and indexes; nothing existing is replaced), so their order does not matter to the data. The app on main today ignores `daily_runs` and the new functions.
4. **Verify on the live database** (SQL editor):
   ```sql
   select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
          has_function_privilege('authenticated', p.oid, 'execute') as authed
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('daily_page', 'daily_me', 'daily_days')
   order by 1;
   ```
   Three rows: `daily_days` anon **false** (authed true); `daily_me` and `daily_page` anon true. Also `select count(*) from public.daily_runs;` and `select count(*) from public.daily_bests;` are 0, and `\d public.daily_runs` and `\d public.daily_bests` (or the table editor) show RLS on. `select public.daily_me(1, '<any user id>');` (as the SQL editor, which has no session) answers a `streak` of `{"best": 0, "last_day": null, "last_run": 0}`: the streak goes only to its own signed-in player. Then on the current live site, open one leaderboard (e.g. `/leaderboards/gridshot/30`) and one profile (`/u/<handle>`): both still load.
5. **Merge `daily-funbox` → `main` and push** (Vercel deploys main). If ayk's badges branch merged first, rebase or merge and resolve there (both touch the boards, the profile, the fake and the schema/functions tests; the `daily_page` vs `board_page` column-parity test must follow any board_page change), then rerun the full check before pushing.
6. **After the deploy:**
   - `curl -sI https://<site>/api/daily`: 200, `cache-control: public, max-age=0, s-maxage=N` with N at most 300 and at most the seconds left to 00:00 UTC, and **no `stale-while-revalidate`** added by Vercel (if it is there, yesterday's daily could be served past midnight; fix that before players notice). `curl -s https://<site>/api/daily`: `number` is 1 (on go-live day), `date` is today (UTC), and it has a `seed`.
   - Home shows the daily card first under the week strip; `/daily` shows an empty board and, signed in, the calendar.
   - On a test account with a handle, play a ranked daily at `/play/daily`: the result shows a rank and the share menu; `select day, score, held from public.daily_runs order by at desc limit 5;` shows its row; `/daily` and the home card show the rank, and the streak is 1. The share's X link carries `aimVer daily #1 · …`. The run is absent from the drill's own board.
   - Signed out, `/play/daily` plays unranked, with no board line.
   - `/funbox`: pick flashlight and play a run: the arena goes dark outside a circle around the crosshair, and the run is not on any board.
   - **The next day:** the daily is number 2 with another drill and twist, the home card and `/daily` show it, a run makes the streak 2, and yesterday's board is at `/daily?day=1`.
7. **Releasing a held daily run** (owner, SQL editor; there is no review UI and no log is kept):
   ```sql
   update public.daily_runs set held = false
   where user_id = '<user id>' and run_id = '<run id>'
   returning user_id, run_id, day, score, held;
   ```
   It must return exactly one row; none means a mistyped id and nothing changed. A released run whose `runs` row is hidden stays off the board.
8. **Rollback:** revert the merge on `main` (or redeploy the previous deployment in Vercel). The migration is additive and can stay: the old app never reads `daily_runs` or the new functions. The env var can stay too.

### Final review fixes (2026-12-09, after the whole-branch review)
Migration 000021 is still unapplied, so it was amended in place.
- **I1, the streak is private.** `daily_me(p_day, p_user)` returns the streak only when `p_user = auth.uid()`. Anyone else (another player, anon, the service role) gets `{best 0, last_day null, last_run 0}`. The board row stays public. The fake's `dailyMe` does the same (`s.session`). The contract case reads the own streak signed in, then checks that another player and a signed-out reader get the row with no streak. The privacy page now says the board rows are public and the streak and calendar are private. This replaces item 9's "the days played, the streak".
- **I2, attempts.** The perf tests now seed 10 attempts per player per day. Before the fix, `daily_days` took about 6.5 s over 31 boards (6.2M rows), while the boards took about 430 to 510 ms. Fix: a new table `public.daily_bests (day, user_id, run_id, at, score, accuracy, cm360)`, primary key `(day, user_id)`, which holds each player's best row of a day that is not held. Its foreign key goes to `daily_runs` on delete cascade. RLS is on and every grant is revoked. Three statement-level triggers on `daily_runs` keep it current: insert, update and delete, each with a transition table and `enable always` so a bulk load under `session_replication_role = replica` keeps it too. `daily_bests_sync` is internal. `daily_window` reads `daily_bests` and looks up each best's run by primary key. Only a player whose best's run is hidden or verified has their best counted row found again in `daily_runs`. `daily_days` reads `daily_bests` for `raw`, and its `bad` set is now the players whose best's run is hidden. With 20000 players at 10 attempts a day: `daily_page` 226/173 ms, `daily_me` about 169 ms, `daily_top`/`daily_rank` about 168 ms, `daily_days` over 31 days 1092 ms (bar 1.5 s). The parity tests (fake vs SQL, `daily_days` vs `daily_window`) pass.
- **M4.** Deploy step 3 now starts with `select count(*) from public.runs` and says to apply off-peak if the count is large, since `runs_hidden` is built without `concurrently`. Step 4 also checks `daily_bests` and the private streak.
- **M1.** A daily submit answered `daily_closed` sets status `{ state: 'unverified', closed: true }`, and the result line reads `daily closed` instead of `unranked`. The other-tab status channel keeps the flag.
- **M6.** `/daily` and the home card read today again at the UTC day's end and when the tab becomes visible after midnight (`useDayRollover`, `msToDayEnd`). If the server still answers the same day, it retries a minute later, up to 5 times. A failed re-read keeps the day already shown.
- **M5.** Drill boards re-read only on a verified run of their drill and length that is neither a daily nor a funbox run (`boardRunMatches`).
- **M7.** Removed `dailyLabel` (its tests now cover `dailyNote`) and `BoardRefresh.again`.
- Left as listed in the review: M2 (confirmed clear), M3 (an old tab strips labels on pull: a reload prompt or a cache bust at deploy), M8 (the one-day board's date column, the lone share icon on the unranked result, which best the home card's `your best` shows), and `shareLine` used only by `e2e/sync.spec.ts`.
