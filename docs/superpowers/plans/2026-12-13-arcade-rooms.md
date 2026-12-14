# Arcade Rooms Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an arcade mode to rooms. Combos charge a meter that sends attacks to opponents. Attacks can be blocked. Gold targets give power-ups, hit sounds climb in pitch, and there are two win formats: score race and knockout. Results stay server-decided.

**Architecture:** An `Arcade` layer in the sim (`src/sim/arcade/`) runs only when `cfg.arcade` is set. Every effect that changes a run is a logged event (target change, incoming attack, stop) in a new wire format `AVL2`, and the server's replay reproduces it. Attacks are database rows (`room_attacks`), inserted through a rate-limited RPC. The judge checks that rows and logs agree in both directions. Plain runs take the existing code paths unchanged.

**Tech Stack:** TypeScript, Next.js 16 (read `node_modules/next/dist/docs` before touching app code), React, three.js, Supabase Postgres + Realtime, PGlite for SQL tests, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-arcade-rooms-design.md` (read it; this plan argues from it).

## Global Constraints

- `RULES_VERSION` stays 5. Plain (non-arcade) runs must stay byte-identical: `src/sim/unmodified.test.ts` and `src/sim/clusters-pinned.test.ts` pass untouched. Never regenerate them.
- Logs whose config has no `arcade` still encode as `AVL1`, byte for byte (`src/account/wire.test.ts` unchanged).
- Classic rooms, solo play, the daily, boards and badges behave exactly as before. Arcade runs never reach boards, bests, badges or the daily.
- All UI copy is lowercase. The desktop target is 1440 × 900, with no mobile work. All 12 themes must keep text contrast ≥ 4.5 and icons ≥ 3 (the clarity specs).
- Sounds are original synths only. Never use, read or commit anything under `public/sfx/local/`.
- Nothing in the run loop awaits a network request.
- Never read `.env*` files. Stage commits by path; never `git add -A`; never commit `AGENTS.md`; never `git stash`. Commit messages carry no attribution lines.
- Migration `20261204000025_arcade.sql` is written and tested locally against PGlite only. Applying it to the live Supabase project needs the owner's explicit go-ahead, and it must be applied before `arcade` merges to `main`.
- Only one `next dev` may run per project directory. Playwright starts its own on port 3100, so stop any other dev server before e2e runs.
- Every number below marked **tune** lives in `src/sim/arcade/tuning.ts` and may change in Task 4's tuning step, as long as its rule holds.

## Rulings made while planning (the spec left these open, or the code forced them)

- **Keys 1–4 already send room reactions** (`src/app/room/Reactions.tsx:37-47`), but only outside a run: `RoundLive` renders `RoomArena` alone while you play, so `Reactions` is not mounted. During an arcade run with roster > 2 the keys pick the targeting mode. They stay reactions everywhere else, with no change to `Reactions`.
- **`room_state.results` holds only closed rounds**, so the survivor cannot see who is out. The member RPC `room_arcade` returns the caller's incoming rows *and* `out`: the roster players who already have a result this round.
- **Members never select tables directly** (every rooms table has RLS on and no policies). Incoming rows are read through the `security definer` RPC `room_arcade`, not a select policy.
- **Standing encoding (knockout only):** alive → `1_000_000 + round(health × 100)`; knocked out → `endedAtMs`. A standing below `1_000_000` *is* the knockout time. Ranking is by `coalesce(standing, score) desc, score desc`, so drill score breaks ties among equal health. Score race and classic leave `standing` null.
- **Size floor:** 0.5× applies when tiny and shrink are both active. Shrink alone still goes to 0.4×.
- **Extending** an attack kind that is already active is allowed even with 3 active, since it adds no new active attack.
- **Top band:** today's HUD row stays at top-left. The incoming queue and active attacks are a right-aligned group in the same band.
- **Gridshot drift** keeps the normal layout and uses `gridMoveRangeDeg(p)`. **Precision** in arcade always uses its moving placement rule, so drift can apply mid-run.
- **Gold targets are keyed by target id.** Every clicking drill numbers its spawns `1, 2, 3, …` in spawn order, so id equals spawn index. This also lets the renderer ask `run.isGold(id)`.
- **Room settings back-compat:** `arcade` is an optional key, absent for classic. Rooms already stored in the database resolve unchanged through `storedSettingsOf`.

## Review Focus

These inputs and failure modes are the ones most likely to hurt a real player. Each has a test in the task named.

1. **A backgrounded tab** (rAF paused) while attacks arrive. Incoming must still be logged within 5 s, so `ArcadeControl.incoming` logs at `runTime(deps.now())` without waiting for a frame. *(Task 10: "incoming logs with no frame running".)*
2. **Client–server clock skew** against the 3000 ms `sent_ms` window and the 5000 ms victim window. With a skew of ±1000 ms, honest sends are accepted and honest logs pass. *(Task 7 SQL: "sent_ms within 3000 of the server's run time, either side"; Task 9: "an incoming logged 4.9 s after its row passes, 5.1 s fails".)*
3. **A target who forfeits or leaves mid-round.** Sends to them are refused, targeting skips them, and the run carries on. *(Task 7: "refuses a target with a result"; Task 12: "chooseTarget skips the out".)*
4. **A failed insert followed by later sends.** The RPC needs `seq` higher than the last, not consecutive, and the sender check allows a replay send with no row. *(Task 7: "a gap in seq is accepted"; Task 9: "a send with no row passes".)*
5. **The round deadline while inserts are still in flight.** Submit waits for in-flight inserts at most `ATTACK_SETTLE_MS = 2000` and then submits anyway. *(Task 12: "settle gives up after 2 s".)*

---

### Task 1: Arcade types, tuning, random streams and the config key

**Files:**
- Create: `src/sim/arcade/types.ts`, `src/sim/arcade/tuning.ts`, `src/sim/arcade/streams.ts`, `src/sim/arcade/streams.test.ts`
- Modify: `src/sim/types.ts` (`RunConfig.arcade?`), `src/sim/index.ts` (re-export `./arcade/types`), `src/sim/log.ts` (`LogWriter` copies `cfg.arcade`), `src/account/verify.ts` (`CFG_KEY_SET`, `noModifiers`, `notTheDaily`)
- Test: `src/sim/arcade/streams.test.ts`, `src/account/verify.test.ts`, `src/sim/log.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  - `type ArcadeWin = 'score' | 'knockout'`
  - `interface ArcadeRound { v: 1; win: ArcadeWin }`
  - `interface ArcadeConfig extends ArcadeRound { slot: number; roster: number }`
  - `type AttackKind = 'tiny' | 'shrink' | 'drift' | 'rush' | 'mirror' | 'blackout' | 'fog'`
  - `const ATTACK_KINDS: readonly AttackKind[]`, in that order. The index is the wire code.
  - `type PowerUp = 'shield' | 'cleanse' | 'double' | 'focus' | 'big' | 'heal'`
  - `type Level = 1 | 2 | 3 | 4`
  - `interface Send { seq: number; to: number; kind: AttackKind; level: Level; sentMs: number }`, where `to` is a roster slot and `sentMs` an integer.
  - `interface Incoming { from: number; seq: number; kind: AttackKind; level: Level; sentMs: number }`
  - `function attacksFor(drill: DrillId): readonly AttackKind[]`
  - `const ARCADE_DRILLS: Record<ArcadeWin, readonly DrillId[]>`
- Produces (`streams.ts`):
  - `sharedSeed(seed: number): number`
  - `personalSeed(seed: number, slot: number): number`
  - `goldTarget(seed: number, drill: DrillId, id: number): boolean`
  - `trackingGoldWindows(seed: number, durationMs: number): Float64Array`, laid out as `[start0, end0, start1, end1, …]`.
- Produces: `RunConfig.arcade?: ArcadeConfig`.

- [ ] **Step 1: Write the failing tests**

