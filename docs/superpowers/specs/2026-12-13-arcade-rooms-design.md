# Arcade rooms (combo attacks, power-ups, knockout): design

Date: 2026-12-13. Branch `arcade` (from `main` once redesign-a3 is live). Status: written design, to be approved by the owner before the plan.

Calls marked **my call** are Claude's, settled so the builder need not guess; the owner handed over the details ("build both game modes and build everything you talked about"). Numbers marked **tune** are starting values the builder may change after playtesting, as long as the rule around them holds.

## Why
Rooms today are a score race on identical targets: everyone plays alone, side by side. The owner wants a versus mode that feels like TETR.IO's 1v1 and Tetris 99: playing well *does something* to the people you face. Their words: a combo meter; "once you hit a combo you debuff the people you are facing"; power-ups; and hit sounds that "get higher and higher" as a streak grows, "like a perfect something". They asked for ideas from other games and how to merge them.

What success looks like: two friends in a room feel each other's play mid-round (an attack lands, you block one, you claw back from low health), and the round ends with a winner the server decided, exactly as fair as rooms are today.

## Owner decisions (from chat)
- **Arcade is a mode of rooms** ("add an arcade game mode to the custom rooms").
- **Combo meter; combos send debuffs to opponents; power-ups.**
- **Rising-pitch hit sounds** with the streak, and a payoff at the top.
- **Both win formats** ("build both game modes"): **score race** (attacks slow people down, top score wins) and **knockout** (health; last one standing wins).
- **Everything from Claude's list** ("build everything you talked about"): attacks drawn from the funbox twists; your own combo cancels attacks headed at you before you send (TETR.IO); choosing who you attack (Tetris 99); stronger attacks for players who are behind (Mario Kart); power-ups; pitch climbing with the streak (Puyo Puyo, Peggle), a payoff sound at milestones and a combo-break sound (osu!).
- Standing limits from earlier sessions still hold: aim-related only; desktop at 1440 (no mobile work); lowercase copy; original sounds only (nothing from `public/sfx/local/`); room runs stay walled off from boards, bests, badges and the daily.

## Prior art and what we take from it
| game | idea | how it lands here |
|---|---|---|
| TETR.IO / Puyo Puyo Tetris | combos send garbage; incoming garbage waits in a visible queue and your own clears cancel it first | combos fill a meter; a full meter sends an attack, or **blocks** the oldest incoming one; incoming attacks are telegraphed for 3 s |
| Tetris 99 | targeting modes (random, KOs, badges, attackers) | four targeting modes on keys 1–4 |
| Mario Kart | players behind get better items | **comeback**: the more you get hit, the harder your next send hits back, and power-up odds lean defensive under pressure (see "comeback" for why not live rank) |
| Mario Kart item boxes | random power-ups from pickups | **gold targets**: shoot one, get a random power-up |
| Puyo Puyo chain voices, Peggle | each hit in a chain sounds a step higher | hit sound climbs a major scale with the combo, resets on a break |
| osu! | combo-break sound | a short falling "break" sound when a combo of 10+ ends |
| Smash Bros "rage" | knockback grows with damage taken | folded into comeback |

## Goals
1. A room setting **mode: classic · arcade**; arcade adds **win by: score · knockout**.
2. **Combo and meter:** hits build a combo; each hit charges a meter, more at higher combo; a full meter sends an attack to your target.
3. **Attacks:** seven kinds (five that change your targets or aim, two that change what you see), timed, with levels; telegraphed 3 s before they land; blockable.
4. **Targeting:** random, leader, attackers, weakest; switchable mid-round; hidden in 1v1.
5. **Gold targets and power-ups:** shield, cleanse, double, focus, big, heal (knockout).
6. **Knockout:** health, damage from misses and landed attacks, healing from sends, overtime, last one standing; placements by survival.
7. **Sound:** rising pitch with combo; new original synth sounds for send, block, incoming, land, gold pickup, tier-up, combo break, knockout, win. A solo setting lets the pitch climb in every mode (default off).
8. **Fair play kept:** every effect that changes a run is in the run's log and reproduced by the server's replay; the server checks that attacks sent and attacks received agree. Results stay server-decided.
9. Classic rooms, solo play, the daily, boards and every pinned sim test behave exactly as before.

