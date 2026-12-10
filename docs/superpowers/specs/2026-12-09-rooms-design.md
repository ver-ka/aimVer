# Rooms (1v1 and free-for-all): design

Date: 2026-12-09. Branch `rooms` (from main 66dc609). Status: the owner approved the shape in chat ("yes build it"); this document is the written design, to be approved before the plan.

Calls marked **my call** are Claude's, settled so the builder need not guess. Calls marked **owner to confirm** change what gets built and are listed at the end; each has a default the builder follows until the owner answers.

## Why
aimVer is "Monkeytype for aim": until now every run is solo (boards, the daily, funbox). Rooms let a player send a link to a friend (or seven) and play the same targets at the same moment, watching each other's scores climb. It is the social loop the site lacks, and it reuses what already exists: seeded drills, the twists, custom codes, replay verification and accounts.

## Owner decisions (from chat)
- **Make a room → short code and link** (`/room/K7QX`). 2–8 players.
- **Lobby:** player list with avatars and ready checks; the host kicks and hands over host; the host picks the drill (any built-in drill or a custom-drill code), the length, a funbox twist (tiny, flashlight, etc.) and the match length (one round or first to 3). Everyone sees the settings. Private by default; public rooms are listed on `/rooms`.
- **A round:** a shared 3-2-1 countdown; everyone gets exactly the same targets (same seed) at once; a live standings sidebar with everyone's score climbing; after each round, ranked results (free-for-all points by placement), leader on top; a rematch button; the room stays open; a late joiner watches the live scores and plays from the next round.
- **Fair play:** every run replayed and verified on the server like a ranked run; a cheated run is void and shown so. Signed-in only (names from accounts; bans apply). No free chat: quick reactions only (glhf, gg, nice). A disconnect scores 0 for the round; the player can rejoin.
- **Walled off:** room runs never touch leaderboards, bests, seasons, percentiles, badges or the daily (like funbox). No ranked queue or ratings now (may come later; nothing here may preclude it).
- **Stack:** Supabase Realtime (broadcast and presence on private channels); Vercel serverless for create, join, starting rounds (the shared seed) and verifying runs. Desktop only (no mobile work). Lowercase copy, the existing look and all 8 themes.
- "Whatever you think would be a good addition, inspo from other sites": small additions below, each marked **my call**.

## Goals
1. **Rooms** with a 4-character code and a link `/room/<code>`, 2–8 players, private by default, optionally public and listed on `/rooms`.
2. **A lobby** everyone can see: members (avatar, handle, host crown, ready, online/away), the room's settings, ready toggles; host-only controls for settings, start, kick, make host, public/private.
3. **Synchronous rounds:** the server fixes a round's config and seed and a go time; every player's run starts at the go time by the server's clock after a shared 3-2-1; all play identical targets.
4. **Live standings** during a round, for players and watchers, from each player's own live score.
5. **Verified results:** each run is replayed on the server against the round's config; void runs, did-not-finish players and placements are decided by the server only; the round's ranked results and the match standings show to everyone.
6. **Matches:** one round, or first to 3 round wins; rematch starts a new match in the same room.
7. **Quick reactions** from a fixed list.
8. **Resilience:** a reload or dropped connection rejoins the room (0 for a round in progress); the room keeps working if Realtime is down (slower, without live scores).
9. **Walled off** from every ranked surface and every local best.
10. Lowercase copy, shared Button/IconButton, contrast in all 8 themes (text ≥ 4.5, icons ≥ 3), as the clarity specs check.

## Non-goals
- Ranked matchmaking, ratings, a queue, seasons for rooms (later, see "room for ranked later").
- Chat of any kind beyond the fixed reactions; voice.
- Teams, tournaments, brackets, friends lists, invites by handle, notifications.
- Watching another player's first-person view or replaying a room run (no logs are kept).
- Mobile layouts, touch input, phone screenshots or phone assertions (existing phone tests must still pass).
- Changes to `src/sim` or `src/render`.

## Anti-goals
- **The game waits on the network.** Nothing in the run loop awaits a request; the live sidebar costs no frame time (DOM writes at most every 250 ms, as the HUD writes numbers today).
- **A result the server did not decide.** Places, points, void and dnf come only from the database; nothing a client broadcasts can change them.
- **A seed out before its round.** A round's seed is created at start and read only by that round's roster.
- **Free text between players.** No field anywhere lets one player show words of their choosing to another (room names are not a thing; handles are already moderated).
- **A room run on any board, best, season, percentile, badge, streak or the daily.**
- **Blowing the Supabase free quota by default** (see "budget").

## Constraints
- Next.js 16 custom build: read `node_modules/next/dist/docs/` (route handlers with dynamic segments, `useSearchParams`, static vs dynamic pages) before writing Next code. AGENTS.md is never committed.
- Supabase free tier: **Realtime 200 peak connections, 2 million messages a month, 100 messages a second, 100 channel joins a second, 20 presence messages a second, 256 KB payloads** (Supabase docs, 2026-12-09). A broadcast counts as 1 sent + 1 per receiving client. A server that subscribes is billed for receiving everything, so the server never subscribes.
- Vercel Hobby: serverless only, no long-lived process, cron once a day (the existing `/api/cron/cleanup`). Nothing may rely on a server timer firing at a second's precision.
- Migrations: next free number. Main ends at `20261204000021_daily.sql`; the unmerged badges branch holds 000020. Rooms take **`20261204000022_rooms.sql`**, additive only. The live push is the owner's step, before merging.
- The fake backend (`src/account/fake`) mirrors the server's rules through the same server cores (`ServerDeps`/`ServerStore`), and the contract suite (`src/account/contract.ts`) holds fake and Supabase to one behaviour.
- Tests: vitest (units, `supabase/tests` on PGlite), Playwright headless, 2 workers, port 3100, keyless (always the fake). One Playwright run at a time.
- Desktop only; pointer lock needs a user gesture (a click), which shapes the countdown.

## Approaches
1. **The database is the truth; Realtime is the doorbell and the live-score bus (picked).** Room, members, rounds and results live in Postgres behind security-definer functions. Every change that matters sends a tiny `nudge` on the room's private channel; clients answer a nudge by re-reading the room's state in one call. Live scores and reactions are client broadcasts and are cosmetic. Runs are verified by a Vercel route with the game's own sim. Lost or forged broadcasts cannot change an outcome, the whole state machine is testable in PGlite and the fake, and polling works as a fallback.
2. **Realtime only, host's client authoritative** (state in presence and broadcast, the host's browser decides the round and the results). Cheap and fast, but the host can cheat, a host disconnect loses the room, and nothing can be verified. Rejected.
3. **Polling only, no Realtime.** Every member polls the state every second and posts live scores to a route. Simple, but it multiplies Vercel invocations and database reads, live scores lag, and the owner chose Realtime. Rejected as the main path; kept as the fallback when a channel cannot be joined (goal 8).
4. **A separate realtime service** (PartyKit, Liveblocks, Durable Objects): a better fit for authoritative game rooms, but a new vendor and a second runtime. Rejected (owner chose Supabase).

## The design

### Identity and access
- Signed in, with a handle, not banned: needed to make, join or act in a room (`401 unauthorised`, `403 no_handle`, `403 banned`, the same order as `/api/tickets`). A player banned while in a room has later submissions voided (`banned`) and is removed on the next state change.
- Signed out: `/rooms` and a room link show the room's public facts (drill, players, status) with `sign in to join` (**my call**: seeing a room is harmless and makes a shared link land well).
- Names and avatars come from profiles (the public profile view); a hidden avatar shows the default as everywhere else.

