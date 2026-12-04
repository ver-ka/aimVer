import { aimDir, rayHitsSphere, turnAim } from '../sim/math';
import { angularRadiusDeg, minPitchDeg, viewPitchLimitDeg } from '../sim/params';
import { mulberry32 } from '../sim/rng';
import { EYE, type Aim, type Target, type Vec3 } from '../sim/types';
import { measureFlick, wrapDeg } from './measure';
import { BLOCK_FLICKS, UNSCORED_FLICKS } from './plan';

/**
 * The sens finder's flick task. It is not a drill: it has no DrillId, never enters DRILL_IDS, drill
 * history or bests, and leaves every drill and RULES_VERSION alone. It is the flicks drill's
 * centre-and-back shape, sized for finding a sens, and like a Run it is a deterministic function of
 * its config and its input log (see `blockTrials`).
 *
 * - `finder-block`: ends after `flicks` flicks and the return from the last (or at its time cap,
 *   `durationMs`, incomplete).
 * - `finder-warmup`: the same task for `durationMs`, any number of flicks.
 */
export interface BlockConfig {
  kind: 'finder-block' | 'finder-warmup';
  /** FINDER_RULES when it was played: a log under other rules replays to other trials. */
  rules: number;
  seed: number;
  degPerCount: number;
  /** A block's time cap, or the warm-up's length. */
  durationMs: number;
  /** Flicks in a block; a warm-up ignores it. */
  flicks: number;
  /** The leading flicks that adapt the player and are not scored; their distances are drawn freely. */
  unscored: number;
}

export interface BlockResult {
  kind: BlockConfig['kind'];
  /** Flicks done (outward trials). */
  flicks: number;
  /** Outer targets hit. */
  hits: number;
  /** A block: all its flicks and their returns were done before the cap. A warm-up: always true. */
  complete: boolean;
  /** The last return's click for a complete block, else durationMs. */
  endedAtMs: number;
}

/**
 * The finder's own rules version, bumped whenever the task or the measure changes (targets, sizes,
 * distances, unscored flicks, the trial rule, the throughput). Sessions pool only within one version.
 */
export const FINDER_RULES = 2;

/** World distance from EYE to every finder target (as the flicks drill's default). */
export const FINDER_DISTANCE = 14;
/** The centre target's radius, world units (about 1.0 deg). */
export const CENTRE_RADIUS = 0.25;
/** Outer target radii, world units: about 0.6, 1.0 and 1.6 deg at FINDER_DISTANCE. */
export const TARGET_RADII: readonly number[] = [0.15, 0.25, 0.4];
/** Outer target distance from the centre, degrees: micro to long flicks. */
export const FLICK_MIN_DEG = 3;
export const FLICK_MAX_DEG = 35;
/**
 * A click sooner than this after the outer target appears, or after the click that ended a flick, is
 * ignored (not a trial; the trial keeps running): no one reacts or moves back that fast, so it is a
 * double click, a bounce or an anticipation. (A slower double click after a flick is caught by where
 * the aim is, see RETURN_MOVE_MIN_DEG and `FinderBlock`.)
 */
export const ANTICIPATION_MS = 130;
/**
 * A click in a return, off the centre, with the aim less than this from where the return started is
 * ignored, and the return starts again at it: the hand has not moved, so it is a second click, not a
 * try at the centre. Under the smallest target's radius (0.6 deg) and a sixth of the shortest flick.
 */
export const RETURN_MOVE_MIN_DEG = 0.5;
/** A block that has not finished its flicks and the return from the last by this time stops, incomplete. */
export const BLOCK_CAP_MS = 120000;

export function blockConfig(seed: number, degPerCount: number, flicks = BLOCK_FLICKS, unscored = UNSCORED_FLICKS): BlockConfig {
  return { kind: 'finder-block', rules: FINDER_RULES, seed, degPerCount, durationMs: BLOCK_CAP_MS, flicks, unscored };
}

export function warmupConfig(seed: number, degPerCount: number, durationMs: number): BlockConfig {
  return { kind: 'finder-warmup', rules: FINDER_RULES, seed, degPerCount, durationMs, flicks: 0, unscored: 0 };
}

