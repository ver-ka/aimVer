# Accounts, Profiles and Leaderboards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Optional sign-in (Discord, Google, GitHub), sync of local data, a public profile at `/u/<handle>` with socials and setup, and leaderboards whose every score the server recomputed by replaying the run's log under a server-issued seed.

**Architecture:** Everything the app asks of the account service goes through one `Backend` interface with two implementations: an in-browser fake (state in localStorage, used by every unit and browser test) and Supabase. Verified writes go through route handlers whose logic lives in pure "core" functions taking an injected `ServerStore`; the fake runs the same cores in the page, so browser tests exercise the real verifier with no keys. The game stays local-first: a run is saved locally as today, then a queue in a new IndexedDB database uploads it in the background.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before any Next code), React 19, TypeScript, three.js, vitest, Playwright, IndexedDB, Supabase (Auth, Postgres with RLS, Storage) through `@supabase/supabase-js`, PGlite for database tests, Netlify (Node functions, one scheduled function).

**Spec:** docs/superpowers/specs/2026-12-04-accounts-leaderboards-design.md. Its last section, "Rulings after the builder check", overrides anything above it.

## Global Constraints

- UI copy is labels and numbers only: no sentences, helper text, tooltips or `title=`. Lowercase. One Dark Pro tokens. `aimver` is always lowercase.
- RULES_VERSION stays 5, FINDER_RULES stays 2. No scoring or drill changes. The `aimver` IndexedDB stays at version 2.
- The game never waits on the network.
- The secret key is used only in server code.
- Browser tests are headless only, one Playwright run at a time, at most 2 workers, port 3100. Never touch port 3000.
- Commit locally on `overhaul`. Never push. No Co-Authored-By or "Generated with" lines. Leave AGENTS.md out of commits.
- New dependencies: `@supabase/supabase-js` (runtime), `@electric-sql/pglite` (dev), the `supabase` CLI through `npx` only. Nothing else in package.json. `@supabase/ssr` is not used: the browser holds the session and route handlers take `Authorization: Bearer <access token>`, so no cookies.
- Next.js 16 facts this plan relies on (from the bundled docs): `params` is a Promise in pages, route handlers, `generateMetadata` and `opengraph-image` (`await` it, or `use()` in a client page); route handlers export `POST(request: Request)` and run on Node by default (no `runtime` export; Edge is deprecated); `middleware` is now `proxy` and this plan adds neither; a client page that calls `useSearchParams` sits in `<Suspense>` (as `src/app/settings/page.tsx` does); Cache Components stay off.
- Every phase before Phase 11 builds and passes with no `.env.local`. No task before Phase 11 may need a Supabase key.
- Error states are one label (`offline`, `taken`, `invalid`, `failed`, `not found`) plus `retry` where it makes sense. A player's own bio and social handles are their text and exempt from the copy rule.
- The email and the provider id never appear in any type, page, response or export.
- Before each commit: `npx tsc --noEmit`, `npm run lint`, `npx vitest run` clean. Stage files by path (never `git add -A`).

## Review Focus

1. **A retried submission.** The upload times out in the browser but the server finished it; the queue sends the same run and ticket again. Expected: the first outcome comes back and nothing is rewritten; a verified run is never downgraded. Test in Task 10: `the same ticket and run again returns the first outcome`.
2. **A second account on the same device.** A signs out, B signs in on a browser holding A's synced runs. Expected: A's runs are not uploaded into B's account, and nothing local is deleted. Tests in Task 16 (`runs synced to another account are not uploaded`) and Task 17.
3. **More than 1000 rows.** Supabase returns at most 1000 rows per request. Expected: pull and export page until empty, so a player with 1001 runs sees all of them on a new device. Tests in Task 5 (`pull pages past 1000`) and Task 17.
4. **The tab closes, or the network is down, right after a run.** Expected: the queued upload survives the reload and is sent once later; after the ticket's 2 hours it still syncs, as unverified, and leaves the queue (no endless retry). Tests in Task 10 (`expired`) and Task 17 (unit and browser).
5. **A renamed handle.** Expected: `/u/<old>` shows `not found`, `/u/<new>` shows the profile, boards and the navbar show the new name, `/u/NEW` (any case) resolves. Tests in Task 6 and Task 18.

## Decisions this plan makes where the spec is silent

1. **Microsecond clock for ticketed runs.** Run times are float differences of `event.timeStamp`; the spec's wire format carries whole microseconds, and a time moved by one ulp across a 2 ms tick changes a replay. A session started with a ticket rounds run time to whole microseconds before logging and applying it (`microClock`), so the encoding is lossless and replay matches exactly. Every other session (unranked runs, playlists, the finder, existing tests) is unchanged. The simulation is untouched.
2. **The "reaction" check.** The spec's wording (first input after a target appears, under 80 ms) is about 1 ms for any human on a 1000 Hz mouse and would hold every run. Pinned instead: the median kill time (flicks: appearance to hit; other clicking drills: gap between kills) under 80 ms over 10 or more kills.
3. **Flags are image files.** Windows draws no flag emoji. The 4x3 SVGs of `flag-icons` (MIT) are copied to `public/flags/`; nothing is added to package.json.
4. **Ticket signing key** is derived from `SUPABASE_SECRET_KEY` (HMAC-SHA-256 key over `aimver-ticket-v1:<secret>`): no fifth environment variable.
5. **Ticket timing uses the replayed end** (`endedAtMs`), so clusters, which ends on its count, is not refused as too soon.
6. **Boards are SQL functions over `runs`,** not a maintained table: hiding a run, banning a player or clearing a hold in the dashboard takes effect at once.
7. **Tables.** `runs` is keyed `(user_id, id)`. Settings, finder sessions, presets and playlists share one `docs` table. The public setup and finder cards are copies on `profiles`.
8. **Every failure after sign-in is written as an unverified summary by the server,** with a reason, not only a replay mismatch. Rate limits are retried instead.
9. **No backend configured** (no keys, no fake): the navbar shows no `sign in`, `/account` and `/leaderboards` show `offline`.
10. **Routes:** the account page is `/account`; a board run opens at `/run/<userId>/<runId>`; clusters' board is `/leaderboards/clusters/150`; the period parameter is `all`, `week` or `today`.
11. **A reserved handle reads as `taken`.**
12. **Export** is built in the browser from the player's own rows (profile, runs, docs, submissions). It holds no email or provider id: the app never reads them.
13. **Avatar URLs** are accepted only from the three providers' image hosts.
14. **The finder's `reset` while signed in** marks the account's finder sessions deleted; otherwise the next pull would bring them back.
15. **Preset merge past 50** keeps the 50 newest on the device; the rest stay on the account.
16. **`held` is shown on the result screen** (a `board` line: rank, `held`, or `-` while queued) and in the player's own recent runs.
17. **The server clamps a run's `at`** into [ticket issue time, now], so a wrong device clock cannot place a run in another day or week.
18. **Phase order:** the pure modules come before the fake backend, because the fake uses them.

## File map

- `src/account/` — shared by browser and server, no DOM: `handle.ts`, `socials.ts`, `profile.ts`, `countries.ts`, `summary.ts`, `wire.ts`, `gzip.ts`, `boards.ts`, `periods.ts`, `verify.ts`, `plausibility.ts`, `ticket.ts`, `backend.ts` (the interface), `client.ts` (selection), `contract.ts` (the shared test suite), `testing.ts` (test builders), `fake/` (`state.ts`, `fixtures.ts`, `backend.ts`, `server.ts`), `supabase/` (`backend.ts`, `map.ts`).
- `src/server/` — server only: `store.ts` (`ServerStore`, `ServerDeps`), `tickets.ts`, `runs.ts`, `account.ts`, `cleanup.ts`, `supabase.ts`, `env.ts`, `og.ts`.
- `src/sync/` — browser: `db.ts`, `queue.ts`, `merge.ts`, `tickets.ts`, `hooks.ts`, `play.ts`, `engine.ts`.
- `src/app/` — `api/tickets/route.ts`, `api/runs/route.ts`, `api/account/delete/route.ts`, `account/`, `auth/callback/`, `u/[handle]/`, `leaderboards/[[...board]]/`, `run/[user]/[id]/`, `dev/replay/`, `components/useAccount.ts`, `components/Avatar.tsx`, `components/SyncMount.tsx`.
- `supabase/migrations/*.sql`, `supabase/tests/`, `netlify/functions/cleanup-logs.mts`, `public/flags/`, `docs/accounts-setup.md`.

---

# Phase 1 — Pure modules

### Task 1: Handles, socials and profile fields

**Files:**
- Create: `src/account/handle.ts`, `src/account/socials.ts`, `src/account/profile.ts`, `src/account/countries.ts`, `public/flags/*.svg`, `public/flags/LICENSE`
- Test: `src/account/handle.test.ts`, `src/account/socials.test.ts`, `src/account/profile.test.ts`, `src/account/countries.test.ts`

**Interfaces:**
- Consumes: `Settings`, `FinderSession`, `currentSessions` (`src/store`), `theme` (`src/theme.ts`).
- Produces:
  ```ts
  // handle.ts
  export const HANDLE_RE = /^[a-z0-9_]{3,16}$/;
  export const HANDLE_COOLDOWN_MS = 30 * 86_400_000;
  export const RESERVED_HANDLES: readonly string[];
  export function normaliseHandle(input: string): string;                  // trim + ASCII lowercase only
  export function handleError(input: string): 'invalid' | 'taken' | null;  // input already normalised; reserved → 'taken'
  export function handleChangeAllowedAt(changedAt: string | null): number; // epoch ms; 0 when never changed
  // socials.ts
  export const PLATFORMS = ['x', 'twitch', 'youtube', 'discord', 'tiktok', 'kovaaks', 'website'] as const;
  export type Platform = (typeof PLATFORMS)[number];
  export type Socials = Partial<Record<Platform, string>>;
  export function parseSocial(p: Platform, input: string): string | null;  // the stored form; null = invalid
  export function socialLink(p: Platform, stored: string): string | null;  // re-validates `stored`; discord → null
  export function socialText(p: Platform, stored: string): string;         // website → its domain without `www.`
  export function repairSocials(v: unknown): Socials;                      // unknown keys and invalid values dropped
  // profile.ts
  export const BIO_MAX = 80;
  export const AVATAR_HOSTS = ['cdn.discordapp.com', 'lh3.googleusercontent.com', 'avatars.githubusercontent.com'] as const;
  export interface SetupCard { mouse: string; dpi: number; cm360: number; gameId: string | null }
  export interface FinderCard { state: 'found' | 'edge' | 'flat'; cm360: number }
  export interface PublicProfile { id: string; handle: string; avatarUrl: string | null; bio: string; country: string | null; socials: Socials; setup: SetupCard | null; finder: FinderCard | null; createdAt: string }
  export interface OwnProfile extends PublicProfile { showSetup: boolean; showFinder: boolean; handleChangedAt: string | null }
  export type ProfilePatch = Partial<Pick<OwnProfile, 'handle' | 'bio' | 'country' | 'socials' | 'setup' | 'finder' | 'showSetup' | 'showFinder'>>;
  export function cleanBio(input: string): string | null;   // control characters and newlines → one space, trimmed; null past 80 code points
  export function avatarOk(url: string | null): boolean;    // null, or https on exactly one of AVATAR_HOSTS
  export function setupCardOf(s: Settings): SetupCard;      // active mouse; name cut to 32 characters
  export function finderCardOf(sessions: readonly FinderSession[]): FinderCard | null; // the newest current-rules session's result
  export function avatarTint(handle: string): string;       // FNV-1a of the handle picks one of theme green, blue, yellow, purple, cyan, orange
  // countries.ts
  export const COUNTRY_CODES: readonly string[];            // lowercase ISO 3166-1 alpha-2, one per file in public/flags
  export function countryName(code: string): string;        // Intl.DisplayNames('en', region), lowercased; the code itself if unknown
  ```
- Reserved list (exact): `about account admin administrator aimver anonymous api auth boards check custom delete deleted dev edit everyone finder guest help here history home index leaderboard leaderboards login logout mod moderator new null official owner play profile root run settings signin signout signup staff support system test undefined user users www`.
- Social forms:

  | platform | accepted input | stored | stored must match | link |
  |---|---|---|---|---|
  | x | `name`, `@name`, `x.com/name`, `twitter.com/name` (any scheme, `www.`, query ignored) | name | `^[A-Za-z0-9_]{1,15}$` | `https://x.com/<name>` |
  | twitch | `name`, `twitch.tv/name` | lowercased | `^[a-z0-9_]{3,25}$` | `https://twitch.tv/<name>` |
  | youtube | `@name`, `name`, `youtube.com/@name` | name | `^[A-Za-z0-9._-]{3,30}$` | `https://youtube.com/@<name>` |
  | discord | a username | lowercased | `^[a-z0-9._]{2,32}$` | none: text with a copy action |
  | tiktok | `@name`, `name`, `tiktok.com/@name` | name | `^[A-Za-z0-9._]{2,24}$` | `https://tiktok.com/@<name>` |
  | kovaaks | `steamcommunity.com/id/<v>`, `steamcommunity.com/profiles/<17 digits>`, or either bare | `<v>` or the digits | `^[A-Za-z0-9_-]{2,32}$` | 17 digits → `https://steamcommunity.com/profiles/<digits>`, else `https://steamcommunity.com/id/<v>` |
  | website | an https URL, or a bare domain (taken as https) | `URL.href`, at most 100 characters | protocol `https:`, no username, password or port, hostname matches `^[a-z0-9.-]+$` and holds a dot | itself |

  A URL given for one platform with another site's host is invalid.

- [ ] **Step 1: Vendor the flags.** In the scratchpad: `npm pack flag-icons@7`, unpack, copy `flags/4x3/??.svg` to `public/flags/` and `LICENSE` to `public/flags/LICENSE`. Delete `eu.svg` and `un.svg` and any file whose code `Intl.DisplayNames` does not name. Nothing is installed; package.json is not touched.
- [ ] **Step 2: Failing tests.**
  - handle: `abc`, `a_b_c`, `player_123456789a` (16) pass `HANDLE_RE`; `ab`, 17 characters, `Abc`, `a-b`, `a b`, `ａｄｍｉｎ` (full width), `admın` (dotless i), `''` give `'invalid'`; `normaliseHandle('  AbC ') === 'abc'`; `handleError` of `admin`, `aimver`, `null`, `support`, `leaderboards` is `'taken'`; every reserved entry matches `HANDLE_RE`; `handleChangeAllowedAt(null) === 0`; `handleChangeAllowedAt('2026-12-01T00:00:00.000Z') === Date.parse('2026-12-31T00:00:00.000Z')`.
  - socials (table-driven): `('x','@Jack')→'Jack'`; `('x','https://twitter.com/jack?s=20')→'jack'`; `('x','https://evil.com/jack')→null`; `('x','a/../b')→null`; `('twitch','Twitch.tv/Shroud')→'shroud'`; `('youtube','youtube.com/@mkbhd')→'mkbhd'`; `('youtube','youtube.com/channel/UCxyz')→null`; `('discord','Some.User')→'some.user'`; `('discord','user#1234')→null`; `('kovaaks','https://steamcommunity.com/profiles/76561198000000000/')→'76561198000000000'` with link `https://steamcommunity.com/profiles/76561198000000000`; `('kovaaks','steamcommunity.com/id/gabe')→'gabe'` with link `https://steamcommunity.com/id/gabe`; website: `'example.com'→'https://example.com/'`, `'https://www.example.com/a?b=1'` kept and `socialText` is `'example.com'`; `'http://example.com'`, `'https://u:p@example.com'`, `'https://example.com:8080'`, `'javascript:alert(1)'`, `'https://localhost'`, a 101-character URL all `null`. `socialLink('x','../evil') === null`. `repairSocials({ x: 'ok_name', twitch: 'a b', evil: 'x', website: 'http://a.b' })` equals `{ x: 'ok_name' }`.
  - profile: `cleanBio` of 80 characters passes, 81 is `null`, `'a\nb\u0000c'` is `'a b c'`, 40 astral emoji count 40; `avatarOk(null)`, `avatarOk('https://cdn.discordapp.com/avatars/1/a.png')` true; `'https://cdn.discordapp.com.evil.com/a.png'`, `'http://cdn.discordapp.com/a.png'`, `'https://evil.com/x'` false; `setupCardOf(DEFAULT_SETTINGS)` equals `{ mouse: 'mouse', dpi: 800, cm360: 34, gameId: null }`; `finderCardOf([])` is `null`; the newest current-rules session with `result { state: 'found', cm360: 34.04 }` gives `{ state: 'found', cm360: 34.04 }`; a newer session of an older `FINDER_RULES` is ignored; `avatarTint` is stable for a handle and always one of the six colours.
  - countries: at least 240 codes, all `^[a-z]{2}$`, unique, each with `public/flags/<code>.svg` on disk; `countryName('us') === 'united states'`.