```ts
// src/sim/arcade/streams.test.ts
it('the shared seed is the same for every slot, the personal seed differs per slot', () => {
  expect(sharedSeed(7)).toBe(sharedSeed(7));
  expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map((s) => personalSeed(7, s))).size).toBe(8);
  expect(personalSeed(7, 0)).not.toBe(sharedSeed(7));
});
it('gold targets come at about the drill rate, identical across calls', () => {
  const n = 20000;
  for (const [drill, every] of [['gridshot', 25], ['flicks', 12], ['precision', 16], ['clusters', 100]] as const) {
    let g = 0;
    for (let id = 1; id <= n; id++) if (goldTarget(42, drill, id)) g++;
    expect(g / n).toBeCloseTo(1 / every, 2);
    expect(goldTarget(42, drill, 77)).toBe(goldTarget(42, drill, 77));
  }
});
it('tracking gold windows: 2000 ms long, 8000–14000 ms apart, inside the run', () => {
  const w = trackingGoldWindows(9, 90000);
  for (let i = 0; i < w.length; i += 2) {
    expect(w[i + 1] - w[i]).toBe(2000);
    expect(w[i + 1]).toBeLessThanOrEqual(90000);
    if (i > 0) {
      expect(w[i] - w[i - 1]).toBeGreaterThanOrEqual(8000);
      expect(w[i] - w[i - 1]).toBeLessThanOrEqual(14000);
    }
  }
});
it('attacksFor: tracking and clusters get only tiny, mirror, blackout and fog', () => {
  expect(attacksFor('tracking')).toEqual(['tiny', 'mirror', 'blackout', 'fog']);
  expect(attacksFor('gridshot')).toEqual(ATTACK_KINDS);
});
it('knockout has no clusters', () => {
  expect(ARCADE_DRILLS.knockout).toEqual(['gridshot', 'flicks', 'precision', 'tracking']);
  expect(ARCADE_DRILLS.score).toEqual(DRILL_IDS);
});
```

Add to `verify.test.ts`:
- `noModifiers` is false for a config with `arcade`.
- `notTheDaily` is true for one.
- `badShape` does not flag `arcade` as an unknown key (`'cfg'`).

Add to `log.test.ts`: a `LogWriter` copies `cfg.arcade`, so mutating the caller's object after construction leaves the log's config unchanged.

- [ ] **Step 2: Run the tests and see them fail**

Run: `npx vitest run src/sim/arcade src/account/verify.test.ts src/sim/log.test.ts`
Expected: FAIL (modules missing, unknown `arcade`).

- [ ] **Step 3: Implement**

`streams.ts`:
- `sharedSeed = (seed ^ 0x27d4eb2f) >>> 0`
- `personalSeed = (seed ^ 0x85ebca6b ^ Math.imul(slot + 1, 0xc2b2ae35)) >>> 0`
- `goldTarget`: `mulberry32((sharedSeed(seed) ^ Math.imul(id, 0x9e3779b1)) >>> 0)() < 1 / GOLD_EVERY[drill]`. It is stateless, so draws never depend on order.
- `trackingGoldWindows`: draws `gap = GOLD_TRACK_GAP_MIN_MS + u × (GOLD_TRACK_GAP_MAX_MS − GOLD_TRACK_GAP_MIN_MS)` from `mulberry32(sharedSeed(seed))`. Each window starts `gap` after the previous one ends (the first after `gap` from 0) and stops before `durationMs`.

`tuning.ts` holds every spec number as a named `export const` (**tune** unless noted):

```ts
METER_FULL = { gridshot: 36, clusters: 36, precision: 20, flicks: 15, tracking: 40 }
COMBO_BONUS_AT = [5, 10, 20]          // bonus 1, 2, 3 at and above each
TIERS = [5, 10, 20, 30]               // tier-up sounds (fixed)
TRACK_STEP_MS = 250; TRACK_BREAK_MS = 400
TELEGRAPH_MS = 3000 (fixed); MIN_WARN_MS = 1000 (fixed); SENDER_GAP_MS = 1000
MAX_ACTIVE = 3; MAX_QUEUED = 6; SIZE_FLOOR = 0.5
LEVEL_MS = [3000, 4000, 5000, 6000]; MIRROR_SCALE = 0.5; BLACKOUT_SCALE = 0.75
TINY_MUL = 0.6; SHRINK_TO = 0.4; SHRINK_LIFETIME_MS = DEFAULT_SHRINK_LIFETIME_MS
DRIFT_DEG_PER_SEC = 12; RUSH_LIFETIME_MS = 1200
GOLD_EVERY = { gridshot: 25, flicks: 12, precision: 16, clusters: 100 }
GOLD_TRACK_MS = 2000; GOLD_TRACK_GAP_MIN_MS = 8000; GOLD_TRACK_GAP_MAX_MS = 14000; GOLD_TRACK_COLLECT_MS = 600
FOCUS_MS = 6000; BIG_MS = 5000; BIG_MUL = 1.35; HEAL = 25
POWER_WEIGHTS = { calm: { double: 30, big: 25, focus: 25, shield: 10, cleanse: 10, heal: 0 },
                  pressure: { double: 10, big: 10, focus: 20, shield: 25, cleanse: 20, heal: 15 } }
PRESSURE_LANDS = 2; PRESSURE_WINDOW_MS = 10000; PRESSURE_HEALTH = 40
BANK_MAX = 2; DESPERATE_HEALTH = 35
HEALTH = 100; MISS_DAMAGE = { gridshot: 0.5, clusters: 0.5, precision: 0.75, flicks: 1 }
TRACK_OFF_DPS = 8; TRACK_OFF_GRACE_MS = 400; LAND_DAMAGE_PER_LEVEL = 3; SEND_HEAL = 3
KO_LIFETIME_MS = { gridshot: 2500, precision: 5000, flicks: 3000 }
OVERTIME_DAMAGE_MUL = 2; DRAIN_START_PER_SEC = 0.5; DRAIN_STEP_PER_SEC = 0.25; DRAIN_STEP_MS = 15000
STANDING_ALIVE = 1_000_000 (fixed)
```

Add `arcade: true` to `CFG_KEY_SET`.
- `noModifiers` returns false when `cfg.arcade !== undefined`.
- `notTheDaily` returns true when it is set.
- `LogWriter` copies `arcade` like `params`.

- [ ] **Step 4: Run the tests and see them pass**, plus `npx vitest run src/sim src/account`. The pinned tests must still pass.
- [ ] **Step 5: Commit**: `git add src/sim/arcade src/sim/types.ts src/sim/index.ts src/sim/log.ts src/account/verify.ts src/account/verify.test.ts src/sim/log.test.ts && git commit -m "feat(arcade): config key, tuning, shared and personal random streams"`

---

### Task 2: The arcade layer: combo, meter, attacks, blocking, power-ups, comeback

**Files:**
- Create: `src/sim/arcade/layer.ts`, `src/sim/arcade/layer.test.ts`

**Interfaces:**
- Consumes: Task 1's types, tuning and streams.
- Produces `class Arcade`. It is allocation-free per tick: preallocate arrays and reuse one `SpawnRule` object.
  - `constructor(cfg: RunConfig & { arcade: ArcadeConfig })`
  - Calls from `Run`, in time order:
    - `begin(t: number): void` sets `now`, lands every queued attack with `landAt ≤ t`, and expires windows. `Run` calls it before every down and every tick.
    - `hit(id: number | null): void` and `miss(): void`
    - `tickEnd(onTarget: boolean | null): void`, once per fixed tick after the drill's tick. Tracking passes on/off; other drills pass null.
    - `incoming(a: Incoming): void`, `target(slot: number): void`, `stop(): void`
  - Reads for drills:
    - `spawnRule(): SpawnRule`, where `SpawnRule = { sizeMul: number; shrinkTo: number | null; lifetimeMs: number | null; moveDegPerSec: number | null }`
    - `liveSizeMul(): number`, `mirrored(): boolean`, `isGold(id: number): boolean`
  - `isGold(id)` on tracking ignores `id`: it is true while `now` is inside a gold window that has not been collected yet.
  - Public read-only state for the HUD and sound cues:
    - `combo`, `bestCombo` (the highest combo reached this run, for the round recap), `meter`, `threshold`, `tier`, `target`, `shield`, `doubleNext`, `bank`, `focusUntil`, `bigUntil`
    - `activeUntil: Float64Array` (7, indexed by `ATTACK_KINDS`)
    - `queue: readonly QueuedAttack[]`, where `QueuedAttack = Incoming & { landAt: number }`
    - `sends: readonly Send[]`
    - `counts: { sends; blocks; lands; shrugs; absorbs; golds; breaks; tierUps }`
    - `lastPowerUp: PowerUp | null`
  - `health`, `over` and `standing()` come in Task 3. In Task 2, `over` is always false.