### Rooms and codes
- Code: 4 characters from an alphabet without look-alikes (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`, 31 symbols, about 924k codes), unique among rooms not closed, case-insensitive in the URL, shown upper-case. **my call**
- `/room/<code>` is the room. A bad or closed code shows a not-found block with `make a room`.
- Private by default; the host toggles `public`. Public rooms that are open, not locked and not full appear on `/rooms`.
- Size: at most 8 members, watchers included (**my call**: one cap keeps the connection budget simple). A ninth gets `full`.
- **Host:** the maker. The host can hand host to another member, kick a member (a kicked player cannot rejoin that room: `kicked`), change settings, toggle public, lock the room (below) and start. When the host has not been seen for 60 s, host passes to the longest-present member on the next state read (**my call**, as TETR.IO). A host who leaves hands host the same way at once.
- **Leaving:** a `leave` button; closing the tab sends a best-effort leave (`pagehide` + `navigator.sendBeacon` or `fetch keepalive`). A member not seen for 10 minutes is removed on the next state read.
- **Seen:** each open room page calls a cheap `room_seen` every 20 s (direct RPC, not a Vercel route). It drives host handover and removal; presence (below) drives the online dot only.
- **Closing:** a room with no members closes. The existing daily cron deletes closed rooms (and their rounds and results) after 24 h, and closes rooms untouched for 6 h.
- **Cap on open rooms** server-wide: `ROOMS_OPEN_MAX = 40` (**my call**; 40 rooms of 5 is the 200-connection cap); making a room past it answers `429 busy` and the page says `rooms are full, try again soon`. Per player: 10 rooms made per hour, 60 joins per hour (stops code guessing), `429 too_fast`.

### Settings (host only, visible to all)
- **Drill:** one of the five built-ins, or a **custom code** (`aimver1.…`, as the custom page shares). A code is decoded and repaired on the server (`decodePreset`, `repairPreset`), must be the current rules and **one step** (`one drill only` otherwise; **owner to confirm**, see the list), 5–120 s. The room stores the resolved step (drill, length, params, modifiers) and the preset's name, never re-reading the raw code.
- **Length:** 15, 30 or 60 s for built-ins (clusters is its 150 kills, as everywhere); a code keeps its own length.
- **Twist:** none or one of the seven funbox twists, filtered by `twistsFor(drill)`; built-in drills only (**my call**: a code already carries its own modifiers, and mixing the two has no clean rule). The flashlight is visual only, so it is honour-based in a room (a modified client could switch it off); the picker row is labelled the same as funbox and the spec accepts that limit.
- **Match:** `one round` or `first to 3`.
- Any settings change clears everyone's ready (**my call**, as Monkeytype tribe), and is refused while a round is running.

### Ready and start
- Each member toggles `ready`. **Sit out** (**my call**, TETR.IO's spectate toggle): a member may mark themselves `watching` for the next rounds; watchers never block a start.
- The host's `start` is enabled when at least 2 members are ready and every present (online) non-watching member is ready. **my call:** after 15 s with at least 2 ready, the host also gets `start anyway`, and the unready ones watch that round.
- **Start** (`POST /api/rooms/<code>/start`, host only): the server writes the round: round number, match number, the full run config without sensitivity (drill, length, params, modifiers, variant), a fresh random seed (`deps.seed()`), the twist, `go_at = now + ROUND_LEAD_MS` (5000 ms, **my call**), `deadline = go_at + length + ROUND_GRACE_MS` (20 000 ms, **my call**: upload time), and the **roster** (the ready, non-watching, present members). Ready flags clear. A start while a round is open answers `409 busy`.

### A round in the browser
- On the nudge the page re-reads the state, which now carries the round, and opens the arena (the play page's engine, as `/play/daily` reuses `PlayClient` with a `daily` prop: a `room` prop here; the builder may pull the shared start flow out of `PlayClient` rather than grow it).
- **Clock:** every state read returns the server's `now`; the page keeps an offset from the read with the shortest round trip among the last few (`offset = serverNow + rtt/2 − localNow`). Countdown and go use the corrected clock.
- **Countdown:** from the nudge to `go_at − 3 s` the stage says `click to lock in` (pointer lock needs a click); then `3`, `2`, `1`, `go`. The run's clock starts at `go_at` whether or not the player has locked; input before lock does nothing. Esc unlocks without ending the run; a click re-locks. `forfeit` ends the run as a 0 (dnf). Roster members only; everyone else watches.
- The run uses the player's own sensitivity (`degPerCount` from their settings, checked against `cm360`/`dpi` bounds as ranked runs are) and the round's config and seed, so all targets are identical.
- **On finish** the browser saves the run to local history (labelled, below) and submits it (`POST /api/rooms/<code>/submit`, summary + gzipped log in the existing wire format). The result view switches to the round results as soon as the server closes the round.
- **Watchers** (late joiners, sitting-out players, players who were not ready) see the live standings full-width and `next round` once it ends.

### Live standings
- During a round each playing client broadcasts `live { uid, round, score }` on the room's channel, only when its score changed and at most every `LIVE_MS = max(1000, 500 × roster size)` ms (1v1: 1 s; 8 players: 4 s), plus one at its end. **my call** (budget below).
- Every client shows a sidebar ordered by live score: place, avatar, handle, score; the viewer's own row highlighted with their gap to the leader (`−340`, **my call**). Between messages a score counts up to its new value (eased, no extra frames on the canvas). The viewer's own score comes from its own run, not the network.
- The sidebar is a DOM element beside the canvas, written at most every 250 ms, and only while a round runs. A per-viewer toggle `live standings` (on by default, remembered in localStorage) hides it during one's own run (**my call**).
- A `live` message whose `uid` is not in the current round's roster, or whose round is not the current one, is dropped. Live scores are cosmetic: the results never read them.
- Presence: each member tracks `{ uid }` with presence key = uid; the lobby shows online/away from it, and the sidebar marks a roster player who left presence as `disconnected`.

### Submitting and verifying
- `POST /api/rooms/<code>/submit` (Vercel, Node runtime, same body shape and 4 MB cap as `/api/runs`): auth → handle → banned → the player is in the round's roster → body. The core (`src/server/rooms.ts`, beside `daily.ts`) then:
  1. refuses a second result for the same round and player (`409 done`, answered with the stored result, so a retry is safe);
  2. decodes the log (`logOf`);
  3. `verifyRoomRun(summary, log, round)` in `src/account/verify.ts`: the log's config resolves exactly to the round's (drill, length, seed, params field by field, modifiers and variant field by field, as `twistOnly` does for the daily), the summary carries the round's labels, `houseRules` (rules version, no playlist, sensitivity), the shape checks (`badShape`) and the replay (`verifyRun`'s replay, exact numbers);
  4. timing against the round, not a ticket: submitted no earlier than `go_at + endedAtMs − TICKET_EARLY_MS` and no later than `deadline`;
  5. no inhuman-log check (**owner, 2026-12-09**: "i dont think we need a checker for inhuman runs since this is not going on leader board"; the replay check still guards the score; `over_top` does not apply);
  6. writes the result: `ok` with the replayed score, hits, shots, accuracy; or `void` with the reason. Nothing is written to `runs`, `daily_runs`, storage or any best.
- Any failure in 2–5 is `void` with the reason kept for the owner (as `finish`'s detail is today); the room shows `void` with no reason text (**my call**: the reason stays server-side, matching how unranked runs show today).
- **No signed ticket** (**my call**, departing from the chat's "shared-seed tickets"): tickets exist because a board run has no server state until it is submitted; a round does (the round row holds the seed, roster and go time), so the round row is the permission. The start route is what "issues" the shared seed.
- The round closes when every roster member has a result, or at the first state read or submit after `deadline` (lazy close in SQL, idempotent). Missing results become `dnf` (0). Closing computes places and points and sends a nudge.
- A client whose local timer passes `deadline` re-reads the state, which closes the round if no one else has.

### Placement, points, matches
- **Place:** by score descending; equal scores share a place (1, 1, 3). `void` and `dnf` rank below every `ok`, sharing the last place, 0 points.
- **Points:** `roster size − place` for `ok` results (8 players: 7 … 0; 1v1: 1 and 0), 0 for void and dnf. **my call**
- **Match:** `one round`: the round is the match. `first to 3`: a round win is a place of 1 (a shared first gives each a win); the match ends when anyone reaches 3 wins (co-winners on a tie). Match standings order: wins, then points, then best single score. **owner to confirm** (FFA first to 3 as round wins, points as the standings).
- After a match: `rematch` (host) starts a new match with the same settings and members, wins and points reset; anyone can still change ready; the room stays open. **Round history** (**my call**, Monkeytype-ish): a strip of this match's rounds with each round's winner.
- Kicked or left members leave the standings; their past rounds stay in the round results.
- **From round to round** (builder check; **owner to confirm**). The room has three states: `lobby`, `round` (countdown and play, until the round closes) and `between` (results of a round of an unfinished first-to-3 match).
  - **Ready is a lobby thing.** It is asked once per match: the first start of a match needs the ready rule above. Inside a match, `next round` (host) starts the next round at once (straight to the countdown), with no ready step and no `start anyway` wait.
  - **The roster is picked again each round:** the present (online, seen) members who are not watching. So a late joiner, or a player who stops sitting out, plays from the next round, with 0 wins and 0 points so far (as the owner's "plays from the next round"). Someone who joins during a round watches it.
  - **Rematch** ends the match and returns the room to the `lobby` with the same settings; everyone readies again (the owner's ready checks stay meaningful, and it gives people a moment to leave or change settings).
  - **Too few players:** if fewer than 2 would be on the roster, `next round` is refused (`need 2`). In a 1v1 first-to-3 whose opponent left or was kicked, the host gets `end match`: the match ends with standings as they are and **no winner**. The room goes back to the lobby.
- **Smaller rulings** (builder check, my calls):
  - Clusters has no length setting: its round length for the deadline is its own time cap (the same one its runs end on), plus `ROUND_GRACE_MS`.
  - `forfeit` sends a forfeit to the submit route at once; the player's result is `dnf` (0) right away, so the round can close before the deadline.
  - `void` and `dnf` never win a round, even when everyone else is also void or dnf (then the round has no winner).
  - Losing pointer lock ends a run today (`src/app/play/engine.ts`); in a room it must not (the run keeps going and a click re-locks). This is a room-only change in the play layer, not the sim.
  - One tab per player per room: a second tab of the same player on the same room takes over, and the first shows `open in another tab` with `use here` (one Web Lock per room in the browser; presence keyed by uid shows one player either way).

### Round results screen
Ranked rows: place, avatar, handle, score, accuracy, hits, points, and a `void` or `dnf` tag where it applies; the match standings above with the leader on top; `next round` (host, while the match runs) or `rematch` (host, after it); `leave`. The viewer's row is marked. No share message for rooms (**my call**; the link itself is the share).

### Quick reactions
- Fixed list: `glhf`, `gg`, `nice`, `wp` (**my call**: `wp` added). Buttons in the lobby and on the results; number keys 1–4 outside a run. Broadcast `react { uid, r }`; shown as a small bubble beside the player's row for 3 s. At most one per 2 s per player (client-side), dropped if `r` is not in the list or `uid` not a member. A per-viewer `mute reactions` toggle (**my call**).
- Known limit: broadcasts are not signed by sender, so a modified client could show a reaction under another member's name. The list is fixed and harmless; results are never affected. Accepted.

### Additions (my calls, from other sites; each small)
- **Sit out / watching** (TETR.IO's spectate toggle): above.
- **Lock room** (TETR.IO): the host stops new joins (`locked`); members can still rejoin after a disconnect.
- **Settings reset ready** (Monkeytype tribe): above.
- **Gap to leader** in the live sidebar (racing games' interval timing): above.
- **Round history strip** of the match: above.
- Not taken: room chat (owner: no), custom room names (free text), spectator counts beyond 8, replays.

### Data model (migration `20261204000022_rooms.sql`, additive only)
Builder refines names and columns; the shape:
- `rooms (id uuid pk, code text, kind text default 'custom', host uuid, public bool, locked bool, settings jsonb, match int, created_at, touched_at, closed_at)`; a unique index on `code` where `closed_at is null`. `kind` exists so a later ranked mode can be another kind without a new table.
- `room_members (room_id, user_id, joined_at, seen_at, ready, watching, kicked, left_at)`, pk `(room_id, user_id)`.
- `room_rounds (room_id, round, match, config jsonb, seed bigint, twist text, go_at, deadline, roster uuid[], closed_at)`, pk `(room_id, round)`.
- `room_results (room_id, round, user_id, status 'ok'|'void'|'dnf', reason text, score, hits, shots, accuracy, place, points, at)`, pk `(room_id, round, user_id)`.
- All with RLS on, every grant revoked, no policies (the daily's pattern); everything goes through `security definer` functions with `search_path = ''`, revoked by name and granted per role:
  - authenticated, caller only (`auth.uid()`): `room_state(code)` (members' full state; the round's seed only to its roster, only once the round exists; closes an overdue round, hands host on, removes stale members; returns the server's `now`), `room_seen`, `room_ready`, `room_watch`, `room_settings`, `room_kick`, `room_make_host`, `room_public`, `room_lock`, `room_leave`;
  - anon and authenticated: `room_peek(code)` (public facts for the signed-out view: drill, length, twist, player count, status; no member list for a private room, **my call**), `rooms_public(limit)`;
  - service role: `room_create`, `room_join`, `room_start`, `room_submit` (writes a result, closes the round when complete), and the cleanup functions the cron calls.
- **Nudges from the database:** every function that changes a room calls `public.room_nudge(room_id)`, which calls `realtime.send(jsonb_build_object('v', …), 'nudge', 'room:' || room_id, true)` inside an exception handler, so a failed send never fails the write (Supabase notes a database broadcast fails until a client has connected that day). Writes and their nudge commit together; no route calls the Realtime REST API.
- **Channel authorisation:** topic `room:<room uuid>` (the uuid, not the code, so a topic cannot be guessed from a code). Policies on `realtime.messages`: `select` (receive broadcast and presence) and `insert` (send broadcast, track presence) for `authenticated` when `public.room_topic_member(realtime.topic())` is true: the caller is a member of that room, not kicked, not left, and the room not closed. The helper is `security definer` so the policy reads no table directly. The migration must **not** `alter table realtime.messages enable row level security` (Supabase: it is already on, and the statement fails the transaction with 42501).
- Known limit (Supabase caches channel policies for a connection's life): a kicked member's existing subscription keeps hearing and sending until it resubscribes or its JWT refreshes. Their client leaves on the kick nudge; a modified client could keep listening to live scores for up to the JWT's life (1 h by default). Results, seeds and state are unaffected (all through `room_state`, which checks membership on every call).

### The client side
- `Backend` gets the room calls (fake and Supabase, one contract): `roomCreate`, `roomJoin`, `roomStart`, `roomSubmit` (to the routes), `roomState`, `roomPeek`, `roomsPublic` and the member actions (direct RPCs).
- A `RoomBus` interface (`subscribe(roomId, { nudge, live, react, presence })`, `send(event)`, `track()`, `close()`) with two implementations: **Supabase** (`supabase.channel('room:<id>', { config: { private: true, presence: { key: uid } } })`, `broadcast.self` off) and **fake** (below).
- On a nudge the page re-reads `room_state` (coalesced: at most one read in flight plus one queued). If the channel fails to join or drops for more than 10 s, the page polls `room_state` every 3 s until it is back, with no live scores (`live off` in the sidebar). **my call**
- Local history: room runs are saved with a new optional summary label `room: { id, round }`; `isPlainRun` and `isFunboxRun` exclude them, so they never set or show a best; history shows a `room` tag; **they are not pushed by sync** (`pushable` false), so the `runs` table needs no new column. **my call**
- Routes: `/rooms` (public list + `make a room` + `join by code`), `/room/[code]`, `POST /api/rooms`, `POST /api/rooms/[code]/join`, `/start`, `/submit`. Home: a `rooms` entry in the tools area (placement left to the builder).
- Copy, all lowercase labels: `make a room`, `join`, `code`, `copy link`, `public`, `private`, `lock`, `ready`, `not ready`, `watching`, `start`, `start anyway`, `kick`, `make host`, `leave`, `one round`, `first to 3`, `click to lock in`, `forfeit`, `next round`, `rematch`, `void`, `dnf`, `disconnected`, `full`, `kicked`, `busy`, `live off`. No sentences, tooltips or helper text (house rule), except the single `rooms are full, try again soon` refusal (**my call**, matches the daily's short states).

### Budget (Supabase free plan)
- Connections: one per open room page; `ROOMS_OPEN_MAX = 40` with up to 8 members can exceed 200 only if most rooms are full; the cap is a constant the owner can lower.
- Messages per round (broadcast counted 1 + receivers): 8 players, 60 s, `LIVE_MS` 4 s: 8 × 15 sends × 8 ≈ 960, plus nudges and presence ≈ 1100. 1v1 30 s: ≈ 70. At a realistic mix (mostly 2–4 players) that is several thousand rounds a month inside 2M. Per-second: a full 8-player room is about 16 messages a second; about 6 full rooms at once reach the 100/s cap. **owner to confirm** staying on the free plan with these intervals; Supabase's Usage page is the place to watch.

### Testing
- **Units (vitest):** code generation and parsing; placement, points, match end (ties, void, dnf, co-winners); `verifyRoomRun` (wrong seed, drill, length, params, twist, rules, sensitivity, edited log, forged score, a custom step's exact params); round timing (early, late, deadline); the clock offset; `LIVE_MS` and the live throttle; the nudge coalescing; message filtering (non-roster uid, old round, unknown reaction); room labels kept out of bests (`isPlainRun`, `pushable`).
- **Server cores** with the fake store (as `src/server/daily.test.ts`): create/join/start/submit orders and refusals (auth, handle, ban, full, kicked, locked, busy, too_fast, not roster, done, not host).
- **Database (PGlite, `supabase/tests/rooms.test.ts`):** schema, grants and RLS (no direct table access for anon or authenticated); every function's caller checks (only the host kicks, sets, starts; a non-member reads nothing; the seed only to the roster); lazy close, host handover, stale removal; 8-member cap under two concurrent joins; parity with the fake (as the daily's parity tests).
  - **Realtime in PGlite:** `stub.sql` gains a minimal `realtime` schema: `realtime.messages (topic text, extension text, payload jsonb, event text, private bool)` with RLS on (as Supabase ships it, so the migration's "do not enable" rule is exercised), `realtime.topic()` reading a setting the harness sets (`realtime.topic`), and `realtime.send(...)` inserting into a stub log table. Tests then: assert each state change sends exactly one nudge to `room:<id>`; and run `select`/`insert` on `realtime.messages` as authenticated with a topic set, to show members pass and non-members, kicked and left players fail. What PGlite cannot show: that Supabase's Realtime server actually applies these policies on join, caches them, and delivers.
- **The fake:** `FakeRoomBus` over `BroadcastChannel` (`aimver-fake-rooms`), and fake nudges sent by the fake store's room writes. Two tabs of one browser context share the fake state (localStorage) and BroadcastChannel; Playwright contexts share neither, so multiplayer e2e uses **two pages in one context**. Two things the fake needs: a **per-tab session** (an e2e-only sessionStorage override, so each tab is a different fixture player) and a **lock around fake writes** (`navigator.locks`), since two tabs now write the shared state at once. Presence in the fake: each tab announces itself on the channel and answers a `who` ping; leave on `pagehide`.
- **Contract suite:** the room calls on fake and Supabase (`contract.ts`).
- **Playwright (desktop, chromium):** make a room, second tab joins by link; ready; countdown; both play scripted runs (`e2e/scripts.ts`) on the same seed; live sidebar moves; results ordered, points right; a forged submission is `void`; a tab closed mid-round is `dnf`; rejoin watches the next round; kick; host handover; rematch; `/rooms` lists a public room and not a private one; reactions show and mute. Clarity in all 8 themes for the lobby, countdown, live sidebar, results and `/rooms`.
- **Live (`npm run live`, opt-in, two real test accounts):** the only place Realtime itself is tested: a member joins `room:<id>` privately and receives a database nudge; a non-member's private join is refused; a live broadcast reaches the other member; presence sync shows both.
- **Guards:** `src/sim` and `src/render` unchanged; look check 0 changed pixels on the existing stills; determinism specs unchanged.

### Room for ranked later
Nothing here blocks it: `rooms.kind`, results keyed by round and player with places, and the verification path are what a later rated mode or queue would read; ratings would be a new table over `room_results`. Nothing is built for it now.

## Left to the builder
Page layouts (lobby, sidebar, results, `/rooms`), the home entry's place, function and column names, the clock-sync detail within the rule above, the countdown's look, reaction bubble visuals, the exact cleanup thresholds' implementation in the existing cron, how `PlayClient` is split or extended for rooms, the RoomBus file layout, and the e2e session override's name.

## Live-deploy checklist (the owner's steps)
In this order; none is run by the build.
1. **Realtime setting (owner):** Supabase → Project Settings → Realtime: turn **off** "Allow public access", so only private channels can be joined (the site uses no public channels). Leave the rest at defaults.
2. **No new environment variables.** Rooms use the existing `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`. The daily's `AIMVER_DAILY_SECRET` is not used.
3. **The migration, before merging:** `supabase db push` (or paste `supabase/migrations/20261204000022_rooms.sql` into the SQL editor; one transaction). If the badges migration 000020 is still not on the remote, a later push of it needs `--include-all`. It only adds tables, functions and policies on `realtime.messages`.
4. **Verify (SQL editor):**
   - `select policyname, cmd from pg_policies where schemaname = 'realtime' and tablename = 'messages';` shows the rooms select and insert policies.
   - The privileges query from the daily's checklist, for the room functions: `room_peek` and `rooms_public` anon true; `room_state` and the member actions anon false, authenticated true; `room_create`, `room_join`, `room_start`, `room_submit` neither.
   - `select count(*) from public.rooms;` is 0.
5. **Merge `rooms` → `main` and push** (Vercel deploys main).
6. **After the deploy, with two accounts in two browsers:** make a private room, join by link, ready, start: both see the countdown, the same targets and each other's live score; the results rank both; `rematch` works; `/rooms` does not list it; toggle public and it appears. A signed-out browser on the link sees `sign in to join`. In Supabase → Realtime → Inspector (or the Usage page), messages and connections rise and fall back.
7. **Watch the quota** for the first weeks: Supabase → Usage → Realtime messages and peak connections. If near the limits, lower `ROOMS_OPEN_MAX` or raise `LIVE_MS`'s per-player factor in code.
8. **Rollback:** revert the merge (or redeploy the previous deployment). The migration is additive and can stay; turning "Allow public access" back on is optional (nothing else uses Realtime).

## Owner to confirm
(Defaults stand until answered. Most important first.)
1. **Round to round in a first-to-3:** ready once per match, `next round` starts at once, the roster is re-picked each round (late joiners play the next round with 0 wins), `rematch` goes back to the lobby's ready step, and a match short of 2 players ends with no winner.
2. **Free-for-all first to 3** means first to 3 round wins (a shared first counts for each); points by placement (`players − place`) are the standings and the tie-break.
3. **Custom codes: one-drill codes only** (5–120 s), not multi-step playlists; and no twist on top of a code.
4. **Free plan budget:** live scores every `max(1 s, 0.5 s × players)` (8 players: every 4 s, smoothed by count-up) and at most 40 open rooms, to stay inside Supabase's free Realtime quota.
5. **Inhuman runs: answered by the owner**: no inhuman-log check in rooms (they never reach a leaderboard). The replay check stays.

## Builder check (2026-12-09)
One fresh reviewer read the document. Its one important question, how a match moves from round to round and who plays each round, is settled under "From round to round" (owner to confirm, item 1). Its smaller points (clusters' deadline, forfeit, void never wins, pointer-lock loss, two tabs) are settled under "Smaller rulings" as my calls.

## As built (2026-12-09, branch `rooms`)

Tasks 1–15 on `rooms`, with `main` (b91419f: badges, PR #2, the finder change) merged in at 5356a7f, then the final review's fix wave (f9bc3a1..). Live since 2026-12-10 (see "Went live" below). Where this section and the design above differ, this section is how the code is. The SQL (`supabase/migrations/20261204000022_rooms.sql`) and `src/rooms/constants.ts` are the source for every name and number below.

### Against the ten goals
1. **Rooms.** A 4-character code from `src/rooms/code.ts`'s alphabet (unique among open rooms, upper-cased), `/room/<code>`, 2–8 members, private by default, `public` lists it on `/rooms`. The list shows only open, public, unlocked, not-full rooms with a current member seen in the last 60 s.
2. **Lobby.** Members show avatar, handle, host crown, ready / not ready / watching and online/away. Everyone sees the settings. The host gets settings, start (`start anyway` after 15 s), kick (asks first, below), make host, public/private and lock. Ready toggles, `watching` (sit out), reactions, `copy link` and `leave` are there too.
3. **Synchronous rounds.** `room_start` writes the round: config without sensitivity, a fresh uint32 seed (only the roster can read it, and only once the round exists), `go_at = now + 5 s`, deadline and roster. Pages correct their clock with `ClockSync` (`src/rooms/clock.ts`). The session opens with a fixed start at `go_at` (`3, 2, 1, go`), and pointer lock needs the player's click (`click to lock in`).
4. **Live standings.** Each player broadcasts a throttled `live` score (`liveIntervalMs = max(1000, 500 × roster)`, plus a final one). During a player's own run it is one entry in the HUD row (`place 2 / 2 · −1350`). The full ordered list shows only when not playing (see departures).
5. **Verified results.** `POST /api/rooms/<code>/submit` replays every run against the round (`verifyRoomRun`, `roomTiming`). Void, dnf, places and points come only from SQL (`room_settle` / `room_close_round`). Results show `void` / `dnf` tags and match standings.
6. **Matches.** `one round` or `first to 3` (round wins, points as standings). `next round` runs between rounds. `rematch` (once over) and `end match` (between rounds, whoever is present) are `room_new_match`.
7. **Quick reactions.** `glhf`, `gg`, `nice`, `wp`, as buttons and keys 1–4 outside a run, at most one per 2 s, shown 3 s, with `mute reactions`.
8. **Resilience.** A reload keeps membership, host and ready (and forfeits an open round at once). With the bus down the page polls `room_state` every 3 s with no live scores (`live off`). A bus that drops after it was up is resubscribed after 30 s. A first read that fails is read again on a 2 s to 30 s backoff, and a submit is retried until the deadline (below).
9. **Walled off.** Room runs are saved locally only with a `room: { id, round }` label. `isPlainRun` / `isFunboxRun` exclude them and sync never pushes them (`pushable` false). Nothing writes `runs`, `daily_runs`, storage, bests, badges or seasons.
10. **Look and copy.** Everything is lowercase and uses the shared Button/IconButton. Ten clarity screens (`rooms`, `room-lobby`, `room-peek`, `room-countdown`, `room-live`, `room-results`, and from the fix wave `room-watch`, `room-full`, `room-kicked`, `rooms-busy`) are checked in all 8 themes. **Labels on screen:** the design's list (Copy, above) plus `in game` and `finished` (the phase words, owner 2026-12-09), `lobby`, `leave` on the watch view and `none` in the picker.

### Database (migration `20261204000022_rooms.sql`, additive, one transaction, `lock_timeout = '5s'`)
- **Tables:**
  - `rooms` (id, code, kind `custom`, host, public, locked, settings, match, created_at, touched_at, closed_at);
  - `room_members` (room_id, user_id, joined_at, seen_at, ready_at, watching, kicked, left_at, and the write window `acts_at`, `acts_n`);
  - `room_limits` (user_id, kind `create` | `join` | `peek` | `start` | `replay`, at, and room_id and round, set exactly for `replay`, the slot of a replay claim);
  - `room_rounds` (room_id, round, match, config, seed bigint, twist, go_at, deadline, roster uuid[], closed_at);
  - `room_results` (room_id, round, user_id, status `ok` | `void` | `dnf`, reason, score, hits, shots, accuracy, place, points, at).
  
  RLS is on and every grant is revoked from anon and authenticated, with no table policies.
- **Functions** (`search_path = ''`; all `security definer` except `room_ms`, a plain immutable SQL function), 32 in total:
  - anon, authenticated and service_role: `rooms_public(limit)`;
  - authenticated and service_role: `room_peek(code)` (signed-in only, 120 an hour, volatile, so call it with POST);
  - authenticated only: `room_state(code)`; the member calls `room_seen`, `room_ready`, `room_watch`, `room_kick`, `room_make_host`, `room_public`, `room_lock`, `room_leave` and `room_new_match`; and `room_topic_member(topic)` (for the channel policies);
  - service role only: `room_create`, `room_join`, `room_settings`, `room_start`, `room_round`, `room_submit`, `rooms_cleanup`;
  - internal (no role): `room_nudge`, `room_ms`, `room_phase`, `room_settle`, `room_close_round`, `room_forfeit`, `room_sweep`, `room_tidy`, `room_enter_as`, `room_enter`, `room_after`, `room_peek_of`.
  
  The fix wave changed three signatures and added no function: `room_enter(text, boolean)` and `room_enter_as(uuid, text, boolean)` (the flag counts a member write), `room_round(uuid, text, integer)` (the round to claim a replay for).
- **Bounds (the fix wave):**
  - `room_start`: at most 120 starts an hour per host (`start` rows), counted under the room lock after the host check; past it `too_fast` (429).
  - `room_round` returns the database's `now`; the submit route answers `too_soon` (before go plus the summary's own end) and `late` (past the deadline) on it before any unzip. The check after the replay stays.
  - Replay claims: `room_round` with the open round takes a claim for the caller's slot under the room lock: one at a time (a claim younger than 10 s answers 503 `pending`), at most 6 per slot and 300 an hour per player (`too_fast`, 429). A claim lapses by itself after 10 s; a forfeit asks none.
  - Member calls that change nothing (`room_ready`, `room_watch`, `room_public`, `room_lock`, `room_make_host` on oneself or the host, `room_kick` of an already kicked member, identical settings) write nothing and send no nudge.
  - Member writes (`room_ready`, `room_watch`, `room_kick`, `room_make_host`, `room_public`, `room_lock`, `room_new_match`, and `room_settings` from the `/settings` route) are at most 60 a minute per member (`acts_at`, `acts_n`); past it `busy` (the route's 409), nothing written and no nudge. Reads (`room_state`, `room_seen`) and `room_leave` are not counted.
  - Lock order: `room_state`, `room_round` and `room_submit` prove membership or roster with a plain select before they lock the room row, as `room_enter_as` does; a stranger's call never locks a room.
  - `have_room` (create) counts current membership only. A submit `round` beyond int32 is 404 `no_round`.
- **Channel:** private topic `room:<room uuid>`. Every write that changes a room sends one `nudge` from the database (`realtime.send` inside an exception handler).
- **Policies on `realtime.messages`** (the migration never alters the table): `rooms_receive` (select) and `rooms_send` (insert), for `authenticated`, extension `broadcast` or `presence`, when `room_topic_member(realtime.topic())` holds.

### Constants (`src/rooms/constants.ts`; the SQL writes the same numbers as literals)
| name | value | | name | value |
|---|---|---|---|---|
| `ROOM_MAX` | 8 | | `PRESENT_MS` | 45 s |
| `ROOMS_OPEN_MAX` | 40 | | `SEEN_EVERY_MS` | 20 s |
| `ROOMS_MADE_HOUR_MAX` | 10 | | `START_ANYWAY_MS` | 15 s |
| `ROOM_JOINS_HOUR_MAX` | 60 | | `POLL_MS` | 3 s |
| `ROOM_PEEKS_HOUR_MAX` | 120 | | `CHANNEL_DOWN_MS` | 10 s |
| `ROUND_LEAD_MS` | 5 s | | `ROOM_IDLE_MS` | 6 h |
| `ROUND_GRACE_MS` | 20 s | | `ROOM_KEEP_MS` | 24 h |
| `ROUND_WINS` | 3 | | `LIVE_DOM_MS` | 250 ms |
| `HOST_AWAY_MS` | 60 s | | `REACT_SHOW_MS` | 3 s |
| `MEMBER_STALE_MS` | 10 min | | `REACT_GAP_MS` | 2 s |
| `ROOM_STARTS_HOUR_MAX` | 120 | | `ROOM_ACTS_MAX` | 60 |
| `ROOM_REPLAYS_SLOT_MAX` | 6 | | `ROOM_ACTS_WINDOW_MS` | 60 s |
| `ROOM_REPLAYS_HOUR_MAX` | 300 | | `ROOM_REPLAY_CLAIM_MS` | 10 s |

`liveIntervalMs(n) = max(1000, 500 × n)` and `LIVE_SCORE_MAX` (1e7, live scores are held to 0..1e7) live in `src/rooms/live.ts`. The page's own timings: `FIRST_READ_MS` 2 s (doubling to 30 s) and `NUDGE_READ_MS` 1 s (`src/app/room/controller.ts`); `SUBMIT_RETRY_MS` 1 s, 3 s, then `SUBMIT_RETRY_EVERY_MS` 5 s, `SUBMIT_PENDING_MS` 1 s, `SUBMIT_SENDS_MAX` 6 (`submit.ts`); `KICK_ARM_MS` 3 s, `KICK_GUARD_MS` 400 ms (`Members.tsx`); `HOST_SETTLE_MS` 300 ms (`Lobby.tsx`); `LIST_EVERY_MS` 20 s (`/rooms`).

### Routes
- **Pages:** `/rooms` (public list, `make a room`, join by code) and `/room/<code>`. Home has a `rooms` card between funbox and convert.
- **API:** `POST /api/rooms` (create), `POST /api/rooms/<code>/join`, `/settings`, `/start` and `/submit`. Each is Node, service role, and runs a core in `src/server/rooms.ts`.
- **`room_settings` became a route** (`/settings`), not the member RPC the design listed: a custom code must be decoded and repaired on the server (`decodePreset`, `repairPreset`), and SQL cannot do that. `/start` and `/settings` answer 404 `not_found` to a non-member.
- **Member calls and reads** are direct RPCs (`roomAct`, `roomState`, `roomPeek`, `roomsPublic` on `Backend`; the fake and Supabase share one contract).

### Play layer
`src/game/session.ts` (`startSession`) gained three options: `startAt` (a fixed go instant, with the `3, 2, 1` cue from it), `keepOnLockLoss` (losing pointer lock does not end the run, and a click re-locks) and `onLive` (the live score, told when it changes and once at the end). `src/game/setup.ts`'s `summaryOf` takes the `room` label. The change is in `src/game`, not `src/sim`, because the start, the lock and the HUD belong to the session around the sim. The sim and the render are unchanged (`git diff origin/main -- src/sim src/render` is empty), so replays and determinism hold.

### Departures from the design (with reasons)
- **Four phases, not three:** `lobby`, `round`, `between` and `over` (a finished match waiting for `rematch`). Without `over`, a finished match could not be told from an unfinished one.
- **`end match` is `room_new_match`**, the same call as `rematch`: host only, in `over`, or in `between` whoever is present (owner decision, 2026-12-09: a first to 3 where every round is void or tied can always be ended). Not during a round. It ends with no winner and goes back to the lobby.
- **`kick` asks first** (owner decision, 2026-12-09). The first click arms that row: its control becomes a text `kick` in the warning colour for 3 s, and a second click kicks. A click within 400 ms of arming is ignored, so a double click cannot arm and confirm. Arming another row, a click elsewhere or the 3 s disarms. `make host` and `kick` sit a 12 px gap apart. While a host row call is in flight, and until 300 ms after the next list, every row's `kick` and `make host` are disabled. A kick stays final for that room.
- **Phase words** (owner decision, 2026-12-09): `lobby`, `in game` (a round or between rounds) and `finished` (over) on the public list and the peek; the raw `round`, `between` and `over` never reach the screen. The picker's `none` stays.
- **Kick, leave and stale removal give dnf at once** for an open round the player is on, so the round can close without waiting for the deadline.
- **A code drill's preset name is stored as `'preset'` and never rendered.** No player-chosen text reaches other players.
- **A reload forfeits an open round at once.** The page cannot rejoin a run in progress. The reload does not leave the room (next item).
- **Leaving (design line 75):** closing or reloading the tab does not leave, and the page sends no leave as it goes. A reload keeps member, host and ready. A closed tab reads away, drops off the next roster after 45 s, loses host after 60 s and is removed after 10 min. Mid-round, the closing page sends a keepalive forfeit, so the others need not wait out the 20 s grace. Only the `leave` button leaves. Reason: a leave cannot be told from a reload in `pagehide`, and goal 8 outranks the best-effort leave.
- **Tabs (design line 136):** the first tab keeps the room. A second tab shows `open in another tab` with `use here`, which takes over. It is not automatic, so opening a tab never interrupts a round being played.
- **Peek:** `room_peek` is for signed-in players only (not anon, unlike design line 161), 120 an hour, with the limit checked before any lookup. Joins are 60 an hour, also checked before any lookup. A stranger's `room_state` counts as a peek. Signed out (or signed in without a handle), a room link shows only `sign in to join`, with no facts and no read (unlike design line 66).
- **Strangers learn nothing:** every member call answers a caller with no membership row `not_found`, exactly as for a made-up code, without taking the room's row lock. A member who left or was kicked gets `not_member`.
- **Settings** are refused (`busy`) outside the lobby (between rounds and after a match too), so a match's rounds stay comparable.
- **No inhuman-run check** (owner: results never reach a leaderboard). The replay check stays.
- **Submit:** a stored result answers 409 `done` with its status before any unzip or replay, after the deadline too. The page marks a round done before it sends. An oversize log is sent as a forfeit.
- **Present / online:** a member is present if in presence (while the bus is up; presence keys of non-members are ignored) or seen by the server within 45 s.
  - While some member is missing from presence, the page reads every 10 s.
  - The 20 s `seen` ping is a `room_state` read (it marks the member seen), so a lost nudge is caught within 20 s in every phase.
  - Nudges read at most once a second, with a trailing read.
  - A bus still down 30 s after it was up is replaced by a fresh subscribe.
  - The page reads when the bus comes up and when it drops.
  - A read sent before a `leave` answered is dropped.
- **Submit retries:** at once, then after 1 s, 3 s and every 5 s while the round's deadline allows, on `failed` and `offline`; at most 6 such sends. A `pending` answer (another call of this run is being judged; it takes no replay) is asked again after 1 s and is not counted toward the 6: only the deadline bounds it. `done`, `too_fast` and other refusals are final.
- **Pages:** `sign in to join` carries `from` (the room, or `/rooms`) so sign in comes back; a brand-new player who signed in through it is sent there after the handle claim too (the claim form takes the stored return path and clears it, and follows it only when it is a room link, `/rooms` or `/room/<code>`; a new player who signed in from any other page stays on the account page after the claim, as before). A signed-in player with no handle who opens the link is shown the claim form, which stays on the account page after the claim. A refused join (`full`, `locked`, `busy`) shows its note beside an enabled `join`; a join refused `kicked` shows `kicked` in its place. The member row's actions column sizes to its content, so the armed `kick` does not cover the ready text. The watch view has `leave`. The results' member list shows no ready states. A score with decimals is not eased. The reaction buttons are off while the bus is down. `/rooms` reads again every 20 s while visible, and a failed read shows `busy`.
- **The public list** hides a room with no current member seen within 60 s.
- **Live standings:** no sidebar. During one's own run there is a compact line in the HUD row (place of n and the gap; the `live standings` toggle hides it). The full list shows only when not playing. The full-screen stage would have put a sidebar over targets.
- **Banned:** a banned player sees the not-found block, as on profiles. The settings refusal reads `one drill only` (owner to confirm the label, below).
- **`ClockSync`** drops its kept sample when a new one disagrees by more than both delays plus 1 s, and ignores a sample with a negative or over-30 s round trip.
- **Ties in round results** list in user id (uuid byte) order. Postgres refuses `COLLATE "C"` on uuid, and the byte order equals the JS `<` on the ids.
- **The Realtime bus** (`src/account/supabase/roomBus.ts`):
  - removals are queued per client;
  - it never binds a channel that is not freshly closed;
  - before the first join, only `CHANNEL_ERROR` stops it (a refused join); on `TIMED_OUT` or `CLOSED` it reports down and the controller's backoff replaces it with a fresh subscribe;
  - after it has been up, `CHANNEL_ERROR` and `TIMED_OUT` only report down and supabase-js rejoins; only a thrown error stops it.

### Found in the final check (Task 15)
- **The footer button over the arena:** the site footer's palette button drew over a room's arena at the top left, and could take the lock-in click. It is now hidden while the arena shows (`html[data-room-arena]`, as the finder does), with an e2e check.
- **A timing test made deterministic:** the fake backend's "room submit replays outside the lock" test now holds the submit's unzip on a gate instead of racing it.
- **Not from rooms:** the `home` contrast screen can fail under load on the daily card's `-` (shown before its read answers). `origin/main` fails the same way, in the same themes with the same ratios.

### Known gaps
- A kicked member's cached channel can keep hearing (and sending live and reactions) for up to the JWT's life (1 h by default). State, seeds and results are unaffected.
- The flashlight twist is honour-based (visual only).
- Reactions and live scores are unsigned: a modified client can show them under another member's name. Any member can show a false live score for another player during a round (cosmetic; held to 0..1e7; results come from the database).
- An open tab from an older build shows `busy` if a newer build adds a settings value it does not know.
- Realtime itself (policies applied on join, delivery, presence) is tested only by `npm run live`, against the live project.
- `exportAll` (the account export) includes no room rows (nor badges; this predates the branch).
- Chrome slows timers in a tab hidden over 5 minutes to about once a minute, so a host tabbed away that long can lose host.
- A closed tab reads `online` for up to 45 s.
- The keepalive forfeit can carry an expired token (401). The deadline still gives dnf.
- Below about 95° horizontal FOV, the solo HUD band already overlaps the highest targets' spawn area. This does not come from rooms (numbers in `src/app/room/hudBand.test.ts`).
- The replay claim's 10 s can lapse under a replay slower than that; a second call then replays too (still at most 6 per slot).
- The hourly start and replay caps are counted under the room's lock, so a player in k rooms at once can pass a cap by about k−1, once.
- `room_state` can answer a player kicked in the same instant with the plain outside view rather than `kicked`.
- The submit retry keeps going for up to 20 s after the page is left (at most 6 sends that were not answered `pending`, never past the deadline).
- Deferred minors (selected from the build ledger, `.superpowers/sdd/2026-12-09-rooms/progress.md`, for a later pass):
  - one-round winner read from current members only;
  - a crafted room-labelled run sent via ticketed `/api/runs` is stored as an unverified run;
  - room and daily labels accepted together;
  - room runs count in the week strip totals;
  - `boardRunMatches` does not skip room runs;
  - `coalesce` drops read errors silently;
  - the ReactGate map is unpruned (≤ 8);
  - signing out in one fake tab signs out the others;
  - the contract's `roomsPublic` lookup sees only the newest 50 rooms;
  - servedEach's Proxy makes sync store methods async;
  - no double-click guard on `lock` (kick and make host have one);
  - copy link's missing-clipboard case;
  - a custom code's match buttons stay disabled after a reload until the code is pasted again;
  - `heldRound` is not cleared on an `outside` read;
  - the full list is rebuilt each 250 ms tick;
  - the cron's rooms stage has no time limit of its own;
  - the lobby's `busy` note does not clear by itself.

### Owner's check (one line per sheet screen; `.superpowers/look/rooms-sheet/<theme>/<screen>.png`, ice and frost at 1440)
- `rooms` (ice, frost):
- `room-lobby` (ice, frost):
- `room-peek` (ice, frost):
- `room-countdown` (ice, frost):
- `room-live` (ice, frost):
- `room-results` (ice, frost):
- `room-watch` (ice, frost):
- `room-full` (ice, frost):
- `room-kicked` (ice, frost):
- `rooms-busy` (ice, frost):
- `lobby-kick-armed` (ice, frost):

### Owner to confirm (still open)
- The settings refusal's label `one drill only`.
- `copy link` is an icon only.
- The sheet has no `void` screen.
- On the watch view, `leave` sits directly above the reaction buttons.

(Settled by the owner on 2026-12-09, now decisions above: `end match` between rounds whoever is present; `kick` asks first; the phase words `in game` and `finished`.)

### Went live (2026-12-10)
- **Database:** migration 000022 run in the Supabase SQL editor as one transaction with its `supabase_migrations.schema_migrations` row; no Realtime policies existed before it. Verified afterwards: `rooms_receive` (SELECT) and `rooms_send` (INSERT) for `authenticated`; the 5 tables with RLS on; the 32 functions with exactly the privileges in step 5 below.
- **Realtime:** "Allow public access to channels" is off. Saving it asks to confirm (it disconnects connected clients); a toggle left unconfirmed does not stick.
- **Live suite:** the 7 room contract cases and the realtime case pass against the real project, the realtime case again with public access off. The rest of the suite's failures that day were not rooms (fixed after, see below).
- **Merge:** `main` fast-forwarded to 04b3fb9; Vercel's production deploy succeeded and `/rooms` answers.
- **Seen live:** one account (make a room, ready, public and private, a reload keeps host and ready, the public list, leave closes it), then two (`nexus` joining `low`'s room after it was unlocked: presence, ready, start, the arena with `place 1 / 2`, a forfeit stored as `dnf`, the other run verified and stored `ok`, results on both pages, reactions both ways).
- **Not yet seen live:** a round with two players both locked in (the Chrome extension cannot take pointer lock, and two windows on one machine cannot both hold it), `rematch`, a brand-new account invited by link, a tab closed mid-round, the next day's cron `rooms` count, and a week of Realtime usage.
- **After:** a locked room says `locked` among its facts on the join view, before any join (the page reads a visitor once, so `join` stays); the live suite's mint race uses today's limit (1000 a board an hour), and its four daily cases are skipped by name without `AIMVER_DAILY_SECRET` in `.env.local`.

### Live-deploy checklist (as followed on 2026-12-10; the record is "Went live" above)
This list replaces the design's "Live-deploy checklist" above.

1. **Realtime setting.** In Supabase → Project Settings → Realtime, turn **off** "Allow public access", so no public channel can be joined (the site uses none). Leave the rest at defaults. Membership does not depend on this setting: private channels are authorised by the two policies on `realtime.messages` whatever it is set to.
2. **No new environment variables.** Rooms use the existing `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`. `AIMVER_DAILY_SECRET` is not used by rooms.
3. **Before applying, look at the existing Realtime policies** (SQL editor), so nothing is shadowed or duplicated:
   ```sql
   select policyname, cmd, roles, qual, with_check from pg_policies where schemaname = 'realtime';
   ```
   The migration adds `rooms_receive` and `rooms_send`. If a policy with either name exists, stop and ask. Note any other policy that opens `realtime.messages` to `authenticated` (Postgres ORs permissive policies, so it would let non-members in too).
4. **The migration, before merging.** Badges (000020) and the daily (000021) are already applied live. The Supabase CLI is not linked on this machine, so use the SQL editor:
   - **First, see how 000021 was recorded:**
     ```sql
     select * from supabase_migrations.schema_migrations order by version desc limit 3;
     ```
     Use the same columns below (the CLI's table has `version`, `name` and `statements`). If 000021 has no row, the earlier migrations were pasted without one, and the insert line can be left out. If `supabase_migrations.schema_migrations` does not exist at all, leave the insert line out.
   - **Then paste and run, as one statement batch:**
     ```sql
     begin;
     -- the whole of supabase/migrations/20261204000022_rooms.sql here
     insert into supabase_migrations.schema_migrations (version, name) values ('20261204000022', 'rooms');
     commit;
     ```
   - **What it does:** it sets `lock_timeout = '5s'` itself. A lock it cannot get fails it cleanly, and the whole transaction rolls back, so just rerun it. It only adds five tables, 32 functions and the two policies on `realtime.messages`. It does not alter that table, or `profiles` or `runs`.
   - **Apply it before deploying:** a deployed app's cron would otherwise log `rooms: 'error'` daily, and every room call would fail.
5. **Verify in the SQL editor:**
   - `select policyname, cmd from pg_policies where schemaname = 'realtime' and tablename = 'messages';` shows `rooms_receive` (SELECT) and `rooms_send` (INSERT), next to whatever step 3 showed.
   - The privileges, as the SQL grants them:
     ```sql
     select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as authed,
            has_function_privilege('service_role', p.oid, 'execute') as service
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and (p.proname like 'room\_%' or p.proname like 'rooms\_%')
     order by 1;
     ```
     It should give 32 rows:
     - `rooms_public`: anon true, authed true, service true;
     - `room_peek`: anon **false**, authed true, service true (signed-in only);
     - `room_state`, `room_topic_member` and the member calls (`room_seen`, `room_ready`, `room_watch`, `room_kick`, `room_make_host`, `room_public`, `room_lock`, `room_leave`, `room_new_match`): anon false, authed true, service false;
     - `room_create`, `room_join`, `room_settings`, `room_start`, `room_round`, `room_submit`, `rooms_cleanup`: anon false, authed false, service true;
     - internal (`room_nudge`, `room_ms`, `room_phase`, `room_settle`, `room_close_round`, `room_forfeit`, `room_sweep`, `room_tidy`, `room_enter_as`, `room_enter`, `room_after`, `room_peek_of`): false for all three.
   - `select count(*) from public.rooms;` is 0.
   - On the current live site, one leaderboard and one profile still load.
6. **The live suite:** `npm run live` (opt-in, the two test accounts) now has the room cases:
   - the 7 room contract cases against the real database;
   - "live: rooms realtime": a non-member's private join is refused, and a member's comes up, hears a database nudge from `room_ready` and the other's live broadcast; presence shows both.
   
   Run it once after the migration and before merging.
7. **Merge `rooms` → `main` and push** (Vercel deploys main). If another branch merged first, merge and resolve, then rerun the full check (tsc, lint, vitest, Playwright `--workers=2`, build) before pushing.
8. **After the deploy, with two accounts in two browsers** (two machines if possible):
   - **The basic round:**
     - make a private room, join by link, ready and start;
     - both see the countdown, the same targets, and each other's live place in the HUD row;
     - the go instants agree across the two machines.
   - **The results:** they rank both, and `rematch` works.
   - **Listing and signed out:**
     - `/rooms` does not list the room; toggle public and it appears;
     - a signed-out browser on the link sees `sign in to join`;
     - a brand-new account (never signed in) invited by link signs in, claims a handle and lands on that room.
   - **Pointer lock:** Esc releases it without ending the run, and a click re-locks.
   - **Things only the live project can prove:**
     - a database nudge reaches a subscribed member (a ready toggle shows on the other browser at once);
     - a non-member's channel join is refused (covered by the live suite);
     - a reload in the lobby keeps host and ready;
     - a tab closed mid-round shows `dnf` to the other player without the 20 s wait (the keepalive forfeit);
     - presence drives online/away and `disconnected`;
     - a member who returns to a finished round from the back-forward cache sees `watching` (409 `done`);
     - on a cold cache, the arena loads within the 5 s countdown;
     - a room page left open past a token refresh (about an hour) keeps its channel.
   - **Realtime and the HUD:**
     - in Supabase → Realtime → Inspector (or the Usage page), messages and connections rise and fall back;
     - the HUD's `place` line reads well at 240 Hz beside the real HUD.
   - **The next day:** the cron's answer has a `rooms` count (`{ closed, deleted }`).
9. **Watch the quota** for the first weeks (Supabase → Usage → Realtime messages and peak connections). Client broadcasts (live scores, reactions, presence) and database nudges both spend the project's Realtime quota (100 messages a second, 2 million a month on the free tier): watch the Realtime usage page daily for the first week. If it nears the limits, lower `ROOMS_OPEN_MAX` in `src/rooms/constants.ts` (and the SQL's 40, in a new migration), or raise `liveIntervalMs`'s per-player factor (`src/rooms/live.ts`).
10. **Rollback:** revert the merge, or redeploy the previous deployment. The migration is additive and can stay; the old app never calls a room function. Turning "Allow public access" back on is optional, since nothing else uses Realtime.