- [ ] **Step 3:** `npx vitest run src/account` → FAIL (modules missing).
- [ ] **Step 4:** Implement. `parseSocial` strips scheme, `www.`, a leading `@`, query and trailing slash, then checks the host (when one was given) and the stored pattern.
- [ ] **Step 5:** Tests pass. Commit `feat(account): handle, socials and profile field rules; flag files`.

### Task 2: Log wire format, gzip and the microsecond clock

**Files:**
- Create: `src/account/wire.ts`, `src/account/gzip.ts`, `src/account/testing.ts`
- Modify: `src/game/session.ts` (`SessionOptions`, `runTime` in `startTask`)
- Test: `src/account/wire.test.ts`, `src/account/gzip.test.ts`, `src/game/session.test.ts`

**Interfaces:**
- Consumes: `RunLog`, `LogWriter`, `Run`, `replay`, `anglesTo`, `mulberry32`, `resolveParams`, `trackingAim` (`src/sim`); `summaryOf` (`src/game/setup.ts`); `DEFAULT_SETTINGS` (`src/store`).
- Produces:
  ```ts
  // wire.ts
  export const WIRE_MAGIC = 'AVL1';
  export const MAX_EVENTS = 1_000_000;
  export const MAX_CFG_BYTES = 4096;
  export class LogFormatError extends Error {}
  /** null when a time is negative, decreasing, not finite or off the microsecond grid (Math.round(t * 1000) / 1000 !== t), or n > MAX_EVENTS. */
  export function encodeLog(log: RunLog): Uint8Array | null;
  /** Throws LogFormatError on anything but one whole log. Checks a claimed count against MAX_EVENTS and the bytes left before allocating. */
  export function decodeLog(bytes: Uint8Array): RunLog;
  // gzip.ts — CompressionStream / DecompressionStream, present in browsers and Node
  export class GzipError extends Error {}
  export function gzip(bytes: Uint8Array): Promise<Uint8Array>;
  export function gunzipCapped(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array>; // rejects once output passes maxBytes, or on a corrupt stream
  // testing.ts — builders for tests only
  export function runCfg(drill: DrillId, durationMs: number, seed: number): RunConfig;                  // degPerCount of DEFAULT_SETTINGS, params: resolveParams(drill), as the play page builds it
  export function summaryFor(run: { log: RunLog; result: RunResult }, over?: Partial<RunSummary>): RunSummary; // summaryOf under DEFAULT_SETTINGS with a random UUID
  export function perfectRun(cfg: RunConfig, gapMs: number): { log: RunLog; result: RunResult };       // one move onto a target then a click, every gapMs, from a mirror Run (the pattern of e2e/helpers.ts firstStepHits)
  export function humanRun(cfg: RunConfig, seed?: number): { log: RunLog; result: RunResult };          // each flick in 3 to 6 unequal moves, 180 to 320 ms per kill, about 10% misses; tracking follows trackingAim with jitter
  export function mouseNoise(hz: number, ms: number, clicks: number): RunLog;                           // moves of ±3 counts every 1e6 / hz microseconds, for size tests
  // session.ts
  // SessionOptions gains: microClock?: boolean — run time is Math.round(t * 1000) / 1000 before it is logged or applied. Default false.
  ```
- Layout: bytes `AVL1`; varuint cfg length; cfg as UTF-8 JSON (an object, at most `MAX_CFG_BYTES`); varuint n; then n events, each a varuint `dtUs * 2 + kind` (dtUs: whole microseconds since the previous event, the first since 0) followed, for kind 0 only, by zig-zag varints dx and dy. Nothing after the last event. Varints are LEB128, at most 5 bytes, decoded with arithmetic (no 32-bit shifts past bit 28). Decoded time is `usTotal / 1000`.