/**
 * Per-flick data in typed arrays, filled in play order; entries at and past `count` are unused.
 * Angles in degrees, times in run ms. `from` is the aim when the outer target appeared (the centre
 * click), `target` the outer target's centre, `click` the aim at the click.
 */
export interface BlockTrials {
  count: number;
  spawnT: Float64Array;
  clickT: Float64Array;
  mtMs: Float64Array;
  distanceDeg: Float64Array;
  /** Signed click offset from the target centre along the flick axis, overshoot positive. */
  errDeg: Float64Array;
  hit: Uint8Array;
  fromYaw: Float64Array;
  fromPitch: Float64Array;
  targetYaw: Float64Array;
  targetPitch: Float64Array;
  clickYaw: Float64Array;
  clickPitch: Float64Array;
  /** The outer target's radius, world units (one of TARGET_RADII). */
  radius: Float64Array;
}

export function allocTrials(cap: number): BlockTrials {
  const f = () => new Float64Array(cap);
  return {
    count: 0,
    spawnT: f(), clickT: f(), mtMs: f(), distanceDeg: f(), errDeg: f(), hit: new Uint8Array(cap),
    fromYaw: f(), fromPitch: f(), targetYaw: f(), targetPitch: f(), clickYaw: f(), clickPitch: f(), radius: f(),
  };
}

const LOG_SPAN = Math.log(FLICK_MAX_DEG / FLICK_MIN_DEG);

/**
 * Places an outer target `d` degrees from the centre. The direction is drawn uniformly (`u` in
 * [0, 1)) over the arc of directions whose pitch keeps the target in view and above the floor for
 * its radius: right or left half, then an angle within that half's allowed arc. Nothing is clamped,
 * so long flicks do not pile up at the pitch limits.
 */
function place(d: number, u: number, r: number, out: Aim): void {
  const hi = viewPitchLimitDeg(r, FINDER_DISTANCE);
  const lo = minPitchDeg(r, FINDER_DISTANCE);
  const a = Math.asin(Math.max(-1, Math.min(1, lo / d)));
  const b = Math.asin(Math.max(-1, Math.min(1, hi / d)));
  const right = u < 0.5;
  const v = right ? 2 * u : 2 * u - 1;
  const theta = a + (b - a) * v;
  out.pitch = d * Math.sin(theta);
  const yaw = d * Math.cos(theta);
  out.yaw = right ? yaw : -yaw;
}

/** Shuffles in place with `rng` (Fisher-Yates). */
function shuffle(a: Float64Array, rng: () => number): void {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
}

/**
 * A block, driven like a Run: `move`, `down`, `advance` with run times, `targets()` to draw. Every
 * buffer is sized at construction; nothing allocates per event or per frame.
 *
 * A flick (a trial in `trials`) runs from the outer target's appearance (the centre click) to the next
 * click, hit or miss, at least ANTICIPATION_MS later (an earlier click is ignored). That click brings
 * the centre back and starts the flick's return (a trial in `returns`): from that click, at that aim,
 * to the next click at least ANTICIPATION_MS later, hit or miss on the centre. A click off the centre
 * before the hand has left is no return, however late: one with the aim still on the flick's target
 * (where it was), or less than RETURN_MOVE_MIN_DEG from where the return started. That is a slow
 * double click, or a second try at a missed target. The return starts again at such a click, its time
 * and its aim, so the wait and the correction are not in its movement time or its distance. A centre
 * hit shows the next outer target; after a missed return a click off the centre does nothing.
 * A block's distances and sizes are drawn up front: the scored flicks take one distance from each of
 * `flicks - unscored` equal log-width bands of [FLICK_MIN_DEG, FLICK_MAX_DEG] (jittered within it) and
 * the sizes in equal shares, both shuffled; the unscored flicks draw both freely. Directions are drawn
 * per flick. A warm-up draws everything per flick.
 */