- [ ] **Step 1: Write the failing tests.** Drive `Arcade` directly with `begin`/`hit`/`miss`/`tickEnd` (no drill). Name and assert:
  - `combo counts hits and a miss breaks it but keeps the charge`: 6 hits on gridshot gives `meter = 1+1+1+1+2+2 = 8` (the bonus counts from the combo after the hit). A miss then gives `combo 0`, `meter 8` and `bestCombo 6`; three more hits leave `bestCombo 6`.
  - `a full meter sends to the current target with overflow carried`: on gridshot with threshold 36, after the hit that crosses it, `sends.length === 1` and `meter === total − 36`. The send has `to === (slot + 1) % roster`, `sentMs === Math.floor(t)`, `seq === 1`, and a kind from `attacksFor(drill)`.
  - `the attack kind is the personal stream's draw`: two layers with the same seed and slot send the same kinds in the same order. A different slot gives a different sequence over 20 sends.
  - `level = combo tier plus banked comeback, capped at 4`: combo 9 → 1, 10 → 2, 25 → 3, 31 → 4; combo 25 with bank 2 → 4; the bank empties on send.
  - `an incoming attack waits in the queue and lands TELEGRAPH_MS after sentMs, or MIN_WARN_MS after it arrives if that is later`.
  - `the sender gate`: per sender, two rows at one sentMs, then none until SENDER_GAP_MS after the last let through; the rest are shrugged on arrival.
  - `a full meter with anything queued blocks the oldest instead of sending`: `counts.blocks === 1`, `sends.length === 0`, the queue is one shorter.
  - `landing opens the window for its level; the same kind extends to the later end`: a level-2 tiny lands at 5000, so `activeUntil[tiny] = 9000`. A level-1 mirror lasts 1500 ms and a blackout ×0.75.
  - `the fourth distinct active attack is shrugged; the seventh queued is shrugged on arrival; extending an active kind is not`: check `counts.shrugs`.
  - `shield absorbs the next landing; cleanse empties active and queued; double sends twice with consecutive seqs; focus keeps the combo through misses for FOCUS_MS`.
  - `a gold hit rolls a power-up from the personal stream with calm weights, or pressure weights after two lands in ten seconds`. Over 2000 rolls the frequencies are within ±3% of the weights. A gold hit still counts as a hit.
  - `spawnRule reflects active attacks and big`:
    - tiny: `sizeMul 0.6`; with big, `0.6 × 1.35`.
    - shrink: `shrinkTo 0.4`, `lifetimeMs 1500`.
    - rush: `lifetimeMs 1200`, which wins over shrink's 1500.
    - drift: `moveDegPerSec 12`.
    - With none active, every field is null and `sizeMul` is 1.
  - `tracking: 250 ms on target is one combo step; 400 ms off breaks it; a gold window collects after 600 ms on target`: call `tickEnd(true)` per 2 ms tick. `isGold(1)` is true inside an uncollected window and false once collected.
  - `target() changes the slot; an own slot or one out of range is ignored`.
  - `counts.breaks counts a combo of 10+ breaking; counts.tierUps counts crossing 5, 10, 20, 30`.

- [ ] **Step 2: Run** `npx vitest run src/sim/arcade/layer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `Arcade`** to the spec ("Combo and meter", "Attacks", "Gold targets and power-ups", "Comeback").
  - The personal stream is `mulberry32(personalSeed(seed, slot))`. Draw one number per kind pick and one per power-up roll, in event order, and never anywhere else.
  - The power-up roll is a cumulative-weight pick over `POWER_UPS` in declaration order. In score race, heal's weight is 0 even under pressure.
- [ ] **Step 4: Run** the tests until they PASS.
- [ ] **Step 5: Commit**: `git add src/sim/arcade/layer.ts src/sim/arcade/layer.test.ts && git commit -m "feat(arcade): combo, meter, attacks, blocking, power-ups, comeback"`

---

### Task 3: Knockout in the layer: health, damage, overtime, knockout, standing, stop

**Files:**
- Modify: `src/sim/arcade/layer.ts`, `src/sim/arcade/layer.test.ts`

**Interfaces:**
- Produces on `Arcade`:
  - `health: number` (HEALTH, capped at it)
  - `over: boolean`, which is true once health reaches 0
  - `stopped: boolean`
  - `standing(endedAtMs: number): number | undefined`. Knockout: `over ? endedAtMs : STANDING_ALIVE + Math.round(health * 100)`. Score race: `undefined`.
- Knockout also makes `spawnRule().lifetimeMs` at most `KO_LIFETIME_MS[drill]` for gridshot, flicks and precision.

- [ ] **Step 1: Write the failing tests**:
  - `misses cost the drill's damage`: gridshot 0.5, precision 0.75, flicks 1.
  - `tracking off target costs 8/s after a 400 ms grace`: 1000 ms off gives `100 − 4.8 ± 0.02`.
  - `a landed attack costs 3 × level; a shrugged or absorbed one costs nothing`.
  - `a send or a block heals 3; heal adds 25; health never exceeds 100`.
  - `focus: misses cost no health`.
  - `overtime from durationMs / 2 doubles damage and drains 0.5/s, rising by 0.25/s every 15 s`. In a 90 s round, idle from 45 s to 75 s loses `15 × 0.5 + 15 × 0.75 = 18.75` with a tolerance of 0.05.
  - `health 0 sets over`.
  - `standing`: alive with health 64.239 gives `1_006_424`; knocked out at 41234 gives `41234`; score race gives `undefined`.
  - `knockout targets get KO_LIFETIME_MS; rush shortens it; score race has none`.
  - `stop() sets stopped`.
- [ ] **Step 2: Run** them and see them FAIL.
- [ ] **Step 3: Implement.** Damage multiplies by `OVERTIME_DAMAGE_MUL` when `now >= durationMs / 2`. The drain per tick is `(DRAIN_START_PER_SEC + DRAIN_STEP_PER_SEC × floor((now − durationMs/2) / DRAIN_STEP_MS)) × TICK_MS / 1000`.
- [ ] **Step 4: Run** them and see them PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): knockout health, overtime, standing"` (stage the two files by path).

---

### Task 4: Run and drill integration (plain runs untouched)

**Files:**
- Modify:
  - `src/sim/run.ts`
  - `src/sim/types.ts` (`DrillLogic.lastHitId?`, `DrillLogic.scale?`, `RunResult.standing?`)
  - `src/sim/modifiers.ts` (`TargetMods` arcade path)
  - `src/sim/drills/gridshot.ts`, `flicks.ts`, `precision.ts`, `tracking.ts`, `clusters.ts`
  - `src/stats/analyze.ts` (factory passthrough)
- Create: `src/sim/arcade/run.test.ts`, `src/sim/arcade/tuning.test.ts`

**Interfaces:**
- Consumes: `Arcade` (Tasks 2–3).
- Produces:
  - `DrillFactory = (cfg, rng, params, mods, arcade?: Arcade | null) => DrillLogic`. Every drill factory takes the optional 5th argument, and `analyzeRun`'s wrapping factory must pass all five through.
  - `Run.arcade: Arcade | null`
  - `Run.target(t: number, slot: number): void`, `Run.incoming(t: number, a: Incoming): void`, `Run.stop(t: number): void`
  - `Run.isGold(id: number): boolean`
  - `RunResult.standing?: number` (knockout only)
  - `DrillLogic.lastHitId?(): number`: the id of the target the latest hit hit. It is set by gridshot, flicks, precision and clusters.
  - `DrillLogic.scale?(mul: number): void`: tracking and clusters scale live radii from their base radii.
  - `new TargetMods(mods, seed, n, arcade?: Arcade | null, maxRadius = Infinity)`

