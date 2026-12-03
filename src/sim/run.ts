import { createClusters } from './drills/clusters';
import { createFlicks } from './drills/flicks';
import { createGridshot } from './drills/gridshot';
import { createPrecision } from './drills/precision';
import { createTracking } from './drills/tracking';
import { turnAim } from './math';
import { resolveModifiers, resolveParams, type DrillParamsOf } from './params';
import { mulberry32 } from './rng';
import { TICK_MS, type Aim, type DrillId, type DrillLogic, type Modifiers, type RunConfig, type RunResult, type Target } from './types';

/**
 * `params` is `resolveParams(cfg.drill, cfg.params)`, so it always matches `cfg.drill`; `mods` is
 * `resolveModifiers(cfg.drill, cfg.modifiers)`.
 */
export type DrillFactory = (cfg: RunConfig, rng: () => number, params: DrillParamsOf[DrillId], mods: Modifiers) => DrillLogic;

/** Adding a drill is one entry here (plus its params). */
const DRILLS: { [D in DrillId]: (cfg: RunConfig, rng: () => number, params: DrillParamsOf[D], mods: Modifiers) => DrillLogic } = {
  gridshot: createGridshot,
  flicks: createFlicks,
  precision: createPrecision,
  tracking: createTracking,
  clusters: createClusters,
};

export class Run {
  readonly cfg: RunConfig;
  readonly aim: Aim = { yaw: 0, pitch: 0 };
  private done = false;
  private readonly drill: DrillLogic;
  private ticks = 0;
  private endedAtMs: number;

  /** `factory` overrides the registry (used by tests). */
  constructor(cfg: RunConfig, factory: DrillFactory | undefined = DRILLS[cfg.drill] as DrillFactory | undefined) {
    if (!factory) throw new Error(`drill not registered: ${cfg.drill}`);
    this.cfg = cfg;
    this.endedAtMs = cfg.durationMs;
    this.drill = factory(cfg, mulberry32(cfg.seed), resolveParams(cfg.drill, cfg.params), resolveModifiers(cfg.drill, cfg.modifiers));
  }

  get finished(): boolean {
    return this.done;
  }

  targets(): readonly Target[] {
    return this.drill.targets();
  }

  move(t: number, dx: number, dy: number): void {
    this.advance(t);
    if (this.done) return;
    turnAim(this.aim, dx, dy, this.cfg.degPerCount);
  }

  down(t: number): boolean {
    this.advance(t);
    if (this.done) return false;
    const hit = this.drill.onDown(t, this.aim);
    if (this.drill.over()) this.endEarly();
    return hit;
  }

  advance(t: number): void {
    if (this.done) return;
    const end = this.cfg.durationMs;
    const limit = t < end ? t : end;
    const target = Math.floor(limit / TICK_MS);
    while (this.ticks < target) {
      this.ticks++;
      this.drill.onTick(this.ticks * TICK_MS, this.aim);
      if (this.drill.over()) {
        this.endEarly();
        return;
      }
    }
    if (t >= end) this.done = true;
  }

  /** The drill ended itself (sudden death, the last clusters kill, its cap) on the current tick: nothing more reaches it. */
  private endEarly(): void {
    this.done = true;
    this.endedAtMs = this.ticks * TICK_MS;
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

  result(): RunResult {
    return { ...this.drill.result(this.cfg.durationMs), endedAtMs: this.endedAtMs };
  }
}