export class FinderBlock {
  readonly cfg: BlockConfig;
  readonly aim: Aim = { yaw: 0, pitch: 0 };
  readonly trials: BlockTrials;
  /**
   * The returns: entry k is the movement back to the centre after flick k, in the same fields as
   * `trials` (`target` is the centre; `spawnT` and `from` are the time and the aim of the outer click,
   * or of the last click after it that was ignored as not yet a return).
   */
  readonly returns: BlockTrials;
  private readonly rng: () => number;
  private readonly target: Target;
  private readonly list: readonly Target[];
  /** The outer target of the flick being returned from, where it was. */
  private readonly flicked: Target = { id: 0, x: 0, y: 0, z: 0, r: 0 };
  private readonly dir: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly tAim: Aim = { yaw: 0, pitch: 0 };
  private readonly scratch = { distanceDeg: 0, errDeg: 0 };
  private readonly planD: Float64Array;
  private readonly planR: Float64Array;
  private readonly isBlock: boolean;
  /** An outer click whose return has not been clicked yet. */
  private returning = false;
  /** When the running return started: the outer click, or the last click ignored as not yet a return. */
  private outClickT = 0;
  private outer = false;
  private done = false;
  private endedAtMs: number;
  private nextId = 1;
  private spawnT = 0;
  private fromYaw = 0;
  private fromPitch = 0;
  private hits = 0;

  constructor(cfg: BlockConfig) {
    this.cfg = { ...cfg };
    this.isBlock = cfg.kind === 'finder-block';
    this.endedAtMs = cfg.durationMs;
    this.rng = mulberry32(cfg.seed);
    const flicks = this.isBlock ? Math.max(0, Math.floor(cfg.flicks)) : 0;
    this.trials = allocTrials(this.isBlock ? flicks : Math.ceil(cfg.durationMs / 20) + 1);
    this.returns = allocTrials(this.trials.spawnT.length);
    this.planD = new Float64Array(flicks);
    this.planR = new Float64Array(flicks);
    if (this.isBlock) this.drawPlan(flicks, Math.min(flicks, Math.max(0, Math.floor(cfg.unscored))));
    this.target = { id: 0, x: 0, y: 0, z: 0, r: CENTRE_RADIUS };
    this.list = [this.target];
    this.showCentre();
  }

  get finished(): boolean {
    return this.done;
  }

  /** True while the outer target is up (a trial is running). */
  get outerShown(): boolean {
    return this.outer;
  }

  targets(): readonly Target[] {
    return this.list;
  }

  move(t: number, dx: number, dy: number): void {
    this.advance(t);
    if (this.done) return;
    turnAim(this.aim, dx, dy, this.cfg.degPerCount);
  }

  down(t: number): boolean {
    this.advance(t);
    if (this.done) return false;
    aimDir(this.aim, this.dir);
    const hit = rayHitsSphere(this.dir, this.target);
    if (!this.outer) {
      if (this.returning) {
        if (t - this.outClickT < ANTICIPATION_MS) return false;
        if (!hit && this.notLeft()) {
          // The hand has not started home: no return, and the return starts again here.
          this.outClickT = t;
          this.fromYaw = this.aim.yaw;
          this.fromPitch = this.aim.pitch;
          return false;
        }
        this.returning = false;
        this.record(this.returns, t, this.outClickT, hit);
        if (this.isBlock && this.returns.count >= this.planD.length) {
          this.done = true;
          this.endedAtMs = t;
          return hit;
        }
      }
      if (hit) this.showOuter(t);
      return hit;
    }
    if (t - this.spawnT < ANTICIPATION_MS) return false;
    const tr = this.trials;
    if (tr.count === tr.spawnT.length) return false;
    this.record(tr, t, this.spawnT, hit);
    if (hit) this.hits++;
    // The return starts here: from this click, at this aim, back to the centre.
    this.returning = true;
    this.outClickT = t;
    this.fromYaw = this.aim.yaw;
    this.fromPitch = this.aim.pitch;
    const f = this.flicked;
    f.x = this.target.x;
    f.y = this.target.y;
    f.z = this.target.z;
    f.r = this.target.r;
    this.showCentre();
    return hit;
  }

  /**
   * A click in a return, with `dir` at the aim: still on the flick's target (where it was), or less
   * than RETURN_MOVE_MIN_DEG from where the return started.
   */
  private notLeft(): boolean {
    if (rayHitsSphere(this.dir, this.flicked)) return true;
    return Math.hypot(wrapDeg(this.aim.yaw - this.fromYaw), this.aim.pitch - this.fromPitch) < RETURN_MOVE_MIN_DEG;
  }