- [ ] **Step 1: Write the failing tests** in `src/sim/arcade/run.test.ts`, built on an `arcadeCfg(drill, win, slot = 0, roster = 2)` helper:
  - `the same events replay to the same result, sends and standing twice` (every drill).
  - `mirror flips the horizontal turn only while active`: after a landed mirror, `move(t, 10, 0)` turns yaw the other way, and after it expires turns it back.
  - `tiny and big change the radius of targets spawned during them, not live ones` (gridshot).
  - `tiny scales the live tracking target and the live clusters wave`.
  - `tiny with shrink never goes below 0.5×`.
  - `big never makes a gridshot target overlap a neighbour`: `r ≤ min(spacingX, spacingY) / 2.2`.
  - `drift moves targets spawned during it, within gridMoveRangeDeg on gridshot`.
  - `knockout: expiries are misses that cost health, and the run ends at 0 with endedAtMs on that tick`.
  - `stop(t) ends the run at the tick at or before t, and result().standing is alive`.
  - `gold: isGold(id) equals goldTarget(seed, drill, id); a gold hit fires a power-up`.
  - `incoming before the sim time is applied at the sim's current time` (the forward-only rule).
  - `target/incoming/stop after the run finished change nothing`.

  In `tuning.test.ts`, write `an 85%-accuracy scripted player with nothing incoming survives a knockout round's cap`. It covers gridshot, flicks, precision and tracking at 90 s and 120 s. Script it on `perfectRun`'s pattern from `src/account/testing.ts`, with every 7th click aimed 3° off and tracking held on target 85% of ticks.

- [ ] **Step 2: Run** `npx vitest run src/sim` and see the new tests FAIL. The pinned tests still PASS.
- [ ] **Step 3: Implement.**
  - **`Run`:**
    - Create `this.arcade = cfg.arcade ? new Arcade(cfg) : null` *before* the drill factory, and pass it as the 5th argument.
    - In `move`, use `-this.xSign` while `arcade.mirrored()`.
    - In `down`, call `arcade.begin(t)` before `drill.onDown`. Then call `arcade.hit(drill.lastHitId?.() ?? null)` on a hit, or `arcade.miss()` when `liveShots()` grew.
    - In `advance`, per tick:
      1. `arcade.begin(T)`
      2. `drill.scale?.(arcade.liveSizeMul())` when it changed
      3. `drill.onTick`
      4. one `arcade.miss()` per expiry (the `liveShots` delta)
      5. `arcade.tickEnd(drill.liveOnTarget?.() ?? null)`
    - `endEarly()` when `drill.over() || arcade.over`. `stop(t)` advances to t and ends the run like `endEarly`.
    - When `arcade` is null, every line runs exactly as today.
  - **`TargetMods`:**
    - With `arcade`, it is always `ticking` and `moving`. It keeps per-slot `lifetime` (ticks), `shrinkTo`, `sizeMul` and step, read from `arcade.spawnRule()` in `spawn()`.
    - `stagger()` uses each slot's own lifetime.
    - `radius(i, full)` computes `full × sizeMul × shrink(age)`. It applies the 0.5 floor when `sizeMul < 1` and the slot shrinks, then `min(…, maxRadius)` and the `MIN_TARGET_RADIUS` floor.
    - The arcade branch lives in its own private methods. The existing fields keep their meaning when `arcade` is null.
  - **Drills:**
    - gridshot: `moveRange = layout ? layout.range : arcade ? gridMoveRangeDeg(p) : 0`; `maxRadius = Math.min(p.spacingX, p.spacingY) / 2.2`.
    - precision: `maxRadius = p.distance × tan(minSepDeg / 2 °) / 1.1`.
    - flicks: `maxRadius` is Infinity.
    - tracking and clusters: implement `scale(mul)`.
    - Set `lastHitId` on each hit before the respawn.
- [ ] **Step 4: Run** `npx vitest run src/sim src/stats`. Everything must PASS, including `unmodified.test.ts` and `clusters-pinned.test.ts` byte for byte. If the tuning test fails, change only `tuning.ts` numbers marked **tune** until it passes, and note the new values in the commit message.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): the run and the drills play the arcade layer"` (stage each file by path).

---

### Task 5: Log events, AVL2 and the shape rules

**Files:**
- Modify:
  - `src/sim/log.ts`
  - `src/account/wire.ts`
  - `src/account/verify.ts` (`badShape`, `BadShape`)
  - `src/stats/analyze.ts:310`
  - `src/app/dev/replay/probe.ts:32`
  - `src/account/testing.ts:96`
- Test: `src/sim/log.test.ts`, `src/account/wire.test.ts`, `src/account/verify.test.ts`

**Interfaces:**
- Produces in `log.ts`:
  - `EV_MOVE = 0`, `EV_DOWN = 1`, `EV_TARGET = 2`, `EV_INCOMING = 3`, `EV_STOP = 4`
  - `LogWriter.target(t, slot)`, `LogWriter.incoming(t, a: Incoming)`, `LogWriter.stop(t)`
  - `packIncoming(a: Incoming): [dx: number, dy: number]`
  - `unpackIncoming(dx: number, dy: number): Incoming | null`
  - `applyEvent(run: Run, log: RunLog, i: number): void`
  - `replayRun(log: RunLog): Run`, which returns the run after replay and `advance(durationMs)`
  - `replay(log)` becomes `replayRun(log).result()`.
- Packing:
  - `dx = from | (kindIndex << 3) | (level << 6)`
  - `dy = sentMs × 1024 + seq`
  - `seq` is 1..1023 and `sentMs` an integer 0..2_000_000.
  - A target event stores `dx = slot, dy = 0`. A stop stores `dx = dy = 0`.
- Wire:
  - `encodeLog` writes `AVL1` exactly as today when `cfg.arcade` is undefined, and `AVL2` otherwise.
  - AVL2 is AVL1 with `head = dtUs × 8 + kind` (kind 0..4).
  - The payload is zig-zag dx and dy after kinds 0 and 3, zig-zag dx after kind 2, and nothing after kinds 1 and 4.
  - `decodeLog` accepts both formats.
- `BadShape` gains `'arcade'`.

- [ ] **Step 1: Write the failing tests**:
  - `pack and unpack round-trip every kind, level 1–4, from 0–7, seq 1 and 1023, sentMs 0 and 125000`.
  - `unpackIncoming rejects kind 7, level 0 and 5, and seq 0`.
  - `applyEvent drives target, incoming and stop the same as calling Run directly`.
  - `an arcade log round-trips through AVL2 with every event kind`.
  - `a plain log still encodes byte-identical AVL1` (existing fixtures).
  - `AVL1 bytes never decode a kind above 1`.
  - `badShape 'arcade'` covers each of:
    - a new kind without `cfg.arcade`;
    - a target slot that is out of range or the player's own;
    - incoming from the player's own slot;
    - a bad level;
    - more than `(roster − 1) × 120` incoming;
    - more than 2000 targets;
    - a stop in score race;
    - two stops;
    - a stop that is not the last event;
    - non-zero dx/dy on a down or a stop.
  - `analyzeRun of an arcade log equals replay's result, including standing`.
- [ ] **Step 2: Run** `npx vitest run src/sim/log.test.ts src/account/wire.test.ts src/account/verify.test.ts src/stats`. Expected: FAIL.
- [ ] **Step 3: Implement.** Every loop listed under Files calls `applyEvent` in place of its `kind === 0 ? move : down` branch. `untilEnd` in `testing.ts` takes the same `Ev` tuple with kinds 2–4.
- [ ] **Step 4: Run** the tests until they PASS. Also run `npx vitest run src`.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): target, incoming and stop events in AVL2, shape rules"`