- [ ] **Step 1: Failing tests.**
  - wire: for each of the five drills, `decodeLog(encodeLog(humanRun(cfg).log)!)` has the same cfg, n and arrays (`t` compared with `===`), and `replay` of it deep-equals `replay` of the original. A time of `0.1 + 0.2`, a decreasing time and `NaN` each give `null`. `dx = 2147483647`, `dy = -2147483648` and a gap of 120000 ms round-trip. Malformed input throws `LogFormatError`: wrong magic; every proper prefix of a small valid blob; one trailing byte; a count of 2^31 with 3 bytes left; a 6-byte varint; cfg that is JSON `[]` or not JSON; cfg longer than 4096 bytes. A kind 1 event reads no dx or dy.
  - sizes: `encodeLog(mouseNoise(8000, 60000, 300))` is under 2.2 MB and its gzip under 4 MiB; `mouseNoise(1000, 60000, 300)` gzipped is logged with `console.info` and asserted under 400 KB (put the measured number in the task report: the spec expects about 150 KB).
  - gzip: round trip of random bytes; `gunzipCapped(await gzip(new Uint8Array(16 * 1048576 + 1)), 16 * 1048576)` rejects with `GzipError`; garbage rejects.
  - session (`microClock: true`, `start: 'now'`, `freshLock: false` so no first sample is dropped, session opened at `now() = 1000.1`): a move stamped 1004.1 is logged at exactly `4`; every logged time satisfies `Math.round(t * 1000) / 1000 === t`; `encodeLog(end.log)` is not null; `end.result` deep-equals `replay(end.log)`. Same input without `microClock`: the logged time is `1004.1 - 1000.1` (today's behaviour, pinned).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. In `startTask`, `runTime` rounds `ts - startTs` when `opts.microClock`; `startSession` passes the option through. Nothing else in the session changes.
- [ ] **Step 4:** Tests pass; `npx vitest run src/game src/sim src/finder` unchanged.
- [ ] **Step 5:** Commit `feat(account): compact log wire format and gzip; optional microsecond run clock`.

### Task 3: Boards, UTC periods, ranks

**Files:**
- Create: `src/account/boards.ts`, `src/account/periods.ts`
- Test: `src/account/boards.test.ts`, `src/account/periods.test.ts`

**Interfaces:**
- Consumes: `DrillId`, `CLUSTERS_CAP_MS`, `DEFAULT_PARAMS` (`src/sim`).
- Produces:
  ```ts
  // boards.ts
  export interface Board { drill: DrillId; durationMs: number }
  export const BOARD_LENGTHS = [15000, 30000, 60000] as const;
  export const BOARDS: readonly Board[];  // gridshot, flicks, precision, tracking at 15, 30, 60 s, then clusters at CLUSTERS_CAP_MS: 13
  export function isBoard(b: { drill: string; durationMs: number }): b is Board;
  export function boardSegments(b: Board): string[];  // ['gridshot', '30']; ['clusters', '150']
  export function parseBoard(segments: readonly string[] | undefined, fallbackMs: number): Board | null;
  export const PAGE_SIZE = 100;
  export interface RankableRun { userId: string; runId: string; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean }
  export interface RankedRun extends RankableRun { rank: number }
  /** One row per player: their best by (score desc, at asc, runId asc), ranked from 1 in that same order. Runs before `since` are left out; a run at `since` counts. */
  export function rankRuns(runs: readonly RankableRun[], since: string | null): RankedRun[];
  export function topPercent(rank: number, total: number): number;  // Math.max(1, Math.ceil((100 * rank) / total))
  // periods.ts
  export const PERIODS = ['all', 'week', 'today'] as const;
  export type Period = (typeof PERIODS)[number];
  export const PERIOD_LABEL: Record<Period, string>;  // 'all time', 'this week', 'today'
  export function parsePeriod(v: string | null): Period;  // anything else → 'all'
  export function periodStart(p: Period, now: Date): string | null;  // ISO; week: Monday 00:00 UTC; today: 00:00 UTC; all: null
  ```

- [ ] **Step 1: Failing tests.**
  - `BOARDS.length === 13`; `isBoard({ drill: 'gridshot', durationMs: 30000 })`; not `{ gridshot, 10000 }`, `{ clusters, 30000 }`, `{ nope, 30000 }`.
  - `parseBoard(['gridshot', '30'], 60000)` → gridshot 30000; `[]` and `undefined` → gridshot at 60000; `['flicks']` → flicks at the fallback; `['clusters']` and `['clusters', '150']` → clusters at `CLUSTERS_CAP_MS`; `['gridshot', '45']`, `['nope']`, `['gridshot', '30', 'x']` → `null`. `boardSegments` round-trips through `parseBoard` for all 13.
  - `rankRuns`: two runs of one player keep the higher; equal scores rank the earlier `at` first, then the smaller `runId`; `since` drops earlier runs and keeps one exactly at it; ranks are 1..n with no gaps.
  - `topPercent(1, 1) === 1`, `(12, 400) === 3`, `(400, 400) === 100`, `(1, 1000) === 1`.
  - `periodStart('week', new Date('2026-12-06T23:59:59.999Z')) === '2026-11-30T00:00:00.000Z'`; at `'2026-12-07T00:00:00.000Z'` → that instant; `('today', new Date('2026-12-04T13:05:00Z')) === '2026-12-04T00:00:00.000Z'`; `('all', …) === null`; `parsePeriod('week') === 'week'`, `parsePeriod('x') === 'all'`, `parsePeriod(null) === 'all'`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(account): boards, utc periods and rank maths`.

### Task 4: Eligibility, shape checks, replay verification, plausibility

**Files:**
- Create: `src/account/summary.ts`, `src/account/verify.ts`, `src/account/plausibility.ts`
- Test: `src/account/summary.test.ts`, `src/account/verify.test.ts`, `src/account/plausibility.test.ts`

**Interfaces:**
- Consumes: `isBoard` (Task 3); `perfectRun`, `humanRun` (Task 2); `replay`, `resolveParams`, `resolveModifiers`, `NO_MODIFIERS`, `RULES_VERSION` (`src/sim`); `analyzeRun` (`src/stats`); `degPerCount` (`src/sens`); `DPI_MIN`, `DPI_MAX`, `CM360_MIN`, `CM360_MAX` (`src/app/settings/bounds.ts`); `RunSummary`, `summaryOf` field rules (`src/store`, `src/game/setup.ts`).
- Produces:
  ```ts
  // summary.ts
  /** Every field type-checked; id a UUID; numbers finite; mouseName at most 64 and gameId at most 32 characters; unknown keys and `firstClusters` dropped. */
  export function parseRunSummary(v: unknown): RunSummary | null;
  // verify.ts
  export const EVENTS_PER_SEC_AVG = 8000;
  export const EVENTS_PER_SEC_PEAK = 16000;
  export const LATE_EVENT_MS = 1000;
  export type Ineligible = 'drill' | 'length' | 'params' | 'modifiers' | 'rules' | 'playlist' | 'sens';
  export type BadShape = 'arrays' | 'kind' | 'times' | 'late' | 'rate' | 'peak';
  export interface Numbers { score: number; hits: number; shots: number; accuracy: number; endedAtMs: number }
  export type VerifyFailure = { kind: 'ineligible'; why: Ineligible } | { kind: 'shape'; why: BadShape } | { kind: 'mismatch'; submitted: Numbers; replayed: Numbers };
  export function ineligible(summary: RunSummary, cfg: RunConfig): Ineligible | null;
  export function badShape(log: RunLog): BadShape | null;
  /** On success `summary` is the submitted one with drill, durationMs and seed from the log's cfg and score, hits, shots, accuracy, endedAtMs (only when early) and clusters' total recomputed. */
  export function verifyRun(summary: RunSummary, log: RunLog): { ok: true; summary: RunSummary; result: RunResult } | { ok: false; failure: VerifyFailure };
  // plausibility.ts
  export const REACTION_MS = 80; export const REACTION_MIN_KILLS = 10; export const NO_INPUT_STREAK = 5; export const UNIFORM_MIN_MOVES = 100; export const HOLD_OVER_TOP = 1.1;
  export type Inhuman = 'reaction' | 'no_input' | 'uniform';
  export interface InputStats { killTimes: number[]; killMs: number[]; moveTimes: number[]; moveSizes: [number, number][] }
  export function inputStats(log: RunLog): InputStats;               // from analyzeRun(log).kills and the log's move events
  export function inhumanFrom(s: InputStats): Inhuman | null;
  export function inhuman(log: RunLog): Inhuman | null;              // inhumanFrom(inputStats(log))
  export function beatsTopTooFar(score: number, top: number | null): boolean; // top !== null && top > 0 && score > top * 1.1
  ```
- Eligibility, in this order: `drill` (summary and cfg drill differ, or seeds differ); `length` (not a board, or durations differ); `params` (`cfg.params` missing, a key outside the drill's defaults, or any default key whose value is not `===` that of `resolveParams(drill)`); `modifiers` (`resolveModifiers(drill, cfg.modifiers)` is not deep-equal to `NO_MODIFIERS`); `rules` (`summary.rules !== RULES_VERSION`); `playlist` (`summary.playlistId !== undefined`); `sens` (`cfg.degPerCount` not finite and positive, dpi or cm360 outside the settings bounds, or `|degPerCount(summary.cm360, summary.dpi) - cfg.degPerCount| > 1e-9 * cfg.degPerCount`).
- Shape, in this order: `arrays` (a typed array shorter than n); `kind` (a kind other than 0 or 1, or a click with dx or dy not 0); `times` (not finite, negative or decreasing); `late` (a time past `durationMs + 1000`, or more than one event at or after `durationMs`); `rate` (n over `8000 * durationMs / 1000`); `peak` (more than 16000 events in any window `[t, t + 1000)`, two-pointer scan).
- Mismatch: score, hits, shots and accuracy compared with `===` against `replay(log)`; when the replay ended early, `summary.endedAtMs` must equal it.
- Plausibility, checked in the order reaction, no_input, uniform: `killMs` is `flickMs` for flicks (nulls left out) and `gapMs` for other clicking drills (a first kill at time 0 left out); tracking has none. `reaction`: 10 or more values with a median under 80. `no_input`: 5 or more kills in a row with no move event after the previous kill and up to this one. `uniform`: 100 or more move events with time above 0, all with the same `|dx|` and the same `|dy|`.

- [ ] **Step 1: Failing tests.**
  - summary: a `summaryOf` result round-trips; missing `score`, a string `dpi`, `NaN` accuracy, a non-UUID id, a 65-character mouseName each give `null`; an extra key is dropped.
  - verify, honest: for each of the 13 boards `verifyRun(summaryFor(humanRun(cfg)), log)` is ok and its summary's numbers equal `replay(log)`. Clusters cleared early (`perfectRun` at 120 ms) verifies with `endedAtMs` set and under the cap.
  - verify, refused: score + 1 → mismatch (both number sets returned); one hit's click removed from the log → mismatch; `params.radius` 0.6 → `params`; a first-clusters key added to params → `params`; `modifiers: { suddenDeath: true }` → `modifiers`; `rules: 4` → `rules`; `playlistId: 'p'` → `playlist`; `durationMs: 10000` → `length`; summary `cm360: 30` with a cfg built from 34 → `sens`; summary seed differing from cfg seed → `drill`.
  - shape: n above the average budget → `rate`; 16001 events inside one second of a 60 s run → `peak`; a decreasing time → `times`; two events past the end → `late`; a time of `durationMs + 1001` → `late`; kind 2 → `kind`.
  - plausibility (`inhumanFrom`): 10 values with median 79.9 → `reaction`; median 80 → `null`; 9 values → `null`; a streak of 4 kills without moves → `null`, 5 → `no_input`; 100 identical moves → `uniform`, 99 → `null`, 100 with one different → `null`. `inhuman(perfectRun(gridshot 30 s, 50).log) === 'reaction'`; `inhuman(humanRun(cfg).log) === null` for all five drills. `beatsTopTooFar(111, 100)` true; `(110, 100)`, `(5, null)`, `(5, 0)` false.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(account): run eligibility, log shape checks, replay verification and plausibility checks`.

---

# Phase 2 — The backend interface and the fake

### Task 5: Backend interface, selection, and the fake's accounts and sync storage

**Files:**
- Create: `src/account/backend.ts`, `src/account/client.ts`, `src/account/fake/state.ts`, `src/account/fake/backend.ts`, `src/account/contract.ts`
- Test: `src/account/client.test.ts`, `src/account/fake/backend.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4; `Ticket` is declared here as a type and implemented in Task 9.
- Produces:
  ```ts
  // backend.ts
  export type Provider = 'discord' | 'google' | 'github';
  export const PROVIDERS: readonly Provider[];                       // in this order
  export type Res<T, E extends string = never> = { ok: true; data: T } | { ok: false; error: 'offline' | 'failed' | E };
  export interface SessionUser { id: string; avatarUrl: string | null }
  export interface Ticket { id: string; uid: string; drill: DrillId; durationMs: number; seed: number; iat: number; sig: string }
  export type DocKind = 'settings' | 'finder' | 'preset' | 'playlist';
  export interface Doc { kind: DocKind; id: string; data: unknown; changedAt: string; deleted: boolean }
  export interface RunRow { summary: RunSummary; verified: boolean; held: boolean; logPath: string | null }
  export interface Page<T> { rows: T[]; cursor: string | null }      // at most 1000 rows; pass cursor back until rows is empty
  export interface BoardRow { rank: number; userId: string; handle: string; avatarUrl: string | null; country: string | null; runId: string; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean }
  export interface BestRow { board: Board; rank: number; total: number; runId: string; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean }
  export interface RecentRow { runId: string; board: Board; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean; held: boolean }
  export interface ProfilePage { profile: PublicProfile; runs: number; playedMs: number; drills: number }
  export interface PublicRun { userId: string; handle: string; summary: RunSummary; logPath: string | null }
  export type Reason = 'ticket_used' | 'ticket_mismatch' | 'bad_log' | 'too_soon' | 'expired' | 'banned' | 'mismatch' | 'over_top' | `ineligible:${Ineligible}` | `shape:${BadShape}` | `inhuman:${Inhuman}`;
  export interface SubmitResult { status: 'verified' | 'held' | 'unverified'; reason: Reason | null; rank: number | null; total: number | null; logStored: boolean }
  export interface AccountExport { profile: OwnProfile | null; runs: RunRow[]; docs: Doc[]; submissions: unknown[] }
  export interface Backend {
    readonly kind: 'fake' | 'supabase';
    session(): Promise<SessionUser | null>;
    onSession(cb: (u: SessionUser | null) => void): () => void;
    signIn(provider: Provider): Promise<void>;                        // Supabase: leaves the page; fake: signed in at once
    signOut(): Promise<void>;
    ownProfile(): Promise<Res<OwnProfile | null>>;
    claimHandle(handle: string): Promise<Res<OwnProfile, 'taken' | 'invalid'>>;
    updateProfile(patch: ProfilePatch): Promise<Res<OwnProfile, 'taken' | 'invalid' | 'cooldown'>>;
    profile(handle: string): Promise<Res<ProfilePage | null>>;
    bests(userId: string): Promise<Res<BestRow[]>>;
    activity(userId: string, sinceDay: string): Promise<Res<{ day: string; runs: number }[]>>;
    recent(userId: string): Promise<Res<RecentRow[]>>;
    series(userId: string, board: Board): Promise<Res<number[]>>;
    board(board: Board, since: string | null, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>>;
    boardRank(board: Board, since: string | null, userId: string): Promise<Res<{ row: BoardRow; total: number } | null>>;
    run(userId: string, runId: string): Promise<Res<PublicRun | null>>;
    log(path: string): Promise<Res<Uint8Array | null>>;               // the stored gzip bytes
    pushRuns(runs: readonly RunSummary[]): Promise<Res<null>>;        // insert only, as unverified; an id already there is left alone
    pullRuns(cursor: string | null): Promise<Res<Page<RunRow>>>;
    pushDocs(docs: readonly Doc[]): Promise<Res<null>>;               // a doc not newer (changedAt) than the stored one is ignored
    pullDocs(cursor: string | null): Promise<Res<Page<Doc>>>;
    tickets(board: Board, count: number): Promise<Res<Ticket[]>>;
    submit(summary: RunSummary, ticket: Ticket, logGz: Uint8Array): Promise<Res<SubmitResult, 'too_fast' | 'daily_cap'>>;
    exportAll(): Promise<Res<AccountExport>>;
    deleteAccount(): Promise<Res<null>>;
  }
  // client.ts
  export const FAKE_FLAG_KEY = 'aimver.backend';   // localStorage value 'fake'
  export const FAKE_STATE_KEY = 'aimver.fake.v1';
  export function backendChoice(e: { production: boolean; flag: string | null; url: string | undefined; key: string | undefined }): 'fake' | 'supabase' | null;
  export function loadBackend(): Promise<Backend | null>;  // memoised; each implementation behind a dynamic import
  // fake/state.ts
  export interface FakeRun extends RunRow { userId: string; hidden: boolean; updatedAt: string }
  export interface FakeState {
    session: string | null; users: { id: string; avatarUrl: string | null }[];
    profiles: (OwnProfile & { banned: boolean })[]; runs: FakeRun[]; docs: (Doc & { userId: string; updatedAt: string })[];
    logs: Record<string, string>;                                     // path → base64 of the gzip bytes
    submissions: { ticketId: string; userId: string; runId: string; at: number; outcome: SubmitResult | null; detail: unknown }[];
    offline: boolean; delayMs: number; skewMs: number; pageCap: number;  // pageCap 1000
  }
  export function emptyState(): FakeState;
  // fake/backend.ts
  export class FakeBackend implements Backend { constructor(storage: Pick<Storage, 'getItem' | 'setItem'>); }
  // In a browser the fake also sets window.__aimverFake = { get(): FakeState; set(patch: Partial<FakeState>): void; advance(ms: number): void /* skewMs += ms */ }.
  // contract.ts
  export interface ContractRig { backend: Backend; signInAs(n: 1 | 2): Promise<void>; signOut(): Promise<void> }
  export function backendContract(name: string, rig: () => Promise<ContractRig>): void;  // registers vitest tests
  ```
- The fake reads its state from storage at the start of every call and writes it back at the end, so a reload or a second page sees the same account. With `offline` every method answers `{ ok: false, error: 'offline' }`; `delayMs` delays every answer; the fake's clock is `Date.now() + skewMs`. `signIn` signs in as one fixed UUID per provider (the user is created on first use). Every id the fake makes is a UUID, as the database's are. `tickets`, `submit`, `board`, `profile` and the other public reads answer `failed` until Tasks 6, 9 and 10 fill them in.
- `backendChoice`: `'fake'` when not production and the flag is `'fake'`; else `'supabase'` when url and key are both non-empty; else `null`. In `loadBackend` the fake's import sits behind `process.env.NODE_ENV !== 'production'` so a production bundle cannot hold it.
- Cursor format: `<updatedAt ISO>|<id>` (docs: `<updatedAt>|<kind>:<id>`), rows ordered by that pair.

- [ ] **Step 1: Failing tests.**
  - client: `backendChoice` for the six combinations of production, flag and keys; production with the flag set is never `'fake'`.
  - `backendContract('fake', …)` with a `Map`-backed storage, in `fake/backend.test.ts`. The suite registers:
    - `signed out reads no private data`: `ownProfile`, `pullRuns`, `pullDocs` are `failed` or empty before sign-in.
    - `claims a handle`: ok; the same handle from user 2 → `taken`; `'ab'` → `invalid`; `'admin'` → `taken`; a second claim by user 1 is refused (not ok, whichever error).
    - `updates a profile`: bio, country and socials saved; socials pass through `repairSocials`; a bio of 81 characters → `invalid`; country `'zz1'` → `invalid`.
    - `handle change has a 30 day cooldown`: the first change is ok and sets `handleChangedAt`; a second → `cooldown`.
    - `docs round trip`: push then pull returns them; an older `changedAt` pushed later does not replace the newer; a tombstone (`deleted: true`) replaces the doc; user 2 pulls none of user 1's docs.
    - `runs are insert only`: a pushed run pulls back unverified; pushing the same id with another score changes nothing.
    - `pull pages past 1000`: 1001 runs pushed in batches come back over successive `pullRuns` calls with 1001 distinct ids and a final empty page (Review Focus 3).
    - `export holds everything and no email`: profile, runs and docs present; `JSON.stringify(data)` does not contain `email`.
    - `delete removes the account`: afterwards `session()` is null and, signed in again through the rig (which may have to make the user anew), the profile is null and both pulls are empty.
  - fake only: state survives a new `FakeBackend` on the same storage; `offline` gives `offline` from every method; `advance(5000)` moves the fake clock.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(account): backend interface, backend selection and the fake's accounts and sync storage`.

### Task 6: The fake's public reads and fixtures

**Files:**
- Create: `src/account/fake/fixtures.ts`
- Modify: `src/account/fake/backend.ts`, `src/account/contract.ts`
- Test: `src/account/fake/reads.test.ts`

**Interfaces:**
- Consumes: `rankRuns`, `PAGE_SIZE`, `BOARDS` (Task 3); `FakeState` (Task 5).
- Produces:
  ```ts
  // fixtures.ts
  /** Deterministic (mulberry32(7)): 120 players (handles and countries set, no avatar URLs; every id UUID-shaped, drawn from the same generator); `demo` (every social, country 'us', a bio, setup, finder, runs on all 13 boards, ranked inside the top 10 on gridshot 30 s); `empty` (a profile, no runs); `quiet` (show_setup and show_finder off); verified runs spread over the 52 weeks before `now` with some today and this week; one held run, one hidden run and one banned player, each of which would be #1 on gridshot 30 s. No logs. About 1500 runs, under 1 MB as JSON. Players and scores do not depend on `now`; only the dates do. */
  export function fixtureState(now: number): FakeState;
  export const FIXTURE_NOW = Date.parse('2026-12-04T12:00:00.000Z');
  ```
- The fake's `board`, `boardRank`, `profile`, `bests`, `activity`, `recent`, `series`, `run`, `log` now answer from state by the rules below; the same rules are the SQL functions' (Task 8), and Task 8 compares the two on this fixture.
  - A board counts runs that are verified, not held, not hidden, of players with a profile who are not banned.
  - `profile(handle)` lowercases its argument; `setup` and `finder` are null when the player hid them; `runs`, `playedMs` (`endedAtMs ?? durationMs` summed) and `drills` (distinct) count every run of the player, verified or not.
  - `bests` and `series` use board-counted runs only; `series` is oldest first, the newest 200.
  - `recent` is the newest 10 verified, not hidden runs; a held one is included, marked, only when the caller is that player.
  - `activity` counts every run per UTC day from `sinceDay`.
  - `run` answers only for a board-counted run; `log(path)` returns the stored bytes or null.

- [ ] **Step 1: Failing tests** on `fixtureState(FIXTURE_NOW)`:
  - gridshot 30 s, all time: page 1 has 100 rows ranked 1..100 with scores not increasing; page 2 holds the rest; `total` equals the number of players with a counted run there; the held, hidden and banned top scores are absent.
  - `week` and `today` (from `periodStart`) return subsets, each row's `at` inside the period.
  - `boardRank` for the player ranked 105 returns rank 105 and the same total; for a player with no run there, null.
  - `profile('DEMO')` resolves; `profile('nobody')` is ok with null; `quiet` has null setup and finder; `demo`'s counts include an unverified run added to the state.
  - `bests` for `demo` has 13 rows with ranks; an unverified higher score changes none of them.
  - `recent` returns at most 10, newest first; signed in as the held run's owner, it is included with `held: true`; signed out it is not.
  - After `updateProfile({ handle: 'renamed' })` by a signed-in fixture player: `profile(old)` is null, `profile('renamed')` resolves, and that player's board row shows `renamed` (Review Focus 5).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; add the read cases that need no fixture to `backendContract` (`a verified run appears on its board` is added in Task 10, when the fake can verify).
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(account): the fake's boards and profile reads, with fixtures`.

---

# Phase 3 — Database

### Task 7: Schema and row-level security, tested in PGlite

**Files:**
- Create: `supabase/migrations/20261204000001_schema.sql`, `supabase/tests/stub.sql`, `supabase/tests/harness.ts`, `supabase/tests/schema.test.ts`
- Modify: `package.json` (devDependency `@electric-sql/pglite`), `vitest.config.mts` (`include` gains `'supabase/tests/**/*.test.ts'`)

**Interfaces:**
- Consumes: `RESERVED_HANDLES`, `AVATAR_HOSTS` (Task 1).
- Produces:
  ```ts
  // harness.ts
  export interface Db {
    sql<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;   // as the superuser
    as<T>(who: { role: 'anon' | 'authenticated' | 'service_role'; uid?: string }, fn: (q: Db['sql']) => Promise<T>): Promise<T>; // one transaction: set_config('request.jwt.claim.sub', uid, true); set local role
    addUser(): Promise<string>;                                                          // a row in auth.users; returns its id
    reset(): Promise<void>;                                                              // truncates every table
  }
  export function openDb(): Promise<Db>;  // PGlite in memory: stub.sql, then every file of supabase/migrations in name order
  ```
- `stub.sql` stands in for what Supabase provides: roles `anon`, `authenticated`, `service_role` (the last with `bypassrls`); schema `auth` with `users (id uuid primary key)` and `auth.uid()` returning `nullif(current_setting('request.jwt.claim.sub', true), '')::uuid`; schema `storage` with `buckets (id text primary key, name text, public boolean, file_size_limit bigint)` and an empty `objects`; and Supabase's defaults: usage on `public` and all privileges on its tables, sequences and functions (present and future, via `alter default privileges`) for the three roles. The migrations must therefore revoke what a role must not have.
- Schema:
  ```sql
  create table public.reserved_handles (handle text primary key);   -- seeded from RESERVED_HANDLES
  create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    handle text not null unique check (handle ~ '^[a-z0-9_]{3,16}$'),
    avatar_url text check (avatar_url is null or avatar_url ~ '^https://(cdn\.discordapp\.com|lh3\.googleusercontent\.com|avatars\.githubusercontent\.com)/'),
    bio text not null default '' check (char_length(bio) <= 80),
    country text check (country ~ '^[a-z]{2}$'),
    socials jsonb not null default '{}' check (octet_length(socials::text) <= 2048),
    setup jsonb check (octet_length(setup::text) <= 1024),
    finder jsonb check (octet_length(finder::text) <= 256),
    show_setup boolean not null default true,
    show_finder boolean not null default true,
    handle_changed_at timestamptz,
    banned boolean not null default false,
    created_at timestamptz not null default now()
  );
  create table public.runs (
    user_id uuid not null references auth.users (id) on delete cascade,
    id uuid not null,
    at timestamptz not null,
    drill text not null check (drill in ('gridshot', 'flicks', 'precision', 'tracking', 'clusters')),
    duration_ms integer not null check (duration_ms between 1 and 600000),
    played_ms integer not null check (played_ms between 0 and 600000),
    score double precision not null,
    accuracy double precision not null,
    cm360 double precision not null,
    data jsonb not null check (octet_length(data::text) <= 4096),   -- the whole RunSummary
    verified boolean not null default false,
    held boolean not null default false,
    hidden boolean not null default false,
    log_path text,
    updated_at timestamptz not null default now(),
    primary key (user_id, id)
  );
  create index runs_board on public.runs (drill, duration_ms, score desc) where verified and not held and not hidden;
  create index runs_pull on public.runs (user_id, updated_at, id);
  create table public.docs (
    user_id uuid not null references auth.users (id) on delete cascade,
    kind text not null check (kind in ('settings', 'finder', 'preset', 'playlist')),
    id text not null check (char_length(id) between 1 and 64),
    data jsonb not null check (octet_length(data::text) <= 524288),
    changed_at timestamptz not null,
    deleted boolean not null default false,
    updated_at timestamptz not null default now(),
    primary key (user_id, kind, id)
  );
  create index docs_pull on public.docs (user_id, updated_at, kind, id);
  create table public.submissions (
    ticket_id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    run_id uuid not null,
    at timestamptz not null default now(),
    outcome jsonb,   -- null while pending, then the SubmitResult
    detail jsonb     -- for a mismatch: both number sets and the user agent
  );
  create index submissions_user on public.submissions (user_id, at desc);
  ```
- Triggers: `profiles` before insert or update of `handle`: a handle in `reserved_handles` raises `handle_reserved`; an update that changes the handle within 30 days of `handle_changed_at` raises `handle_cooldown`, otherwise sets `handle_changed_at = now()`. `runs` and `docs` before insert or update: `updated_at = now()`. `docs` before update: a row whose new `changed_at` is not later than the stored one is skipped (`return null`). Before insert: more than 100000 runs or 2000 docs for the user raises `quota`.
- Row-level security on all five tables. Privileges are revoked from `anon` and `authenticated`, then granted exactly:
  - `profiles`: `authenticated` may select, insert (`id`, `handle`, `avatar_url`) and update (`handle`, `avatar_url`, `bio`, `country`, `socials`, `setup`, `finder`, `show_setup`, `show_finder`), each policy `id = auth.uid()`.
  - `runs`: `authenticated` may select where `user_id = auth.uid()` and insert with check `user_id = auth.uid() and not verified and not held and not hidden and log_path is null`. No update, no delete.
  - `docs`: `authenticated` may select, insert and update where `user_id = auth.uid()`. No delete.
  - `submissions`: `authenticated` may select where `user_id = auth.uid()`.
  - `reserved_handles`: nothing.
  - `anon` gets nothing on any table; public reads are Task 8's functions.

- [ ] **Step 1: Spike.** Add the dev dependency. A first test in `schema.test.ts` proves PGlite can do the job: create a role and a table with one policy, `set local role`, and see a forbidden insert fail. If PGlite cannot switch roles or enforce policies, stop and report; the fallback is to keep `harness.ts`'s `Db` interface and run this same test file in Phase 11 against the real project inside transactions that are rolled back (which would need the controller's approval for a Postgres driver as a dev dependency).
- [ ] **Step 2: Failing tests** (each through `db.as`):
  - `a client cannot insert a verified run`: `verified = true` → row-level security error; also `held = true`, `hidden = true`, a non-null `log_path`, and another user's `user_id`.
  - `a client cannot update or delete a run`: permission denied.
  - `a client reads only its own runs, docs, submissions and profile row`: user 2 selects 0 of user 1's rows in each; `anon` gets permission denied on each table.
  - `a client cannot edit another's profile`: 0 rows updated; its own `banned`, `created_at`, `handle_changed_at` and `id` → permission denied.
  - `handles`: `Admin` and `ab` fail the check; `admin` raises `handle_reserved`; a duplicate fails the unique constraint; a change inside 30 days raises `handle_cooldown`; with `handle_changed_at` set 31 days back by the superuser it succeeds.
  - `avatar hosts`: `https://evil.com/a.png` fails; a Discord CDN URL passes.
  - `docs keep the newest`: an update with an older `changed_at` leaves `data` unchanged; a newer one replaces it; `updated_at` moves only on a real change.
  - `sizes and quotas`: a bio of 81 characters, a doc of 600 KB, and a run `data` of 5 KB fail.
  - `deleting the auth user removes everything`: no row of that user remains in any table.
  - `the reserved list matches the code`: `select handle from reserved_handles` equals `RESERVED_HANDLES`.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Write `stub.sql`, the harness and the migration.
- [ ] **Step 5:** Pass.
- [ ] **Step 6:** Commit `feat(db): accounts schema and row-level security, tested in pglite`.

### Task 8: Board, profile and server functions; the logs bucket

**Files:**
- Create: `supabase/migrations/20261204000002_functions.sql`, `supabase/migrations/20261204000003_storage.sql`, `supabase/tests/functions.test.ts`, `supabase/tests/load.ts`

**Interfaces:**
- Consumes: Task 7's harness; `fixtureState`, `FakeBackend` (Tasks 5, 6); `periodStart` (Task 3).
- Produces (all `security definer`, `set search_path = ''`, names schema-qualified):
  - For `anon` and `authenticated`:
    - `profile_page(p_handle text) returns jsonb` — null when there is none; else `id, handle, avatar_url, bio, country, socials, setup, finder, created_at, runs, played_ms, drills`.
    - `board_page(p_drill text, p_duration_ms integer, p_since timestamptz, p_limit integer, p_offset integer) returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid, score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)` — `p_limit` held to 1..100.
    - `board_rank(p_drill text, p_duration_ms integer, p_since timestamptz, p_user uuid)` — the same columns, 0 or 1 row.
    - `profile_bests(p_user uuid) returns table (drill text, duration_ms integer, rank bigint, total bigint, run_id uuid, score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)`.
    - `profile_activity(p_user uuid, p_since date) returns table (day date, runs integer)`.
    - `profile_recent(p_user uuid) returns table (run_id uuid, drill text, duration_ms integer, score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean, held boolean)`.
    - `profile_series(p_user uuid, p_drill text, p_duration_ms integer) returns table (score double precision)`.
    - `public_run(p_user uuid, p_id uuid) returns jsonb` — `handle, data, log_path`, or null.
  - For `service_role` only (execute revoked from `public`, `anon`, `authenticated`):
    - `submit_guard(p_user uuid, p_ticket uuid, p_run uuid) returns text` — under `pg_advisory_xact_lock` on the user: the ticket already recorded for this user and run → `'done'` when its outcome is set, `'ok'` when still pending; recorded for anything else → `'ticket_used'`; another submission by the user in the last 2 seconds → `'too_fast'`; 1000 or more in the last 24 hours → `'daily_cap'`; otherwise inserts the pending row → `'ok'`.
    - `submit_finish(p_ticket uuid, p_outcome jsonb, p_detail jsonb) returns void`.
    - `server_write_run(p_user uuid, p_run jsonb) returns boolean` — inserts, or updates only a stored row that is not verified; false when a verified row was left alone.
    - `best_score(p_user uuid, p_drill text, p_duration_ms integer, p_since timestamptz) returns double precision` — over verified, not hidden runs (held included).
    - `top_score(p_drill text, p_duration_ms integer) returns double precision` — the all-time #1 of the board.
    - `stale_logs(p_week_start timestamptz, p_limit integer) returns table (user_id uuid, run_id uuid, log_path text)` — stored logs whose run is not that player's best (verified, not hidden; held included) on its board for all time or since `p_week_start`.
    - `clear_log_paths(p_refs jsonb) returns integer` — sets `log_path` null for the listed `{ user_id, run_id }`.
  - One internal function holds the board rule, used by every board read: verified, not held, not hidden runs, `at >= p_since` when given, of players with a profile and not banned; one per player by (score desc, at asc, id asc); `row_number()` in that order.
  - Storage: `insert into storage.buckets (id, name, public, file_size_limit) values ('logs', 'logs', true, 4194304) on conflict (id) do nothing;` and no policy on `storage.objects` (the public bucket serves reads; only the secret key writes).
  - `load.ts`: `loadState(db: Db, state: FakeState): Promise<void>` — users, profiles, runs and docs of a fake state into the tables.

- [ ] **Step 1: Failing tests.**
  - `sql and the fake agree`: with `fixtureState(FIXTURE_NOW)` loaded, for gridshot 30 s, flicks 60 s and clusters, in each period (`periodStart` at `FIXTURE_NOW`): `board_page` pages 1 and 2 equal `FakeBackend.board` (rank, user, run, score, total); `board_rank` equals `boardRank` for the players ranked 1, 100, 105 and one unranked. `profile_page`, `profile_bests`, `profile_recent`, `profile_activity`, `profile_series` and `public_run` equal the fake's answers for `demo`, `empty` and `quiet`.
  - `hidden, held and banned never show`: the three fixture top scores are absent from `board_page`, `profile_bests` and `public_run`; after the superuser sets `held = false` the run is #1 with no other step.
  - `profile_recent shows a held run only to its owner` (as that user, as another user, as `anon`).
  - `anon can read the public functions and no table`.
  - `clients cannot call the server functions`: `submit_guard`, `submit_finish`, `server_write_run`, `stale_logs`, `clear_log_paths` → permission denied for `anon` and `authenticated`.
  - `submit_guard`: a new ticket → `ok`; again with the same run while pending → `ok`; after `submit_finish` → `done`; the same ticket with another run → `ticket_used`; a prior submission 1 second ago → `too_fast`, 3 seconds ago → `ok`; 1000 rows within 24 hours → `daily_cap`; rows older than 24 hours do not count.
  - `server_write_run never changes a verified row`: unverified then verified → verified; verified then unverified → returns false and the score stays.
  - `stale_logs`: an all-time best keeps its log; a weekly best that is not the all-time best keeps it for a `p_week_start` before it and is listed for one after it; a run that is neither is listed; `p_limit` holds.
  - `the bucket exists and is public`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Write the migrations.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(db): board, profile and submission functions; logs bucket`.

---

# Phase 4 — Server

### Task 9: Tickets

**Files:**
- Create: `src/account/ticket.ts`, `src/server/store.ts`, `src/server/tickets.ts`, `src/account/fake/server.ts`, `src/sync/tickets.ts`, `src/app/api/tickets/route.ts`, `src/server/env.ts`, `e2e/account-api.spec.ts`
- Modify: `src/account/fake/backend.ts` (`tickets`)
- Test: `src/account/ticket.test.ts`, `src/server/tickets.test.ts`, `src/sync/tickets.test.ts`

**Interfaces:**
- Consumes: `Ticket`, `Board`, `isBoard`, `FakeState`.
- Produces:
  ```ts
  // ticket.ts
  export const TICKET_TTL_MS = 7_200_000; export const TICKET_EARLY_MS = 2000; export const TICKET_POOL = 3; export const TICKET_FRESH_MS = 5_400_000;
  export function ticketKey(secret: string): Promise<CryptoKey>;   // HMAC-SHA-256 key from the UTF-8 of `aimver-ticket-v1:${secret}`
  export function ticketMessage(t: Omit<Ticket, 'sig'>): string;   // `v1.${id}.${uid}.${drill}.${durationMs}.${seed}.${iat}`
  export function signTicket(key: CryptoKey, t: Omit<Ticket, 'sig'>): Promise<Ticket>;   // sig: base64url
  export function verifyTicket(key: CryptoKey, v: unknown): Promise<Ticket | null>;      // shape (UUID id, board, uint32 seed, integer iat) then crypto.subtle.verify
  export function ticketTiming(t: Ticket, playedMs: number, now: number): 'ok' | 'too_soon' | 'expired';  // too_soon: now < iat + playedMs - 2000; expired: now > iat + 7_200_000
  // server/store.ts
  export interface ServerStore {
    userOf(token: string): Promise<string | null>;
    profileOf(userId: string): Promise<{ handle: string; banned: boolean } | null>;
  }                                                                 // Tasks 10 and 12 add methods
  export interface ServerDeps { store: ServerStore; key: CryptoKey; now(): number; seed(): number /* uint32 */; uuid(): string }
  export interface Reply<T> { status: number; body: T | { error: string } }
  // server/tickets.ts
  export function handleTickets(deps: ServerDeps, token: string | null, body: unknown): Promise<Reply<{ tickets: Ticket[] }>>;
  // server/env.ts
  export function serverDeps(): Promise<ServerDeps | null>;        // null until Task 11 reads the keys
  export function bearer(request: Request): string | null;
  // account/fake/server.ts
  export class FakeServerStore implements ServerStore { constructor(read: () => FakeState, write: (s: FakeState) => void); }  // userOf(token): the token is the user id
  export function fakeDeps(read: () => FakeState, write: (s: FakeState) => void): Promise<ServerDeps>;                    // key from ticketKey('fake'); now() = Date.now() + skewMs
  // sync/tickets.ts — the browser's pool, localStorage key 'aimver.tickets.v1'
  export function takeTicket(userId: string, board: Board, now: number): Ticket | null;  // removes and returns the oldest fresh ticket of this user and board
  export function poolNeeds(userId: string, board: Board, now: number): number;          // TICKET_POOL minus the fresh ones
  export function addTickets(tickets: readonly Ticket[]): void;
  export function clearTickets(): void;
  ```
- `handleTickets`: no user for the token → 401 `unauthorised`; no profile → 403 `no_handle`; body not `{ drill, durationMs, count }` with a board and an integer count 1..3 → 400 `bad_request`; else 200 with `count` tickets, each `iat = deps.now()`, `seed = deps.seed()`, `id = deps.uuid()`, `uid` the user.
- A ticket is fresh while `now <= iat + TICKET_FRESH_MS`. Every pool read drops stale tickets, other users' tickets and anything that does not parse. A taken ticket is never put back.
- `route.ts`: `export async function POST(request: Request)`; `serverDeps()` null → 503 `{ error: 'unconfigured' }`; a body that is not JSON → 400; otherwise the reply of `handleTickets`.

- [ ] **Step 1: Failing tests.**
  - ticket: sign then verify round-trips; a changed seed, uid, iat, drill or durationMs → null; another key → null; shapes → null (missing field, seed `2 ** 32`, a non-UUID id, a string duration, a non-board). `ticketTiming` for a 15000 ms run: `now = iat + 13000` ok, `iat + 12999` too_soon, `iat + 7_200_000` ok, `+ 1` expired.
  - handleTickets with `FakeServerStore`: 401, 403, 400 (count 0, count 4, `{ drill: 'gridshot', durationMs: 10000 }`), 200 with distinct ids that verify under the same key.
  - pool: `take` returns the oldest and removes it; a ticket 90 minutes and 1 ms old is dropped; another user's is dropped; `poolNeeds` is 3, then 1 after adding 2; corrupt JSON in storage reads as empty; `take` on empty is null.
  - e2e (`request` fixture, no keys): `POST /api/tickets` → 503 `{ error: 'unconfigured' }`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; `FakeBackend.tickets` calls `handleTickets(await fakeDeps(…), session, …)`.
- [ ] **Step 4:** Pass (`npx playwright test e2e/account-api.spec.ts --workers=2`).
- [ ] **Step 5:** Commit `feat(server): signed single-use run tickets, the tickets route and the browser's ticket pool`.

### Task 10: Run submission

**Files:**
- Create: `src/server/runs.ts`, `src/app/api/runs/route.ts`
- Modify: `src/server/store.ts`, `src/account/fake/server.ts`, `src/account/fake/backend.ts` (`submit`), `src/account/contract.ts`, `e2e/account-api.spec.ts`
- Test: `src/server/runs.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 3, 4, 9.
- Produces:
  ```ts
  // ServerStore gains
  guard(userId: string, ticketId: string, runId: string): Promise<'ok' | 'done' | 'ticket_used' | 'too_fast' | 'daily_cap'>;
  outcome(ticketId: string): Promise<SubmitResult | null>;
  finish(ticketId: string, result: SubmitResult, detail: unknown): Promise<void>;
  topScore(board: Board): Promise<number | null>;
  bestOf(userId: string, board: Board, since: string | null): Promise<number | null>;
  writeRun(userId: string, row: RunRow): Promise<boolean>;          // false when a verified row was left alone
  putLog(path: string, gz: Uint8Array): Promise<boolean>;
  rankOf(userId: string, board: Board): Promise<{ rank: number; total: number } | null>;
  // server/runs.ts
  export const MAX_SUBMIT_BYTES = 4 * 1024 * 1024;
  export const MAX_LOG_BYTES = 16 * 1024 * 1024;
  export function logPath(userId: string, runId: string): string;   // `${userId}/${runId}.avl.gz`
  export function handleSubmit(deps: ServerDeps, token: string | null, meta: unknown, logGz: Uint8Array, userAgent?: string): Promise<Reply<SubmitResult>>;
  ```
- `handleSubmit`, in order:
  1. No user → 401 `unauthorised`. No profile → 403 `no_handle`.
  2. `logGz.length > MAX_SUBMIT_BYTES` → 413 `too_large`. `meta` is `{ summary, ticket }`: `parseRunSummary` or `verifyTicket` failing → 400 `bad_request`. `ticket.uid` not the user → 403 `ticket`.
  3. `guard`: `too_fast` → 429 `too_fast`; `daily_cap` → 429 `daily_cap`; `done` → 200 with `outcome(ticket.id)` and nothing else; `ticket_used` → the run is written unverified (step 4) with reason `ticket_used`, without `finish`.
  4. From here every failure ends 200 `{ status: 'unverified', reason, rank: null, total: null, logStored: false }`, after `writeRun` of the submitted summary with `verified: false` and `finish`: gunzip (`MAX_LOG_BYTES`) or `decodeLog` throwing → `bad_log`; the ticket's seed, drill or durationMs differing from the log's cfg → `ticket_mismatch`; `verifyRun` failing → `ineligible:<why>`, `shape:<why>` or `mismatch` (detail: both number sets and the user agent); `ticketTiming(ticket, result.endedAtMs, now)` → `too_soon` or `expired`; a banned profile → `banned`.
  5. Verified. `held` when `inhuman(log)` is not null (reason `inhuman:<kind>`) or `beatsTopTooFar(score, await topScore(board))` (reason `over_top`). `at` is the summary's when it lies in `[ticket.iat, now]`, else `now`. The log is stored when the score is above `bestOf(user, board, null)` or above `bestOf(user, board, periodStart('week', now))` (read before the write; no best counts as below); `putLog` failing leaves `logPath` null. Then `writeRun` (verified, with the recomputed summary), `finish`, and `rank` and `total` from `rankOf` unless held.
- `route.ts`: `POST(request: Request)`; 503 when unconfigured; a `Content-Length` above `MAX_SUBMIT_BYTES + 65536` → 413 before the body is read; `await request.formData()` with a string `meta` (JSON) and a Blob `log`, else 400.
- `FakeBackend.submit` calls `handleSubmit` with `fakeDeps`; statuses 429 map to `too_fast` and `daily_cap`, other non-200 to `failed`.

- [ ] **Step 1: Failing tests** (`FakeServerStore`, `humanRun` and `perfectRun`, an injected clock; `submitOf(run, ticket)` builds meta and the gzip of `encodeLog`):
  - `an honest run is verified`: the stored row is verified with the replayed numbers; the log is stored under `logPath`; rank 1 of 1.
  - `a lower second run is verified without a stored log`.
  - `a forged score is unverified`: reason `mismatch`; the detail holds both number sets; the row is unverified and absent from `board`.
  - `an edited log`, `a ticket for another seed` (`ticket_mismatch`), `a ticket of another user` (403), `modified params` (`ineligible:params`), `a truncated blob` and `a gzip bomb` (`bad_log`), `an oversize blob` (413).
  - `the same ticket and run again returns the first outcome`: a second call returns an equal body and the store (runs, logs, submissions) is unchanged (Review Focus 1). Also when the first call stopped after `guard` and before `finish`: the retry completes.
  - `a ticket reused for another run is unverified and the first run is untouched`.
  - `an unverified write never replaces a verified run`: a verified run, then the same run id under a new ticket with forged numbers → the row keeps its verified numbers.
  - `too soon` (now = iat + 5000 for a 15 s run) and `expired` (now = iat + 7_200_001) → unverified with those reasons, written once, `finish` called (Review Focus 4).
  - `rate limits write nothing`: `too_fast` → 429; 1000 submissions in the store → `daily_cap`.
  - `a score more than 10% over the board's best is held`: status `held`, reason `over_top`, absent from `board`, rank null. With an empty board the first score is not held.
  - `an inhuman log is held`: `perfectRun` at 50 ms → `inhuman:reaction`.
  - `a banned player's run is unverified`.
  - `a failed log upload still verifies`: `putLog` false → `logStored: false`, `logPath` null.
  - `a run's time is clamped`: a summary `at` a day before the ticket's `iat` is stored as `now`.
  - contract addition: `a verified run appears on its board and opens`: `tickets` → `submit` → `board` has the row with `hasLog`, `run()` returns it, `log()` returns bytes that gunzip and decode to a log whose replay gives the row's score.
  - e2e: `POST /api/runs` with no keys → 503.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(server): run submission verified by replay, with holds, rate limits and idempotent retries`.

### Task 11: Supabase adapters

**Files:**
- Create: `src/account/supabase/backend.ts`, `src/account/supabase/map.ts`, `src/server/supabase.ts`, `src/server/secret.test.ts`
- Modify: `src/server/env.ts`, `src/account/client.ts`, `package.json` (`@supabase/supabase-js`)
- Test: `src/account/supabase/map.test.ts`, `src/server/env.test.ts`

**Interfaces:**
- Consumes: `Backend` (Task 5), `ServerStore` (Tasks 9, 10), the SQL of Tasks 7 and 8.
- Produces:
  ```ts
  // map.ts — pure
  export function profileOfRow(row: unknown): OwnProfile | null;
  export function publicProfileOfJson(v: unknown): ProfilePage | null;
  export function runRowOf(row: unknown): RunRow | null;            // summary through parseRunSummary
  export function rowOfRun(userId: string, r: RunRow): Record<string, unknown>;  // columns of public.runs; played_ms = endedAtMs ?? durationMs
  export function docOf(row: unknown): Doc | null;
  export function boardRowOf(row: unknown): BoardRow | null;
  export function errorOf(e: { code?: string; message?: string } | unknown): 'offline' | 'failed' | 'taken' | 'invalid' | 'cooldown';
  export function cursorOf(updatedAt: string, id: string): string;
  export function parseCursor(c: string | null): { updatedAt: string; id: string } | null;
  // supabase/backend.ts
  export function supabaseBackend(url: string, publishableKey: string): Backend;
  // server/supabase.ts
  export function supabaseServerStore(url: string, secretKey: string): ServerStore;
  ```
- `errorOf`: code `23505` → `taken`; `23514` → `invalid`; message containing `handle_reserved` → `taken`; `handle_cooldown` → `cooldown`; a `TypeError` from fetch or `navigator.onLine === false` → `offline`; anything else → `failed`.
- The browser client: `createClient(url, key, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } })`. `signIn` calls `signInWithOAuth({ provider, options: { redirectTo: location.origin + '/auth/callback' } })`. `claimHandle` inserts `id`, `handle` and the session's `avatarUrl`. `session()` maps the user to `{ id, avatarUrl }` only: `avatarUrl` from `user_metadata.avatar_url` when `avatarOk`, else null; the email is never read. `tickets` and `submit` call `/api/tickets` and `/api/runs` with the access token as a Bearer header (`submit` as `FormData`: `meta`, `log`). Pulls use keyset paging on the cursor, 1000 rows a call. `pushRuns` upserts with `ignoreDuplicates`. `exportAll` pages its own rows. `deleteAccount` posts to `/api/account/delete` (Task 12), then signs out. `log(path)` fetches the bucket's public URL.
- The server store: `createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } })`; `userOf` is `auth.getUser(token)`; the rest are the `service_role` functions of Task 8 through `rpc`, and `storage.from('logs')` for `putLog` (`upsert: true`, content type `application/gzip`).
- `serverDeps()` reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`; either missing → null; `key = await ticketKey(secret)`, `now = Date.now`, `seed` from `crypto.getRandomValues`, `uuid = crypto.randomUUID`.
- Before writing, read the installed package's own types and README (`node_modules/@supabase/supabase-js`) for the exact calls; do not write them from memory.

