import { Arcade } from './arcade/layer';
import type { Incoming } from './arcade/types';
import { createClusters } from './drills/clusters';
import { createFlicks } from './drills/flicks';
import { createGridshot } from './drills/gridshot';
import { createPrecision } from './drills/precision';
import { createSwitchFlick } from './drills/switchflick';
import { createSwitchTrack } from './drills/switchtrack';
import { createTracking } from './drills/tracking';
import { turnAim } from './math';
import { resolveModifiers, resolveParams, resolveVariant, sizedParams, type DrillParamsOf } from './params';
import { mulberry32 } from './rng';
import { TICK_MS, type Aim, type DrillId, type DrillLogic, type Modifiers, type RunConfig, type RunResult, type Target } from './types';

/**
 * `params` is `resolveParams(cfg.drill, cfg.params)` (under tiny targets, `sizedParams` of it), so it
 * always matches `cfg.drill`; `mods` is `resolveModifiers(cfg.drill, cfg.modifiers)`; `arcade` is the
 * run's arcade layer, null on a plain run.
 */
export type DrillFactory = (cfg: RunConfig, rng: () => number, params: DrillParamsOf[DrillId], mods: Modifiers, arcade?: Arcade | null) => DrillLogic;

/** Adding a drill is one entry here (plus its params). */
const DRILLS: { [D in DrillId]: (cfg: RunConfig, rng: () => number, params: DrillParamsOf[D], mods: Modifiers, arcade?: Arcade | null) => DrillLogic } = {
  gridshot: createGridshot,
  flicks: createFlicks,
  precision: createPrecision,
  tracking: createTracking,
  clusters: createClusters,
  switchtrack: createSwitchTrack,
  switchflick: createSwitchFlick,
};

/**
 * One run of a drill, driven by its logged events in time order: `move`, `down`, `up` and, on an
 * arcade run, `target`, `incoming` and `stop`. Each brings the run up to its time (`advance`) before it
 * applies, and nothing moves the run back. A plain run (no `cfg.arcade`) never makes the arcade layer
 * and runs exactly as it always has.
 */
export class Run {
  readonly cfg: RunConfig;
  readonly aim: Aim = { yaw: 0, pitch: 0 };
  /** The arcade layer (combo, attacks, power-ups, knockout health); null on a plain run. */
  readonly arcade: Arcade | null;
  private done = false;
  private readonly drill: DrillLogic;
  private ticks = 0;
  private endedAtMs: number;
  /** -1 under mirrored aim, else 1: a move turns by dx * xSign, exactly dx when not mirrored. */
  private readonly xSign: 1 | -1;
  /** Arcade: the latest run time given to the layer, which never goes back. */
  private arcadeAt = 0;
  /** Arcade: the live size multiplier the drill was last scaled to. */
  private sizeMul = 1;

  /** `factory` overrides the registry (used by tests). The variant is resolved once, here. */
  constructor(cfg: RunConfig, factory: DrillFactory | undefined = DRILLS[cfg.drill] as DrillFactory | undefined) {
    if (!factory) throw new Error(`drill not registered: ${cfg.drill}`);
    this.cfg = cfg;
    this.endedAtMs = cfg.durationMs;
    const variant = resolveVariant(cfg.variant);
    this.xSign = variant.mirror ? -1 : 1;
    const params = resolveParams(cfg.drill, cfg.params);
    const sized = variant.sizeMul === null ? params : sizedParams(cfg.drill, params, variant.sizeMul);
    // Made before the drill: its first targets already take the layer's spawn rule.
    this.arcade = cfg.arcade ? new Arcade({ ...cfg, arcade: cfg.arcade }) : null;
    this.drill = factory(cfg, mulberry32(cfg.seed), sized, resolveModifiers(cfg.drill, cfg.modifiers), this.arcade);
  }

  get finished(): boolean {
    return this.done;
  }

  targets(): readonly Target[] {
    return this.drill.targets();
  }

  /** Arcade: the horizontal turn is reversed while a mirror attack is active (on top of the variant's). */
  move(t: number, dx: number, dy: number): void {
    this.advance(t);
    if (this.done) return;
    const xSign = this.arcade?.mirrored() ? -this.xSign : this.xSign;
    turnAim(this.aim, dx * xSign, dy, this.cfg.degPerCount);
  }

  down(t: number): boolean {
    this.advance(t);
    if (this.done) return false;
    if (this.arcade !== null) return this.arcadeDown(t, this.arcade);
    const hit = this.drill.onDown(t, this.aim);
    if (this.drill.over()) this.endEarly();
    return hit;
  }

  /**
   * The button came up at `t`: the run is brought to `t`, then the drill sees the release (only a
   * drill with a hold, switchtrack, has onUp; for any other the call only advances, which the next
   * event or the end would do anyway). Nothing once finished, and nothing at all on an arcade run
   * (no arcade drill holds).
   */
  up(t: number): void {
    if (this.arcade !== null) return;
    this.advance(t);
    if (this.done) return;
    this.drill.onUp?.(t);
  }

  advance(t: number): void {
    if (this.done) return;
    const end = this.cfg.durationMs;
    const limit = t < end ? t : end;
    const target = Math.floor(limit / TICK_MS);
    if (this.arcade !== null) {
      if (!this.arcadeTicks(target, this.arcade)) return;
    } else {
      while (this.ticks < target) {
        this.ticks++;
        this.drill.onTick(this.ticks * TICK_MS, this.aim);
        if (this.drill.over()) {
          this.endEarly();
          return;
        }
      }
    }
    if (t >= end) this.done = true;
  }