  /** Writes the trial that ends with the click at `t` (from `fromYaw/Pitch`, begun at `startT`, to the target now up). */
  private record(tr: BlockTrials, t: number, startT: number, hit: boolean): void {
    const i = tr.count++;
    measureFlick(this.fromYaw, this.fromPitch, this.tAim.yaw, this.tAim.pitch, this.aim.yaw, this.aim.pitch, this.scratch);
    tr.spawnT[i] = startT;
    tr.clickT[i] = t;
    tr.mtMs[i] = t - startT;
    tr.distanceDeg[i] = this.scratch.distanceDeg;
    tr.errDeg[i] = this.scratch.errDeg;
    tr.hit[i] = hit ? 1 : 0;
    tr.fromYaw[i] = this.fromYaw;
    tr.fromPitch[i] = this.fromPitch;
    tr.targetYaw[i] = this.tAim.yaw;
    tr.targetPitch[i] = this.tAim.pitch;
    tr.clickYaw[i] = this.aim.yaw;
    tr.clickPitch[i] = this.aim.pitch;
    tr.radius[i] = this.target.r;
  }

  advance(t: number): void {
    if (!this.done && t >= this.cfg.durationMs) this.done = true;
  }

  /**
   * Allocation-free: what the counter shows. A block: flicks done and returned from, so it reaches the
   * block's flicks only on the click that ends the block. A warm-up: flicks done.
   */
  liveScore(): number {
    return this.isBlock ? this.returns.count : this.trials.count;
  }

  liveHits(): number {
    return this.hits;
  }

  liveShots(): number {
    return this.trials.count;
  }

  result(): BlockResult {
    const flicks = this.trials.count;
    const complete = this.isBlock ? this.returns.count >= this.planD.length : true;
    return { kind: this.cfg.kind, flicks, hits: this.hits, complete, endedAtMs: this.endedAtMs };
  }

  private drawPlan(flicks: number, unscored: number): void {
    const rng = this.rng;
    const m = flicks - unscored;
    const d = new Float64Array(m);
    const r = new Float64Array(m);
    for (let k = 0; k < m; k++) {
      d[k] = FLICK_MIN_DEG * Math.exp((LOG_SPAN * (k + rng())) / m);
      r[k] = TARGET_RADII[k % TARGET_RADII.length];
    }
    shuffle(d, rng);
    shuffle(r, rng);
    for (let i = 0; i < unscored; i++) {
      this.planD[i] = this.freeDistance();
      this.planR[i] = this.freeRadius();
    }
    this.planD.set(d, unscored);
    this.planR.set(r, unscored);
  }

  private freeDistance(): number {
    return FLICK_MIN_DEG * Math.exp(LOG_SPAN * this.rng());
  }

  private freeRadius(): number {
    return TARGET_RADII[Math.floor(this.rng() * TARGET_RADII.length)];
  }

  private placeTarget(r: number): void {
    aimDir(this.tAim, this.dir);
    this.target.x = EYE.x + this.dir.x * FINDER_DISTANCE;
    this.target.y = EYE.y + this.dir.y * FINDER_DISTANCE;
    this.target.z = EYE.z + this.dir.z * FINDER_DISTANCE;
    this.target.r = r;
    this.target.id = this.nextId++;
  }

  private showCentre(): void {
    this.outer = false;
    this.tAim.yaw = 0;
    this.tAim.pitch = 0;
    this.placeTarget(CENTRE_RADIUS);
  }

  private showOuter(t: number): void {
    const i = this.trials.count;
    const d = this.isBlock ? this.planD[i] : this.freeDistance();
    const r = this.isBlock ? this.planR[i] : this.freeRadius();
    place(d, this.rng(), r, this.tAim);
    this.outer = true;
    this.returning = false;
    this.spawnT = t;
    this.fromYaw = this.aim.yaw;
    this.fromPitch = this.aim.pitch;
    this.placeTarget(r);
  }
}

/** Angular radius (degrees) of an outer target of world radius `r`. */
export function radiusDeg(r: number): number {
  return angularRadiusDeg(r, FINDER_DISTANCE);
}