- [ ] **Step 1: Failing tests.**
  - map: a `profiles` row and a `profile_page` JSON map to the types (snake to camel; `socials` through `repairSocials`); a run row with a broken `data` maps to null; `rowOfRun` then `runRowOf` round-trips; `errorOf` for each case above; `parseCursor(cursorOf(a, b))` round-trips and garbage gives null.
  - env: `serverDeps()` is null with either variable unset (stub `process.env`).
  - secret: no file under `src/` outside `src/server/` contains the text `SUPABASE_SECRET_KEY`, and no file under `src/account/` or `src/sync/` or any `'use client'` file imports from `src/server/`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; `loadBackend` now returns the Supabase backend when the two public variables are set.
- [ ] **Step 4:** Pass; `npm run build` succeeds with no `.env.local`. The adapters' behaviour is proven in Task 24 by the contract suite against the real project; say so in the task report.
- [ ] **Step 5:** Commit `feat(account): supabase backend and server store`.

### Task 12: Account deletion, log cleanup and the scheduled function

**Files:**
- Create: `src/server/account.ts`, `src/server/cleanup.ts`, `src/app/api/account/delete/route.ts`, `netlify/functions/cleanup-logs.mts`
- Modify: `src/server/store.ts`, `src/account/fake/server.ts`, `src/account/fake/backend.ts` (`deleteAccount`), `src/server/supabase.ts`, `tsconfig.json` (`include` gains `"**/*.mts"`)
- Test: `src/server/account.test.ts`, `src/server/cleanup.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // ServerStore gains
  deleteUser(userId: string): Promise<boolean>;                     // the player's stored logs, then the auth user (rows go by cascade)
  staleLogs(weekStart: string, limit: number): Promise<{ userId: string; runId: string; path: string }[]>;
  removeLogs(paths: readonly string[]): Promise<string[]>;          // the paths removed
  clearLogPaths(refs: readonly { userId: string; runId: string }[]): Promise<void>;
  // server/account.ts
  export function handleDelete(deps: ServerDeps, token: string | null): Promise<Reply<{ deleted: true }>>;  // 401 without a user
  // server/cleanup.ts
  export const CLEANUP_BATCH = 500;
  export function cleanupLogs(deps: ServerDeps): Promise<{ removed: number; failed: number }>;  // staleLogs(periodStart('week', now), 500) → removeLogs → clearLogPaths for the removed ones only
  ```