## Non-goals
- Ranked arcade, ratings, matchmaking, public arcade leaderboards.
- Bots or AI opponents; a solo "arcade practice" mode.
- Teams (2v2), spectating someone's first-person view, replays of room runs.
- Custom-drill codes in arcade (built-in drills only for now; **my call**, see "drills").
- Choosing which attack you send (the kind is drawn, like garbage).
- Mobile.

## Anti-goals
- **The game waits on the network.** An attack that arrives late lands late; nothing in the run loop awaits a request.
- **A result the server didn't decide**, or an attack a player can ignore without the server noticing.
- **Classic rooms or solo play change.** Plain runs must stay byte-identical (the pinned tests in `src/sim/unmodified.test.ts` and `clusters-pinned.test.ts` prove it); `RULES_VERSION` stays 5.
- **Nausea or helplessness.** No screen shake, spin or flashing; mirrored aim is kept short; no attack makes a target unhittable.
- **Copies of other games' assets.** Every sound is original synth; no names, art or audio taken from the games above.

## Constraints
- **Verification model (rooms spec):** Postgres is the truth; Realtime broadcasts are unsigned and cosmetic; every room run is replayed on the server against the round's config and its result must match exactly (`verifyRoomRun`, `src/account/verify.ts:259`). Arcade keeps all of that.
- **The sim moves forward only.** Every log event does `advance(t)` then applies itself (`src/sim/run.ts:56-84`). Anything that changes a run mid-way must be a logged event applied at a run time at or after where the sim already is.
- **Modifiers are fixed per run today** (`TargetMods` fields are readonly, `src/sim/modifiers.ts:53-67`; `xSign` readonly, `run.ts:34`; gridshot and precision choose a moving layout at creation). Arcade adds a separate, timed layer rather than mutating these.
- **Realtime budget** (free tier: 100 messages/s, 2M/month, 200 connections). Live score broadcasts already cost about 2 × roster messages per second per room. Arcade adds about one broadcast per attack (fan-out to the roster), roughly doubling a room's traffic: about three full 8-player arcade rooms at once fit the per-second cap. Acceptable now; noted for later.
- **Member write limit:** `ROOM_ACTS_MAX` (60 per minute) must not count attacks; attacks get their own limits.
- **Desktop 1440**, lowercase copy, all 8 themes, contrast text ≥ 4.5 and icons ≥ 3 (clarity specs).

## Approaches considered
**Where attacks live, and how the server trusts them** (the one decision that shapes everything):

1. **Visual-only attacks** (honour-based, like the flashlight twist): blackout, fog, blur. Cheapest; no sim or server change. But "tiny" or "drifting" targets can't be faked visually (the hitbox wouldn't match), and a modified client simply ignores them. Rejected as the whole answer; kept for the two attacks that are visual by nature.
2. **Attacks over broadcast, recorded in the victim's log**, server checks only that each log replays. Attacks change the sim honestly, but nothing stops a victim leaving attacks out of their log, and broadcasts can be forged. Rejected.
3. **Attacks are database rows; logs must agree with rows** (chosen). The sender's client inserts each attack through an RPC as it happens; the target fetches its rows and logs each arrival; the sim applies arrivals deterministically. On submit the server checks both directions: every attack row a player sent must be a send their replay produced, and every attack row aimed at a player while they were still playing must appear in their log. Costs a migration, a new log format and cross-checks in the judge; it is the only option that keeps "no result the server didn't decide".

**Win format:** the owner chose both. Score race reuses today's placement by score. Knockout adds health to the sim and a `standing` value the server ranks by.

## The design

