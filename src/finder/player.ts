/**
 * Test support: a simulated player whose best sens comes out of hand-space physics. Not used by the app.
 *
 * `synthetic.ts` hands every block a throughput read off a parabola in log sens, the estimator's own
 * model. Here nothing sets a curve. The player moves a hand over a pad, in cm, and the block's sens
 * turns that into degrees; the block is the real `FinderBlock`, fed move events at the mouse's polling
 * rate and clicks, so the whole trials -> throughput -> fit -> estimate path runs on what comes out.
 *
 * One aimed movement (an outward flick, or the return to the centre):
 * 1. A latency: a reaction time to a target in an unknown direction, or a shorter dwell before the
 *    return, whose target is known.
 * 2. A primary submovement toward the target centre, planned as hand travel = angle / believed gain,
 *    with a minimum-jerk speed profile. Its duration grows with the square root of the hand travel
 *    (ballistic movements: Gan & Hoffmann 1988), faster while the wrist can do it, slower once the
 *    arm must carry. Its endpoint misses by signal-dependent noise proportional to the hand travel
 *    (Schmidt et al. 1979; Harris & Wolpert 1998), less across than along (Gordon et al. 1994), plus
 *    a fixed floor in cm (tremor, grip, sensor). In degrees the proportional part is the same at every
 *    sens; the floor grows as the sens gets faster. Up-and-down travel is a little slower and noisier
 *    than side-to-side (direction effects in pointing: Whisenand & Emurian 1999).
 * 3. Then either a click at once (the likelier, the surer the player is that the movement ended inside
 *    the target: a flick-and-click) or a look: after a visual feedback delay the player clicks if the aim
 *    is seen well inside the target, else makes a corrective submovement of the same kind toward it
 *    (Meyer et al. 1988), up to a few.
 * 4. A hand that would leave its reach (the pad, or the wrist's range) stops at the limit, lifts,
 *    sets down nearer home with a small jolt, and carries on: time, and one more correction.
 * 5. The click jolts the mouse a little.
 *
 * Across flicks:
 * - Adaptation: the believed gain starts at the last sens played and moves a fraction of the way to
 *   the block's gain with every aimed movement (gain adaptation is quick: Krakauer et al. 2000), so
 *   the first flicks at a new sens over- or undershoot and need more corrections.
 * - Familiarity: near the player's own sens the proportional noise is lower (years of practice at one
 *   gain); it fades with the log distance from it.
 * - A session warm-up curve, a per-block attention factor, rare lapses and stray clicks.
 *
 * The "true best sens" of a player is where the expected throughput peaks with adaptation complete
 * and none of the familiarity, session or lapse effects (`ideal`): see `truthCurve`.
 */
import { degPerCount } from '../sens/convert';
import { LogWriter } from '../sim/log';
import { anglesTo } from '../sim/math';
import { mulberry32 } from '../sim/rng';
import { CENTRE_RADIUS, FinderBlock, radiusDeg, type BlockConfig } from './block';
import type { BlockLog } from './trials';

export interface PlayerProfile {
  name: string;
  /** The player's own cm/360: what settings hold, where the warm-up plays, where familiarity sits. */
  currentCm: number;
  dpi: number;
  /** Mouse reports per second. */
  pollHz: number;

  /** Median time from the outer target's appearance to the start of the movement, ms. */
  rtMs: number;
  /** Median time from the outer click to the start of the return, ms. */
  dwellMs: number;
  /** Log-normal sigma of every latency. */
  latencySigma: number;
  /** From a movement's end to the next correction, or to the decision to click after a look, ms. */
  feedbackMs: number;
  /** From the decision to click to the click, ms. */
  pressMs: number;

  /** A submovement of hand travel a (cm) lasts subT0Ms + cWrist.sqrt(a) up to wristCm, and cArm per sqrt(cm) beyond. */
  subT0Ms: number;
  cWrist: number;
  cArm: number;
  wristCm: number;
  /** Log-normal sigma of a submovement's duration. */
  durSigma: number;

  /** Endpoint SD along the movement per unit of hand travel. */
  k: number;
  /** The SD across the movement, as a share of k. */
  kPerp: number;
  /** k is multiplied by this for the travel beyond wristCm. */
  kArm: number;
  /** Up-and-down hand travel is this share slower and noisier than side-to-side (in between by sin^2 of the direction). */
  aniso: number;
  /** SD of every submovement's endpoint whatever its size, cm. */
  floorCm: number;
  /** SD of the click's own jolt, cm. */
  clickCm: number;