- `netlify/functions/cleanup-logs.mts`: a default export `async () => Response` that calls `serverDeps()` then `cleanupLogs` and answers with the counts as JSON, and `export const config = { schedule: '@daily' }`. Before writing it, read Netlify's scheduled functions page (on docs.netlify.com, under Functions) and confirm the file location, the `config.schedule` export and the 30 second limit; put what the page said in the task report. No `@netlify/functions` dependency: the config object is untyped.

- [ ] **Step 1: Failing tests.**
  - cleanup: an all-time best keeps its log; a weekly best keeps it this week and loses it (object removed, `logPath` null) when `now` is a week later; a removal that fails leaves `logPath` set and is counted in `failed`; at most 500 per call.
  - delete: 401 without a token; afterwards no profile, run, doc, submission or log of that user remains and the other user's are all there; the fake backend's `deleteAccount` signs out.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass; `npx tsc --noEmit` covers the `.mts` file.
- [ ] **Step 5:** Commit `feat(server): account deletion, stale log cleanup and its daily scheduled function`.

---

# Phase 5 — Signing in

### Task 13: Session, navbar, sign in, handle claim, sign out

**Files:**
- Create: `src/app/components/useAccount.ts`, `src/app/components/Avatar.tsx`, `src/app/account/page.tsx`, `src/app/account/SignIn.tsx`, `src/app/account/ClaimHandle.tsx`, `src/app/account/logic.ts`, `src/app/auth/callback/page.tsx`, `e2e/account.ts`, `e2e/account.spec.ts`
- Modify: `src/app/components/Navbar.tsx`, `src/app/ui.css` (`.ac-*`, `.av`)
- Test: `src/app/account/logic.test.ts`, `e2e/account.spec.ts`

**Interfaces:**
- Consumes: `loadBackend`, `Backend`, `PROVIDERS`, `handleError`, `normaliseHandle`, `avatarTint`, `FakeState`, `FAKE_FLAG_KEY`, `FAKE_STATE_KEY`.
- Produces:
  ```ts
  // useAccount.ts — one shared copy, as useSettings.ts keeps one
  export type Account =
    | { state: 'loading' } | { state: 'off' } | { state: 'out' }
    | { state: 'claim'; user: SessionUser } | { state: 'in'; user: SessionUser; profile: OwnProfile }
    | { state: 'offline'; user: SessionUser };
  export function useAccount(): Account;            // 'loading' during server rendering and until the backend answers; 'off' with no backend
  export function getAccount(): Account;
  export function refreshAccount(): Promise<void>;
  export function onAccount(cb: (a: Account) => void): () => void;
  // account/logic.ts
  export const RETURN_KEY = 'aimver.returnTo';       // sessionStorage
  export function safeReturnTo(v: string | null): string;  // a path starting with one '/', holding no '//' and no '\'; else '/'
  // Avatar.tsx
  export function Avatar(props: { handle: string; url: string | null; size: number }): ReactElement;  // the image (referrerPolicy no-referrer), or the handle's first character on a disc of avatarTint
  // e2e/account.ts
  export function useFake(page: Page, state?: Partial<FakeState>): Promise<void>;  // init script: sets the flag, and the state only when none is stored yet
  export function signedIn(handle: string, over?: Partial<OwnProfile>): Partial<FakeState>;  // a user with that profile, signed in
  export function fakeState(page: Page): Promise<FakeState>;
  export function fixture(): FakeState;  // fixtureState(Date.now()): the browser tests' boards, so `today` and `this week` hold runs
  export function asPlayer(state: FakeState, handle: string): FakeState;  // the same state, signed in as that fixture player
  ```
- Navbar, after the chip: `out` → a link `sign in` to `/account`; `claim` → a link `account`; `in` → the avatar and handle linking to `/u/<handle>`, then a button (aria-label `menu`) opening `account` and `sign out`; `loading` and `off` → nothing. The play pages still render no navbar.
- `/account` by state: `off` → `offline`; `out` → the label `sign in` and three buttons `discord`, `google`, `github` in that order; `claim` → an input (aria-label `handle`, lowercased as typed, maxLength 16), a button `claim`, and one error label (`taken`, `invalid`, `offline`); `in` → Task 14; `offline` → `offline` and `retry`.
- `/auth/callback` (client): waits for a session up to 10 s (`failed` and a `retry` link to `/account` after that), then goes to `safeReturnTo(sessionStorage RETURN_KEY)` when a profile exists, else `/account`. `SignIn` stores the current path under `RETURN_KEY` before `signIn`.
- Use a plain `<img>` for avatars with the lint rule disabled on that line (remote hosts are not configured for `next/image`).

