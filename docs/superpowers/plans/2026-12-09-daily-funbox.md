# Daily Challenge and Funbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each UTC day the server's rules pick one drill, one length and one twist. Everyone plays the same targets, the best counted run of each player ranks on that day's board, and the page keeps a streak and a share line. The same twists, plus a visual flashlight, can be played any time from a funbox picker as local practice.

**Architecture:**
- **Twists are simulation input.** Four twists already exist as `Modifiers` (shrink, move, lifetime, sudden death). Two are new and live in a separate optional `RunConfig.variant` (`sizeMul` and `mirror`), resolved by `resolveVariant` and applied in `Run`'s constructor (radius) and `Run.move` (horizontal sign). A config without `variant` has no new key, so plain logs, presets and their hashes stay byte-identical. The flashlight is a DOM mask over the canvas (`src/render` is not changed). It is mounted only for a flashlight run.
- **The daily is a pure function of the date, apart from its seed.** `dailyFor(date, epoch)` (`src/daily/def.ts`) gives `{ number, date, drill, durationMs, twist }`, keyed on the absolute UTC day index, so the value of `DAILY_EPOCH` changes the numbering and never the picks. The seed is `dailySeed(key, date)`, an HMAC under the server secret `AIMVER_DAILY_SECRET`. The fake uses its own test secret. Today's seed leaves the server only on a daily ticket (v2, which signs the day number) and from `GET /api/daily`. Neither ever gives a future day.
- **Daily verdicts live beside runs, not in them.** A daily submission goes through the same guard, replay and outcome machinery as any ranked run (`handleSubmitAs` dispatches to `judgeDaily`). Its summary is written to `runs` as an unverified row, so history syncs it and no drill board, best, season, badge or log rule can see it. Its verdict goes to the new `daily_runs` table (migration `20261204000021_daily.sql`), which holds the day number, score and held flag. The daily board, rank and streak read only `daily_runs` joined to `runs.hidden` and `profiles.banned`, so moderation applies as it does everywhere else.
- **Reads stay as light as the boards.** A daily view makes two calls, as a board view does (`daily_page` and `daily_me`, against `board_page` and `board_rank`). The home card makes one call (`daily_me`) on top of today's definition. The streak comes back as `{best, last_day, last_run}`, and the browser works out "current" against today's number, so the SQL needs no epoch.

**Tech Stack:** Next.js 16 (read the relevant guide in `node_modules/next/dist/docs/` before writing Next code: route handlers and caching for Task 6; static segments beside `[drill]`, `useSearchParams` and Suspense for Tasks 10–12; AGENTS.md), React 19, TypeScript, three.js (untouched), Supabase/Postgres (PGlite for `supabase/tests`), WebCrypto HMAC, vitest (node), Playwright (Chromium).

**Spec:** docs/superpowers/specs/2026-12-09-daily-funbox-design.md. Its "Answers to the builder check" override the goals where they differ: the seed is secret (an HMAC), not from the date alone; held runs count toward the streak; signed-out players play the daily unranked; the migration is `20261204000021`.

## Global Constraints

**Git**
- Commit locally only. Never push, never deploy, never run `npm run live`, never apply a migration to the live project (`supabase db push` or the dashboard). Those are the owner's steps in Task 13's checklist.
- Work on the checked-out branch `daily-funbox`. Do not start while `git status` shows changes that are not yours. Never `git stash`.
- Stage by path, never `git add -A` or `git add .`.
- No Co-Authored-By, Generated-with or any other attribution line.
- Never commit `AGENTS.md`. `next dev` re-adds a block to it; leave that change unstaged.