---

### Task 6: Room settings, round config, the summary's standing and the round check

**Files:**
- Modify:
  - `src/rooms/settings.ts`, `src/rooms/label.ts`
  - `src/store/history.ts` (`RunSummary.standing?`)
  - `src/account/summary.ts` (`parseRunSummary`)
  - `src/game/setup.ts` (`summaryOf` copies `result.standing`)
  - `src/account/verify.ts` (`RoomRoundCheck.seat`, `notTheRound`, `numbersOf`/`checked` compare `standing`)
- Test: `src/rooms/settings.test.ts`, `src/rooms/label.test.ts`, `src/account/summary.test.ts`, `src/account/verify.test.ts`

**Interfaces:**
- Produces:
  - `RoomSettings.arcade?: { win: ArcadeWin }`
  - `RoundConfig` gains `arcade?: ArcadeRound`
  - `RoomSettingsInput`'s built-in form gains `arcade?: { win: ArcadeWin } | null`
  - `ARCADE_LENGTHS: Record<ArcadeWin, readonly number[]> = { score: [30000, 60000, 90000], knockout: [60000, 90000, 120000] }`
  - `ARCADE_DEFAULT_MS: Record<ArcadeWin, number> = { score: 60000, knockout: 90000 }`
  - `roundRunConfig(c, seed, degPerCount, seat?: { slot: number; roster: number })`. It adds `arcade: { ...c.arcade, ...seat }` when `c.arcade` is set, and throws if `c.arcade` is set without `seat`.
  - `RoomRoundCheck.seat: { slot: number; roster: number } | null`
  - `RunSummary.standing?: number`

- [ ] **Step 1: Write the failing tests**:
  - `resolves arcade for each win × drill × length`. It accepts `ARCADE_DRILLS[win]` with `ARCADE_LENGTHS[win]`; clusters keeps `CLUSTERS_CAP_MS` in score race. It refuses clusters in knockout, any twist, a classic length (15000), and a code input with `arcade`.
  - `config.arcade is { v: 1, win }`.
  - `a stored classic room without the key resolves unchanged`: use a literal snapshot of today's `storedSettingsOf` input.
  - `storedSettingsOf refuses a doctored arcade (win changed in config only)`.
  - `roomSettingsText` gives `'arcade · knockout · gridshot · 90 s'` (follow the existing label order and separators).
  - `parseRunSummary keeps a finite standing and drops a non-finite one`.
  - `notTheRound`:
    - it is true when `cfg.arcade` is missing for an arcade round, or present for a classic one;
    - it is true when `win`, `slot` or `roster` differ;
    - it is false for a matching seat.
  - `verifyRoomRun reports mismatch when the summary's standing differs from the replay's`.
- [ ] **Step 2: Run** them and see them FAIL.
- [ ] **Step 3: Implement.** `builtin()` takes the `arcade` input, and nothing bypasses it, because `storedSettingsOf` re-resolves.
- [ ] **Step 4: Run** `npx vitest run src/rooms src/account src/game`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): room settings, round config, standing in the summary and the round check"`

---

### Task 7: Migration 000025 and the placement rule

**Files:**
- Create: `supabase/migrations/20261204000025_arcade.sql`, `supabase/tests/arcade.test.ts`
- Modify: `src/rooms/score.ts` (`placeRound` takes `standing`; add `PLACE_CASES` with standing), `supabase/tests/rooms.test.ts` (the TABLES list gets `room_attacks`)

**Interfaces:**
- SQL, written in 000024's style: the comment header, `set lock_timeout = '5s'` … `reset lock_timeout;`, `security definer set search_path = ''`, and revoke-then-grant.
- **Table** `public.room_attacks`:
  - Columns:
    - `room_id uuid` and `round int`, FK `(room_id, round)` → `room_rounds` on delete cascade
    - `from_id uuid`, `to_id uuid`, both references `auth.users` on delete cascade
    - `seq int check (seq between 1 and 1023)`
    - `kind text check (kind in (the seven))`
    - `level int check (level between 1 and 4)`
    - `sent_ms int check (sent_ms >= 0)`
    - `created_at timestamptz not null default now()`
  - Primary key `(room_id, round, from_id, seq)`; index on `(room_id, round, to_id, created_at)`.
  - RLS on; revoke all from anon and authenticated.
- `alter table public.room_results add column standing double precision` (nullable, finite check).
- **`room_attack(p_room uuid, p_round int, p_to uuid, p_seq int, p_kind text, p_level int, p_sent_ms int) returns text`**, granted to `authenticated`. It uses `auth.uid()` and does not count toward ROOM_ACTS. It returns `'ok'` or the first error in this order:
  1. `'not_found'`: no such round, or the caller is not on the roster.
  2. `'closed'`: `closed_at` is set, or `now()` is past `go_at + durationMs`.
  3. `'done'`: the caller already has a result.
  4. `'judging'`: the caller has a `replay` `room_limits` row for this round younger than 10 s.
  5. `'bad_target'`: the target is not on the roster, is the caller, or has a result.
  6. `'bad_seq'`: `p_seq` ≤ the caller's max seq this round.
  7. `'bad_time'`: `abs(p_sent_ms − (room_ms(now()) − room_ms(go_at))) > 3000`, or `p_kind` / `p_level` is invalid.
  8. `'too_fast'`: the caller has ≥ 3 rows in the last second or ≥ 120 this round, or the target has received ≥ 2 rows in the last second.

  On success it inserts the row, then calls `realtime.send(jsonb_build_object('to', p_to, 'from', uid, 'seq', p_seq), 'attack', 'room:' || p_room, true)` inside `exception when others then null`.
- **`room_arcade(p_room uuid, p_round int) returns jsonb`**, granted to `authenticated`. It returns `{ attacks: [{from, seq, kind, level, sentMs, atMs}], out: [uuid] }` for rows aimed at the caller, ordered by `created_at`. `atMs = room_ms(created_at) − room_ms(go_at)`. `out` is the roster players with a result this round. A caller not on the roster gets `{ error: 'not_found' }`.
- **`room_arcade_of(p_room uuid, p_round int) returns jsonb`**, granted to `service_role` only. It returns `{ attacks: [{from, to, seq, kind, level, sentMs, atMs}], results: [{user, status, standing}] }` for the whole round.
- **`room_submit`** (`create or replace`, same signature) inserts `standing` from `p_result->>'standing'` (null when absent).
- **`room_settle`** (`create or replace`) ranks ok rows by `coalesce(standing, score) desc, score desc`.
- `placeRound(rows: { userId; status; score; standing?: number | null }[], rosterSize)` uses the same order. Ties share a place.

- [ ] **Step 1: Write the failing tests** in `supabase/tests/arcade.test.ts`, using `openDb()` and `db.as({ role: 'authenticated', uid })` as `rooms.test.ts` does. Set up rounds with the existing helpers. Each line is a test:
  - `room_attack inserts and broadcasts 'attack' to the room topic`: check `realtime.messages` for `event = 'attack'`.
  - `the nudge counts in rooms.test.ts are unchanged` (run that file).
  - `refuses a stranger, a closed round, a caller with a result, an open replay claim, the caller as target, a target with a result, seq not rising, sent_ms 3001 off, a bad kind or level`: one assertion per error code.
  - `sent_ms within 3000 of the server's run time, either side, is accepted`.
  - `a gap in seq is accepted (1 then 5)`.
  - `3 per second per sender, 120 per round, 2 per second per target`.
  - `room_arcade returns only rows aimed at the caller, with atMs, and out lists players with results`.
  - `room_arcade_of is refused to authenticated and returns all rows and results to service_role`.
  - `room_submit stores standing; room_settle ranks by standing then score`.
  - `PLACE_CASES with standing give the same places in TS, the fake and SQL`.
  - `no table policy lets authenticated select room_attacks`.