- [ ] **Step 1: Failing tests.**
  - unit: `safeReturnTo('/u/a') === '/u/a'`; `'//evil.com'`, `'https://evil.com'`, `'/\\evil'`, `''`, `null` → `'/'`.
  - e2e (all with `useFake`):
    - `signed out shows sign in`; the three providers appear in order.
    - `sign in, then a handle before anything syncs`: with 2 local runs seeded (`seedHistory`), sign in with discord → the claim screen; the fake holds 0 runs and 0 docs.
    - `claim`: a handle a fixture player holds → `taken`; `ab` → `invalid`; `A_Name` is typed as `a_name` and claimed; the navbar shows it linking to `/u/a_name`; a reload keeps it.
    - `sign out keeps local data`: navbar back to `sign in`; the `aimver` database still holds the 2 runs.
    - `offline`: with the fake offline, `/account` shows `offline` and `retry`; after `set({ offline: false })`, `retry` recovers.
    - `noSentences(page, 'account')` on each state.
  - e2e without the fake flag: the navbar has no `sign in`; `/account` shows `offline`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx playwright test e2e/account.spec.ts e2e/settings.spec.ts e2e/finder.spec.ts --workers=2` pass.
- [ ] **Step 5:** Commit `feat(account): sign in, handle claim, navbar account menu and sign out`.

### Task 14: Account page: profile editor, export, delete

**Files:**
- Create: `src/app/account/Editor.tsx`
- Modify: `src/app/account/page.tsx`, `src/app/account/logic.ts`, `src/app/ui.css`, `e2e/account.spec.ts`
- Test: `src/app/account/logic.test.ts`

**Interfaces:**
- Consumes: Task 13; `parseSocial`, `PLATFORMS`, `cleanBio`, `BIO_MAX`, `COUNTRY_CODES`, `countryName`, `handleChangeAllowedAt`.
- Produces:
  ```ts
  export interface EditorForm { handle: string; bio: string; country: string; socials: Record<Platform, string>; showSetup: boolean; showFinder: boolean }
  export function formOf(p: OwnProfile): EditorForm;
  /** The patch that turns `p` into `form`, or the first invalid field. Unchanged fields are left out; an emptied social is removed. */
  export function patchOf(form: EditorForm, p: OwnProfile): { ok: true; patch: ProfilePatch } | { ok: false; field: 'handle' | 'bio' | 'country' | Platform };
  export function exportFileName(handle: string, now: Date): string;  // `aimver-<handle>-<yyyy-mm-dd>.json`
  export function dayLabel(ms: number): string;                       // `yyyy-mm-dd` UTC
  ```
- Fields, each a label over a control: `handle` (disabled, showing `dayLabel(handleChangeAllowedAt(...))`, until a change is allowed); `bio` with a counter `12 / 80`; `country` (a select of `countryName`, `-` for none); the seven platforms by name; `setup` and `finder` as `on` / `off` pairs; `save`. Below: `export`, `delete` (first press shows `confirm` and `cancel`), `sign out`. An invalid field shows `invalid` beside it; a taken handle `taken`; a failed save `offline` or `failed` with `retry`.
- `export` downloads `JSON.stringify(exportAll().data, null, 2)` as `exportFileName`. `delete` calls `deleteAccount`, then `refreshAccount`.

- [ ] **Step 1: Failing tests.**
  - unit: `patchOf` with nothing changed → an empty patch; a changed bio → `{ bio }`; `x: '@Jack'` → `socials.x === 'Jack'`; an emptied twitch removes the key; `website: 'http://a.b'` → `{ ok: false, field: 'website' }`; a handle of `ab` → field `handle`; `exportFileName('demo', new Date('2026-12-04T10:00:00Z')) === 'aimver-demo-2026-12-04.json'`.
  - e2e: edit bio, country and three socials, `save`, reload → the form shows them and the fake holds them; an invalid social shows `invalid` and the fake is unchanged; the bio input stops at 80 and the counter reads `80 / 80`; a handle change updates the navbar link, after which the handle field is disabled and shows a date 30 days ahead; `setup` `off` → the fake's `showSetup` is false; `export` downloads a file whose JSON has `profile`, `runs`, `docs`, `submissions` and no `email`; `delete` → `confirm` → signed out, the fake has no profile, and local runs remain; `cancel` leaves everything; `noSentences(page, 'account')`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(account): profile editor, export and account deletion`.

---

# Phase 6 — Sync

### Task 15: The sync database and upload queue

**Files:**
- Create: `src/sync/db.ts`, `src/sync/queue.ts`
- Test: `src/sync/queue.test.ts`

**Interfaces:**
- Consumes: `Ticket`, `DocKind`; the open-with-timeout pattern of `src/store/db.ts`.
- Produces:
  ```ts
  // db.ts — IndexedDB database 'aimver-sync', version 1; stores 'queue' (keyPath 'key'), 'meta' (keyPath 'key'), 'status' (keyPath 'id'), 'synced' (keyPath 'id')
  export function withSyncDb<T>(fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T>;
  export function getMeta<T>(key: string): Promise<T | null>;
  export function setMeta(key: string, value: unknown): Promise<void>;
  // queue.ts
  export type Job = { kind: 'submit'; runId: string; ticket: Ticket } | { kind: 'run'; runId: string } | { kind: 'doc'; doc: DocKind; id: string } | { kind: 'card' };
  export interface QueueItem { key: string; userId: string; job: Job; seq: number; tries: number; notBefore: number }
  export function jobKey(userId: string, j: Job): string;  // `${userId}|submit:${runId}`, `|run:${runId}`, `|doc:${doc}:${id}`, `|card`
  export const BACKOFF_BASE_MS = 2000; export const BACKOFF_MAX_MS = 300_000; export const WAIT_MS = 2000;
  export function backoffMs(tries: number, rand?: number): number;  // Math.min(300000, 2000 * 2 ** tries) * (0.8 + 0.4 * rand); rand defaults to 0.5
  export type Sent = 'done' | 'retry' | 'wait';
  export class SyncQueue {
    constructor(deps: { send(item: QueueItem): Promise<Sent>; now(): number; later(ms: number, cb: () => void): () => void; rand?(): number });
    enqueue(userId: string, job: Job): Promise<void>;   // a job with a key already queued replaces it and keeps its seq
    drain(userId: string): Promise<void>;                // this user's due items, one at a time in seq order; never throws; a second call while one runs joins it
    pending(userId: string): Promise<number>;
    clear(userId: string): Promise<void>;
  }
  ```
- `done` removes the item. `retry` (or a throw) sets `tries + 1` and `notBefore = now + backoffMs(tries)`. `wait` sets `notBefore = now + 2000` and leaves `tries`. After a pass the queue asks `later` to drain again at the earliest `notBefore`. An item that is not due does not hold up the ones after it.

- [ ] **Step 1: Failing tests** (`fake-indexeddb`, an injected clock and `later`):
  - `sends in the order queued`; `a job with the same key replaces the old one in place`.
  - `retry backs off`: after failures 1, 2, 3 the item is due 2000, 4000, 8000 ms later (rand 0.5); `backoffMs(20) === 300000`; `backoffMs(0, 0) === 1600`, `backoffMs(0, 1) === 2400`.
  - `wait does not count as a try`.
  - `a throwing send is a retry and later items still go`.
  - `survives a reload`: a second `SyncQueue` on the same database drains what the first queued.
  - `two drains send each item once`.
  - `another user's items stay queued and unsent`; `clear` removes only that user's.
  - `a database that cannot open loses nothing else`: with `indexedDB.open` failing, `enqueue` and `drain` resolve.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(sync): sync database and a persistent upload queue with backoff`.

### Task 16: Merge and pull rules, and the store writes they need

**Files:**
- Create: `src/sync/merge.ts`
- Modify: `src/store/history.ts`, `src/store/playlists.ts`, `src/store/finder.ts`, `src/app/components/useSettings.ts`, `src/app/custom/components/usePresets.ts`
- Test: `src/sync/merge.test.ts`, `src/store/history.test.ts`, `src/store/playlists.test.ts`, `src/store/finder.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // merge.ts — pure
  /** `localChangedAt` null: this device's settings were never synced. Then the account's doc wins when there is one, else upload. Afterwards the later changedAt wins. */
  export function settingsWinner(localChangedAt: string | null, account: Doc | null): 'take' | 'upload' | 'same';
  /** By id, the later updatedAt wins; a tombstone later than the local copy removes it. `next` is cut to the `max` newest by updatedAt; `upload` are local presets missing from or newer than the account's. */
  export function mergePresets(local: readonly Preset[], account: readonly Doc[], max?: number): { next: Preset[]; upload: Preset[]; overflow: string[] };
  /** Local items to upload: not on the account, and not recorded as synced to a different account. */
  export function toUpload<T extends { id: string }>(local: readonly T[], accountIds: ReadonlySet<string>, syncedTo: ReadonlyMap<string, string>, userId: string): T[];
  /** Account rows to write locally: ids the device lacks. */
  export function toStore<T extends { id: string }>(account: readonly T[], localIds: ReadonlySet<string>): T[];
  // store additions
  export function putSummaries(list: readonly RunSummary[]): Promise<boolean>;      // history.ts: the runs store only; an id already stored is left alone; logs untouched
  export function putPlaylists(list: readonly PlaylistResult[]): Promise<boolean>;  // playlists.ts: the playlists store only; existing ids left alone
  export function putFinderSessions(list: readonly FinderSession[]): Promise<boolean>;   // finder.ts: existing ids left alone; no log pruning
  export function deleteFinderSessions(ids: readonly string[]): Promise<boolean>;        // the sessions and their block logs
  export function replaceSettings(s: Settings): void;                                    // useSettings.ts: saves, replaces the shared copy, notifies
  export function replacePresets(list: readonly Preset[]): boolean;                      // usePresets.ts: likewise
  ```
- Pulled settings pass through the store's own repair (`saveSettings` then `loadSettings`); pulled presets through `repairPreset`; pulled run summaries through `parseRunSummary`. Anything that fails is skipped, as is a local run whose id is not a UUID (never uploaded, never an error).

- [ ] **Step 1: Failing tests.**
  - `settingsWinner(null, doc) === 'take'`; `(null, null) === 'upload'`; local later → `upload`; account later → `take`; equal → `same`.
  - `mergePresets`: a preset only on the account is added; only local → in `upload`; both, account newer → the account's; local newer → in `upload`; a tombstone newer than local removes it, an older one does not; 30 local and 30 account presets → `next` has the 50 newest and `overflow` the other 10 ids.
  - `toUpload` leaves out ids on the account; `runs synced to another account are not uploaded` (Review Focus 2): an id mapped to user A in `syncedTo` is left out for user B and included for A. `toStore` returns only missing ids.
  - stores (`fake-indexeddb`): `putSummaries` adds new ids, never overwrites, and leaves a stored log in place; a pulled clusters summary with no log is still returned by `listRuns`; `putPlaylists` and `putFinderSessions` skip existing ids; `deleteFinderSessions` removes the sessions and their block logs and no others; after all of them `indexedDB.databases()` reports `aimver` at version 2.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass; the existing store tests are unchanged.
- [ ] **Step 5:** Commit `feat(sync): merge rules for first sign-in and pulls; store writes for pulled data`.

### Task 17: The sync engine, wired into play, custom, the finder, presets and settings

**Files:**
- Create: `src/sync/hooks.ts`, `src/sync/play.ts`, `src/sync/engine.ts`, `src/app/components/SyncMount.tsx`, `e2e/sync.spec.ts`
- Modify: `src/app/layout.tsx`, `src/app/play/[drill]/PlayClient.tsx`, `src/app/play/result/RunDetail.tsx`, `src/app/play/custom/[id]/CustomPlayClient.tsx`, `src/app/finder/FinderClient.tsx`, `src/app/custom/components/usePresets.ts`, `src/app/components/useSettings.ts`, `e2e/helpers.ts` (move `play` out of `e2e/screens.spec.ts` as `playScript`), `e2e/screens.spec.ts`
- Test: `src/sync/engine.test.ts`, `src/sync/play.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 5, 9, 10, 13, 15, 16.
- Produces:
  ```ts
  // hooks.ts — a few lines, imported by the play pages; imports nothing from the backend
  export type LocalChange =
    | { kind: 'run'; summary: RunSummary; ticket: Ticket | null }
    | { kind: 'playlist'; id: string; runIds: string[] }
    | { kind: 'finder'; id: string } | { kind: 'finder-reset'; ids: string[] }
    | { kind: 'presets' } | { kind: 'settings' };
  export function emitLocal(c: LocalChange): void;   // synchronous; never throws
  export function onLocal(cb: (c: LocalChange) => void): () => void;
  export type RunStatus = { state: 'queued' } | { state: 'verified'; rank: number | null; total: number | null } | { state: 'held' } | { state: 'unverified' };
  export function setRunStatus(runId: string, s: RunStatus): void;
  export function onRunStatus(runId: string, cb: (s: RunStatus) => void): () => void;
  // play.ts
  /** Synchronous. Null when not signed in with a handle, `board` is null, the pool is empty, or `e2e` with a backend that is not the fake. */
  export function ticketFor(board: Board | null, e2e: boolean): Ticket | null;
  export function topUpTickets(board: Board): void;   // in the background; asks for poolNeeds tickets
  // engine.ts
  export function startSync(): () => void;            // idempotent; mounted once by SyncMount in the root layout
  ```
- Engine rules:
  - It runs only in state `in` (a session and a handle). Signed out, or before the handle is claimed, nothing is queued or sent.
  - First sync on this device for this user (`meta 'merged:<userId>'` unset): pull every run and doc, apply Task 16's rules (settings by `settingsWinner`; runs, finder sessions and playlists by `toStore` and `toUpload`; presets by `mergePresets`), queue the uploads, set the flag. Local runs upload as unverified `run` jobs: none goes to `/api/runs` (the spec's backfill ruling).
  - Later: pull with the stored cursors on start, on `online`, and when the page becomes visible, at most once a minute.
  - A `LocalChange` queues jobs and drains without being awaited: a run with a ticket → `submit`, without → `run`; a playlist → its doc and a `run` per step; a finder session → its doc and `card`; a finder reset → a tombstone doc per id; presets → a doc per preset added, changed or removed since the snapshot in `meta`; settings → the settings doc (and `meta 'settingsChangedAt'` = now) and `card`.
  - Sending: `submit` reads the local log (`getLog`); a missing log or `encodeLog` null falls back to a `run` job; `ok` records the status (store `status`, `setRunStatus`) and marks the run synced → `done`; `too_fast` → `wait`; `offline`, `failed`, `daily_cap` → `retry`. `run` → `pushRuns`. `doc` → `pushDocs` with the local copy, or a tombstone when there is none. `card` → `updateProfile({ setup: setupCardOf(settings), finder: finderCardOf(sessions) })`.
  - Sign out: the engine stops and `clearTickets()`; queued items stay under their user. After `deleteAccount`: `queue.clear(userId)` and that user's `meta`; local stores untouched.
- Play page (`PlayClient`): in `begin`, `const board = mode.ms === null ? { drill, durationMs: cfg.durationMs } : null`, `const ticket = ticketFor(board, mode.e2e)`, `seed: ticket ? ticket.seed : mode.e2e ? mode.seed : randomSeed()`, session option `microClock: ticket !== null`, then `topUpTickets(board)`; also `topUpTickets` once on mount. In `onEnd`, after `saveRun` returned true: `emitLocal({ kind: 'run', summary, ticket })`, and with a ticket `setRunStatus(summary.id, { state: 'queued' })` and a subscription that puts the status into the result view. No `await` is added before `setView`.
- Result view: `ResultNumbers` takes `board?: RunStatus | null`. With one, a line labelled `board` (test id `result-board`): `#12 · top 3%` when verified with a rank, `held`, `-` while queued or unverified. Without one, nothing is added.
- `CustomPlayClient` after `savePlaylist` returned true: `emitLocal({ kind: 'playlist', … })`. `FinderClient`'s saver: after a session saved, `emitLocal({ kind: 'finder', id })`; `reset` lists the session ids first and emits `finder-reset` after clearing. `updatePresets` and `updateSettings` emit after a successful save.