  /** The hand cannot go further than this from home without a lift, cm. */
  reachCm: number;
  liftMs: number;
  /** SD of the jolt the sensor reads at set-down, cm. */
  liftCm: number;

  /** After a look, the player clicks when the aim is within this share of the target's radius. */
  accept: number;
  /**
   * A click without a look follows a movement with probability rush x P^caution, P being the chance
   * the player expects that movement to end inside the target (from its own noise at this sens).
   */
  rush: number;
  caution: number;
  /** Submovements per aimed movement before the player clicks anyway. */
  maxSubs: number;

  /** Share of the gap between the believed and the true log gain closed by each aimed movement. */
  adaptRate: number;
  /** Aimed movements' worth of adaptation during a block's countdown (free aim at the block's sens). */
  countdownMoves: number;
  /** Share by which k is lower at the player's own sens ... */
  familiarity: number;
  /** ... fading as a Gaussian of this sigma in ln(cm/360). */
  familiarWidth: number;

  /** Every time is this share longer at the session's first flick ... */
  warmGain: number;
  /** ... fading with this many flicks. */
  warmTau: number;
  /** Log-normal sigma of a block's own speed factor and of its noise factor. */
  blockSigma: number;
  /** Share of movements that start late by about lapseMs. */
  lapseP: number;
  lapseMs: number;
  /** Share of movements with a stray click: half mid-movement, half a double click. */
  strayP: number;
}

/** A mid player; the profiles vary it. Reasons for the values are in the accuracy report and the spec. */
export const BASE_PROFILE: PlayerProfile = {
  name: 'base',
  currentCm: 34,
  dpi: 1600,
  pollHz: 1000,
  rtMs: 235,
  dwellMs: 110,
  latencySigma: 0.13,
  feedbackMs: 125,
  pressMs: 45,
  subT0Ms: 85,
  cWrist: 55,
  cArm: 85,
  wristCm: 3,
  durSigma: 0.08,
  k: 0.06,
  kPerp: 0.5,
  kArm: 1.2,
  aniso: 0.12,
  floorCm: 0.022,
  clickCm: 0.006,
  reachCm: 14,
  liftMs: 320,
  liftCm: 0.08,
  accept: 0.9,
  rush: 0.7,
  caution: 4,
  maxSubs: 4,
  adaptRate: 0.25,
  countdownMoves: 2,
  familiarity: 0.15,
  familiarWidth: 0.25,
  warmGain: 0.05,
  warmTau: 40,
  blockSigma: 0.03,
  lapseP: 0.01,
  lapseMs: 300,
  strayP: 0.004,
};

const RAD = Math.PI / 180;
const CM_PER_INCH = 2.54;
/** The aim returns to this target; its angular radius. */
const CENTRE_DEG = radiusDeg(CENTRE_RADIUS);
/** A lift sets the hand down this share of its reach inside the limit it hit. */
const LIFT_BACK = 0.5;
const MAX_LIFTS = 4;

/** The cm/360 a block config plays at for a mouse of `dpi`. */
export function cmOf(cfg: BlockConfig, dpi: number): number {
  return (360 * CM_PER_INCH) / (cfg.degPerCount * dpi);
}

export interface Played {
  block: FinderBlock;
  /** The step's input log, unless `log: false`. */
  log: BlockLog | null;
  /** Run time of the last event, ms. */
  endMs: number;
}

/**
 * One simulated player over one session: it keeps its believed gain, its hand's place on the pad and
 * how warmed up it is from step to step. Deterministic by profile and seed.
 */
export class SimPlayer {
  readonly p: PlayerProfile;
  /** Adaptation complete; no familiarity, warm-up curve, block factors, lapses or stray clicks. */
  readonly ideal: boolean;
  private readonly rng: () => number;
  /** Believed ln(degrees per cm). */
  private belief: number;
  private handX = 0;
  private handY = 0;
  /** Outward flicks done this session. */
  private flicksDone = 0;

  // The step being played.
  private b!: FinderBlock;
  private w: LogWriter<BlockConfig> | null = null;
  private t = 0;
  private lastT = 0;
  private gain = 1;
  private countsPerCm = 1;
  private period = 1;
  private phase = 0;
  private cmdX = 0;
  private cmdY = 0;
  private sentX = 0;
  private sentY = 0;
  private timeF = 1;
  private noiseF = 1;
  private fam = 0;

  constructor(profile: PlayerProfile, seed: number, ideal = false) {
    this.p = profile;
    this.ideal = ideal;
    this.rng = mulberry32(seed);
    this.belief = Math.log(360 / profile.currentCm);
  }