- [ ] **Step 2: Run** `npx vitest run supabase/tests src/rooms`. Expected: FAIL.
- [ ] **Step 3: Write the migration and `placeRound`.**
- [ ] **Step 4: Run** `npx vitest run supabase/tests src/rooms src/account/fake`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): room_attacks, room_attack, room_arcade, standing placement (migration 000025, not applied live)"`

---

### Task 8: Backends, store and bus

**Files:**
- Modify:
  - `src/account/backend.ts` (interface and errors)
  - `src/account/fake/state.ts` (`FakeRoom.attacks`, `FakeRoomResult.standing`)
  - `src/account/fake/rooms.ts` (`fakeRoomAttack`, `fakeRoomArcade`, `fakeRoomArcadeOf`; standing in submit and settle)
  - `src/account/fake/backend.ts`
  - `src/account/fake/nudge.ts` (`fakeAttackPing`)
  - `src/account/fake/roomBus.ts` and `src/account/supabase/roomBus.ts` (the `attack` event)
  - `src/rooms/bus.ts` (`attack` handler)
  - `src/account/supabase/backend.ts`
  - `src/server/store.ts` and `src/server/supabase.ts` (`roomArcade`; standing in `roomSubmit`)
  - `src/account/contract.ts`
- Create: `src/rooms/attackCases.ts`
- Test: `src/account/fake/rooms.test.ts`, `src/account/contract.ts` (runs against both backends), `src/account/fake/roomBus.test.ts`, `src/account/supabase/roomBus.test.ts`, `src/server/supabase.test.ts`, `supabase/tests/arcade.test.ts` (switch its per-code refusals to run `ATTACK_CASES`)

**Interfaces:**
- `Backend.roomAttack(roomId: string, round: number, a: { to: string; seq: number; kind: AttackKind; level: Level; sentMs: number }): Promise<Res<null, RoomAttackError>>`
  - `RoomAttackError = 'not_found' | 'closed' | 'done' | 'judging' | 'bad_target' | 'bad_seq' | 'bad_time' | 'too_fast' | 'network'`
- `Backend.roomArcade(roomId: string, round: number): Promise<Res<{ attacks: AttackRow[]; out: string[] }, 'not_found' | 'network'>>`
  - `AttackRow = { from: string; seq: number; kind: AttackKind; level: Level; sentMs: number; atMs: number }`
- `BusHandlers.attack(payload: { to: string; from: string; seq: number }): void`
- `Store.roomArcade(roomId: string, round: number): Promise<{ attacks: (AttackRow & { to: string })[]; results: { userId: string; status: RoomStatus; standing: number | null }[] }>`
- `RoomResultRow.standing: number | null`

- [ ] **Step 1: Write the failing tests.** The fake mirrors every SQL rule from Task 7. Share one table of cases `ATTACK_CASES` (in `src/rooms/attackCases.ts`, input → expected code), run by both `supabase/tests/arcade.test.ts` and `src/account/fake/rooms.test.ts`, as `PLACE_CASES` is shared. The contract tests cover:
  - `roomAttack then roomArcade as the target sees the row`
  - `roomArcade.out lists a submitted player`
  - `a bus subscriber hears attack with to/from/seq`
- [ ] **Step 2: Run** `npx vitest run src/account src/server supabase/tests`. Expected: FAIL.
- [ ] **Step 3: Implement.** The Supabase backend calls `this.db.rpc('room_attack', { p_room, p_round, p_to, p_seq, p_kind, p_level, p_sent_ms })` and `rpc('room_arcade', …)` directly, as `room_state` is called at `backend.ts:821`.
- [ ] **Step 4: Run** the tests until they PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): attack and arcade calls on both backends, the attack bus event"`

---

### Task 9: The judge: sender, victim and stop checks

**Files:**
- Create: `src/account/arcadeVerdict.ts`, `src/account/arcadeVerdict.test.ts`
- Modify: `src/server/rooms.ts` (`judgeRoomRun` takes `userId`, calls the verdict on arcade rounds, and stores `standing`; `verifyRoomRun` gets `seat`), `src/server/rooms.test.ts`

**Interfaces:**
- `arcadeVerdict(log: RunLog, me: string, roster: readonly string[], data: Awaited<ReturnType<Store['roomArcade']>>, endedAtMs: number): 'attacks' | 'stop' | null`
  - `VICTIM_WINDOW_MS = 5000`, exported.
  - It replays with `replayRun(log)` for `run.arcade.sends`, and reads incoming and stop events from the log.
- Void reasons stored: `'attacks'` and `'stop'`.

- [ ] **Step 1: Write the failing tests** (pure, in `arcadeVerdict.test.ts`):
  - `honest sender and victim pass`
  - `a send with no row passes`
  - `a row with no matching send voids 'attacks'`: test a wrong kind, a wrong level, a wrong target and a wrong sentMs.
  - `an incoming event with no matching row voids 'attacks'`
  - `a row aimed at me that never appears voids 'attacks' when atMs + 5000 ≤ endedAtMs, and passes when later`
  - `an incoming logged 4.9 s after its row passes, 5.1 s fails`
  - `stop passes when every other roster player has a result, the knocked-out at or before the stop, void and dnf as out`
  - `stop fails when one has no result, or one survived (standing ≥ STANDING_ALIVE), or one was knocked out after the stop`
  - `a forged row voids its sender, not the victim who played under it`

  Add to `rooms.test.ts`:
  - `an arcade knockout submit stores standing and ok`
  - `a forged row voids with reason attacks`
  - `the judge reads rows only after the claim is taken`: assert the call order on the fake store.
- [ ] **Step 2: Run** `npx vitest run src/account/arcadeVerdict.test.ts src/server/rooms.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - In `handleRoomSubmit`, compute the seat as `{ slot: row.roster.indexOf(user.id), roster: row.roster.length }` for arcade rounds and pass it into `verifyRoomRun`.
  - After the timing check, `await deps.store.roomArcade(row.roomId, row.round)` and void on any verdict.
  - Return `standing: v.result.standing ?? null`.
- [ ] **Step 4: Run** `npx vitest run src/server src/account`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): the judge checks sends, incoming and stop against the rows"`

---

### Task 10: Sound: rising pitch, arcade cues and the solo setting

**Files:**
- Create: `src/audio/arcadeSynth.ts` (one `renderX(rate): Float32Array` per cue, in `synth.ts` style), `src/audio/arcadeSynth.test.ts`
- Modify:
  - `src/audio/sfx.ts`: `fire(event, step?)`, `playbackRate` set before `src.start()` at `:219`, and `cue(name)`
  - `src/store/settings.ts` and `src/store/settings.test.ts`: `sound.pitchClimb`, default false
  - `src/app/settings/sections/Sound.tsx` and `src/app/settings/labels.ts`
  - `src/audio/sfx.test.ts`

**Interfaces:**
- `type ArcadeCue = 'send' | 'block' | 'incoming' | 'land' | 'gold' | 'tier' | 'break' | 'ko' | 'win'`
- `ARCADE_SYNTHS: Record<ArcadeCue, (rate: number) => Float32Array>`
- `RunSound.fire(event: SoundEvent, step?: number): void` and `RunSound.cue?(name: ArcadeCue): void`
- `PITCH_SEMITONES = [0, 0, 2, 4, 5, 7, 9, 11, 12]`, indexed by `min(step, 8)`. `playbackRate = 2 ** (semitones / 12)` applies to the hit, kill and track voices.
- Cues play at `ARCADE_CUE_LEVEL = 0.7` through `out`, so they follow volume and mute. They are cached per rate as `arcade:<name>@<rate>`.
- `Settings['sound'].pitchClimb: boolean`. The UI row's id is `pitchClimb`, with label `pitch climbs with your streak`, hint `each hit in a streak plays a step higher`, and testid `pitch-climb`.