- [ ] **Step 1: Failing tests.**
  - unit (`FakeBackend` on a `Map`, `fake-indexeddb`, injected clock):
    - `a ticketed run is submitted and its status recorded`.
    - `offline keeps it queued; back online it is sent once`.
    - `a run submitted after two hours ends unverified and leaves the queue` (Review Focus 4).
    - `a pruned log falls back to an unverified summary`.
    - `first sign-in with an empty account uploads everything`: runs, the settings doc, presets, finder sessions and playlists land on the fake; nothing is posted through `submit`.
    - `first sign-in with an account that has settings takes them`: local settings are replaced; local runs upload; account runs land locally with no duplicate ids.
    - `1001 account runs all land locally` (Review Focus 3).
    - `a second user on the device uploads none of the first user's runs, and the local count does not change` (Review Focus 2).
    - `signed out or without a handle nothing is sent`.
    - `a finder reset removes the account's sessions`, and a second device's pull deletes them locally.
    - `ticketFor`: null signed out; null with `e2e` and a Supabase-kind backend; a ticket with the fake; null for a null board.
  - e2e (`useFake(page, signedIn('player'))`, the default 30 s length set to 15 s through stored settings):
    - `a ranked run`: open `/play/gridshot?e2e=1`; wait until the pool in `localStorage['aimver.tickets.v1']` holds a ticket and read its seed; `window.__aimverFake.advance(20000)`; build the run with `scriptFor` on that seed with every time rounded to microseconds; play it with `playScript`; `result-board` shows `#1`; the fake holds the run verified with a log.
    - `the result never waits`: once the pool holds a ticket, `set({ delayMs: 5000 })` and `advance(20000)`, then play: the result view shows its score within 2 s of the run's last event while `result-board` reads `-`, and turns to `#1` later.
    - `starting never waits`: with `delayMs: 5000` and an empty pool, the run starts on click and is saved locally as an unranked run.
    - `an offline run is sent after a reload`: load the page online so the pool fills, `set({ offline: true })`, `advance(20000)`, play; `result-board` reads `-`; reload, `set({ offline: false })`, then poll until the fake holds the run verified.
    - `settings follow the account`: a newer settings doc placed in the fake shows on the navbar chip after a reload.
    - `first sign-in merges history`: 3 local runs and 2 account runs → the history page counts 5.
    - `signed out, nothing changes`: `e2e/play.spec.ts` passes untouched, and with no fake flag no `aimver-sync` item is queued.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx playwright test e2e/sync.spec.ts e2e/play.spec.ts e2e/custom-play.spec.ts e2e/finder.spec.ts e2e/history.spec.ts --workers=2` pass, then the whole suite once.
- [ ] **Step 5:** Commit `feat(sync): background sync of runs, settings, presets, playlists and finder sessions; ranked runs use server tickets`.

---

# Phase 7 — Profiles

### Task 18: The profile page

**Files:**
- Create: `src/app/u/[handle]/page.tsx`, `src/app/u/[handle]/ProfileClient.tsx`, `src/app/u/parts/Header.tsx`, `Socials.tsx`, `icons.tsx`, `SetupCard.tsx`, `Bests.tsx`, `Heatmap.tsx`, `ProfileGraph.tsx`, `RecentRuns.tsx`, `src/app/u/logic.ts`, `src/app/components/Flag.tsx`, `e2e/profile.spec.ts`
- Modify: `src/app/ui.css` (`.pf-*`)
- Test: `src/app/u/logic.test.ts`

**Interfaces:**
- Consumes: the `Backend` reads, `fixtureState`; `ProgressGraph` (`src/app/history`); `timeLabel`, `compactScore` (`src/app/history/logic.ts`); `runLabel` (`src/app/play/result/stats.ts`); `formatCm360`, `formatSens`; `sensFromCm360`, `getGame` (`src/sens`); `topPercent`, `BOARDS`.
- Produces:
  ```ts
  // logic.ts
  /** 53 columns of 7 (Monday first, UTC), the last column holding `today`; days after today are left out. level: 0 for 0 runs, 1 for 1-2, 2 for 3-5, 3 for 6-10, 4 for 11 or more. */
  export function heatmapCells(days: readonly { day: string; runs: number }[], today: Date): { day: string; runs: number; level: 0 | 1 | 2 | 3 | 4; col: number; row: number }[];
  export function heatmapSince(today: Date): string;   // the first cell's day
  export function bestsGrid(rows: readonly BestRow[]): { rows: { drill: DrillId; cells: (BestRow | null)[] }[]; clusters: BestRow | null };  // the four timed drills by 15, 30, 60
  export function setupRows(setup: SetupCard | null, finder: FinderCard | null): { label: string; value: string }[];  // mouse, dpi, cm/360, game, sens, finder (`34.0 found`); game and sens only with a known game
  export function dayOf(iso: string): string;          // `yyyy-mm-dd` UTC
  // Flag.tsx
  export function Flag(props: { code: string | null }): ReactElement | null;  // /flags/<code>.svg at 20 x 15 with alt = the code; null without one
  ```
- `page.tsx` is a server component: `generateMetadata({ params })` (Task 19 fills it in) and `<ProfileClient handle={(await params).handle} />`.
- The page, top to bottom: header (avatar 72 px, the handle large, flag, `joined 2026-03-14`, and three numbers `runs`, `time`, `drills`); the socials as glyph links; the bio; bests (left) beside the setup card (right, absent when hidden or empty); the heatmap across; a progress graph with drill tabs and a length bar (the classes the history page uses); the recent runs. One column at 390 px.
- Socials: each link has `rel="nofollow ugc noopener"`, `target="_blank"` and `aria-label` equal to the platform name; the website shows its domain as text; discord is text with a `copy` button that reads `copied` for 1.5 s. Glyphs are inline 20 px SVGs in `currentColor`, `--dim` brightening to `--hi` on hover.
- A bests cell: the score (`compactScore`), `#12`, `top 3%`, and the day; an unranked board is `-`. A recent row links to `/run/<userId>/<runId>` when it has a log; the owner's held run shows `held` in place of a link.
- On one's own profile: `copy link` (reads `copied` for 1.5 s) and a link `edit` to `/account`.
- States: `–` while loading; `not found`; `offline` with `retry`. The bio and social text are rendered as text nodes only.

- [ ] **Step 1: Failing tests.**
  - unit: `heatmapCells` for a Friday `today` has 53 columns, the last holding 5 cells, 369 cells in all; levels at 0, 1, 2, 3, 5, 6, 10, 11 runs are 0, 1, 1, 2, 2, 3, 3, 4; a day outside the window is ignored. `bestsGrid` places 13 rows and leaves gaps null. `setupRows({ mouse: 'viper', dpi: 1600, cm360: 34, gameId: null }, { state: 'found', cm360: 34.04 })` equals mouse `viper`, dpi `1600`, cm/360 `34.0`, finder `34.0 found`; with a known game it adds game and sens.
  - e2e (`useFake(page, fixture())`, signed out unless said; signed in through `asPlayer`):
    - `demo`: header numbers equal the fixture's counts; every social is present with its exact href, and the website shows its domain; discord has no link; the setup rows; a bests cell shows a score, `#n`, `top n%` and a day; the heatmap has the cell count of `heatmapCells`; at most 10 recent rows.
    - `empty`: dashes and no error; `quiet`: no setup card.
    - `/u/DEMO` shows `demo`; `/u/nobody` shows `not found`.
    - `a renamed handle` (Review Focus 5): signed in, rename through `/account`; `/u/<old>` shows `not found`, `/u/<new>` the profile, and the navbar links to the new one.
    - `hostile text is text`: a bio of `<img src=x onerror=alert(1)>` raises no dialog and shows literally.
    - `own profile`: `copy link` puts the URL on the clipboard (grant the permission) and reads `copied`; another's profile has no `copy link` and no `edit`.
    - `offline`: label and `retry`.
    - `noSentences` on the test ids `profile-numbers`, `profile-bests`, `profile-setup`, `profile-recent`; no horizontal scroll at 390 x 844.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(profile): public profile page with socials, setup, bests, activity and recent runs`.

### Task 19: Open Graph image and metadata

**Files:**
- Create: `src/server/og.ts`, `src/app/u/og.ts`, `src/app/u/[handle]/opengraph-image.tsx`, `src/app/u/[handle]/twitter-image.tsx`
- Modify: `src/app/u/[handle]/page.tsx` (`generateMetadata`), `src/app/layout.tsx` (`metadataBase`), `src/server/env.ts` (`siteUrl()`), `e2e/profile.spec.ts`
- Test: `src/app/u/og.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // server/og.ts
  export interface OgData { handle: string; country: string | null; cm360: number | null; bests: { board: Board; score: number; rank: number }[] }
  /** Through `profile_page` and `profile_bests` with the publishable key (no session). With no keys outside production: from fixtureState(FIXTURE_NOW). Null for an unknown handle or any failure. */
  export function loadOgData(handle: string): Promise<OgData | null>;
  // server/env.ts
  export function siteUrl(): string;   // process.env.URL (Netlify sets it), else 'http://localhost:3000'
  // app/u/og.ts — pure
  export function ogModel(d: OgData): { handle: string; country: string | null; cm360: string | null; cells: { label: string; figure: string; rank: string }[] };  // the four best-ranked boards, lowest rank first; label `gridshot 30 s`; figure by formatScore; rank `#12`
  ```
- `opengraph-image.tsx` (read `01-app/03-api-reference/03-file-conventions/01-metadata/opengraph-image.md` and `04-functions/image-response.md` first): `export const size = { width: 1200, height: 630 }`, `contentType = 'image/png'`, `alt = 'aimver'`; `export default async function Image({ params }: { params: Promise<{ handle: string }> })` returning an `ImageResponse` from `next/og`. Colours from `src/theme.ts`; the built-in font (no font file). Layout: `aimver` small in blue top left; the handle large; the flag; `34.0 cm/360`; a row of up to four cells, each a dim label over a big figure with its rank in yellow. The flag is fetched from `${siteUrl()}/flags/<code>.svg` with a 2 s limit and inlined as a data URI; if that fails the two-letter code is drawn. An unknown handle draws the `aimver` wordmark alone, status 200. `twitter-image.tsx` re-exports the same.
- `generateMetadata`: the handle lowercased; `title: '<handle> · aimver'`, `openGraph: { title, type: 'profile', url: '/u/<handle>' }`, `twitter: { card: 'summary_large_image' }`. The root layout sets `metadataBase: new URL(siteUrl())`.

- [ ] **Step 1: Failing tests.**
  - unit: `ogModel` keeps four cells sorted by rank; fewer bests give fewer cells; `cm360` is `'34.0'` or null; rank text is `#1`.
  - e2e: the HTML of `/u/demo` has the title `demo · aimver`, `og:image` and `twitter:card` = `summary_large_image`; fetching the `og:image` URL gives 200, `image/png`, the PNG signature, 1200 x 630 in its header and more than 10 KB; `/u/nobody`'s image is also a 200 PNG. With `SCREENS` set the PNG is written there.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass; `npm run build` succeeds.
- [ ] **Step 5:** Commit `feat(profile): open graph image and share metadata`.

---

# Phase 8 — Leaderboards

### Task 20: The leaderboards page and its navbar link

**Files:**
- Create: `src/app/leaderboards/[[...board]]/page.tsx`, `src/app/leaderboards/BoardsClient.tsx`, `src/app/leaderboards/BoardTable.tsx`, `src/app/leaderboards/logic.ts`, `e2e/boards.spec.ts`
- Modify: `src/app/components/Navbar.tsx` (`boards` between `finder` and `settings`), `src/app/ui.css` (`.lb-*`), `e2e/finder.spec.ts` (the navbar order test expects `['history', 'finder', 'boards', 'settings']`)
- Test: `src/app/leaderboards/logic.test.ts`

**Interfaces:**
- Consumes: `parseBoard`, `boardSegments`, `PAGE_SIZE`, `topPercent`, `PERIODS`, `PERIOD_LABEL`, `parsePeriod`, `periodStart`, `Backend.board`, `Backend.boardRank`, `useAccount`, `Avatar`, `Flag`, `dateLabel`, `formatScoreFigure`, `formatCm360`.
- Produces:
  ```ts
  export function boardHref(b: Board, p: Period, page?: number): string;  // `/leaderboards/gridshot/30`; `?period=week`; `&page=2`; 'all' and page 1 are left out
  export function pageOf(v: string | null): number;                       // a whole number from 1, else 1
  export function pageCount(total: number): number;                       // at least 1
  export function pinned(rows: readonly BoardRow[], own: { row: BoardRow; total: number } | null): { row: BoardRow; total: number } | null;  // own, when it is not among rows
  export function accCell(drill: DrillId, accuracy: number): string;      // tracking `-`; else `93.4%`
  ```
- The page is a client page: `use(params)` for the board, `useSearchParams` (inside `<Suspense>`) for `period` and `page`. The URL is the state: drill tabs, the length bar (15, 30, 60; clusters shows `150 kills` alone), the period bar (`all time`, `this week`, `today`) and `prev` / `next` are links. With no segments the board is gridshot at the settings' length.
- The table: fixed width (860 px at most), columns `#`, `player` (avatar 20 px, flag, handle linking to the profile), `score`, `acc`, `cm/360`, `date`; tabular numerals, numbers right-aligned; ranks 1, 2, 3 in `--yellow`, `--hi`, `--orange`; the score is a link to `/run/<userId>/<runId>` when the run has a log. Under it `1 / 4` between `prev` and `next`. The signed-in player's row, when not on the page, sits under the table with its rank and `top n%`. An empty board shows `-`; a bad path shows `not found`; a failed read shows `offline` and `retry`.

- [ ] **Step 1: Failing tests.**
  - unit: `boardHref` for all-time page 1, week, today page 2, and clusters (`/leaderboards/clusters/150`); `pageOf('2') === 2`, `pageOf('0')`, `pageOf('x')`, `pageOf(null)` are 1; `pageCount(0) === 1`, `(100) === 1`, `(101) === 2`; `pinned` is null when own is among rows or null; `accCell('tracking', 0) === '-'`.
  - e2e (`useFake(page, fixture())`; signed in through `asPlayer`):
    - `/leaderboards` opens gridshot at the stored length; `/leaderboards/flicks/60?period=week` selects flicks, 60 and `this week`.
    - page 1 has 100 rows ranked 1 to 100 with scores not increasing; `next` leads to `page=2`; the three periods give different row counts.
    - the first three ranks carry their colour classes; a handle links to its profile; a score is a link only when the row has a log.
    - signed in as the fixture player ranked 105: the pinned row shows `#105` and `top n%` on page 1 and is absent on page 2; as a top-10 player it is absent on page 1.
    - a board with no runs today shows `-`; `/leaderboards/gridshot/45` shows `not found`; `/leaderboards/clusters/150` shows `150 kills`.
    - signed out it all works; offline shows the label and `retry`.
    - the navbar order test; `noSentences(page, 'boards')`; no horizontal scroll at 390 x 844.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(boards): leaderboards page with periods, paging and the pinned own row`.

### Task 21: Board runs open read-only; rank badges on home

**Files:**
- Create: `src/app/run/[user]/[id]/page.tsx`, `src/app/run/[user]/[id]/RunClient.tsx`, `src/app/components/useRanks.ts`
- Modify: `src/app/play/result/RunDetail.tsx`, `src/app/page.tsx`, `src/app/components/DrillCard.tsx`, `e2e/boards.spec.ts`, `e2e/profile.spec.ts`

**Interfaces:**
- Consumes: `Backend.run`, `Backend.log`, `Backend.bests`, `gunzipCapped`, `decodeLog`, `MAX_LOG_BYTES`, `analyzeRun`, `onRunStatus`.
- Produces:
  ```ts
  // RunDetail.tsx
  // RunResultPanel: `onRestart` becomes optional (no restart button without it) and it takes `back?: { href: string; label: string }` in place of the home link.
  // ResultNumbers: gains `showBest?: boolean` (default true).
  // useRanks.ts
  export function useRanks(durationMs: number | undefined): Partial<Record<DrillId, number>> | null;  // the signed-in player's all-time rank per drill at this length (clusters at its own); null signed out or before it loads
  // DrillCard.tsx: gains `rank?: number | null` → a `.tag` `#12` with test id `rank-<drill>`
  ```
- `RunClient`: `run(user, id)`, then `log(path)` → `gunzipCapped(bytes, MAX_LOG_BYTES)` → `decodeLog` → `analyzeRun`. The numbers shown are the stored summary's. The graph, hit map and stats show only when `analysis.result.score === summary.score`; otherwise, and with no log or a log that fails to decode, the numbers alone. The heading is the drill with `runLabel`, the player's handle (a link to the profile) and the day. No restart; `back` returns to the board the run belongs to. States: `not found`, `offline` with `retry`.
- `useRanks` reads `bests` once per signed-in user and length, and again after a run of this session is verified. The home page never waits for it: cards render at once.

- [ ] **Step 1: Failing tests** (e2e, fake; a verified run added to the fake's state from a real scripted run (`scriptFor`, `logOf`, times rounded to microseconds), its summary the replay's numbers, its log encoded, gzipped and stored under its `logPath`):
  - `a board score opens its run`: the result view's score equals the board cell; the graph is present; there is no `restart`; `back` returns to the board.
  - `a recent run on a profile opens the same view`.
  - `a run with no stored log shows its numbers alone`; `corrupt log bytes show the numbers alone` with no page error; an unknown id shows `not found`.
  - `home shows the rank`: signed in as a ranked fixture player, `rank-gridshot` reads `#n` at 30 and changes at 60; signed out there is no rank tag; `e2e/settings.spec.ts` and `e2e/play.spec.ts` pass untouched.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(boards): board and profile runs open read-only; home cards show the player's rank`.