  /** Arcade (a logged target event): sends go to roster slot `slot` from `t`. Nothing on a plain run or once finished. */
  target(t: number, slot: number): void {
    const arcade = this.arcade;
    if (arcade === null) return;
    this.advance(t);
    if (this.done) return;
    this.arcadeBegin(t, arcade);
    arcade.setTarget(slot);
    // An attack landing at t can knock out here too.
    if (arcade.over) this.endEarly();
  }

  /**
   * Arcade (a logged incoming event): attack `a` arrived at `t`, or at the run's current time if `t`
   * is behind it (the sim moves forward only). Nothing on a plain run or once finished.
   */
  incoming(t: number, a: Incoming): void {
    const arcade = this.arcade;
    if (arcade === null) return;
    this.advance(t);
    if (this.done) return;
    this.arcadeBegin(t, arcade);
    arcade.incoming(a);
    if (arcade.over) this.endEarly();
  }

  /** Arcade (a logged stop event, last standing): the run ends at the tick at or before `t`. Nothing on a plain run or once finished. */
  stop(t: number): void {
    const arcade = this.arcade;
    if (arcade === null) return;
    this.advance(t);
    if (this.done) return;
    arcade.stop();
    this.endEarly();
  }

  /** Whether target `id` is gold (arcade; tracking: while its gold window is open). Allocation-free, side-effect-free. */
  isGold(id: number): boolean {
    return this.arcade?.isGold(id) ?? false;
  }

  /** The drill ended itself (sudden death, the last clusters kill, its cap) on the current tick: nothing more reaches it. */
  private endEarly(): void {
    this.done = true;
    this.endedAtMs = this.ticks * TICK_MS;
  }

  /** Brings the layer to `t`, or keeps it where it is if `t` is behind: it never goes back. */
  private arcadeBegin(t: number, arcade: Arcade): void {
    if (t > this.arcadeAt) this.arcadeAt = t;
    arcade.begin(this.arcadeAt);
  }

  /** `down` on an arcade run: the layer sees the click's hit (with the target's id) or its miss. */
  private arcadeDown(t: number, arcade: Arcade): boolean {
    const drill = this.drill;
    this.arcadeBegin(t, arcade);
    const shots = drill.liveShots();
    const hit = drill.onDown(t, this.aim);
    if (hit) arcade.hit(drill.lastHitId?.() ?? null);
    else if (drill.liveShots() > shots) arcade.miss();
    if (drill.over() || arcade.over) this.endEarly();
    return hit;
  }

  /**
   * `advance`'s ticks on an arcade run, up to tick `target`: per tick the layer begins, the drill is
   * scaled if the live size changed, the drill ticks, each expiry is a miss, and the tick ends. False
   * if the run ended on a tick. Allocation-free.
   */
  private arcadeTicks(target: number, arcade: Arcade): boolean {
    const drill = this.drill;
    while (this.ticks < target) {
      const T = ++this.ticks * TICK_MS;
      this.arcadeBegin(T, arcade);
      const mul = arcade.liveSizeMul();
      if (mul !== this.sizeMul) {
        this.sizeMul = mul;
        drill.scale?.(mul);
      }
      const shots = drill.liveShots();
      drill.onTick(T, this.aim);
      for (let n = drill.liveShots() - shots; n > 0; n--) arcade.miss();
      arcade.tickEnd(drill.liveOnTarget?.() ?? null);
      if (drill.over() || arcade.over) {
        this.endEarly();
        return false;
      }
    }
    return true;
  }

  /** Allocation-free, side-effect-free: the HUD's current number for this drill. */
  liveScore(): number {
    return this.drill.liveScore();
  }

  /** Hits so far. Allocation-free, side-effect-free. */
  liveHits(): number {
    return this.drill.liveHits();
  }

  /** Shots so far, counting each expired target as one. Allocation-free, side-effect-free. */
  liveShots(): number {
    return this.drill.liveShots();
  }

  /** Whether the aim was on the target at the latest tick (tracking), or a target took damage (switchtrack); else false. Allocation-free, side-effect-free. */
  liveOnTarget(): boolean {
    return this.drill.liveOnTarget?.() ?? false;
  }

  /** 0..1, the health left on targets()[i] (switchtrack; 1 for any other drill). Allocation-free, side-effect-free. */
  liveHealth(i: number): number {
    return this.drill.liveHealth?.(i) ?? 1;
  }

  /** 0..1, the accuracy so far (switchtrack: held on a target / held); hits / shots for a drill without its own, 0 with no shots. Allocation-free, side-effect-free. */
  liveAccuracy(): number {
    const own = this.drill.liveAccuracy;
    if (own !== undefined) return own();
    const shots = this.drill.liveShots();
    return shots === 0 ? 0 : this.drill.liveHits() / shots;
  }

  /** The run's result; a knockout run's adds its standing (no `standing` key otherwise). */
  result(): RunResult {
    const result: RunResult = { ...this.drill.result(this.cfg.durationMs), endedAtMs: this.endedAtMs };
    const standing = this.arcade?.standing(this.endedAtMs);
    if (standing !== undefined) result.standing = standing;
    return result;
  }
}