- [ ] **Step 1: Write the failing tests**:
  - The `synth.test.ts` checks for each cue: finite, exact length, peak at `SYNTH_PEAK`, starts and ends silent, deterministic.
  - `fire('hit', 8)` sets `playbackRate.value` to 2 (extend `makeCtx`'s source stub with `playbackRate: { value: 1 }`).
  - `fire('hit', 0)` and `fire('hit')` leave it at 1.
  - `step 3 is 2^(4/12)`.
  - `cue('send') plays through out at 0.7 and is silent when muted`.
  - `DEFAULT_SETTINGS.sound.pitchClimb is false; stored settings without it load false`.
  - `the sound panel's toggle writes pitchClimb`.
- [ ] **Step 2: Run** `npx vitest run src/audio src/store src/app/settings`. Expected: FAIL.
- [ ] **Step 3: Implement.** The sounds follow the spec's descriptions; keep each render function under about 35 lines.
- [ ] **Step 4: Run** the tests until they PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): pitch climbs with the combo, nine arcade cues, the solo pitch setting"`

---

### Task 11: The session's arcade control, pitch wiring and cues

**Files:**
- Create: `src/game/arcadeCues.ts`, `src/game/arcadeCues.test.ts`
- Modify: `src/game/session.ts`, `src/game/session.test.ts`, `src/app/play/[drill]/PlayClient.tsx` and `src/app/play/custom/[id]/CustomPlayClient.tsx` (pass `pitch`)

**Interfaces:**
- `interface ArcadeControl { readonly state: Arcade; incoming(a: Incoming): void; target(slot: number): void; stop(): void }`
- `Session.arcade: ArcadeControl | null`, set iff `cfg.arcade`.
- Each control call:
  - logs at `t = max(lastLoggedT, runTime(deps.now()), 0)`, through `log.target`, `log.incoming` or `log.stop`;
  - then applies the same event to `run`;
  - is ignored once `run.finished`;
  - never waits for a frame.
- `SessionOptions.pitch?: 'streak' | null`.
  - Arcade runs always pass the arcade combo as the step.
  - Otherwise `'streak'` passes the streak, read at the moment of the hit from a `createStreak()` fed `run.liveHits()` and `liveShots()` just before `fire`.
  - Otherwise the step is 0.
- `createArcadeCues(): { see(a: Arcade, sfx: RunSound | null): void }`. It is called each frame, diffs `a.counts`, `a.queue.length` and `a.over`, and fires at most one cue per kind per frame. `ko` fires when `over` turns true.

- [ ] **Step 1: Write the failing tests**:
  - `incoming logs with no frame running` (no `raf` callbacks fired)
  - `control calls after finish do nothing`
  - `stop() ends the session with kind finished`
  - `events log in time order when now() is behind the last event`
  - `arcade hits fire with the combo step`
  - `pitch 'streak' fires the streak step; default fires 0`
  - `arcadeCues fires send once when counts.sends grows by one`, `incoming when the queue grows`, `ko on over`
- [ ] **Step 2: Run** `npx vitest run src/game`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/game src/app/play`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): session control for incoming, target and stop; pitch and cues"`

---

### Task 12: The room client link: sends, incoming, targeting, last standing

**Files:**
- Create: `src/rooms/targeting.ts`, `src/rooms/targeting.test.ts`, `src/app/room/arcadeLink.ts`, `src/app/room/arcadeLink.test.ts`
- Modify:
  - `src/app/room/RoomArena.tsx`: when arcade, compute the seat, pass it to `roundRunConfig`, start an `ArcadeLink`, and handle keys 1–4. (`Reactions` is never mounted while `RoomArena` plays — `RoundLive` returns the arena alone — so keys 1–4 are free during a run and `RoomClient.tsx` needs no change.)
  - `src/app/room/controller.ts`: `sendLive(score, extra?)` and a `liveArcade` map.
  - `src/rooms/live.ts`: `liveAccepted` takes optional `hp` (finite, 0..100) and `ko` (boolean).

**Interfaces:**
- `type TargetMode = 'random' | 'leader' | 'attackers' | 'weakest'`
- `chooseTarget(mode: TargetMode, ctx: { me: number; roster: readonly string[]; out: ReadonlySet<string>; live: ReadonlyMap<string, number>; hp: ReadonlyMap<string, number>; lastAttacker: number | null; win: ArcadeWin; random: () => number }): number | null`
  - It returns a slot, never `me`, never anyone in `out`.
  - `leader`: highest score (score race) or most hp (knockout).
  - `weakest`: the opposite.
  - `attackers`: `lastAttacker` if valid, else random.
  - Ties go to the lower slot. It returns null when nobody is left.
- `class ArcadeLink`:
  - `constructor(o: { backend: Backend; roomId: string; round: number; me: string; roster: readonly string[]; win: ArcadeWin; control: ArcadeControl; onOut(out: ReadonlySet<string>): void })`
  - `pump(): void`, every 100 ms: posts new sends, then keeps the target current. Random picks a new target after each send. Leader, weakest and attackers re-choose every pump. Any mode re-chooses when the current target joins `out`. `control.target` is called only when the chosen slot differs from `state.target` (at most 10 a second, inside `badShape`'s 2000 cap).
  - `poll(): Promise<void>`, every 1500 ms and on a bus `attack` with `to === me`. It feeds unseen `(from, seq)` rows to `control.incoming`, and updates `out`. In knockout, while alive, once every other roster player is in `out` it calls `control.stop()` and plays the `win` cue.
  - `setMode(m: TargetMode): void`
  - `settle(): Promise<void>` waits for in-flight inserts, at most `ATTACK_SETTLE_MS = 2000`.
  - `dispose(): void`
- RoomArena calls `link.settle()` before `submit()`. Live broadcasts in arcade carry `hp` and `ko` (knockout only).

- [ ] **Step 1: Write the failing tests**:
  - `chooseTarget skips the out and me; leader and weakest by score or hp; attackers falls back to random; null when alone`
  - `pump posts each send once with the roster uid of its slot`
  - `a failed insert does not block later sends`
  - `poll feeds each row once, mapping from uid to slot`
  - `last standing stops once all others are out, never in score race, never when knocked out`
  - `the target moves off a player who goes out; leader re-chooses when the leader changes; no target event when the choice is unchanged`
  - `settle gives up after 2 s`
  - `liveAccepted keeps hp 0..100 and ko, drops bad ones, and stays valid without them`
- [ ] **Step 2: Run** `npx vitest run src/rooms src/app/room`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keys 1–4 go through a window keydown in RoomArena, active only while an arcade run is playing and `roster.length > 2`. It ignores repeat, modifiers and typing targets, as `Reactions` does.
- [ ] **Step 4: Run** `npx vitest run src/rooms src/app/room src/game`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): the room sends and receives attacks, targets, and ends on last standing"`

---

### Task 13: Rendering: gold targets, fog and blackout

**Files:**
- Modify: `src/render/arena.ts`, `src/render/arena.test.ts`, `src/game/session.ts` (pass gold to the arena while arcade), `src/app/room/RoomArena.tsx` (blackout and fog from `state.activeUntil`)

**Interfaces:**
- `Arena.setGold(isGold: ((id: number) => boolean) | null): void`. While set, `setTargets` colours each instance with `setColorAt`: `GOLD = '#f2c14e'` for gold, the theme's target colour otherwise. The "unchanged set writes nothing" cache includes the gold flags.
- `Arena.setFog(near: number, far: number): void` and `Arena.resetFog(): void`. Fog attack values: near 6, far 16 (**tune**). Reset restores 22 / 60.
- Blackout reuses the flashlight mask. In arcade, `Stage` always gets a `flashlight` scale, and its CSS variable `--flash-c` is set to show the mask only while blackout is active, together with `stage.dataset.sky = 'dark'`. Nothing is drawn when blackout is off.
- Plain runs never call `setGold` or `setFog`, so `instanceColor` stays null and they render pixel-identical.

- [ ] **Step 1: Write the failing tests** in `arena.test.ts`:
  - `setGold colours gold ids and leaves others the theme colour`
  - `without setGold no instanceColor is created`
  - `setFog sets scene.fog near and far; resetFog restores 22 and 60`
  - `setDisplay keeps the gold colour on gold ids`