---

# Phase 9 — Design critique

### Task 22: Screenshots and at least two critique rounds

**Files:**
- Create: `e2e/account-screens.spec.ts`
- Modify: `src/app/ui.css` and the page components, as the rounds find

**Interfaces:**
- Consumes: every page of Phases 5 to 8; `useFake`, `signedIn`, `fixtureState`.

- [ ] **Step 1:** Write `e2e/account-screens.spec.ts`, skipped unless `SCREENS` names a directory (the pattern of `e2e/screens.spec.ts`), `reducedMotion: 'reduce'`. Each shot at 1440 x 900 and 390 x 844: sign in; handle claim; account page; profile own; profile other (`demo`, every social); profile empty; boards in each of the three periods; boards with the pinned own row; boards empty; a run view; home with ranks; and the Open Graph PNG. One test sets each map theme in turn and asserts `getComputedStyle(document.body).backgroundColor` stays `rgb(40, 44, 52)` on the profile and boards pages.
- [ ] **Step 2: Round 1.** Shoot into the scratchpad. Capture reference screenshots at 1440 x 900 with headless Playwright into the scratchpad (not the repo): Monkeytype's leaderboards and a public Monkeytype profile, and KovaaK's web leaderboards. Judge every aimver shot against the references and this list, writing each finding as screen, what is wrong, and the fix:
  - one largest number per view, and it is the one that matters (a score, a rank);
  - at most three text sizes per card and two accent colours per view besides the rank colours;
  - table rows of equal height, numerals tabular and right-aligned, columns that do not shift between pages;
  - nothing wraps, clips or scrolls sideways at 390;
  - loading, empty and offline states hold the page's shape (no jump when data arrives);
  - every control shows a focus ring by keyboard;
  - `--dim` only for labels: every figure a reader needs is `--fg` or `--hi`;
  - cm/360 reads at a glance on a board row and a profile;
  - nothing on the page is a sentence;
  - the page is recognisably aimver (tokens, type, the drill colours) and not a copy of either reference's layout.
- [ ] **Step 3:** Fix the findings; run the affected e2e specs; commit `style(account): design critique round 1`.
- [ ] **Step 4: Round 2.** Shoot again at both sizes and judge again from scratch, including whether round 1's fixes hold at 390. Fix; commit `style(account): design critique round 2`. Go on to a third round if anything still reads as unfinished.
- [ ] **Step 5:** Record each round in `.superpowers/sdd/2026-12-04-accounts-leaderboards/critique.md` (the ledger; untracked): the shots judged, every finding, its fix and commit, and anything left with the reason. Put the same record in the task report. Finish with the whole Playwright suite once.

---

# Phase 10 — Cross-engine determinism

### Task 23: Replay equality in Chromium, Firefox and WebKit

**Files:**
- Create: `src/app/dev/replay/page.tsx`, `e2e/determinism.spec.ts`
- Modify: `playwright.config.ts` (projects `firefox` and `webkit`, each with `testMatch: /determinism\.spec\.ts/`; `chromium` unchanged)

**Interfaces:**
- Consumes: `replay`, `Run` (`src/sim`); `scriptFor`, `logOf`, `K` (`e2e/scripts.ts`); `BOARDS`.
- Produces: `/dev/replay` — outside production it sets `window.__aimverReplay = (plain: { cfg: RunConfig; n: number; t: number[]; dx: number[]; dy: number[]; kind: number[] }) => RunResult & { yaw: number; pitch: number }` (the result and the final aim) and `window.__aimverMath = (xs: number[]) => string[]` (hex of the float64 bits of `Math.sin`, `cos`, `asin`, `atan2(x, 1 - x)`, `hypot(x, 1)`, `sqrt` for each x); in production it renders `not found`.

- [ ] **Step 1:** `npx playwright install webkit firefox`.
- [ ] **Step 2: Failing test** `e2e/determinism.spec.ts`, run by all three projects: for each of the 13 boards a log from `scriptFor` (seeds 3 to 15, times rounded to microseconds), plus a tracking log with yaw sweeps past ±180 degrees and a log that drives pitch into both clamps; `expect(await page.evaluate(replayInPage, plain)).toEqual(nodeResult)` with `nodeResult` computed in the test process. A second test compares `__aimverMath` on 2000 seeded inputs with Node's bits, so a difference names its function.
- [ ] **Step 3:** Add the page and the projects. `npx playwright test e2e/determinism.spec.ts --workers=2`.
- [ ] **Step 4:** If every engine matches, say so in the report. If one differs: do not change the simulation. Mark that project's failing tests with `test.fail()` and a comment naming the engine, the function and the first fixture that differs; add the engine to the "known limits" of `docs/accounts-setup.md` (Task 24 creates the file; leave a note for it if this task runs first); report it. That engine's runs then fail verification and stay unverified, as the spec rules.
- [ ] **Step 5:** Commit `test(determinism): replay results compared across chromium, firefox and webkit`.

---

# Phase 11 — Live (gated)

**Gate:** `.env.local` exists with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `SUPABASE_DB_PASSWORD`. If it does not, stop here and report that Phases 1 to 10 are done and the live phase waits on the keys. Never create the file, never invent a value, never print a key.

### Task 24: The owner's checklist, migrations and the contract suite on the real project

**Files:**
- Create: `docs/accounts-setup.md`, `src/account/supabase/live.test.ts`
- Modify: `package.json` (script `"live": "LIVE=1 vitest run src/account/supabase/live.test.ts"`)

**Interfaces:**
- Consumes: `backendContract`, `supabaseBackend`, `supabaseServerStore`, `handleTickets`, `handleSubmit`, `cleanupLogs`, `ticketKey`, `signTicket`, `humanRun`.

- [ ] **Step 1:** Write `docs/accounts-setup.md`, numbered steps, each with where to click and what the finished state looks like:
  1. Supabase: the project, the four keys and their names in `.env.local`; the free tier pauses after a week without traffic.
  2. Auth → URL configuration: site URL = the Netlify test site; redirect URLs `<test site>/auth/callback`, `http://localhost:3000/auth/callback`, `http://localhost:3100/auth/callback`, later `https://aimver.gg/auth/callback`.
  3. Discord, Google and GitHub OAuth apps: where each is made, the one callback each needs (`https://<project ref>.supabase.co/auth/v1/callback`), and where its client id and secret go in Supabase. Leave the Email provider on (the live test signs in its two test users with it); nothing in the app offers it.
  4. Netlify environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (not the database password).
  5. The scheduled cleanup: where it shows in Netlify's Functions list and how to run it once by hand.
  6. Moderation in the dashboard: hide a run (`runs.hidden`), clear a hold (`runs.held`), ban a player (`profiles.banned`), read mismatches (`submissions.detail`).
  7. Known limits: replay verification stops forged and edited scores, not a bot playing through the real input path; any engine Task 23 found to differ.
- [ ] **Step 2:** Apply the migrations: `npx supabase db push --dry-run --db-url "postgresql://postgres:<url-encoded password>@db.<project ref>.supabase.co:5432/postgres"`, then without `--dry-run`. If the host cannot be reached (it is IPv6 only on some networks), stop and ask the owner for the Session pooler connection string from the dashboard's Connect panel, as `SUPABASE_DB_URL` in `.env.local`. If the CLI asks for a project config, run `npx supabase init` and commit `supabase/config.toml`.
- [ ] **Step 3:** Write `live.test.ts`, skipped unless `LIVE=1` and all keys are set (it loads `.env.local` with `process.loadEnvFile`). It makes two test users with the secret key (`auth.admin.createUser`, confirmed, random passwords), signs each in with its password, and removes both in `afterAll`. It runs:
  - `backendContract('supabase', …)`: the whole suite of Tasks 5, 6 and 10 against the real project.
  - the server path with `supabaseServerStore`: a ticket signed in the test with `iat` 20 s in the past and a `humanRun` → `verified`, the log readable at its public URL and decoding to the same replay, the run on `board`; a forged score → `unverified` with a `submissions.detail`; the same ticket and run again → the first outcome.
  - the denials on the real database: a client insert with `verified = true` fails; user 2 reads none of user 1's docs; `anon` cannot select `runs`; a client cannot call `submit_guard`.
  - `cleanupLogs` removes nothing that is still a best.
  - after `afterAll`, no row of either test user remains.
- [ ] **Step 4:** `npm run live` → pass. Then `npm run build` and confirm the secret is in no client file: `grep -r "sb_secret_" .next/static` and a grep for the secret's own value both find nothing.
- [ ] **Step 5:** Commit `docs(account): owner setup checklist; test(account): live contract suite` (the checklist, the test and package.json only; never `.env.local`).

### Task 25: OAuth, the test site and the scheduled cleanup

**Files:**
- Modify: `docs/accounts-setup.md` (anything the run-through corrects)

- [ ] **Step 1:** With the dev server on port 3100 and `.env.local` present, for each provider confirm the start of the flow: `signInWithOAuth` returns a URL on `discord.com`, `accounts.google.com` or `github.com` whose `redirect_to` is `http://localhost:3100/auth/callback`. A provider the owner has not set up yet answers with an error: list which are missing and go on.
- [ ] **Step 2:** Deploy to the Netlify test site the way earlier builds reached it. If that way is not recorded, or it needs a git push, stop and ask the controller: never push.
- [ ] **Step 3:** On the test site: `POST /api/tickets` with no token answers 401 (not 503: the variables are read); `/leaderboards` loads signed out; a profile's `og:image` URL answers a PNG; the scheduled function is listed (the owner confirms it in the dashboard if the CLI is not available).
- [ ] **Step 4:** Hand the owner the sign-in round trip from the checklist (one sign-in per provider, claim a handle, play one 15 s run, see it on its board, open it, delete the account) and wait for the result. Fix what it finds.
- [ ] **Step 5:** Run the whole suite once more (`npx vitest run`, then `npx playwright test --workers=2`). Report: the measured gzip size of a 60 s run at 1000 Hz (Task 2), the determinism result (Task 23), the providers verified, and anything left open. Commit any checklist corrections as `docs(account): setup checklist follows the live run-through`.

---

## Additions (owner, 2026-12-04) — run after Task 22, before Task 23

Spec: the section "Additions (2026-12-04 …)" in the design doc. Same Global Constraints.

### Task 26: Your week strip on home

**Files:** create `src/app/components/WeekStrip.tsx`, `src/app/home/week.ts` (+ `week.test.ts`); modify `src/app/page.tsx`, `src/app/ui.css`; e2e in `e2e/boards.spec.ts` or a new `e2e/home.spec.ts`.

**Interfaces:** `weekStats(runs: RunSummary[], now: number): { runs: number; playedMs: number; drills: number; days: number; newBests: number }` — pure; UTC week from `periodStart('week', now)`; `playedMs` uses `endedAtMs ?? durationMs`; `newBests` counts runs this week that were a local best on their board at the time they were played (current-rules, non-playlist). Placements come from the ranks `useRanks` already reads (best ones, e.g. top 3 by rank).

- [ ] Unit tests: week boundary (Sunday 23:59 UTC vs Monday 00:00), clusters played time, playlist runs counted in runs/time but not in new bests, older rules excluded from new bests, empty week → zeros.
- [ ] Strip renders only when signed in, from local history at once (no network wait); placements fill in when ranks arrive; hidden entirely signed out (signed-out home unchanged, e2e asserts no strip). Refreshes on `pulled` and after a saved run.
- [ ] Screens 1440/390 via SCREENS; labels and numbers only.

### Task 27: Built-in and unlockable profile banners

**Files:** create `src/account/banners.ts` (+ test), `src/app/u/parts/Banner.tsx`, migration `supabase/migrations/20261204000007_banners.sql` (+ tests in `supabase/tests/`); modify profiles read path (SQL `profile_page`, fake, Supabase adapter mapping, `Profile` type), `src/account/profile.ts` (field rules), the account editor (banner picker), the profile page header, the OG image.

**Interfaces:** `BANNERS: readonly BannerDef[]` with `{ id: string; kind: 'builtin' | 'unlock'; unlock?: { kind: 'podium' | 'top10' | 'first'; drill?: DrillId } }`; `profiles.banner text null` (id from the built-in/unlock list, or `'custom'`), `profiles.banner_hidden boolean not null default false` (service-role only, like `banned`). `profile_page` returns `banner` = the stored id only when allowed (built-in always; unlock only while the condition holds per `board_ranked`; `'custom'` only when an upload exists and `banner_hidden` is false), else null. Client update grant gains `banner` (check: in the id list or `'custom'`).

- [ ] Banners drawn in code (SVG/CSS), at least 8 built-in and the unlockables (podium, top10, one `first` per drill); One Dark tokens; they read well behind the header on both widths.
- [ ] Display-time enforcement tested in PGlite and the fake (a podium banner on a player who drops to #4 shows default).
- [ ] Picker on the account page: shows built-ins, unlockables (locked ones visible but not selectable, labelled `locked`), and `custom` (Task 28). Labels only.
- [ ] OG image draws built-in and unlocked banners.

### Task 28: Custom banner upload

**Files:** migration `supabase/migrations/20261204000008_banner_bucket.sql` (bucket `banners`, public read, `file_size_limit` 1 MB, `allowed_mime_types` png/jpeg/webp, insert/update/delete policies only for `(storage.foldername(name))[1] = auth.uid()::text` and name `banner.(png|jpg|webp)`), Backend `uploadBanner(file: Blob): Res<{ url }, 'invalid' | 'too_large' | 'offline' | 'failed'>` and `removeBanner()` in both backends, the picker's upload control, the profile header.

- [ ] Client validates type by magic bytes (not just the extension/MIME), size ≤ 1 MB, dimensions ≤ 3000×1000 (decode via `createImageBitmap`), before upload; server/bucket enforce type and size again.
- [ ] One file per player; re-upload replaces; delete account removes it (extend `handleDelete`/`deleteUser`).
- [ ] `banner_hidden` hides it everywhere; the owner's own account page shows `hidden`. Document the flag in the owner checklist (Task 24).
- [ ] Never SVG/GIF; `alt=""`; `object-fit: cover`; no URL from user input — the URL is built from the uid.
- [ ] Storage policy tests in PGlite with the faithful storage stub.

---

## Spec coverage

| Spec section | Tasks |
|---|---|
| Accounts: optional sign-in, providers, handle, profile URL, sign out, delete, export, navbar | 1, 5, 12, 13, 14 |
| Sync: what syncs, local first, first sign-in, later sign-ins, conflicts, history unchanged | 15, 16, 17 |
| Profiles: header, socials, bio, setup card, bests, activity, recent runs, share and OG image | 1, 6, 18, 19 |
| Leaderboards: route, boards, periods, table, pinned row, home ranks, runs open read-only | 3, 6, 20, 21 |
| Verification: route, eligibility, shape, replay, rate limit, honest limits | 2, 4, 8, 10, 24 |
| Ruling 1: tickets, plausibility hold, backfill never ranks | 4, 9, 10, 17 |
| Ruling 2: stored logs, cleanup, wire format, caps, measured size | 2, 10, 12, 25 |
| Ruling 3: what is public | 6, 7, 8 |
| Ruling 4: mismatch recorded, cross-engine test | 10, 23 |
| Ruling 5: fake first, live last, redirect list, owner checklist | 5, 24, 25 |
| Copy and look; design critique loop; screenshots | 13 to 22 |
| Testing: unit, database, e2e against the fake, live smoke | every task; 7, 8; 13 to 21; 24 |