**Secrets**
- Never read `.env.local`.
- The daily secret is the server env var `AIMVER_DAILY_SECRET` (at least `DAILY_SECRET_MIN = 32` characters). Its name appears only under `src/server/`, and it is read only in `src/server/env.ts`. Adding it to Vercel's production environment is the owner's step (Task 13).
- Daily seeds are server-only. No API, function or table answers a seed for a day after today (UTC, by the server's clock), and the play page never takes a client `seed` for a daily.

**Test runs (8 GB machine)**
- Browser tests run headless, with at most 2 workers, on port 3100. Never touch port 3000.
- Run one heavy process at a time. `npm run build`, vitest (including `supabase/tests`), Playwright and `npm run look` never run together, and two Playwright runs never run at once.
- Before each commit all of these are clean: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, and the task's Playwright specs. A test that fails on a 5 s wait for a page's first load is rerun once, alone. Report both runs.
- Test first. Each task's tests are written and seen failing before the code they test. A test marked (guard) holds today and must still hold afterwards.

**What must not change**
- Existing modes are replay- and pixel-identical. With twists off nothing changes, and a run does no new per-frame work. Five checks hold this:
  - `src/sim/unmodified.test.ts` and `e2e/determinism.spec.ts` pass unchanged;
  - `git diff <BASE> -- src/render` is empty;
  - the look check (`npm run look -- compare .superpowers/look/cp-before <after>`) exits 0;
  - a plain run's config encodes with no `variant` key;
  - `src/sim` changes only for `variant` (types, params, run, log, index).
- Existing migrations are never edited. The only new migration is `supabase/migrations/20261204000021_daily.sql`. Main ends at 000019; the unmerged badges branch adds 000020.
- No existing SQL function is replaced. Drill boards, bests, seasons, profile reads and `server_write_run` are untouched. A daily run reaches `runs` only as `verified = false`.
- An app deployed before the migration keeps working on the migrated database. The new app on an unmigrated database loses only the daily views: they answer `failed`, and the rest of the site works.

**Security**
- RLS is on for `daily_runs`, and `anon` and `authenticated` get nothing on it (no select, no writes). Clients read only through the definer functions `daily_page` and `daily_me`. Writes go only through service-role functions.
- Every new function pins `search_path = ''` and revokes execute from `public, anon, authenticated` by name (internal ones from `service_role` too), as earlier migrations do.
- A daily is unforgeable from the client. The server mints its seed and day, the ticket signs the day, and the replayed config must equal the day's definition exactly. Funbox runs never take a ticket.

**Copy**
- Lowercase, except proper nouns (`aimVer`, providers, games). This is the rule `labelCaseOk` (`src/app/copy.ts`) checks and `noSentences` (`e2e/helpers.ts`) applies. Labels, `data-tip`s and `aria-label`s have no ending full stop, no `!`, `?` or `;`. No `title` attributes and no emoji.
- Twist names, exactly: `shrinking targets`, `moving targets`, `short-lived targets`, `one miss ends the run`, `tiny targets`, `mirrored aim`, `flashlight`.
- Daily label: `daily #12 · gridshot · 30 s · shrinking targets`. Share line: `aimVer daily #12 · 8,450 · #3 of 41`, or without a rank `aimVer daily #12 · 8,450`. The share line is never page text (the existing ShareMenu rule).
- Buttons are the shared `Button`/`ButtonLink`/`IconButton`. Theme tokens only in UI rules. Text contrast is at least 4.5 and icons at least 3 in all 8 themes.

**Code and conventions**
- No synchronous `setState` inside an effect (the `react-hooks` rules).
- The flashlight darkens the arena, which does not follow the page theme. Its colour is fixed, like the arena inks, and the stage is `data-sky="dark"` while it shows.
- Owner screenshots go under `.superpowers/look/daily-sheet/<theme>/` (git-ignored), in `ice` (aimVer dark) and `frost` (aimVer light). Read every image you write and say in the report what you checked.

## Review Focus

1. **Midnight.** Each of these has a test:
   - A daily ticket minted at 23:59:50 UTC whose run ends at 00:00:20 counts for the day it was minted, on that day's board, even though `runAt` dates it on the new day.
   - A start at 00:00:05 never takes the previous day's pooled ticket.
   - A page left open across midnight does not start yesterday's daily on today's ticket. It reloads the definition and shows `a new daily is up`.
   - Tasks 6, 9 and 11.
2. **A forged or mislabeled daily.** Each case has a test:
   - A regular ticket with `summary.daily` set gives `ticket` (403).
   - A daily ticket whose log has a changed seed, twist, variant or params gives `ticket_mismatch` or `ineligible:daily`.
   - A daily ticket with its `daily` field stripped or changed fails the signature check.
   - A regular-board run with any variant or a twist label gives `ineligible:modifiers`.
   - A funbox run never takes a ticket.
   - Tasks 4, 6 and 10.
3. **Twists off is identity.** These must all equal today's runs and bytes:
   - a config with no `variant`, with `variant: {}`, or with `variant: { sizeMul: null, mirror: false }`;
   - every pinned unmodified snapshot;
   - the determinism fixtures;
   - a plain run's encoded log.
   - Task 1 (guards), Task 13 (look check).
4. **The secret missing or short.** With `AIMVER_DAILY_SECRET` unset or shorter than 32 characters:
   - `GET /api/daily` and daily tickets answer 503 `unconfigured`;
   - the home card shows nothing in the daily slot, and the daily page shows `failed` with retry;
   - drill play, tickets and boards work exactly as before.
   - Tasks 6 and 12.
5. **Held, hidden and banned on a daily.** The same cases run on the TS rule (fake) and the SQL:
   - a held run counts for the streak, not the board;
   - a hidden run counts for neither;
   - a banned player is on neither and their streak reads zero;
   - two runs on one day count once, and a gap day ends a streak.
   - Tasks 2, 5 and 7.

---

### Task 1: The two new twists in the simulation

**Files:**
- Modify: `src/sim/types.ts`, `src/sim/params.ts`, `src/sim/run.ts`, `src/sim/log.ts`, `src/sim/index.ts`, `src/game/session.ts`, `src/account/verify.ts`
- Create: `src/sim/variant.test.ts`
- Test: `src/sim/params.test.ts`, `src/game/session.test.ts`, `src/account/verify.test.ts`, `src/account/wire.test.ts`

**Interfaces:**
- Produces (`src/sim`):
  - `interface Variant { sizeMul: number | null; mirror: boolean }`.
  - `export const NO_VARIANT: Variant`, frozen, `{ sizeMul: null, mirror: false }`.
  - `RunConfig.variant?: Partial<Variant>`. It is optional and absent on every existing config.
  - `export const VARIANT_BOUNDS = { sizeMul: { min: 0.3, max: 0.9 } }`.
  - `resolveVariant(partial?: Partial<Variant>): Variant`. `sizeMul` is kept only when it is a finite number within its bounds, else null. `mirror` is true only for the literal `true`. Any other input gives `{ ...NO_VARIANT }`.
  - `sizedParams<D extends DrillId>(drill: D, p: DrillParamsOf[D], mul: number): DrillParamsOf[D]`. It returns a copy with every radius field multiplied by `mul` and floored at `MIN_TARGET_RADIUS`: `radius` for gridshot, flicks, precision and tracking, and `radius1..3` for clusters.
  - `Run` resolves the variant once in its constructor. With `sizeMul` set it hands the factory `sizedParams(...)`. It keeps `private readonly xSign: 1 | -1`, and `move` turns by `dx * this.xSign`, which is exactly `dx` when not mirrored.
  - `LogWriter` copies `cfg.variant` like `params` and `modifiers`.
- Produces (`src/game/session.ts`): while waiting, the drawn aim uses `waitDrawX`. It is updated in `sink.move` as `waitX * xSign`, with `xSign` taken from `resolveVariant(cfg.variant)` at session start, so the frame does no new work. `startClock` still logs and applies the raw `waitX`.
- Produces (`src/account/verify.ts`): `CFG_KEY_SET` gains `variant`. `ineligible` answers `'modifiers'` also when `resolveVariant(cfg.variant)` is not off. Task 3 adds the summary's `twist`/`daily` to this same check.

- [ ] **Step 1: Record BASE.** Run `git rev-parse HEAD` and write it in the task report as BASE.
- [ ] **Step 2: Write the failing tests.**
  - `params.test.ts`, "resolveVariant":
    - `undefined`, `{}`, `{ sizeMul: null, mirror: false }` and `null` all give `NO_VARIANT`;
    - `sizeMul` 0.29, 0.91, `NaN` or `'0.6'` gives null;
    - 0.6 is kept;
    - `mirror: 1` gives false and `mirror: true` gives true.
  - `params.test.ts`, "sizedParams":
    - gridshot radius 0.5 × 0.6 = 0.3;
    - clusters `radius3` 0.09 × 0.6 = 0.054;
    - precision 0.14 × 0.3 is floored to 0.05;
    - the input object is unchanged.
  - `variant.test.ts`:
    - "no variant is the same run" (guard): for every drill, seeds 1–3, and `drive`'s script from `unmodified.test.ts` (copied, not imported), the targets after every step and the result are `toStrictEqual` across a config without `variant`, with `variant: {}`, and with `variant: { sizeMul: null, mirror: false }`.
    - "tiny shrinks every target": gridshot with `sizeMul` 0.6 has every target `r` equal to 0.3. Tracking's target is 0.3. Clusters' first wave is 0.18.
    - "mirrored turns yaw the other way": after `move(1, 10, 4)` the aim is `{ yaw: +10k, pitch: -4k }`, and unmirrored it is `{ yaw: -10k, pitch: -4k }`.
    - "a variant run replays to its live result": for gridshot and tracking, with tiny and with mirrored, a scripted live `Run` and `LogWriter` give a result and final aim equal to `replay(log)`.
    - "LogWriter copies variant": changing the caller's `variant` object after construction leaves `finish().cfg.variant` as it was.
  - `session.test.ts`, "mirrored: the waiting view turns the other way and the run starts from the drawn aim". With `start: 'first shot'` and `variant: { mirror: true }`, a move of (50, 0) while waiting draws yaw `+50k`. After the start click, `run.aim.yaw` equals the drawn yaw.
  - `verify.test.ts`:
    - "a variant on a board run is ineligible:modifiers": `variant: { sizeMul: 0.6 }` and `variant: { mirror: true }` both give it;
    - "a cfg with a variant key passes the shape's cfg check";
    - (guard) "`variant: {}` alone is not ineligible".
  - `wire.test.ts` (guard), "a plain config encodes with no variant key": `encodeLog` of a plain gridshot log decodes to a cfg whose keys are exactly today's.
- [ ] **Step 3: See them fail; implement.**
- [ ] **Step 4: Run tsc, lint, `npx vitest run src/sim src/game src/account`.** `src/sim/unmodified.test.ts` must pass untouched.
- [ ] **Step 5: Commit** (`feat: tiny targets and mirrored aim in the simulation`).

---

### Task 2: Twists, the daily definition, the seed and the streak rule

**Files:**
- Create: `src/daily/twists.ts`, `src/daily/def.ts`, `src/daily/label.ts`, `src/daily/seed.ts`, `src/daily/streak.ts`, and a `.test.ts` beside each

**Interfaces:**
- Consumes: `Modifiers`, `Variant`, `DRILL_IDS`, `CLUSTERS_CAP_MS`, `mulberry32`, `resolveParams`, `DEFAULT_SHRINK_LIFETIME_MS` (`src/sim`); `BOARD_LENGTHS`, `isBoard` (`src/account/boards.ts`); `drillName`, `labelCaseOk` (`src/app/copy.ts`); `runLabel` (`src/app/play/result/stats.ts`). Only `label.ts` (and tests) import from `src/app`; `twists.ts`, `def.ts`, `seed.ts` and `streak.ts` import only `src/sim`, `src/account/boards.ts` and each other, so the server cores stay free of app code.
- Produces (`twists.ts`):
  - `type TwistId = 'shrinking' | 'moving' | 'short' | 'sudden' | 'tiny' | 'mirrored' | 'flashlight'`.
  - `TWIST_IDS`, in that order.
  - `DAILY_TWISTS`: the first six. Flashlight is never on the daily.
  - `isTwistId(v: unknown): v is TwistId`.
  - `TWIST_NAME: Record<TwistId, string>`, with the names in Global Constraints.
  - `twistRules(t: TwistId): { modifiers?: Partial<Modifiers>; variant?: Partial<Variant> }`:

    | twist | rules | notes |
    |---|---|---|
    | shrinking | `{ modifiers: { shrinkTo: 0.4 } }` | lifetime defaults to 1500 |
    | moving | `{ modifiers: { moveDegPerSec: 12 } }` | |
    | short | `{ modifiers: { lifetimeMs: 1200 } }` | |
    | sudden | `{ modifiers: { suddenDeath: true } }` | |
    | tiny | `{ variant: { sizeMul: 0.6 } }` | |
    | mirrored | `{ variant: { mirror: true } }` | |
    | flashlight | `{}` | visual only |

  - `twistsFor(drill: DrillId): readonly TwistId[]`. Gridshot, flicks and precision get all seven. Tracking and clusters get `tiny`, `mirrored` and `flashlight`.
- Produces (`def.ts`):
  - `export const DAILY_EPOCH = '2026-12-01'`. This is provisional; Task 13's checklist sets it to the go-live day.
  - `utcDate(ms: number): string` gives `yyyy-mm-dd`.
  - `dayIndex(date: string): number` gives whole days since 1970-01-01, or NaN for a malformed date.
  - `addDays(date: string, n: number): string`.
  - `dailyNumber(date: string, epoch = DAILY_EPOCH): number`, which is `dayIndex(date) - dayIndex(epoch) + 1`.
  - `dailyDate(n: number, epoch = DAILY_EPOCH): string`.
  - `interface DailyDef { number: number; date: string; drill: DrillId; durationMs: number; twist: TwistId }` and `interface DailyToday extends DailyDef { seed: number }`.
  - `dailyFor(date: string, epoch = DAILY_EPOCH): DailyDef | null`. It is null for a malformed date or a number below 1. Everything but `number` comes from `k = dayIndex(date)` alone.
  - `dailyConfig(d: DailyToday, degPerCount: number): RunConfig`. It gives `{ drill, seed, durationMs, degPerCount, params: resolveParams(drill) }`, plus `modifiers` and `variant` only when `twistRules` has them.
  - (`label.ts`) `dailyLabel(d: DailyDef): string`, e.g. `daily #12 · gridshot · 30 s · shrinking targets`; clusters reads `150 kills`.
  - `epochOf(today: DailyDef): string`, which is `addDays(today.date, 1 - today.number)`. The browser reads past days through the epoch the backend's answer implies.
  - The pick algorithm, which the tests do not determine on their own:

```ts
// Drills: 5-day blocks, each a seeded shuffle; a block never starts with the drill the last one ended on.
const shuffle = (b: number): DrillId[] => { const r = mulberry32(Math.imul(b, 0x85ebca6b) ^ 0x2545f491); /* Fisher–Yates over DRILL_IDS with r */ };
function blockOrder(b: number): DrillId[] {
  const p = shuffle(b);
  if (p[0] === shuffle(b - 1)[4]) [p[0], p[1]] = [p[1], p[0]]; // the fix swaps 0 and 1 only, so a block's last drill is its raw shuffle's
  return p;
}
// drill = blockOrder(Math.floor(k / 5))[k % 5]
// Twists: even k picks from ['shrinking', 'short', 'tiny'], odd k from ['moving', 'sudden', 'mirrored'], each group
// intersected with twistsFor(drill) (never empty: each group holds one twist every drill takes).
// Consecutive days have opposite parity, so a twist never repeats.
// const r = mulberry32(Math.imul(k, 0x9e3779b1) ^ 0x68e31da4); draws in this order: length, then twist.
// length = clusters ? CLUSTERS_CAP_MS : BOARD_LENGTHS[Math.floor(r() * 3)]; twist = group[Math.floor(r() * group.length)]
```

- Produces (`seed.ts`):
  - `export const DAILY_SECRET_MIN = 32`.
  - `dailyKey(secret: string): Promise<CryptoKey>`: an HMAC-SHA-256 key over the UTF-8 of `aimver-daily-v1:<secret>`.
  - `dailySeed(key: CryptoKey, date: string): Promise<number>`: the first 4 bytes, big-endian, of the HMAC of `daily.v1.<date>`, as a uint32.
- Produces (`streak.ts`):
  - `interface DailyStreak { best: number; lastDay: number | null; lastRun: number }`.
  - `streakOf(days: readonly number[]): DailyStreak`. Duplicates count once. `lastRun` is the length of the consecutive run ending at `lastDay`.
  - `currentStreak(s: DailyStreak, today: number): number`. It is `s.lastRun` when `s.lastDay` is `today` or `today - 1`, else 0.
  - `export const STREAK_CASES: readonly { name: string; runs: { day: number; held: boolean; hidden: boolean }[]; banned?: boolean; want: DailyStreak }[]`. Task 5's SQL test and Task 7's fake test share these cases. The rule: held runs count, hidden runs do not, and a banned player's streak is `{ best: 0, lastDay: null, lastRun: 0 }`.

- [ ] **Step 1: Write the failing tests.**
  - `twists.test.ts`:
    - every name passes `labelCaseOk` and has no `.!?;`;
    - every `twistRules` modifier resolves through `resolveModifiers` to a non-off value on gridshot, and every variant through `resolveVariant`;
    - `twistsFor('tracking')` is exactly `['tiny', 'mirrored', 'flashlight']`;
    - `isTwistId('Tiny')` and `isTwistId('toString')` are false.
  - `def.test.ts`:
    - "pinned dates": `dailyFor(d, '2026-12-01')` for `2026-12-09`, `2026-12-10`, `2026-12-31`, `2027-01-01`, `2027-02-28` and `2028-02-29`. These are literal objects recorded from the first green run, and never regenerated after merge (a change re-picks live dailies).
    - "the epoch changes the number only": the same date under epochs `2026-12-01` and `2026-12-20` gives equal drill, length and twist, and numbers 9 apart.
    - "1000 consecutive days": no two neighbours share a drill or a twist; every twist is in `DAILY_TWISTS` and in `twistsFor(drill)`; every `{ drill, durationMs }` passes `isBoard`; each drill appears 190–210 times.
    - "number below 1 is no daily": the day before the epoch gives null, and so does `'2026-13-01'`.
    - "dailyDate inverts dailyNumber" for numbers 1, 2, 31, 365 and 366.
    - "epochOf": gives the epoch back for the defs above.
    - (`label.test.ts`) "dailyLabel": `daily #12 · gridshot · 30 s · shrinking targets` for a constructed def, and clusters shows `150 kills`; every label passes `labelCaseOk`.
    - "dailyConfig": shrinking gridshot has `modifiers: { shrinkTo: 0.4 }` and no `variant` key; tiny tracking has `variant: { sizeMul: 0.6 }` and no `modifiers` key.
  - `seed.test.ts`:
    - "equals node's HMAC": with `secret = 'x'.repeat(32)`, `dailySeed(await dailyKey(secret), '2026-12-09')` equals `createHmac('sha256', 'aimver-daily-v1:' + secret).update('daily.v1.2026-12-09').digest().readUInt32BE(0)` (`node:crypto`);
    - the seed differs for the next day and for another secret.
  - `streak.test.ts`:
    - "streakOf": `[]` gives `{0, null, 0}`; `[5, 5, 6]` gives `{2, 6, 2}`; `[1, 2, 3, 7, 8]` gives `{3, 8, 2}`;
    - "currentStreak": the same streak is 2 with today 8 or 9, and 0 with today 10;
    - "STREAK_CASES on the TS rule": the filter (not hidden, not banned) and then `streakOf` equals `want` for each case. The cases must include held-only days, a hidden run on the bridging day, a banned player, and two runs on one day.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, `npx vitest run src/daily`.**
- [ ] **Step 4: Commit** (`feat: the daily definition, twists, seed and streak rule`).

---

### Task 3: Twist and daily labels on run summaries; local bests and history

**Files:**
- Modify: `src/store/history.ts`, `src/store/index.ts`, `src/account/summary.ts`, `src/account/verify.ts`, `src/game/setup.ts`, `src/app/home/week.ts`, `src/app/history/logic.ts`, `src/app/history/Recent.tsx`
- Test: `src/store/history.test.ts`, `src/account/summary.test.ts`, `src/account/verify.test.ts`, `src/game/setup.test.ts`, `src/app/home/week.test.ts`, `src/app/history/logic.test.ts`

**Interfaces:**
- Consumes: `TwistId`, `isTwistId`, `TWIST_NAME` (Task 2).
- Produces:
  - `RunSummary.twist?: TwistId` (funbox and daily runs).
  - `RunSummary.daily?: number` (a daily run's day number).
  - `parseRunSummary` keeps `twist` only when `isTwistId`, and `daily` only when it is a safe integer of at least 1. Absent or null is left out; anything else refuses the summary, as for `playlistId`.
  - `isPlainRun(r: RunSummary): boolean`: `playlistId`, `twist` and `daily` are all undefined. It replaces the `playlistId === undefined` tests in:
    - `bestOf` and `bestsOf` (`src/store/history.ts`);
    - `counts` (`src/app/home/week.ts`);
    - `singles` (`buildModel` in `src/app/history/logic.ts`);
    - `counts` (`RunOpen` in `src/app/history/Recent.tsx`).
  - `bestKey(drill, durationMs, twist?: TwistId)`: `drill:ms` as before, `drill:ms:twist` with a twist. `bestsOf` also keys funbox runs (twist set, no daily, no playlist) under their twisted key, so a plain lookup is unchanged.
  - `dailyBestOf(runs: readonly RunSummary[], day: number): number | null`: the best current-rules run with `daily === day`.
  - `summaryOf(..., params?, label?: { twist?: TwistId; daily?: number })` spreads the label in.
  - `runTag(r: RunSummary): string | null` (history/logic.ts): `daily #12 · tiny targets`, or `tiny targets`, or null. The history row model gains `tag`, which `Recent.tsx` shows after the length in `.hs-tag`.
  - `ineligible` (Task 1's check) also answers `'modifiers'` when `summary.twist` or `summary.daily` is set.
- [ ] **Step 1: Write the failing tests.**
  - `summary.test.ts`, "twist and daily": known values are kept; `twist: 'nope'`, `daily: 0`, `daily: 1.5` and `daily: '3'` refuse the summary; null is left out.
  - `history.test.ts`:
    - "bests skip funbox and daily runs": a higher tiny run or daily run of gridshot 30 s does not change `bestOf` or the plain key of `bestsOf`;
    - `bestsOf` has `gridshot:30000:tiny`;
    - "dailyBestOf takes that day's runs only".
  - `week.test.ts`: a funbox run is no new best. `logic.test.ts`: daily and funbox runs are not in `byKey` series.
  - `logic.test.ts`, "runTag": `daily #12 · tiny targets` and `tiny targets`; every tag passes `labelCaseOk`.
  - `verify.test.ts`: a board summary with `twist: 'tiny'` or `daily: 3` is `ineligible:modifiers`.
  - `setup.test.ts`: `summaryOf(..., { twist: 'tiny' })` carries it; with no label the summary keys are exactly today's (guard).
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, `npx vitest run src/store src/account src/game src/app`.**
- [ ] **Step 4: Commit** (`feat: funbox and daily labels on runs, kept out of bests`).

---

### Task 4: Daily tickets and the daily verify

**Files:**
- Modify: `src/account/backend.ts` (`Ticket`), `src/account/ticket.ts`, `src/account/verify.ts`
- Test: `src/account/ticket.test.ts`, `src/account/verify.test.ts`

**Interfaces:**
- Consumes: `DailyToday`, `twistRules` (Task 2); `resolveVariant` (Task 1).
- Produces:
  - `Ticket.daily?: number` (a daily's day number).
  - `ticketMessage` is unchanged for a ticket without `daily` (`v1.…`). With `daily` it is `v2.${id}.${uid}.${drill}.${durationMs}.${seed}.${iat}.${daily}`.
  - `parseTicket` keeps `daily` only when it is a safe integer of at least 1. An absent `daily` reads as before; anything else gives null.
  - `signTicket` copies `daily` when it is present.
  - `Ineligible` gains `'daily'`.
  - `verifyDailyRun(summary: RunSummary, log: RunLog, d: DailyToday): ReturnType<typeof verifyRun>` goes through the same steps as `verifyRun`, with a different eligibility check. It answers `ineligible:daily` when:
    - `cfg.drill`, `cfg.durationMs` or `cfg.seed` is not `d`'s;
    - params are not the drill's exact defaults;
    - `resolveModifiers(cfg)` is not exactly `resolveModifiers(drill, twistRules(d.twist).modifiers)`;
    - `resolveVariant(cfg.variant)` is not exactly `resolveVariant(twistRules(d.twist).variant)`;
    - `summary.daily !== d.number` or `summary.twist !== d.twist`.

    The rules, playlist and sens checks are shared with `ineligible` through one private helper. Then come the shape, the replay and the number comparison as in `verifyRun`. The verified summary keeps `daily` and `twist`.
- [ ] **Step 1: Write the failing tests.**
  - `ticket.test.ts`:
    - (guard) "a v1 ticket signs as before": an existing fixture ticket verifies unchanged, and its message has no `v2`;
    - "a daily ticket round-trips": sign, then verify, gives an equal ticket with `daily`;
    - "the day is signed": changing `daily`, or deleting it, makes `verifyTicket` null;
    - "parseTicket refuses a bad daily": 0, 1.5, `'3'`, -1 and `-0`.
  - `verify.test.ts`:
    - "a daily run verifies" for one twist of each kind (shrinking gridshot, tiny tracking, mirrored clusters), each scripted through `e2e/scripts.ts`-style aim with `dailyConfig`;
    - "a daily refuses" each mismatch above with `ineligible:daily`;
    - "the verified summary keeps daily and twist".
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, `npx vitest run src/account`.**
- [ ] **Step 4: Commit** (`feat: daily tickets sign the day; a daily run verifies against its day`).

---

### Task 5: The migration: daily_runs, its board, rank and streak

**Files:**
- Create: `supabase/migrations/20261204000021_daily.sql`, `supabase/tests/daily.test.ts`
- Modify: `supabase/tests/schema.test.ts` (RLS table list, cascade), `supabase/tests/functions.test.ts` (`INTERNAL_FUNCTIONS`, `SERVICE_FUNCTIONS`, `SERVICE_CALLS`, the client allow-list, and the board perf test)

**Interfaces:**
- Consumes: `public.runs`, `public.profiles`, `public.shown`, `public.avatar_shown` (earlier migrations); `STREAK_CASES`, `streakOf` (Task 2).
- Produces (SQL). The header comment states the rules and names the TS mirrors (`src/daily/streak.ts`, `src/account/fake/daily.ts`), as `20261204000014_seasons.sql` does.
  - The table:

```sql
create table public.daily_runs (
  user_id uuid not null,
  run_id uuid not null,
  day integer not null check (day between 1 and 100000),
  at timestamptz not null,
  score double precision not null check (score > '-infinity' and score < 'infinity'),
  accuracy double precision not null check (accuracy > '-infinity' and accuracy < 'infinity'),
  cm360 double precision not null check (cm360 > '-infinity' and cm360 < 'infinity'),
  held boolean not null default false,
  primary key (user_id, run_id),
  foreign key (user_id, run_id) references public.runs (user_id, id) on delete cascade
);
create index daily_runs_board on public.daily_runs (day, score desc) where not held;
create index daily_runs_user on public.daily_runs (user_id, day);
```

  - Access: RLS on; `revoke all on public.daily_runs from anon, authenticated`; no policies.
  - Internal functions:
    - `public.daily_window(p_day integer)` returns the 12 columns of `board_window`, in order, with `has_log` always false. It is one row per shown player: their best run of the day that is not held and whose `runs` row is not hidden, by (score desc, at asc, run_id asc), ranked by `row_number()` in that order, with the total.
    - `public.daily_streak(p_user uuid) returns table (best integer, last_day integer, last_run integer)`. It uses gaps and islands over the distinct `day` of the player's `daily_runs` whose run is not hidden, held included. A player who is not `shown` gets `(0, null, 0)`.
  - Public (execute to `anon, authenticated, service_role`):
    - `public.daily_page(p_day integer, p_limit integer, p_offset integer)`, which is `board_page`'s limit and offset rule over `daily_window`.
    - `public.daily_me(p_day integer, p_user uuid) returns jsonb`: `{ "row": <the player's daily_window row as jsonb with the board columns' names> | null, "streak": { "best", "last_day", "last_run" } }`.
  - Service role only:
    - `public.daily_write(p_user uuid, p_row jsonb) returns boolean`. It inserts from `jsonb_populate_record(null::public.daily_runs, p_row)` with `user_id = p_user`, on conflict do nothing. It answers true when the row is new.
    - `public.daily_top(p_day integer) returns table (top double precision, total bigint)`, from `daily_window`.
    - `public.daily_best(p_user uuid, p_day integer) returns double precision`, over the player's rows that are not held and not hidden.
    - `public.daily_held(p_user uuid, p_run uuid) returns boolean`: the row's held flag, or null when there is none.
    - `public.daily_rank(p_day integer, p_user uuid) returns table (rank bigint, total bigint)`.
- [ ] **Step 1: Write the failing tests** in `supabase/tests/daily.test.ts`, on `openDb()`:
  - "STREAK_CASES on the SQL rule": for each case, a fresh profile with runs, rows inserted as the superuser, and a ban when `banned`. `daily_streak` equals `want` (snake case mapped).
  - "the board rule": best run per player; held runs and hidden runs are off; a banned player is off; ties go by earlier `at`, then `run_id`; the day filter holds; `has_log` is false; the columns' names and order equal `board_page`'s.
  - "daily_me": a row and total for a player on the board, and null with a streak for a player whose only run is held.
  - "a client reads through the functions only":
    - as `authenticated`, selecting, inserting, updating or deleting `daily_runs` is denied, and so is executing `daily_write`, `daily_top`, `daily_best`, `daily_held` and `daily_rank`;
    - `anon` and `authenticated` can execute `daily_page` and `daily_me`.
  - "daily_write is once per run": a second write of the same run answers false and changes nothing.
  - "deleting the run removes its daily row" (cascade).
  - (guard) "drill boards ignore daily runs": a run written `verified = false` with a `daily_runs` row is absent from `board_page`, `best_score`, `profile_bests` and `season_podiums_at`.
  - `schema.test.ts`: `daily_runs` joins "every public table has row-level security"; "deleting the auth user removes everything" covers `daily_runs`.
  - `functions.test.ts`:
    - the five service functions go in `SERVICE_FUNCTIONS` and `SERVICE_CALLS`, and the two internals in `INTERNAL_FUNCTIONS`;
    - the client allow-list gains exactly `daily_page(integer,integer,integer)` and `daily_me(integer,uuid)`;
    - "a daily board read stays cheap with 20000 players": every player has a row on one day, and `daily_page` keeps the existing board read's time bound.
- [ ] **Step 2: See them fail; write the migration.**
- [ ] **Step 3: Run `npx vitest run supabase/tests` (alone), then tsc and lint.**
- [ ] **Step 4: Commit** (`feat: daily runs in the database: board, rank and streak`).

---

### Task 6: Server cores: daily tickets, daily judging, today's daily, and the secret

Read `node_modules/next/dist/docs/` on route handlers and caching first.

**Files:**
- Create: `src/server/daily.ts`, `src/server/daily.test.ts`, `src/app/api/daily/route.ts`, `src/app/api/daily/route.test.ts`, `src/account/fake/daily.ts`
- Modify: `src/server/store.ts` (`ServerStore`, `ServerDeps`), `src/server/tickets.ts`, `src/server/runs.ts`, `src/server/env.ts`, `src/server/secret.test.ts`, `src/account/fake/state.ts`, `src/account/fake/server.ts`, and every test helper tsc then flags for the new `ServerDeps.daily` (for example `src/account/testing.ts`)
- Test: `src/server/tickets.test.ts`, `src/server/runs.test.ts`, `src/server/env.test.ts`, `src/app/api/tickets/route.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces (`store.ts`):
  - `interface DailyDeps { key: CryptoKey; epoch: string }` and `ServerDeps.daily: DailyDeps | null` (null while the secret is not set).
  - `interface DailyRow { runId: string; day: number; at: string; score: number; accuracy: number; cm360: number; held: boolean }`.
  - `ServerStore` gains:
    - `writeDaily(userId: string, row: DailyRow): Promise<boolean>` (daily_write)
    - `dailyTop(day: number): Promise<{ top: number | null; total: number }>`
    - `dailyBestOf(userId: string, day: number): Promise<number | null>`
    - `dailyHeld(userId: string, runId: string): Promise<boolean | null>`
    - `dailyRankOf(userId: string, day: number): Promise<{ rank: number; total: number } | null>`
- Produces (`fake`):
  - `FakeState.daily?: FakeDaily[]` (`interface FakeDaily extends DailyRow { userId: string }`).
  - `FakeState.dailyEpoch?: string`, a test knob for the fake's epoch (default `DAILY_EPOCH`).
  - `src/account/fake/daily.ts`: `dailyRanked(s: FakeState, day: number): RankedRun[]` (the SQL board rule over `rankRuns`) and `dailyStreakFor(s: FakeState, userId: string): DailyStreak`.
  - `FakeServerStore` implements the five methods over these.
  - `fakeDeps` sets `daily: { key: await dailyKey(FAKE_DAILY_SECRET), epoch: read().dailyEpoch ?? DAILY_EPOCH }`, with `FAKE_DAILY_SECRET = 'aimver-fake-daily-secret-tests-only'` (a test secret, not the server's).
- Produces (`src/server/daily.ts`):
  - `dailyToday(d: DailyDeps, now: number): Promise<DailyToday | null>`: today's def from `utcDate(now)` and the epoch, with `dailySeed`; null before day 1.
  - `handleDailyToday(deps: Pick<ServerDeps, 'daily' | 'now'>): Promise<Reply<DailyToday>>`: 503 `unconfigured` without `deps.daily`, 404 `no_daily` before day 1, else 200.
  - `judgeDaily(...)` has `judge`'s parameters and result. It is called from `handleSubmitAs` when `ticket.daily !== undefined`. In order:
    1. decode the log;
    2. compare seed, drill and length with the ticket (`ticket_mismatch`);
    3. take the definition of `ticket.daily` (`dailyFor(dailyDate(ticket.daily, epoch), epoch)` with `seed: ticket.seed`), and run `verifyDailyRun`;
    4. when ticket timing or a ban says no, answer from `dailyHeld` (the stored verdict) else unverified, as `judge` does;
    5. hold the run (held) for an `inhuman` log, or `over_top` against `dailyTop(day)`;
    6. read `dailyBestOf` before writing;
    7. write the summary with `writeRun(user, { summary: { ...v.summary, at }, verified: false, held: false, logPath: null })`, then `writeDaily`;
    8. read the rank with `dailyRankOf` unless held.

    `newBest` is above the day's best read before the write. `logStored` is always false. No log is uploaded.
  - In `handleSubmitAs`, the ticket check gains: `ticket.daily !== summary.daily` gives 403 `ticket`. This also catches a regular ticket with `summary.daily` set.
- Produces (`tickets.ts`): the body `{ daily: true, count }` (count 1..TICKET_POOL) mints daily tickets for today's def by `deps.now()`. That means 503 `unconfigured` without `deps.daily`, 404 `no_daily` before day 1, and `mintAllowed` on the daily's board. Each ticket is `signTicket(deps.key, { id, uid, drill, durationMs, seed: today.seed, iat, daily: today.number })`. The board body is unchanged.
- Produces (`env.ts`):
  - `dailyDeps(): Promise<DailyDeps | null>` reads `process.env.AIMVER_DAILY_SECRET`. It is null when unset or shorter than `DAILY_SECRET_MIN`, and the key is made once per secret, as the ticket key is.
  - `serverDeps()` sets `daily: await dailyDeps()`.
- Produces (route): `GET /api/daily`, with `runtime = 'nodejs'` and `dynamic = 'force-dynamic'`. It answers `handleDailyToday({ daily: await dailyDeps(), now: Date.now })`. On 200 the header is `cache-control: public, max-age=0, s-maxage=<min(300, whole seconds to the next 00:00 UTC), at least 1>`. Errors are `no-store`. No query is read.
- [ ] **Step 1: Write the failing tests.**
  - `daily.test.ts` (on `fakeDeps`, as `runs.test.ts` does):
    - "today's daily": equals `{ ...dailyFor(today), seed }`; 404 before day 1 (epoch in the future); 503 without `daily`.
    - "a verified daily": status `verified`, rank 1 of 1, `newBest` true. A `daily_runs` row exists, and the `runs` row has `verified: false`. `board()` for that drill and length is unchanged.
    - "held counts as held": an inhuman log gives `held`, the daily row is held, and there is no rank.
    - "the midnight run": mint at 23:59:50 UTC (fake skew) and submit at 00:00:20. The run counts for the minted day, and `at` is on the new day.
    - "forgeries":
      - the log seed changed gives `ticket_mismatch`;
      - the twist removed from the cfg gives `ineligible:daily`;
      - `summary.daily` off by one gives 403 `ticket`;
      - a regular ticket with `summary.daily` set gives 403 `ticket`;
      - a daily ticket for a board run gives 403 `ticket`.
    - "a retry after the ticket's time answers from the stored daily verdict".
  - `tickets.test.ts`:
    - "daily tickets carry today's seed and day": tickets verify, `daily` equals today's number, and the seed equals `dailySeed(today)`;
    - "no future seed": with the clock at 23:59:59 the tickets are for that day;
    - 503 without `daily`; 404 before day 1;
    - `{ daily: false }` and `{ daily: true, count: 4 }` give 400.
  - `route.test.ts` (api/daily): the cache header is `s-maxage=300` at noon and `s-maxage=10` at 23:59:50; a missing secret gives 503 `no-store`; the body has exactly the `DailyToday` keys.
  - `env.test.ts`: `dailyDeps()` is null for unset and for 31 characters, and set for 32.
  - `secret.test.ts`: the name `AIMVER_DAILY_SECRET` appears only under `src/server/`, and only `env.ts` reads it.
  - `runs.test.ts` (guard): every existing submit test passes unchanged, and a board submit never calls `writeDaily`.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, `npx vitest run src/server src/account src/app/api`.**
- [ ] **Step 4: Commit** (`feat: the server mints, judges and serves the daily`).

---

### Task 7: The app's contract and the fake's daily reads

**Files:**
- Modify: `src/account/backend.ts` (`Backend`), `src/account/fake/backend.ts`, `src/account/fake/fixtures.ts`, `src/account/contract.ts`, `src/account/fake/state.ts` (`failing` and `reads` names in the doc comment)
- Create: `src/account/fake/daily.test.ts`

**Interfaces:**
- Consumes: Task 6.
- Produces (`Backend`):
  - `daily(): Promise<Res<DailyToday | null>>` (null: no daily yet). It is public, and no session is needed.
  - `dailyTickets(count: number): Promise<Res<Ticket[]>>`.
  - `dailyBoard(day: number, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>>`.
  - `dailyMe(day: number, userId: string): Promise<Res<DailyMe>>`, where `interface DailyMe { own: { row: BoardRow; total: number } | null; streak: DailyStreak }`.
- Produces (fake):
  - `daily()` runs `handleDailyToday` on `fakeDeps`, with 404 read as null.
  - `dailyTickets` runs `handleTickets` with `{ daily: true, count }`, and holds its answer under `ticketsHeld` like `tickets`.
  - `dailyBoard` and `dailyMe` use `dailyRanked` and `dailyStreakFor`.
  - `failing` and `stalled` accept `daily`, `dailyBoard` and `dailyMe`; `reads` counts `dailyBoard` and `dailyMe`.
  - `fixtureState(now)` sets `dailyEpoch: FIXTURE_DAILY_EPOCH = '2026-11-01'` and adds runs and daily rows for the demo players over the 10 days before today. One demo player has a 4-day streak ending yesterday, one has a held run, and one has a hidden run. So the fixtures have dailies whatever `DAILY_EPOCH` is.
- [ ] **Step 1: Write the failing tests.**
  - `fake/daily.test.ts`:
    - "STREAK_CASES on the fake": state built from each case, then `dailyStreakFor` equals `want`;
    - "the fake board equals the rule": held, hidden and banned are off, and ties as in Task 5;
    - "fixtures have today's daily, a streak, a held and a hidden run".
  - `contract.ts` (run against the fake by its existing suites):
    - "daily answers today's def, or null before day 1";
    - "dailyBoard rows are best-per-player, ranked from 1";
    - "dailyMe gives the own row, or null, and a streak";
    - "dailyTickets need a handle": signed out gives `failed`.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, `npx vitest run src/account src/server`.**
- [ ] **Step 4: Commit** (`feat: the daily in the app's contract and the fake`).

---

### Task 8: Supabase mapping and the read comparison

**Files:**
- Modify: `src/account/supabase/map.ts` and `map.test.ts`, `src/account/supabase/backend.ts` and `backend.test.ts`, `src/server/supabase.ts` and `src/server/supabase.test.ts`, `supabase/tests/load.ts`, `supabase/tests/functions.test.ts`

**Interfaces:**
- Consumes: Tasks 5–7.
- Produces:
  - `dailyTodayOf(v: unknown): DailyToday | null`. It accepts only when `v.date` is a date, `v.number` is a safe integer of at least 1, `v.seed` is a uint32, and `{ drill, durationMs, twist }` equal `dailyFor(v.date, addDays(v.date, 1 - v.number))`'s. A mismatch means app and server disagree, and reads as null.
  - `dailyMeOf(v: unknown): DailyMe | null`. Its `row` goes through `boardRowOf`.
  - Supabase `daily()` is `fetch('/api/daily')`: 200 through `dailyTodayOf` (null maps to `failed`), 404 is ok null, anything else `failed`, and a network error `offline`.
  - `dailyTickets(count)` POSTs `/api/tickets` with `{ daily: true, count }`, the same way `tickets` does.
  - `dailyBoard` calls rpc `daily_page` with `p_limit` = `PAGE_SIZE` and `p_offset` = (page − 1) × `PAGE_SIZE`. `dailyMe` calls rpc `daily_me`.
  - `SupabaseServerStore`'s five daily methods call their rpcs through `data(...)`, so an error throws.
  - `loadState` loads `state.daily` into `daily_runs`.
- [ ] **Step 1: Write the failing tests.**
  - `map.test.ts`:
    - "dailyTodayOf": accepts a correct answer; refuses a wrong twist, number 0, seed −1 and a malformed date;
    - "dailyMeOf": a null row; a row; a missing streak gives null.
  - `backend.test.ts`: "daily() maps 200, 404, 503 and a throw"; "dailyBoard and dailyMe call their rpc with these arguments".
  - `src/server/supabase.test.ts`: "the daily store methods call their rpc; an rpc error throws".
  - `functions.test.ts`, "the fake and SQL agree on the daily": through `fixtureState(FIXTURE_NOW)`, `daily_page` for each of the 10 days equals `dailyRanked`, and `daily_me` streaks equal `dailyStreakFor` for every profile. Not vacuous: at least one streak of 4, a held run and a hidden run occur.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, `npx vitest run src/account src/server`, then `npx vitest run supabase/tests` alone.**
- [ ] **Step 4: Commit** (`feat: the daily read and written through Supabase`).

---

### Task 9: The daily's ticket pool, kept apart from the boards'

**Files:**
- Modify: `src/sync/tickets.ts`, `src/sync/play.ts`
- Test: `src/sync/tickets.test.ts`, `src/sync/play.test.ts`

**Interfaces:**
- Consumes: `Ticket.daily` (Task 4); `Backend.dailyTickets` (Task 7).
- Produces:
  - `tickets.ts`: the board reads (`takeTicket` and `poolNeeds`) consider only tickets with `daily === undefined`.
  - New in `tickets.ts`:
    - `takeDailyTicket(userId: string, day: number, now: number): Ticket | null`, over tickets with `daily === day`, oldest first, leaving a tombstone;
    - `dailyPoolNeeds(userId: string, day: number, now: number): number`, which is `TICKET_POOL` minus the fresh tickets of that day.

    Tickets of other days are never taken for this day. They age out with the same freshness rule.
  - `play.ts` (reusing its private `playerId`, `maybeIn`, `backendNow`, and a `readyWithin` generalised to take the top-up as a function):
    - `dailyTicketFor(day: number, e2e: boolean): Ticket | null`
    - `startDailyTicket(day: number, e2e: boolean): Ticket | null | Promise<void>` (`startTicket`'s rules)
    - `topUpDaily(day: number): void`
    - `keepDailyTopped(day: number): () => void`

    The refill pause key is `daily:<day>`. Minted tickets whose `daily` is not `day` are still pooled; they serve their own day.
- [ ] **Step 1: Write the failing tests.**
  - `tickets.test.ts`:
    - "a daily ticket never serves a board run": a pooled daily ticket of gridshot 30 s is not taken by `takeTicket` for gridshot 30 s;
    - "a board ticket never serves the daily";
    - "yesterday's daily tickets are not taken today";
    - "dailyPoolNeeds counts that day only".
  - `play.test.ts`:
    - "startDailyTicket takes a pooled ticket synchronously";
    - "it waits for the top-up when the pool is empty, at most TICKET_WAIT_MS";
    - "signed out answers null synchronously";
    - (guard) every `startTicket` test unchanged.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, `npx vitest run src/sync`.**
- [ ] **Step 4: Commit** (`feat: a ticket pool for the daily, apart from the boards'`).

---

### Task 10: Funbox: twists on the play page, the flashlight, the picker and the home card

**Files:**
- Create: `src/app/play/funbox.ts` and `funbox.test.ts`, `src/app/funbox/page.tsx`, `src/app/funbox/FunboxClient.tsx`, `src/app/home/FunboxCard.tsx`, `e2e/funbox.spec.ts`
- Modify: `src/app/play/[drill]/PlayClient.tsx`, `src/app/play/ui.tsx` (`Stage`), `src/app/page.tsx`, `src/app/ui.css`, `src/app/palettes.test.ts`, `e2e/home.spec.ts`, `e2e/history.spec.ts`, `e2e/determinism.spec.ts`, `e2e/copy-guard.spec.ts` (if it lists pages), `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces (`src/app/play/funbox.ts`):
  - `interface Funbox { twist: TwistId; durationMs: number }`.
  - `funboxOf(search: string, drill: DrillId, fallbackMs: number): Funbox | null`. It reads `?twist=` (null when absent, or not in `twistsFor(drill)`) and `?len=` (15, 30 or 60, else `fallbackMs`; clusters always `CLUSTERS_CAP_MS`).
  - `funboxHref(drill: DrillId, twist: TwistId, durationMs: number): string` gives `/play/<drill>?twist=<id>&len=<s>` (no `len` for clusters).
  - `funboxConfig(f: Funbox, base: RunConfig): RunConfig`: `base` plus `twistRules` (`modifiers`/`variant` only when present).
  - `FLASHLIGHT_DEG = 6` (the lit half-angle) and `FLASHLIGHT_EDGE = 1.4` (outer edge over lit radius).
  - `flashlightScale(vfovDeg: number): number`, which is `tan(FLASHLIGHT_DEG) / tan(vfovDeg / 2)`.
  - `FUNBOX_KEY = 'aimver.funbox.v1'`, the last pick (drill, length, twist) in localStorage, read and written in try/catch.
- Produces (play page):
  - `PlayClient` reads `funboxOf(location.search, drill, settings length)` once (in its initial state).
  - With a funbox:
    - `boardOf` answers null, so no ticket is ever taken or topped up;
    - the session cfg is `funboxConfig`, and the run length is the funbox's;
    - the saved summary carries `{ twist }`;
    - the overlay best and the result best use `bestKey(drill, ms, twist)`;
    - the result note is `${runLabel(...)} · ${TWIST_NAME[twist]}`, and the start overlay shows the same note.
  - `Stage` gains `flashlight?: number | null` (the scale). When it is a number, Stage renders `<div className="flashlight" data-testid="flashlight" aria-hidden style={{ '--flash-k': k }} />` between the canvas and the crosshair. While it shows, the page sets the stage's `data-sky` to `dark` after `lockForRun`, and `applyDisplay` restores it at the result.
  - CSS `.flashlight`: `position: absolute; inset: 0; pointer-events: none; background: radial-gradient(circle at 50% 50%, transparent calc(50vh * var(--flash-k)), rgb(0 0 0 / 0.94) calc(50vh * var(--flash-k) * 1.4))`.
- Produces (picker): `/funbox` (title `funbox · aimVer`) is a client page with three groups of `.seg` buttons (`aria-pressed`, `role="group"`, `aria-label` `drill`, `length` and `twist`):
  - the length group is hidden for clusters (it shows `150 kills`);
  - the twist group lists `twistsFor(drill)`, and picking a drill drops a twist it does not take back to that drill's first;
  - a `ButtonLink` `play` (with `PlayIcon`) goes to `funboxHref`.
- Produces (home): `FunboxCard` (`data-testid="funbox-card"`, heading `funbox`, the last pick as `tiny targets · gridshot 30 s` or `7 twists` without one, `ButtonLink` `open` to `/funbox`). It sits in `.tools` right after `CustomCard`.
- [ ] **Step 1: Write the failing tests.**
  - `funbox.test.ts`:
    - "funboxOf": `?twist=tiny&len=15` on gridshot gives tiny 15 s; `?twist=shrinking` on tracking gives null; `?twist=Tiny` gives null; clusters ignores `len`;
    - "funboxConfig": tiny adds only `variant`, sudden only `modifiers`, and flashlight adds neither;
    - "flashlightScale": 103° horizontal at 16:9 gives the value of `tan(6°)/tan(vfov/2)` within 1e-12.
  - `palettes.test.ts`: "the HUD ink under a dark sky reads on the flashlight's dark": the dark-sky ink set's text against `rgb(0 0 0)` is at least 4.5.
  - `e2e/funbox.spec.ts` (fake input, `e2e=1`, `ms` and `cd` short):
    - "picker: drill, length and twist; tracking offers only tiny, mirrored and flashlight; play opens the run page with the pick".
    - "a tiny run is labelled, saved with its twist, and takes no ticket". Signed in with the fake: no mint is recorded, the result note ends `· tiny targets`, and the gridshot best on home is unchanged.
    - "flashlight: the mask shows during the run only, centred, with the stage's sky dark". The element is absent on a plain run (guard).
    - "a mirrored run: moving the mouse right turns the view left" (`__aimverArena.aim.yaw` > 0 after a +dx move).
    - The `noSentences` guard runs on `/funbox` and on a funbox result.
  - `e2e/history.spec.ts`: "a funbox run shows its twist in history and is no best".
  - `e2e/home.spec.ts`: "the funbox card sits after custom and opens /funbox".
  - `e2e/determinism.spec.ts`: `FIXTURES` gains tiny gridshot, mirrored tracking and shrinking precision logs (built with `funboxConfig`), replayed in the browser equal to node.
  - Add `funbox` (picker) and `home-funbox` to `CLARITY_SCREENS` in `clarity.spec.ts`. Add `funbox` and `flashlight-run` (a flashlight gridshot mid-run, `ms=60000`) to `clarity-screens.spec.ts`.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, then `e2e/funbox.spec.ts`, `e2e/history.spec.ts`, `e2e/home.spec.ts`, `e2e/determinism.spec.ts`, `e2e/play.spec.ts` (guard) and `e2e/clarity.spec.ts`**, with `--workers=2` on port 3100.
- [ ] **Step 4: Commit** (`feat: funbox: play any drill with a twist, flashlight included`).

---

### Task 11: The daily play page and its result

**Files:**
- Create: `src/app/play/daily/page.tsx`, `src/app/play/daily/DailyMount.tsx`, `src/app/play/daily/DailyPlayClient.tsx`, `e2e/daily-play.spec.ts`
- Modify: `src/app/play/result/share.ts` and `share.test.ts`, `src/app/play/result/ShareMenu.tsx`, `src/app/play/result/RunDetail.tsx` (`share` prop gains `message?`), `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Consumes: `Backend.daily`, `dailyMe` (Task 7); `startDailyTicket`, `keepDailyTopped`, `topUpDaily`, `dailyTicketFor` (Task 9); `dailyConfig`, `dailyLabel` (Task 2); `dailyBestOf`, `summaryOf` (Task 3); `Stage`, `StartOverlay`, `RunResultPanel`, `RunDetail`, `ResultNumbers`, and `engine.ts` as `PlayClient` uses them.
- Produces (`share.ts`):
  - `dailyScoreText(drill: DrillId, score: number): string`. Points drills give `Math.round(score).toLocaleString('en-US')`; flicks and tracking give `formatScore`.
  - `dailyShareMessage(d: { number: number; drill: DrillId; score: number; rank: number | null; total: number | null }): string` gives `aimVer daily #12 · 8,450 · #3 of 41`, or without a rank `aimVer daily #12 · 8,450`.
  - `dailyShareUrl(origin: string, day: number): string` gives `${origin}/daily?day=${day}`.
  - `shareLineOf(message: string, url: string): string`. `shareLine(run, url)` becomes `shareLineOf(shareMessage(run), url)`.
- Produces (`ShareMenu`): an optional `message?: string` (default `shareMessage(run)`) is used for X, Discord and More. It is still never page text.
- Produces (`/play/daily`): a static segment beside `[drill]`, prerendered. `DailyMount` mounts the client after hydration, as `PlayMount` does. `DailyPlayClient`:
  - Reads `backend.daily()` once:
    - while reading, the overlay shows a dash and start is disabled;
    - null shows `no daily yet` and a `home` link;
    - `failed` shows `failed` and `retry`.
  - The overlay heading is `daily #<n>`. Its note is `dailyLabel` without the `daily #n · ` prefix. Its best is today's: the account's own row score when signed in with a handle, else `dailyBestOf(local runs, n)`.
  - The e2e `seed` query is never read. The `ms` query is ignored as well, so a daily always plays its own length.
  - On a start, signed in with a handle, it uses `startDailyTicket(n, e2e)` with the same wait, cue and abort handling as `PlayClient`. The cfg is `dailyConfig({ ...today, seed: ticket.seed }, k)`, and `microClock` is on.
    - If the ticket's `daily` is not the page's `n`, no run starts. The page reads `daily()` again, returns to the overlay, and the cue reads `a new daily is up`.
    - Without a ticket, the run plays unranked on `today.seed`.
  - Signed out, or without a handle, the run plays unranked on `today.seed` with no ticket wait.
  - The daily page never mounts the flashlight mask: `DAILY_TWISTS` excludes it.
  - The saved summary carries `{ twist, daily: n }` and is emitted like `PlayClient`'s (with the ticket, so it is submitted).
  - The result shows heading `daily #<n>` and the label note. The `board` line comes from the run status, as on a board run.
  - Share is shown when the status is `verified` (message with rank and total from the status), or when the run was unranked by design: signed out or no handle (message without rank). The share URL is `dailyShareUrl`. `S` opens it.
- [ ] **Step 1: Write the failing tests.**
  - `share.test.ts`:
    - "dailyShareMessage": `aimVer daily #12 · 8,450 · #3 of 41`; no rank gives `aimVer daily #12 · 8,450`; flicks `aimVer daily #3 · 4.48 bits/s · #1 of 2`; tracking `81.9%`;
    - "shareLineOf"; (guard) the existing `shareMessage` and `shareLine` cases unchanged.
  - `e2e/daily-play.spec.ts`. Use the fake with `fixture()` plus `skewMs`/`dailyEpoch` chosen in the test so that the fake's today is a day whose `dailyFor` is gridshot 15 s with a click twist. Script runs with `clickScript(dailyConfig(today, K))`.
    - "signed in: a ranked daily is verified and ranked on the daily board, not on gridshot 15 s". The result board line is `#n`. `fakeState().daily` has the run. `board()` for gridshot 15 s is unchanged.
    - "the share menu's X link carries the daily message with rank; the message is not in the page's text".
    - "signed out: plays unranked on today's seed; share has no rank; the best is the local one".
    - "the page never takes ?seed=": `?seed=5&e2e=1` plays `today.seed` (the first target equals the daily's).
    - "across midnight": hold the start's mint (`ticketsHeld`), move the fake's clock past 00:00 UTC, then release. The overlay comes back reading `a new daily is up` with the next number.
    - "no daily yet": with `dailyEpoch` in the future, the page shows `no daily yet` and a home link.
    - The `noSentences` guard runs on the overlay and the result.
  - Add `daily-play` (overlay) and `daily-result` (a verified result, share open) to `CLARITY_SCREENS` and the sheet.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, then `e2e/daily-play.spec.ts`, `e2e/sync.spec.ts` (guard: share tests) and `e2e/clarity.spec.ts`.**
- [ ] **Step 4: Commit** (`feat: play the daily, ranked or not, and share it`).

---

### Task 12: The daily page and the home daily card

**Files:**
- Create: `src/app/daily/page.tsx`, `src/app/daily/layout.tsx`, `src/app/daily/DailyClient.tsx`, `src/app/daily/logic.ts` and `logic.test.ts`, `src/app/leaderboards/useBoardRefresh.ts`, `src/app/home/DailyCard.tsx`, `src/app/home/daily.ts` and `daily.test.ts`, `e2e/daily.spec.ts`
- Modify: `src/app/leaderboards/BoardsClient.tsx` (uses the hook; still exports `STALE_MS`, `REFRESH_MS`, `AUTO_RETRY_MS`), `src/app/leaderboards/BoardTable.tsx` (optional `pageHref`), `src/app/page.tsx`, `src/app/ui.css`, `e2e/home.spec.ts`, `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Consumes: Tasks 2, 3, 7, 11.
- Produces:
  - `useBoardRefresh(matches: (run: RunSummary) => boolean): { rev: number; again: () => void; track: <T>(p: Promise<T>) => Promise<T> }`. It moves `BoardsClient`'s mechanism here unchanged:
    - re-read on a verified run status whose local run `matches`;
    - re-read on a return to the tab when older than `STALE_MS`;
    - re-read every `REFRESH_MS` while visible;
    - at most one re-read in flight, and one more remembered (`track` wraps each read).
  - `BoardsClient` uses it with its drill/length match. Every existing `e2e/boards.spec.ts` refresh test passes unchanged (guard).
  - `BoardTable` gains `pageHref?: (page: number) => string`, defaulting to `boardHref(board, period, page)`. The daily passes `period: 'today'`, so no `top n%` shows.
  - `src/app/daily/logic.ts`:
    - `dayOf(q: string | null, today: number): number | null`: today when absent, a whole number from 1 to today, else null (not found);
    - `dailyHref(day: number, today: number, page = 1): string`: `/daily`, `/daily?day=12` or `/daily?day=12&page=2`.
  - `/daily` (title `daily · aimVer`, `SupabaseHints` as the leaderboards layout has) is a client page in Suspense, reading `?day` and `?page`. It reads `backend.daily()` first, then works out the shown day's def with `dailyFor(dailyDate(day, epochOf(today)), epochOf(today))`. It shows:
    - `h1` `daily #<n>`, and the label's drill, length and twist as tags;
    - a `play` `ButtonLink` to `/play/daily` on today only;
    - the board (`dailyBoard`) with the own row (`dailyMe`). Each fails in its own place with its own retry, with the auto-retry waits as on the boards;
    - signed in with a handle, the streak: `streak` with `currentStreak(me.streak, today.number)` and `best streak` with `me.streak.best`;
    - signed out or without a handle: `sign in for the board and streak` linking `/account` in place of the streak (the board still shows);
    - a pager of past days: `previous day` / `next day` `IconLink`s, never past day 1 or today. The refresh hook matches runs whose `daily` is the shown day.
    - A bad `?day` shows the not-found block as the boards do.
  - `dailyCardView(today: DailyToday | null | 'loading' | 'failed', me: DailyMe | null, localBest: number | null, signedIn: boolean)` (`src/app/home/daily.ts`). It answers the card's texts: `daily #12`, the drill, length and twist; `your best` (the score or a dash); `rank` `#3 of 41` or none; and `streak` and `best streak` or the sign-in prompt. It answers null when there is no daily, or on failure (the card is left out).
  - `DailyCard` (`data-testid="daily-card"`) wears its drill's colour and still (`cardStyle(DRILL_COLOR[drill], STILLS[drill])`), with `ButtonLink` `play` (`PlayIcon`) to `/play/daily` and a link `board` to `/daily`. Home renders it in its own `section.home-sec` with an `h2.home-h` reading `daily`, between `WeekStrip` and the drills section. Its reads are `backend.daily()`, then `dailyMe` when signed in with a handle. They run again on a `run` local change carrying a daily summary.
- [ ] **Step 1: Write the failing tests.**
  - `daily/logic.test.ts`: "dayOf" (absent, `'12'`, `'0'`, `'012'`, `'13'` past today 12, `'1.5'`); "dailyHref".
  - `home/daily.test.ts`:
    - "dailyCardView": signed in with a rank and a streak; signed out shows the prompt and the local best; `'failed'` and null give null;
    - every text passes `labelCaseOk`.
  - `e2e/daily.spec.ts` (fixtures):
    - "today's board: best per player, a held run absent, a hidden run absent; the own row pinned";
    - "streak and best streak for the demo player; the prompt when signed out";
    - "past days: previous day shows yesterday's number, drill and twist; no next day on today; `?day=0` is not found";
    - "one dailyBoard and one dailyMe read per view" (`reads`);
    - "a verified daily run re-reads the board in place";
    - "a failed board read retries on its own, then shows retry";
    - the `noSentences` guard;
    - "390 px: no sideways scroll".
  - `e2e/home.spec.ts`:
    - "the daily card: number, drill, twist, best, rank and streak; play opens /play/daily; board opens /daily";
    - "signed out: the prompt";
    - "no daily (epoch in the future) or a failed read: no card, and the drills still show".
  - Add `home-daily` and `daily` to `CLARITY_SCREENS` (text at least 4.5 and icons at least 3 in all 8 themes) and to the sheet.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, then `e2e/daily.spec.ts`, `e2e/home.spec.ts`, `e2e/boards.spec.ts` (guard) and `e2e/clarity.spec.ts`.**
- [ ] **Step 4: Commit** (`feat: the daily page and the home daily card`).

---

### Task 13: Full check, screenshots, As built and the live checklist

**Files:**
- Modify: `docs/superpowers/specs/2026-12-09-daily-funbox-design.md` (As built)

- [ ] **Step 1: Full check on the final tree, one at a time.** Run each of these alone:
  - `npx tsc --noEmit`
  - `npm run lint`
  - `npx vitest run` (including `supabase/tests`)
  - `npx playwright test --workers=2` (port 3100)
  - `npm run build`

  Rerun once, alone, any spec that failed on a first-load wait, and report both runs.
- [ ] **Step 2: What must not change.**
  - `git diff <BASE> -- src/render` is empty.
  - `git diff <BASE> --stat -- src/sim` lists only `types.ts`, `params.ts`, `run.ts`, `log.ts`, `index.ts` and the new test, and `src/sim/unmodified.test.ts` is unchanged.
  - `git diff <BASE> --stat -- supabase/migrations` shows only `20261204000021_daily.sql` added.
  - `git diff <BASE> -- vercel.json src/app/u/og.ts` is empty.
- [ ] **Step 3: The look check.** Nothing else may be running.
  - Run `npm run look -- capture .superpowers/look/daily-after`, then `npm run look -- compare .superpowers/look/cp-before .superpowers/look/daily-after`. It must exit 0.
  - Read three of the diff images and say which.
  - If `cp-before` itself no longer matches BASE (the compare fails on a still that this branch cannot have touched), capture `.superpowers/look/daily-before` at BASE in a temporary worktree, compare against that instead, and report why.
- [ ] **Step 4: Owner sheet.**
  - Run `SCREENS=.superpowers/look/daily-sheet npx playwright test e2e/clarity-screens.spec.ts --workers=2`. It covers the home daily card, the daily page, a daily result with its share menu open, the funbox picker and a flashlight run, each in `ice` (aimVer dark) and `frost` (aimVer light), at 1440 and 390.
  - Read every image and list them by screen and theme.
  - Check that:
    - the daily card is the first card under the week strip;
    - the twist reads at a glance;
    - rank and streak line up;
    - nothing scrolls sideways at 390;
    - the flashlight's lit circle is centred on the crosshair, and the HUD reads over the dark.
- [ ] **Step 5: Write As built** in the spec. Include:
  - what was built against each goal;
  - the table and function names;
  - the pick algorithm and the twist parameters (shrinkTo 0.4 with 1500 ms, 12 deg/s, 1200 ms, sudden death, sizeMul 0.6, mirror);
  - the flashlight (a DOM mask, `FLASHLIGHT_DEG` 6, edge 1.4, fixed dark, sky forced dark, `src/render` untouched) and why;
  - routes (`/daily`, `/daily?day=n`, `/play/daily`, `/funbox`, `/play/<drill>?twist=&len=`, `GET /api/daily`);
  - that a daily run is stored in `runs` unverified with its verdict in `daily_runs`, no log kept, and no run page;
  - the streak's "current" worked out in the browser;
  - departures from the design, with reasons;
  - known gaps;
  - the owner's check: one empty result line per sheet screen.
- [ ] **Step 6: Write the live-deploy checklist** into As built. These are the owner's steps, and none is run here:
  1. **The secret.** Make one with `openssl rand -base64 48` and add it as `AIMVER_DAILY_SECRET` in Vercel → Project → Settings → Environment Variables, Production (and Preview if previews should have the daily). Never commit it. Change it only at 00:00 UTC: tickets already issued keep their seed, but today's public seed changes with it.
  2. **The migration, before merge.** Run `supabase db push`, or paste `20261204000021_daily.sql` in the SQL editor. If the badges migration `20261204000020` is not on the remote yet, the CLI may refuse to apply 000020 after 000021 later; use `supabase db push --include-all` then. The new app reads `daily_page`/`daily_me` and calls `daily_write`; the old app ignores the table.
  3. **DAILY_EPOCH.** As the last commit before merging, set `DAILY_EPOCH` in `src/daily/def.ts` to the go-live UTC date (that day is daily #1), and run `npx vitest run src/daily` (the pinned picks do not depend on it).
  4. **Deploy** (merge to the production branch).
  5. **Verify:**
     - `curl -sI https://<site>/api/daily` shows a 200 with `s-maxage`;
     - the body's `number` is 1 and its `date` is today (UTC);
     - home shows the daily card, and `/daily` an empty board;
     - a ranked daily on a test account gives a `daily_runs` row (`select day, score, held from public.daily_runs order by at desc limit 5;`), a rank on the result, and streak 1;
     - the share's X link carries `aimVer daily #1 · …`;
     - that run is absent from the drill's board;
     - `/funbox` plays a flashlight run.
  6. **The next day:** number 2, a different drill and twist, streak 2 after a run, and yesterday's board at `/daily?day=1`.
  7. **Rollback:** redeploy the previous app. The migration and the env var can stay; the old app ignores both.
- [ ] **Step 7: Commit the spec** (`docs: daily and funbox as built`).

## Controller rulings on the planner's notes (2026-12-09)
- Ruling: the seed is split out: pure `dailyFor` (no seed) for everyone, server-only `dailySeed` (HMAC) — follows the spec's Answers — cost if wrong: none.
- Ruling: daily runs are stored in `runs` as unverified with their verdict in `daily_runs`, so no drill board, best, season or badge sees them — accepted with its side effects (no log kept, no run page, history doesn't mark ranked); a later task may add a daily run page — cost if wrong: a follow-up for run pages.
- Ruling: flashlight as a DOM mask, src/render untouched — strictest way to keep normal runs identical — cost if wrong: the look differs slightly from a renderer effect.
- Ruling: streak counts verified daily runs incl. held, excludes hidden and banned; SQL returns raw facts and the browser computes the current streak from the server's today — cost if wrong: none.
- Ruling: two calls per daily view (board + own row/streak) match today's board views — cost if wrong: none.
- Ruling: the daily share line groups thousands for points drills only — cost if wrong: one format.
- Ruling: pinned dates in Task 2 are recorded once and never regenerated after merge; DAILY_EPOCH stays provisional 2026-12-01 until the go-live commit; if daily ships before badges, the badges migration needs `supabase db push --include-all` (in the checklist) — cost if wrong: renumbered dailies.