- [ ] **Step 2: Run** `npx vitest run src/render`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/render src/game src/app/room`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): gold targets, fog and blackout on screen"`

---

### Task 14: The arcade HUD bands

**Files:**
- Create: `src/app/room/ArcadeHud.tsx`, `src/app/room/bottomBand.test.ts`
- Modify: `src/app/room/live.ts` (`BOTTOM_BAND_PX`, next to `HUD_BAND_PX`), `src/app/room/RoomArena.tsx` (mounts `ArcadeHud` while arcade), `src/app/ui.css`

**Interfaces:**
- `ArcadeHud({ control, roster, me, win, mode, live }: { control: ArcadeControl; roster: readonly string[]; me: number; win: ArcadeWin; mode: TargetMode; live: () => { rows: LiveRow[] } })`
- **Top band:** a right-aligned group `data-testid="arcade-top"` holding:
  - the incoming queue: `arcade-incoming`, entries showing `{handle} {kind}·{level} {s.s}`;
  - active attacks: `arcade-active`, entries showing `{kind} {s.s}`.
- **Bottom band** `data-testid="arcade-bottom"`, fixed at `bottom: 16px`, with height ≤ `BOTTOM_BAND_PX`:
  - left: `arcade-modes`, with entries `1 rnd 2 lead 3 atk 4 weak` and the current one pressed. It is hidden when the roster is 2.
  - centre: `arcade-combo`, the meter `arcade-meter` filled in `var(--accent)`, and `arcade-hp` in knockout.
  - right: `arcade-opponents`, with ▸ on the target and the knocked-out given class `out`.
- DOM text updates at most every `LIVE_DOM_MS`. The meter fill and combo number may update per frame through `transform` and `textContent` on refs.
- A power-up's name shows in `arcade-power` for 1 s. A send or a block flashes the meter (class `flash`, 300 ms). A tier-up flourishes the combo (class `tier`, 400 ms). Both use transforms and opacity only, with no shake or spin.
- Knocked out: the arena gets class `rm-ko` (`filter: grayscale(1)` on the canvas only), and the band shows `knocked out`.
- **Additions (owner: "if you have good ideas then add them"):**
  - **Round recap:** once your run ends (time up, knocked out or last standing), the bottom band's centre becomes `arcade-recap`: `best combo {bestCombo} · sent {sends} · blocked {blocks} · took {lands} · golds {golds}`, read from `control.state`. It stays until the arena unmounts.
  - **Knockout feed:** when an opponent joins `out` (`ArcadeLink`'s `onOut`) or their live row turns `ko`, `arcade-feed` shows `{handle} is out` for 2 s, newest first, at most two lines. Knockout only.
  - **Danger state:** in knockout, below `DESPERATE_HEALTH` the hp bar fills with `var(--red)` and `+1` shows beside it (class `danger`), so the player sees that their sends now hit harder. It is a steady colour, not a flash.
- All copy is lowercase.

- [ ] **Step 1: Write the failing test** `bottomBand.test.ts`, modelled on `hudBand.test.ts`:
  - For every vertical FOV in `vfovs()` where `hudBand.test.ts` finds the top band clear of the highest target, the bottom band must be clear of the lowest target.
  - The lowest target is the lowest bottom edge over every arcade drill at default params, including drift and the big power-up's radius (`BIG_MUL`). Use each drill's own low bound: `minPitchDeg`, `spreadPitchDeg`, the gridshot rows, tracking's `pitchMin`, and the clusters `waveRoom` low.
  - Then: `y_bottom_edge < H − BOTTOM_BAND_PX`.
  - If it cannot pass at 60 px, shrink the band. Drop opponent scores first, then the mode labels (the keys still work).
  - Pure helpers the component uses, tested here: `recapText(state)` gives `'best combo 24 · sent 7 · blocked 2 · took 3 · golds 2'`; `hpDanger(win, health)` is true only in knockout below `DESPERATE_HEALTH`.
- [ ] **Step 2: Run** `npx vitest run src/app/room`. Expected: FAIL.
- [ ] **Step 3: Implement** `ArcadeHud` and its CSS, using only theme tokens.
- [ ] **Step 4: Run** `npx vitest run src/app/room`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): incoming, active, combo, meter, health and targeting bands"`

---

### Task 15: The lobby: mode and win pickers, the rules card

**Files:**
- Modify: `src/app/room/SettingsPicker.tsx`, `src/app/room/Lobby.tsx` (rules card), `src/app/ui.css`

**Interfaces:**
- New `seg` groups in `SettingsPicker`, following the existing `role="group"` + `aria-pressed` pattern:
  - `mode` (`classic` · `arcade`);
  - while arcade, `win by` (`score` · `knockout`).
  - Picking arcade:
    - sets `twist: null` and hides the twist row;
    - offers only `ARCADE_DRILLS[win]`;
    - offers lengths from `ARCADE_LENGTHS[win]`, with the default `ARCADE_DEFAULT_MS[win]` when the current length isn't offered;
    - in knockout, switches clusters to gridshot.
- The rules card `data-testid="arcade-rules"` shows only for arcade. The text is verbatim from the spec ("Settings and lobby"); score race leaves out the last line.

- [ ] **Step 1: Write the failing tests.** This UI is covered by e2e in Task 16, so here extend `src/rooms/settings.test.ts` for the inputs the picker builds:
  - `switching to knockout from clusters 120 s yields gridshot 90 s`
  - `switching to arcade clears the twist`
- [ ] **Step 2: Run** them and see them FAIL.
- [ ] **Step 3: Implement** the picker changes through a pure `arcadeInput(current, change)` helper in `src/rooms/settings.ts`. The tests above target it.
- [ ] **Step 4: Run** `npx vitest run src/rooms`. Expected: PASS.
- [ ] **Step 5: Commit**: `git commit -m "feat(arcade): pick arcade and its win format in the lobby"`

---

### Task 16: End to end, clarity, and the full suite

**Files:**
- Create: `e2e/rooms-arcade.spec.ts`
- Modify: `e2e/rooms.ts` (an `arcadeSettings(win, drill, ms)` helper), `e2e/clarity-screens.spec.ts` and `e2e/clarity.spec.ts` (an arcade HUD screen in all themes)

- [ ] **Step 1: Write the specs.** Use two pages in one context (`twoPlayers`, `readyPair`, `startRound`) and scripted input as `rooms-round.spec.ts` does:
  - `score race: A's streak sends an attack that shows on B's incoming with a countdown, then lands`: B's `arcade-active` shows its kind.
  - `B blocks one`: script B's streak while one is incoming; `arcade-incoming` empties and A's count of sends is unchanged.
  - `knockout: B misses until knocked out`: script clicks at empty sky. B's arena shows `knocked out` and `arcade-recap`. A's `arcade-feed` shows B is out, A's client stops on last standing, and the results place A 1st and B 2nd.
  - `the HUD bands at 1440 × 900 in ice and frost`: neither band overlaps the canvas centre region; `arcade-modes` is hidden in 1v1.
  - `keys 1–4 send reactions in the lobby and pick modes during a 3-player arcade run`.
  - `classic rooms' specs pass unchanged` (run them).
  - Clarity: add the arcade HUD screen to the contrast checks for every theme.
- [ ] **Step 2: Stop any `next dev`, then run** `npx playwright test e2e/rooms-arcade.spec.ts e2e/rooms-lobby.spec.ts e2e/rooms-round.spec.ts e2e/clarity.spec.ts e2e/clarity-screens.spec.ts`. Fix until PASS.
- [ ] **Step 3: Run the full suites:** `npx vitest run` and `npx playwright test`. Report any failure with its output; rerun known-flaky specs once before treating them as real.
- [ ] **Step 4: Commit**: `git commit -m "test(arcade): two-player arcade rounds, blocking, knockout, HUD clarity"`

---

## After the plan

- Ask the owner before applying `20261204000025_arcade.sql` to the live database. Then confirm its `schema_migrations` row before merging `arcade` to `main`, and ask again before that push.