### Settings and lobby
- `RoomSettings` gains `mode: 'classic' | 'arcade'` and, for arcade, `win: 'score' | 'knockout'`. They resolve through `builtin()` like every other field (`storedSettingsOf` re-resolves and compares exactly, so nothing may bypass the resolver). The round config gains `arcade: { v: 1, win }`; `room_start` already copies `settings->'config'` as-is.
- **Arcade drills (my call):** built-in drills only. Score race: all five. Knockout: gridshot, flicks, precision, tracking (clusters ends when its waves end, which doesn't fit survival). Twists are off in arcade (the attacks are the twists); the twist row hides.
- **Lengths (my call, tune):** score race 30 / 60 / 90 s (15 s is too short for the meter to matter), default 60. Knockout caps 60 / 90 / 120 s, default 90. Clusters keeps its cap. The deadline stays length + `ROUND_GRACE_MS`.
- Match length (one round / first to 3) works unchanged.
- The lobby shows a short rules card when arcade is picked:
  ```
  arcade · knockout
  streaks charge your meter. fill it to send an attack.
  attacks land after 3 s: fill your meter first to block one.
  gold targets give a power-up.  1–4 picks who you attack.
  misses and attacks cost health. last one standing wins.
  ```

### Combo and meter
- **Combo:** consecutive hits without a miss. A miss is a missed click or a target expiring (the same events that count as shots without hits today). Tracking has no clicks: each 250 ms of on-target time is one combo step, and being off target for 400 ms in a row breaks it.
- **Meter:** each hit (tracking: each step) adds `1 + bonus(combo)` charge, where bonus is 0 below combo 5, then 1 (5–9), 2 (10–19), 3 (20+). A miss breaks the combo but keeps the charge.
- **Full meter (threshold per drill, tune):** gridshot 36, clusters 36, precision 20, flicks 15, tracking 40. The rule: a player on a long streak sends about every 4 s; one who never streaks, about every 12 s. When the meter fills, the threshold is subtracted (overflow carries) and the sim **sends** (or **blocks**, below).
- **Combo tiers** 5, 10, 20, 30 trigger a tier-up sound and a HUD flourish.

### Attacks
| attack | what it does | drills | kind |
|---|---|---|---|
| tiny | targets spawned during it are 0.6× size (tracking and clusters: live targets scale for the window) | all | sim |
| shrink | targets spawned during it shrink to 0.4× over their life | gridshot, flicks, precision | sim |
| drift | targets spawned during it slide at 12°/s within their range | gridshot, flicks, precision | sim |
| rush | targets spawned during it expire after 1200 ms | gridshot, flicks, precision | sim |
| mirror | horizontal mouse movement is inverted | all | sim |
| blackout | only a small circle around the crosshair is lit (the flashlight twist) | all | visual |
| fog | the arena fog closes in so targets fade | all | visual |

- **Spawn-time rules (my call):** tiny, shrink, drift and rush apply to targets *spawned* while the attack is active, so a target never changes under the crosshair (except tracking and clusters' live scaling for tiny). Drift on gridshot and precision keeps the normal layout, so slides are small (about 0.7° on the default grid); that is accepted.
- **Kind:** drawn at random from the drill's list by the sender's arcade random stream (seeded from the round seed and the sender's slot), so the server's replay draws the same.
- **Level 1–4** = combo tier at the moment of sending (combo < 10 → 1, 10–19 → 2, 20–29 → 3, 30+ → 4), plus comeback, capped at 4. **Duration:** 3 / 4 / 5 / 6 s by level; mirror half that; blackout three quarters (tune).
- **Stacking:** different kinds stack. The same kind again extends to whichever end is later.
- **Dogpile caps (my call):** in a free-for-all, everyone choosing "leader" can pile onto one player. That is part of the game (Tetris 99's point), but it must not become helpless (anti-goal). These caps are deterministic in the victim's sim:
  - **At most 3 attacks active at once.** An attack that lands while 3 are active is shrugged off: it is logged, counts for nothing and does no knockout damage, and the HUD says "shrugged".
  - **At most 6 attacks queued.** Past that, an arriving attack is shrugged off the same way.
  - **Sizes stop at half.** tiny and shrink together never take a target below 0.5× its normal radius.
- **Delivery cap (my call):** the RPC also accepts at most 2 attacks per second aimed at one target, from all senders together.
- **Sender gate (final review ruling; `SENDER_GAP_MS = 1000`, tune):** the victim's own sim gates each sender as an attack arrives, before it is queued. Per sender it keeps the last `sentMs` it let through and how many it let through at exactly that `sentMs`. A row passes if it is that sender's first, if its `sentMs` is at least `SENDER_GAP_MS` after the last one let through, or if it has the same `sentMs` and fewer than 2 passed at it (the double power-up sends two at one `sentMs`). Anything else is shrugged on arrival: counted, never queued, never landed. `sentMs` is tied to real time by the RPC (within 3000 ms), so a forger cannot outrun the gate over time. An honest sender needs a full meter per send, so a gap under 1 s happens only when a gold hit lands right after a send; it costs the victim nothing and the sender that one attack. The judge replays the same sim, so it agrees.
  - Why: forged level-4 rows at the 2/s per-target cap knocked a victim out in 10.5 s on gridshot, 13.0 s on precision and 48.8 s on flicks, and the sender check voids only the forger (the victims' results stand). With the gate: gridshot about 41 s; precision and flicks outlast an 80 s run (`src/account/arcadeVerdict.test.ts`, "forged rows at the RPC's per-target cap"). Those figures are for one forger. The gate is per sender, so two colluding accounts in the room each pass at about 1/s and together reach the 2/s per-target cap again: knockout times go back to the ungated 10.5 s / 13.0 s / 48.8 s. It slows a lone griefer; it does not stop a pair. **Owner to confirm** whether that is enough, or whether arcade stays out of public rooms.
- **Shrink's lifetime:** a shrinking target needs a lifetime to shrink over. Shrink gives targets spawned during it 1500 ms (`DEFAULT_SHRINK_LIFETIME_MS`, as the shrinking twist does) unless rush or knockout already gives a shorter one.
- **Telegraph and landing:** an attack lands `TELEGRAPH_MS = 3000` after the sender's send time (`sentMs`), or `MIN_WARN_MS = 1000` (fixed) after it arrives if that is later. Until it lands it waits in the target's **incoming** queue, shown with its sender and a countdown.
  - Why the minimum warning (final review ruling): a sender could hold each post about 2.9 s, still inside the RPC's 3000 ms `sent_ms` window, so the row arrived after its telegraph and landed at once, unblockable. Every attack now shows for at least 1 s and can be blocked in it, network-late honest rows included. The judge replays the same sim, so it agrees.
- **Blocking:** when your meter fills while anything is incoming, it cancels the oldest incoming attack instead of sending. One fill blocks one attack, whatever the levels (**my call**: simple to read; TETR.IO's line-by-line cancel doesn't map onto discrete attacks).
- **Visual attacks** go through the same rows, log events and checks as the rest; the sim tracks their windows but nothing in the sim reacts. Whether the client actually draws them is honour-based, as the flashlight twist already is.

### Targeting
- Keys **1 random · 2 leader · 3 attackers · 4 weakest**; the current mode and target show in the HUD. Default random. Hidden in 1v1.
  - random: a new random opponent after each send.
  - leader: the highest live score (score race) or most health (knockout).
  - attackers: whoever attacked you most recently (from your own received rows); falls back to random.
  - weakest: the lowest live health (knockout) or lowest live score (score race).
- The client picks the target and **logs each change** as a `target` event; the sim sends to whichever target is current. The server does not enforce the mode (live scores are unsigned), only that the target is another player on the round's roster. Picking anyone is legal, as manual targeting is in Tetris 99.
- Players who have finished or been knocked out are skipped. An attack sent to one anyway is refused by the RPC, and the send simply goes nowhere.
  - Only the `out` list read from `room_arcade` (players with a stored result) skips a player for good and writes "x is out" in the feed. A live `ko` broadcast is unsigned, so anyone could forge one: it skips that player for at most `KO_TRUST_MS = 3000`, once per player, until `out` confirms it (final review ruling). The HUD may still grey a player on a live `ko` (cosmetic).
- Keys 1–4 must not clash with existing play hotkeys (builder checks `src/app/play`).

### Gold targets and power-ups
- **Gold targets** come from the arcade random stream, by spawn index, so every player meets the same gold targets in the same order. **Rates (tune):** gridshot 1 in 25 spawns, flicks 1 in 12, precision 1 in 16, clusters about one per two waves. Tracking: the target turns gold for 2 s every 8–14 s (seeded); 0.6 s on target while gold collects it. A gold hit counts as a normal hit too.
- **Power-ups fire at once** on pickup (no inventory, no extra keys):
  | power-up | effect |
  |---|---|
  | shield | absorbs the next attack that would land |
  | cleanse | ends every active attack on you and clears your incoming queue |
  | double | your next send goes out twice |
  | focus | for 6 s, misses don't break your combo (knockout: and cost no health) |
  | big | your targets spawn 1.35× size for 5 s (not clusters: targets could overlap) |
  | heal | knockout only: +25 health |
- **Roll weights** are calm vs under pressure. Under pressure means 2+ attacks landed on you in the last 10 s, or (knockout) health below 40. (tune)
  | | double | big | focus | shield | cleanse | heal (knockout) |
  |---|---|---|---|---|---|---|
  | calm | 30 | 25 | 25 | 10 | 10 | 0 |
  | pressure | 10 | 10 | 20 | 25 | 20 | 15 |

### Comeback
"Players behind get stronger attacks" can't use live rank: live scores are unsigned broadcasts the server can't replay, so a client could always claim last place. **My call:** comeback is computed from your own log, which correlates closely with being behind:
- Each attack that lands on you banks one comeback (max 2). Your next send's level is +1 per banked comeback, and the bank empties.
- Knockout: under 35 health, every send is +1 level (desperation).
- Power-up odds lean defensive under pressure (above).

### Knockout
- **Targets expire in knockout (my call; closes the idle exploit).** Without it, gridshot, flicks and precision targets wait forever. A player who barely shoots would never miss, take no miss damage and dodge the four spawn-time attacks, then win on health.
  - In knockout every target of those drills gets a base lifetime (tune): gridshot 2500 ms, precision 5000 ms, flicks 3000 ms.
  - An expired target is a miss: it costs health and breaks the combo.
  - Rush and shrink only ever shorten the lifetime.
  - Tracking already punishes idling, since being off target costs health.
  - Score race keeps no base lifetime: idling there just scores low.
- **Health** 100. **Damage (tune):**
  - A miss (a click or an expiry) costs gridshot and clusters 0.5, precision 0.75, flicks 1.
  - Tracking costs 8 per second off target, after a 400 ms grace (as long as `TRACK_BREAK_MS`).
  - A landed attack costs 3 × its level.
- **Healing:** +3 per send or block; +25 from the heal power-up.
- **Overtime** from half the cap: damage ×2, plus a steady drain of 0.5 health/s that rises by 0.25/s every 15 s (the drain is not doubled, and focus does not stop it). Tuned so that an 85% player with nothing incoming ends near 60 health at a 90 s cap and near 40 at 120 s: landed attacks decide rounds, not misses and the drain alone.
- **Clusters (balance note):** knockout has no clusters (settings refuse it), and the sim gives clusters no knockout lifetime: its waves wait for the player. Were a clusters knockout ever allowed, idling at its start would cost no health before overtime. Give it a lifetime first.
- **0 health** knocks you out: your run ends there (the sim's `over`, as one-miss-ends does today). Your client submits at once, and you watch the live standings.
- **Last one standing:** when every other roster player has a result in the database, the survivor's client ends the run with a logged `stop` event and submits. The server accepts the `stop` only if every other roster player's result already exists (void and dnf count as out) and none of them survived past it. Each knocked-out player's time comes from their stored `standing`, whose encoding must let the knockout time be read back.
- **Account deletion mid-round (accepted, rare):** a deleted account's rows and result go with it (on delete cascade). A player who logged an attack from them no longer matches a row, and a survivor's `stop` no longer finds every other result, so both are voided.
- **Placement** by a `standing` value the replay computes, higher is better:
  1. Alive at the end (including last standing) above knocked out.
  2. Among the knocked out, later knockout first.
  3. Among the alive, more health first, then higher drill score.
  The encoding is left to the builder, as long as the order holds and it is a finite number. Void and dnf work as today.
- Score race needs none of this: the drill's own score ranks, as in classic.

### Sound
- **Rising pitch (arcade):** each hit's sound (the hit and kill layers, and tracking ticks) plays one step higher on a major scale per combo step. It climbs an octave (+12 semitones) by combo 8, holds there, and drops back on a break. Implemented as `playbackRate = 2^(semitones/12)` set before `src.start()` (`src/audio/sfx.ts:210-219`), with the combo passed through `fire()`.
- **New original synth sounds** (in `src/audio/synth.ts` style, rendered once per sample rate):
  - send: a rising whoosh with a chime;
  - block: a bright clink;
  - incoming: a soft two-note low warning;
  - land: a muffled thud;
  - gold pickup: a short sparkle arpeggio;
  - tier-up: a chord sting;
  - combo break: a falling blip, only when a combo of 10+ breaks;
  - knockout: a deep boom;
  - win: a short rising fanfare.

  All follow the master volume and mute, with fixed levels and no new slot pickers.
- **Solo (my call):** a sound setting "pitch climbs with your streak" (default off) uses the existing per-frame streak (`src/game/streak.ts`) to raise the pitch in every mode. It is cosmetic only.

### What the player sees (in-run HUD, 1440)
**Nothing sits over the playfield.** That is the rooms rule (`RoomArena.tsx`), and `hudBand.test.ts` proves the top band clears the highest target at every FOV the settings allow. Arcade's information lives in two bands at the screen's edges:
```
 ┌───────────────────────────────────────────────────────────────────────────────┐
 │ ⚠ sam tiny·2 2.1  ⚠ jo rush·1 0.6      0:42  1820  2nd      tiny 3.1 · fog 1.4 │ ← top band (today's HUD row)
 │                                                                               │
 │                                                                               │
 │                          playfield: nothing drawn over it                     │
 │                                                                               │
 │                                                                               │
 │ 1 rnd 2 lead [3 atk] 4 weak   combo 14 ▰▰▰▰▰▰▱▱▱  hp ████░ 64   ▸sam 1650 · jo 1210 · ko │ ← bottom band
 └───────────────────────────────────────────────────────────────────────────────┘
```
- **Top band** (today's HUD row, which already holds the room's live place):
  - left: the incoming queue (sender, kind and level, countdown; flashes on landing);
  - centre: time, score and place, as today;
  - right: your active attacks with time left.
- **Bottom band:**
  - left: targeting modes (hidden in 1v1);
  - centre: combo, the meter fill in the theme accent, and health in knockout;
  - right: opponents, with ▸ on your target and the knocked out greyed.
- **The bottom band needs its own proof:** a test in the style of `hudBand.test.ts`. At 1440 × 900 and every FOV the settings allow, the band must stay below the lowest spawnable target, including drift and the big power-up. If it can't, these drop in order: opponent scores, then mode labels (the keys still work).
- **Effects:** send and block flash the meter; a power-up's name shows in the bottom band for 1 s.
- **Knocked out:** the arena desaturates with "knocked out · 3rd" in the band, then the standings show as after a run today.
- Clarity screens cover the arcade HUD in all 8 themes.
- All copy lowercase. HUD writes are throttled like today's (DOM at most every 250 ms, except the meter and combo, which may update per frame through transforms).

### How it works (architecture)
**Sim: an arcade layer, only when `cfg.arcade` is set.**
- `Run` owns an `Arcade` object holding:
  - combo, meter, tier and comeback;
  - the incoming queue and active effect windows;
  - shield, focus and double state;
  - health and standing;
  - two random streams that plain runs never create:
    - a **shared** one from the round seed, for gold targets (identical for everyone);
    - a **personal** one from the round seed and the player's slot, for attack kinds and power-up rolls;
  - the current target;
  - the list of sends it has produced.
- It observes hits and shots after each `down`, and each tick inside `advance`, for expiries, tracking steps, landings, effect expiry, drain and knockout.
- Drills read the active effects:
  - **At spawn:** the size multiplier, shrink, drift range and lifetime, and the gold flag by spawn index.
  - **On move:** mirror is read in `Run.move`.
  - `TargetMods` takes per-slot rules captured at spawn instead of run-wide readonly ones, only on the arcade path.
- Plain runs take the existing code paths unchanged (pinned tests prove it).
- **Run config:** `arcade: { v: 1, win, slot, roster }`.
  - `slot` is the player's index in the round's stored roster (joined order); the client fills it in, and `notTheRound` checks it against the roster.
  - `roster` is the roster's size.
- **Big power-up:** never lets a gridshot target overlap its neighbours. The radius is clamped below half the cell spacing, with a margin.
- **Run clock and log start at go** (`startAt: goLocal`, as rooms do today), not at pointer lock. An attack that arrives before a slow player's first input can still be logged in time.

**Log: a new event list, wire format `AVL2`.** New event kinds (logical content; the byte layout is the builder's):
- `target(t, slot)`: the current target changes;
- `incoming(t, from slot, seq, kind, level, sentMs)`: an attack row arrived;
- `stop(t)`: last standing.

Notes:
- `AVL1` must still decode.
- Every replay loop that does `kind === 0 ? move : down` must handle the new kinds explicitly (`src/sim/log.ts:175`, `src/stats/analyze.ts:310`, `src/app/dev/replay/probe.ts:32`, `src/account/testing.ts`).
- `badShape` allows the new kinds only in arcade configs, with caps per run:
  - incoming: at most (roster − 1) × 120, the most the RPC can let through;
  - target changes: at most 2000;
  - stops: at most one.
- `CFG_KEY_SET`, `noModifiers` and `boardRun`, `notTheDaily`, `notTheRound` and the `LogWriter` copy learn `arcade`, so boards and the daily refuse arcade logs and rooms compare it exactly.

**Database: migration `20261204000025_arcade.sql`.**
- `room_attacks` holds one row per attack sent:

  | column | type |
  |---|---|
  | room_id, round | the round |
  | from_id, to_id | the players |
  | seq | int, rising per sender per round |
  | kind | text, checked against the seven |
  | level | int 1–4 |
  | sent_ms | int |
  | created_at | timestamptz |

  It is unique on (room, round, from, seq). Room members may select their room's rows; nobody may write directly.
- **RPC `room_attack(p_room, p_round, p_to, p_seq, p_kind, p_level, p_sent_ms)`** checks:
  - the caller is not banned (answered first, as every room call does);
  - the caller is on the round's roster and has no result yet;
  - the round is open and within its length;
  - the target is on the roster, is not the caller and has no result yet;
  - the seq is higher than the caller's last;
  - `sent_ms` lies within 3000 ms of the server's run time (`now() − go`);
  - the caller sends at most 3 attacks per second and 120 per round;
  - the target receives at most 2 per second from everyone;
  - the caller has no replay claim open. This closes a race in which a forged row inserted while the caller's own run is being judged would escape the sender check. The judge loads rows only after taking the claim.

  It inserts the row and sends a server-side Realtime broadcast `attack {to, from, seq}` on the room channel, which only wakes the target to fetch. It does not count against `ROOM_ACTS_MAX`.
- `room_results.standing double precision null`. `room_submit` takes it, and `room_settle` ranks by `coalesce(standing, score)`. `src/rooms/score.ts` and the fake backend mirror this exactly.
- **Go-live order** (as with the supporter migration): apply `000025` live and confirm its `schema_migrations` row **before** merging. The change is additive, so the old code keeps working. **Ask the owner first.**

**Client.**
- On each send the sim produces, the arena inserts the row via `room_attack` without blocking the run. The client finishes every in-flight insert before it submits.
- The target fetches its new rows on the `attack` broadcast, with a 1.5 s poll fallback while playing, and calls `session.incoming(row)`, which logs and applies it.
- No `room_attack` or `room_arcade` call holds up the next for more than `LINK_TIMEOUT_MS = 3000`, so one stalled request never blocks later polls or sends. A timed-out send is dropped (no retry). A read's late answer still applies when it comes, so a player whose reads take 3 to 5 s still logs the rows aimed at them, unless a newer read's answer was applied first (rows are only added, so it carried them all). Answers apply in the order their reads went out, and never once the link has stopped or gone.
- Target-mode keys call `session.target(slot)`. The session logs no change past the 2000 that `badShape` allows, so mashing the keys never voids a run.
- The `live` broadcast gains optional `hp` and `ko` fields, cosmetic and validated like score.
- Visual effects:
  - **blackout** toggles the existing flashlight mask, which is always mounted in arcade, plus `data-sky`;
  - **fog** uses a new `Arena.setFog(near, far)`;
  - **gold targets** use a material swap keyed by a `gold` flag on the target.

  Render changes are guarded so that plain runs stay pixel-identical.

**Server judge (`judgeRoomRun`, arcade rounds).** Rows load once per judge. The checks:
1. **Sender check:** each of the player's own rows equals a send in their replay, matched by seq: same target, kind, level and `sentMs`. A replay send with no row is allowed (its insert failed, and the sender loses it). A row with no matching send makes the run void, reason `attacks`.
2. **Victim check:** every `incoming` event must equal a row aimed at this player, logged at `t ≥ r − 1000` (`VICTIM_EARLY_MS`), where `r = created_at − go` is the row's server run time. Each row aimed at this player whose `r + 5000 ≤ endedAtMs` must appear, logged at `t ≤ r + 5000`. Otherwise the run is void, reason `attacks`.
3. **Stop check** (knockout), as above.
4. The replayed result, including `standing`, must match exactly, as today.

Both checks run at the player's own submit, since everything they need exists by then. The rows are read within 9000 ms of the replay claim (`JUDGE_CLAIM_MS`, inside the 10 s claim that holds off the caller's own `room_attack`); a read that fails or comes later stores nothing and answers 500, which the client retries (`pending` until the claim lapses, then a fresh claim and a fresh read). A forged row (one whose sender's replay never produced it) voids the sender. Its victims played under it, so their results stand.

**Walled off:** arcade runs are room runs, kept out of boards, bests, badges and the daily as today. Local history may show them tagged "arcade".

### Fairness: what is and isn't guaranteed
- **Guaranteed:**
  - every attack that changes targets or aim is reproduced by the server;
  - nobody can send attacks they didn't earn without being voided;
  - nobody can drop attacks aimed at them while connected without being voided;
  - gold targets and attack kinds are identical draws for everyone.
- **Honour-based, and documented:**
  - whether blackout and fog are actually drawn (as the flashlight twist is today);
  - the targeting mode;
  - a cheater could hold an arrived attack back until 5000 ms after its row was written (the victim window); a row written before the player's own start can be held until 5000 ms after that start (late lock-in, below), and the start is the player's own first event after 0, so a client that delays it delays that deadline too, and events at t = 0 (which never set the start) still play, bounded only by `badShape`'s peak caps. Accepted.
- **Network-dependent, and documented:** an honest player whose connection drops for more than 5 s while being attacked gets a void ("you were offline when an attack landed"). Arcade needs a steady connection, like any versus game.
- **Late lock-in:** rows sent before a late player locks in must be logged within 5 s of their start (their log's first event after 0), not within 5 s of each row.
- **No early logging (final review ruling; `VICTIM_EARLY_MS = 1000`):** an incoming logged more than 1000 ms before its row was written voids the run (`attacks`). Without it a log-rewriting client could log every row aimed at it at the first tick, fill the 6-deep queue with the six it liked and shrug the rest. Honest clients log at or after the row's time minus half a round trip (the clock sync takes its lowest-RTT offset, and `created_at` is set before the insert commits). A late start never loosens this bound; it only delays the upper one.

### Testing
- **Unit:**
  - the arcade layer per drill: combo, meter, blocking, landing timing, comeback, gold by spawn index, every power-up, health, overtime, knockout, standing order;
  - the same log replays identically twice;
  - `AVL2` round-trips and `AVL1` still decodes;
  - `badShape` limits;
  - judge sender and victim checks, including forged rows, dropped rows, late logging, a bad stop and a target that already finished;
  - settings resolution for every mode, win and drill combination;
  - `placeRound` with standing;
  - the pinned plain-run tests unchanged.
- **Fake backend:** `room_attacks`, `room_attack` limits and `standing` placement, sharing cases with the SQL as `score.ts` does.
- **E2E (two pages in one browser context, as the rooms tests do; the fake backend's BroadcastChannel can't link two contexts):**
  - an arcade score round in which player A's streak sends an attack that lands on B with the telegraph shown;
  - B blocks one;
  - a knockout round ending in a knockout, with "last standing" placing correctly;
  - the HUD in light and dark themes at 1440;
  - classic rooms' existing tests unchanged.
- **Sound:** pitch steps per combo, reset on break, and the solo toggle off by default.

## Left to the builder
- Byte layout of `AVL2`, the standing encoding, and file structure (one `src/sim/arcade/` folder is suggested).
- Exact HUD styling within the sketch and the existing look; animation details.
- Sound design within the descriptions.
- Tuning of every number marked **tune**, using a small script that replays recorded runs through the arcade layer to estimate send rates and time-to-knockout. Target: an average player (85% accuracy, no incoming attacks) survives a knockout round's cap. Attacks and overtime are what end it.
- Whether the `attack` broadcast also feeds a small "sam → jo: tiny" ticker for everyone (cosmetic).

## Builder check
A fresh reviewer read this design against the code. Three gaps were settled here as Claude's calls, from the project's own rules and this document's anti-goals:
- **Idle play in knockout:** targets expire in knockout.
- **Dogpiling:** allowed, with caps on active and queued attacks, a size floor and a per-target delivery limit.
- **HUD over the playfield:** kept off it, in two edge bands.

Smaller points are folded in above: the slot and the two random streams, shrink's lifetime, the big clamp, the claim race, the stop check's knockout times, the log caps, the run starting at go, and the e2e shape. Nothing is left that only the owner can answer.

## Owner to confirm
Nothing blocks the build. The calls most worth a look are listed when the owner is handed this document.