  private normal(): number {
    const u = 1 - this.rng();
    const v = this.rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** The first report at or after `t`. */
  private poll(t: number): number {
    return this.phase + Math.ceil((t - this.phase) / this.period - 1e-9) * this.period;
  }

  /** Reports the hand at commanded counts (cx, cy): whole counts, the remainder carried. */
  private send(cx: number, cy: number, at: number): void {
    const dx = Math.round(cx) - this.sentX;
    const dy = Math.round(cy) - this.sentY;
    if (dx === 0 && dy === 0) return;
    const t = at < this.lastT ? this.lastT : at;
    this.w?.move(t, dx, dy);
    this.b.move(t, dx, dy);
    this.sentX += dx;
    this.sentY += dy;
    this.lastT = t;
  }

  private click(at: number): void {
    const t = at < this.lastT ? this.lastT : at;
    this.w?.down(t);
    this.b.down(t);
    this.lastT = t;
  }

  /**
   * The hand travels (ax, ay) cm from time `ts` over `T` ms on a minimum-jerk profile, reported at
   * every poll; `upTo` < 1 stops it part-way.
   */
  private glide(ax: number, ay: number, ts: number, T: number, upTo = 1): void {
    const x0 = this.cmdX;
    const y0 = this.cmdY;
    const dX = ax * this.countsPerCm;
    const dY = ay * this.countsPerCm;
    const end = ts + T * upTo;
    for (let tp = this.poll(ts + 1e-6); tp < end; tp += this.period) {
      const s = (tp - ts) / T;
      const m = s * s * s * (10 - 15 * s + 6 * s * s);
      this.send(x0 + dX * m, y0 + dY * m, tp);
    }
    const m = upTo >= 1 ? 1 : upTo * upTo * upTo * (10 - 15 * upTo + 6 * upTo * upTo);
    this.cmdX = x0 + dX * m;
    this.cmdY = y0 + dY * m;
    this.send(this.cmdX, this.cmdY, this.poll(end));
    this.handX += ax * m;
    this.handY += ay * m;
  }

  /** A jolt of SD `sd` cm on each axis, reported at `at`. */
  private jolt(sd: number, at: number): void {
    if (!(sd > 0)) return;
    this.cmdX += sd * this.normal() * this.countsPerCm;
    this.cmdY += sd * this.normal() * this.countsPerCm;
    this.send(this.cmdX, this.cmdY, this.poll(at));
  }

  /** A submovement's duration for hand travel `a` cm, ms, before any factor. */
  duration(a: number): number {
    const p = this.p;
    const w = Math.min(a, p.wristCm);
    return p.subT0Ms + p.cWrist * Math.sqrt(w) + (a > p.wristCm ? p.cArm * (Math.sqrt(a) - Math.sqrt(p.wristCm)) : 0);
  }

  /** The proportional part of the endpoint SD for hand travel `a` cm: cm along the movement, before the floor. */
  private proportional(a: number): number {
    const p = this.p;
    const k = p.k * this.noiseF * (1 - this.fam);
    const wrist = k * Math.min(a, p.wristCm);
    const arm = a > p.wristCm ? k * p.kArm * (a - p.wristCm) : 0;
    return Math.hypot(wrist, arm);
  }

  private latency(median: number): number {
    const p = this.p;
    let ms = median * this.timeF * Math.exp(p.latencySigma * this.normal());
    if (!this.ideal && this.rng() < p.lapseP) ms += p.lapseMs * (0.5 + this.rng());
    return ms;
  }

  /**
   * One aimed movement at the target at (ty, tp) of angular radius `r`, starting `wait` ms from now,
   * and its click. Leaves `this.t` at the click.
   */
  private aimAndClick(ty: number, tp: number, r: number, wait: number): void {
    const p = this.p;
    const b = this.b;
    const floor = p.floorCm * this.noiseF;
    const cosP = Math.cos(tp * RAD);
    const stray = !this.ideal && this.rng() < p.strayP ? (this.rng() < 0.5 ? 1 : 2) : 0;
    let t = this.t + wait;
    let subs = 0;
    let lifts = 0;
    for (;;) {
      const ey = ty - b.aim.yaw;
      const ep = tp - b.aim.pitch;
      if (subs > 0 && Math.hypot(ey * cosP, ep) <= p.accept * r) break;
      if (subs >= p.maxSubs) break;
      // Planned hand travel, with the gain the player believes in. Counts follow the hand (right and
      // toward the player positive), and the aim's yaw and pitch fall as they rise.
      const g = this.ideal ? this.gain : Math.exp(this.belief);
      const px = -ey / g;
      const py = -ep / g;
      const a = Math.hypot(px, py);
      if (a < 1e-9) break;
      const ux = px / a;
      const uy = py / a;
      const dir = 1 + p.aniso * uy * uy;
      const prop = this.proportional(a) * dir;
      const along = Math.hypot(prop, floor) * this.normal();
      const across = Math.hypot(prop * p.kPerp, floor) * this.normal();
      const ax = px + ux * along - uy * across;
      const ay = py + uy * along + ux * across;
      const T = this.duration(a) * dir * this.timeF * Math.exp(p.durSigma * this.normal());
      // Out of reach: go to the limit, lift, set down nearer home, and plan again from what is on screen.
      const nx = this.handX + ax;
      const ny = this.handY + ay;
      if (Math.hypot(nx, ny) > p.reachCm && lifts < MAX_LIFTS) {
        const len = Math.hypot(ax, ay);
        const lam = reachFraction(this.handX, this.handY, ax, ay, p.reachCm);
        if (lam > 0.05) {
          const T1 = this.duration(len * lam) * this.timeF;
          this.glide(ax * lam, ay * lam, t, T1);
          t += T1;
        }
        t += p.liftMs * this.timeF * Math.exp(p.latencySigma * this.normal());
        const back = len * (1 - lam) + LIFT_BACK * p.reachCm;
        this.handX -= (ax / len) * back;
        this.handY -= (ay / len) * back;
        const far = Math.hypot(this.handX, this.handY);
        if (far > p.reachCm) {
          this.handX *= p.reachCm / far;
          this.handY *= p.reachCm / far;
        }
        this.jolt(p.liftCm, t);
        lifts++;
        continue;
      }
      if (stray === 1 && subs === 0) {
        // A click half-way through the primary: the trial (or the return) ends wherever the aim is.
        this.glide(ax, ay, t, T, 0.5);
        this.t = t + T * 0.5;
        this.click(this.t);
        return;
      }
      this.glide(ax, ay, t, T);
      t += T;
      subs++;
      if (subs === 1 && !this.ideal) this.belief += p.adaptRate * (Math.log(this.gain) - this.belief);
      // A movement the player expects to end inside the target is clicked without a look.
      const sd = Math.hypot(prop, floor) * this.gain;
      const inside = 1 - Math.exp((-r * r) / (2 * sd * sd));
      if (this.rng() < p.rush * inside ** p.caution) break;
      t += p.feedbackMs * this.timeF * Math.exp(p.latencySigma * this.normal());
    }
    t += p.pressMs * this.timeF * Math.exp(p.latencySigma * this.normal());
    this.jolt(p.clickCm, t);
    this.click(t);
    this.t = this.lastT;
    if (stray === 2) {
      this.t += 60 + 50 * this.rng();
      this.click(this.t);
    }
  }

  /**
   * Plays one step (a block, or a warm-up until just before its end) and returns its block and log.
   * `maxFlicks` stops a warm-up early (for long runs that only read its trials).
   */
  play(cfg: BlockConfig, opts: { log?: boolean; maxFlicks?: number } = {}): Played {
    const p = this.p;
    const cm = cmOf(cfg, p.dpi);
    const b = new FinderBlock(cfg);
    this.b = b;
    this.w = opts.log === false ? null : new LogWriter<BlockConfig>(cfg, 65536);
    this.gain = 360 / cm;
    this.countsPerCm = p.dpi / CM_PER_INCH;
    this.period = 1000 / p.pollHz;
    this.phase = this.rng() * this.period;
    this.cmdX = 0;
    this.cmdY = 0;
    this.sentX = 0;
    this.sentY = 0;
    this.lastT = 0;
    const isBlock = cfg.kind === 'finder-block';
    // The step's own speed, before the session's warm-up curve.
    let stepTime = 1;
    this.timeF = 1;
    this.noiseF = 1;
    this.fam = 0;
    if (!this.ideal) {
      stepTime = Math.exp(p.blockSigma * this.normal());
      this.noiseF = Math.exp(p.blockSigma * this.normal());
      const d = Math.log(cm / p.currentCm) / p.familiarWidth;
      this.fam = p.familiarity * Math.exp(-0.5 * d * d);
      // The countdown's free aim at the block's own sens.
      if (isBlock) this.belief += (1 - (1 - p.adaptRate) ** p.countdownMoves) * (Math.log(this.gain) - this.belief);
    }
    const until = isBlock ? cfg.durationMs : cfg.durationMs - 400;
    const maxFlicks = opts.maxFlicks ?? Infinity;
    this.t = 0;
    let first = true;
    while (!b.finished && this.t < until && b.trials.count < maxFlicks) {
      if (!this.ideal) this.timeF = stepTime * (1 + p.warmGain * Math.exp(-this.flicksDone / p.warmTau));
      if (!b.outerShown) {
        // Back to the centre (at the start the aim is on it already) and click it.
        this.aimAndClick(0, 0, CENTRE_DEG, first ? 300 : this.latency(p.dwellMs));
        first = false;
        // A miss leaves the centre up: the player sees it and goes again.
        while (!b.finished && !b.outerShown && this.t < until) this.aimAndClick(0, 0, CENTRE_DEG, this.latency(p.feedbackMs));
        continue;
      }
      const tg = b.targets()[0];
      const at = anglesTo(tg.x, tg.y, tg.z);
      this.aimAndClick(at.yaw, at.pitch, radiusDeg(tg.r), this.latency(p.rtMs));
      this.flicksDone++;
    }
    if (!isBlock) b.advance(cfg.durationMs);
    return { block: b, log: this.w ? this.w.finish() : null, endMs: this.t };
  }
}

/** How far along (ax, ay) from (hx, hy) the hand reaches the circle of radius `reach`: 0 (already at it) to 1. */
export function reachFraction(hx: number, hy: number, ax: number, ay: number, reach: number): number {
  const A = ax * ax + ay * ay;
  if (A === 0) return 0;
  const B = 2 * (hx * ax + hy * ay);
  const C = hx * hx + hy * hy - reach * reach;
  if (C >= 0) return 0;
  const lam = (-B + Math.sqrt(B * B - 4 * A * C)) / (2 * A);
  return lam < 0 ? 0 : lam > 1 ? 1 : lam;
}

/** Degrees per count for `cm` cm/360 on the profile's mouse. */
export function dpcOf(p: PlayerProfile, cm: number): number {
  return degPerCount(cm, p.dpi);
}

const profile = (name: string, over: Partial<PlayerProfile>): PlayerProfile => ({ ...BASE_PROFILE, ...over, name });

/**
 * The simulated players. Each differs from the base in what a real player of that kind differs in; where
 * their best sens falls is not set anywhere, it comes out of `truthCurve` (see TRUTHS in playerSim.ts).
 */
export const PROFILES = {
  /** A low-sens arm aimer on a mid pad: the arm carries most of the travel, with a coarser floor. */
  arm: profile('arm', { currentCm: 45, wristCm: 2, cWrist: 60, cArm: 80, kArm: 1.1, floorCm: 0.028, k: 0.055, reachCm: 9 }),
  /** A wrist aimer: quick and fine inside the wrist's range, slow and coarse beyond it, and soon out of reach. */
  wrist: profile('wrist', { currentCm: 24, wristCm: 4.5, cWrist: 48, cArm: 150, kArm: 2, floorCm: 0.015, k: 0.055, reachCm: 6 }),
  /** A beginner on a sens far too fast for their noise: slow to react, shaky, clicks early, tires of correcting. */
  beginner: profile('beginner', {
    currentCm: 22, k: 0.095, floorCm: 0.05, rtMs: 285, feedbackMs: 150, pressMs: 60, accept: 0.95, rush: 0.7, caution: 3, maxSubs: 3,
    cArm: 110, kArm: 1.5, reachCm: 9, blockSigma: 0.05, lapseP: 0.03, strayP: 0.01, adaptRate: 0.18, familiarity: 0.08, warmGain: 0.08,
  }),
  /** A precise, fast player already near their best, with years at one sens. */
  pro: profile('pro', {
    currentCm: 42, k: 0.04, floorCm: 0.011, rtMs: 195, feedbackMs: 105, pressMs: 35, accept: 0.75, rush: 0.8, caution: 5,
    cArm: 70, kArm: 1, reachCm: 18, blockSigma: 0.02, lapseP: 0.004, strayP: 0.002, adaptRate: 0.35, familiarity: 0.2,
  }),
  /** An arm aimer on a very large pad who plays slower than they need to. */
  largePad: profile('largePad', { currentCm: 100, wristCm: 2, cWrist: 60, cArm: 80, kArm: 1.1, floorCm: 0.028, k: 0.055, reachCm: 24 }),
  /** A mid player on a small pad at a sens that keeps running them off it. */
  smallPad: profile('smallPad', { currentCm: 70, reachCm: 5.5 }),
  /** The base player on an office mouse: 125 reports a second, 800 dpi. */
  office: profile('office', { pollHz: 125, dpi: 800 }),
} satisfies Record<string, PlayerProfile>;

export type ProfileName = keyof typeof PROFILES;
