import { Run, aimDir, anglesTo, mulberry32, rayHitsSphere, EYE, type Aim, type DrillId, type RunConfig, type Target, type Vec3 } from '../../../sim';
import { POP_MS } from '../../../render/pop';
import { CLIP_FPS, clipMs } from '../../home/clips';
import { STILL_HITS, stillPlay, stillRun, stillScene, type Driven } from '../still/scene';

export { CLIP_BYTES_MAX, CLIP_FPS, CLIP_HEIGHT, CLIP_WIDTH, clipMs, clipSrc } from '../../home/clips';

// The home drill cards' hover clips: for each drill, a seeded Run and the input of a competent
// player, played on /dev/clip/<drill> under a fixed clock and recorded by scripts/clips.mts. Pure:
// the same clip every call.
//
// A card shows its clip in place of its still, so a clip is drawn as the still is (the same size, fov
// and display; the camera is the player's aim, as in play) and opens on the still: the still's run,
// played up to the still, and the aim on the still's camera. The clip is a loop that comes back to that
// frame: its last frame is the frame before its first. Gridshot's grid and flicks' centre come round
// again, so those loops are whole; precision and clusters change their layout at the seam (their
// targets never come back to the same places) but the aim carries on. Tracking's still is not a place
// its target comes back to in a clip's length, so its clip is the stretch of another run whose end
// finds the target where, and moving as, it started; it opens on the still's fov, not on the still.
// The switching drills' clips are likewise stretches of other runs, chosen so the aim ends where, and
// moving as, it began (the targets on the line are where the run has them: they jump at the seam).
//
// The player's moves are what a mouse sends: whole counts, every ms, along minimum-jerk paths
// (a main movement that lands a little off, then a correction), at Fitts-law times, scaled so the
// clip's clicks fill its length exactly. The aim on the still's camera at the seam is a point the
// player passes through between two targets (or, for precision, the end of a main movement that
// lands just short of one).

/** A mouse move (kind 0, counts dx dy) or a click (kind 1) at run time t ms. */
export type ClipEv = [t: number, kind: 0 | 1, dx: number, dy: number];

/** A clip's run, its input, and the run time of its first frame (frame k shows `fromMs` + k frames). */
export interface ClipInput {
  cfg: RunConfig;
  fromMs: number;
  evs: ClipEv[];
}

/** Frames in a drill's clip. */
export function clipFrames(drill: DrillId): number {
  return (clipMs(drill) * CLIP_FPS) / 1000;
}

/** The fov a clip is drawn with: its still's. */
export function clipFov(drill: DrillId): number {
  return stillScene(drill).fov;
}

/** Mouse reports: one every this many ms while the hand moves (a 1000 Hz mouse, so the aim is never a report behind a frame). */
const REPORT_MS = 1;
/** The still's last click is at least this long before a clip's first frame, so no hit ring is left on it. */
const AFTER_STILL_MS = 400;
/** Fastest the aim may pass the seam, degrees per (natural) ms: about a degree and a quarter a frame. */
const SEAM_SPEED_MAX = 0.075;

/** Normal-ish deviate, mean 0, sd about 1. */
function gauss(rand: () => number): number {
  return (rand() + rand() + rand() + rand() - 2) / 0.58;
}

const DEG = 180 / Math.PI;

/** A target's direction and angular radius, degrees. */
function angles(t: Target): { aim: Aim; rad: number } {
  return { aim: anglesTo(t.x, t.y, t.z), rad: Math.asin(Math.min(1, t.r / Math.hypot(t.x - EYE.x, t.y - EYE.y, t.z - EYE.z))) * DEG };
}

const apart = (a: Aim, b: Aim): number => Math.hypot(a.yaw - b.yaw, a.pitch - b.pitch);

/** The run and its input, written together: each move and click is applied to the run as it is written. */
class Mirror implements Driven {
  readonly run: Run;
  readonly evs: ClipEv[] = [];
  constructor(cfg: RunConfig) {
    this.run = new Run(cfg);
  }

  get aim(): Aim {
    return this.run.aim;
  }

  targets(): readonly Target[] {
    return this.run.targets();
  }

  move(t: number, dx: number, dy: number): void {
    this.run.move(t, dx, dy);
    this.evs.push([t, 0, dx, dy]);
  }

  down(t: number): boolean {
    this.evs.push([t, 1, 0, 0]);
    return this.run.down(t);
  }

  /** The whole counts that bring the aim nearest to `a`, at t. */
  moveTo(t: number, a: Aim): void {
    const k = this.run.cfg.degPerCount;
    const dx = Math.round((this.run.aim.yaw - a.yaw) / k);
    const dy = Math.round((this.run.aim.pitch - a.pitch) / k);
    if (dx !== 0 || dy !== 0) this.move(t, dx, dy);
  }

  click(t: number): void {
    if (!this.down(t)) throw new Error(`clip ${this.run.cfg.drill}: the click at ${t} ms missed`);
  }
}

/** Minimum-jerk progress at s in [0, 1], and its rate. */
const minJerk = (s: number): number => s * s * s * (10 - 15 * s + 6 * s * s);
const minJerkRate = (s: number): number => 30 * s * s * (1 - s) * (1 - s);

/** The s in [0, 1] where minimum-jerk progress is p. */
function minJerkAt(p: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (minJerk(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Moves from `a` to `b` over [t0, t1] on a minimum-jerk path, bowed sideways by `bow` of its length at its middle. */
function glide(m: Mirror, t0: number, t1: number, a: Aim, b: Aim, bow: number): void {
  const dy = b.yaw - a.yaw;
  const dp = b.pitch - a.pitch;
  for (let t = t0 + REPORT_MS; ; t += REPORT_MS) {
    const at = t < t1 ? t : t1;
    const p = minJerk((at - t0) / (t1 - t0));
    const side = bow * 4 * p * (1 - p);
    m.moveTo(at, { yaw: a.yaw + dy * p - dp * side, pitch: a.pitch + dp * p + dy * side });
    if (at >= t1) return;
  }
}

/**
 * Moves from `a` to `b` over [t0, t1] on a quintic with no acceleration at either end, leaving `a`
 * along tangent `ta` and reaching `b` along `tb` (degrees per whole segment: velocity times duration).
 * With both tangents zero it is the minimum-jerk path. The seam's two halves are these, so the aim
 * passes the seam point with one velocity.
 */
function curve(m: Mirror, t0: number, t1: number, a: Aim, ta: Aim, b: Aim, tb: Aim): void {
  for (let t = t0 + REPORT_MS; ; t += REPORT_MS) {
    const at = t < t1 ? t : t1;
    const s = (at - t0) / (t1 - t0);
    const s3 = s * s * s;
    const h0 = 1 - 10 * s3 + 15 * s3 * s - 6 * s3 * s * s;
    const h1 = s - 6 * s3 + 8 * s3 * s - 3 * s3 * s * s;
    const h4 = -4 * s3 + 7 * s3 * s - 3 * s3 * s * s;
    const h5 = 1 - h0;
    m.moveTo(at, { yaw: h0 * a.yaw + h1 * ta.yaw + h4 * tb.yaw + h5 * b.yaw, pitch: h0 * a.pitch + h1 * ta.pitch + h4 * tb.pitch + h5 * b.pitch });
    if (at >= t1) return;
  }
}

/** How a player moves between targets on one drill; times in ms, before the clip's scaling. */
interface Style {
  /** Rest after a click (or a target's appearing) before the hand moves. */
  react: number;
  /** Rest on the click point before the click. */
  dwell: number;
  /** Fitts: a + b log2(distance / width + 1), the movement's time. */
  a: number;
  b: number;
  /** Corrections after the main movement (it lands `over` of the distance past the point, give or take `spread`). */
  settles: number;
  over: number;
  spread: number;
}

type ClickDrill = Exclude<DrillId, 'tracking' | 'switchtrack' | 'switchflick'>;

const STYLES: Record<ClickDrill, Style> = {
  gridshot: { react: 20, dwell: 25, a: 80, b: 90, settles: 1, over: -0.03, spread: 0.05 },
  // the outer target's place is new each time: this react is the outward leg's; the way back is known (BACK_REACT)
  flicks: { react: 170, dwell: 40, a: 110, b: 115, settles: 1, over: -0.04, spread: 0.05 },
  precision: { react: 30, dwell: 60, a: 110, b: 95, settles: 2, over: -0.04, spread: 0.05 },
  clusters: { react: 0, dwell: 22, a: 50, b: 72, settles: 1, over: -0.03, spread: 0.06 },
};
const BACK_REACT = 60;

const fitts = (s: Style, d: number, rad: number): number => s.a + s.b * Math.log2(d / (2 * rad) + 1);

interface Move {
  to: Aim;
  ms: number;
  bow: number;
}

/** From one click to the next: a rest, the moves, a rest on the target; natural times. */
interface Leg {
  react: number;
  moves: Move[];
  dwell: number;
}

/** A leg from `from` to the click point `to`, on a target of angular radius `rad`. */
function legTo(from: Aim, to: Aim, rad: number, s: Style, rand: () => number, react = s.react): Leg {
  const dy = to.yaw - from.yaw;
  const dp = to.pitch - from.pitch;
  const d = Math.hypot(dy, dp);
  const mt = fitts(s, d, rad);
  const bow = gauss(rand) * 0.035;
  const vary = () => 0.85 + 0.3 * rand();
  const leg: Leg = { react: react * vary(), moves: [], dwell: s.dwell * vary() };
  if (d === 0) return leg;
  // The main movement lands off the point, along the flick (short or long) and across it.
  const along = d * (s.over + gauss(rand) * s.spread);
  const across = d * gauss(rand) * s.spread * 0.5;
  const ux = dy / d;
  const uy = dp / d;
  let land: Aim = { yaw: to.yaw + ux * along - uy * across, pitch: to.pitch + uy * along + ux * across };
  if (s.settles === 0 || apart(land, to) < 0.3 * rad) {
    leg.moves.push({ to, ms: mt, bow });
    return leg;
  }
  leg.moves.push({ to: land, ms: mt * 0.72, bow });
  for (let k = 1; k <= s.settles; k++) {
    // each correction takes most of what is left off, the last all of it
    const last = k === s.settles;
    const next: Aim = last ? to : { yaw: to.yaw + (land.yaw - to.yaw) * 0.25, pitch: to.pitch + (land.pitch - to.pitch) * 0.25 };
    leg.moves.push({ to: next, ms: (mt * 0.28) / s.settles + (last ? 0 : 10), bow: 0 });
    land = next;
  }
  return leg;
}

const legMs = (l: Leg): number => l.react + l.moves.reduce((n, m) => n + m.ms, 0) + l.dwell;

/**
 * The leg across the seam, from the last click point `y` to the first, `x`, through the still's
 * camera `p`: a rest after the last click, a movement to `p` (`endMs`) that the clip ends on, then
 * (the clip's start) a movement on to `x` (`startMs`) and a rest on it before its click. `pv` is the
 * aim's velocity at `p` (degrees per natural ms): along the way from `y` to `x` where `p` lies on it,
 * else zero, a main movement's landing just short of `x` before a correction (precision's way).
 */
interface Seam {
  y: Aim;
  p: Aim;
  x: Aim;
  pv: Aim;
  react: number;
  endMs: number;
  startMs: number;
  dwell: number;
}

/** A seam passing `p` on the way from `y` to `x`, at the speed a minimum-jerk flick has there, held under SEAM_SPEED_MAX. */
function flowSeam(y: Aim, p: Aim, x: Aim, rad: number, s: Style, rand: () => number, react: number): Seam {
  const dy = x.yaw - y.yaw;
  const dp = x.pitch - y.pitch;
  const d2 = dy * dy + dp * dp;
  const along = ((p.yaw - y.yaw) * dy + (p.pitch - y.pitch) * dp) / d2;
  const at = minJerkAt(Math.min(0.9, Math.max(0.1, along)));
  const mt = fitts(s, apart(y, p) + apart(p, x), rad);
  let speed = minJerkRate(at) / mt;
  const d = Math.sqrt(d2);
  if (speed * d > SEAM_SPEED_MAX) speed = SEAM_SPEED_MAX / d;
  const vary = () => 0.85 + 0.3 * rand();
  return { y, p, x, pv: { yaw: dy * speed, pitch: dp * speed }, react: react * vary(), endMs: mt * at, startMs: mt * (1 - at), dwell: s.dwell * vary() };
}

/** A seam with the aim at rest on `p`: the end of a main movement from `y`, then a correction onto `x`. */
function restSeam(y: Aim, p: Aim, x: Aim, rad: number, s: Style, rand: () => number): Seam {
  const vary = () => 0.85 + 0.3 * rand();
  return { y, p, x, pv: { yaw: 0, pitch: 0 }, react: s.react * vary(), endMs: fitts(s, apart(y, p), rad) * 0.85, startMs: fitts(s, apart(p, x), rad) * 0.5 + 30, dwell: s.dwell * vary() };
}

const seamMs = (z: Seam): number => z.react + z.endMs + z.startMs + z.dwell;

/** How far the legs' natural length is from filling the clip (0 is exactly), and the most it may be. */
const misfit = (seam: Seam, legs: Leg[], ms: number): number => Math.abs(Math.log(ms / (seamMs(seam) + legs.reduce((n, l) => n + legMs(l), 0))));
const MISFIT_MAX = Math.log(1.2);
/** A hit's ring lasts 120 ms (POP_MS): the last click is at least this long before the clip's last frame. */
const LAST_RING_MS = 140;

/**
 * Writes a click drill's clip from the still: the still's clicks, then (`fromMs`, the first frame)
 * the aim on the seam point, the seam's second half onto the first click point and its click, the
 * legs, each ending in a click, and the seam's first half back to the seam point at the clip's end.
 * Natural times are scaled to fill the clip exactly.
 */
function writeLoop(drill: ClickDrill, still: number, given: Seam, legs: Leg[]): ClipInput {
  const ms = clipMs(drill);
  const legsMs = legs.reduce((n, l) => n + legMs(l), 0);
  let seam = given;
  let scale = ms / (seamMs(seam) + legsMs);
  // the last click's ring is over by the last frame, as there is none on the first: a longer rest after it if need be
  for (let i = 0; i < 4; i++) {
    const need = LAST_RING_MS / scale - seam.endMs;
    if (seam.react < need) seam = { ...seam, react: need };
    scale = ms / (seamMs(seam) + legsMs);
  }
  const m = new Mirror(stillRun(drill).cfg);
  stillPlay(m, still);
  const from = m.evs.length > 0 ? m.evs[m.evs.length - 1][0] + AFTER_STILL_MS : AFTER_STILL_MS;
  m.moveTo(from, seam.p);
  let t = from + seam.startMs * scale;
  curve(m, from, t, seam.p, scaled(seam.pv, seam.startMs), seam.x, { yaw: 0, pitch: 0 });
  t += seam.dwell * scale;
  m.click(t);
  let at = seam.x;
  for (const l of legs) {
    t += l.react * scale;
    for (const mv of l.moves) {
      const t1 = t + mv.ms * scale;
      glide(m, t, t1, at, mv.to, mv.bow);
      at = mv.to;
      t = t1;
    }
    t += l.dwell * scale;
    m.click(t);
  }
  curve(m, t + seam.react * scale, from + ms, at, { yaw: 0, pitch: 0 }, seam.p, scaled(seam.pv, seam.endMs));
  return { cfg: m.run.cfg, fromMs: from, evs: m.evs };
}

const scaled = (v: Aim, k: number): Aim => ({ yaw: v.yaw * k, pitch: v.pitch * k });

/** A click point on a target: near its centre, a little low and left as most players' are, within `share` of its radius. */
function clickPoint(centre: Aim, rad: number, rand: () => number, share = 0.45): Aim {
  let ox = gauss(rand) * 0.2 + 0.05;
  let oy = gauss(rand) * 0.18 - 0.06;
  const m = Math.hypot(ox, oy);
  if (m > share) {
    ox *= share / m;
    oy *= share / m;
  }
  return { yaw: centre.yaw + ox * rad, pitch: centre.pitch + oy * rad };
}

/** Natural legs through click points, from the first to the last (the seam joins the last to the first). */
function legsThrough(points: { aim: Aim; rad: number }[], s: Style, rand: () => number, reactOf?: (i: number) => number): Leg[] {
  return points.slice(1).map((to, i) => legTo(points[i].aim, to.aim, to.rad, s, rand, reactOf?.(i)));
}

const sameSet = (a: readonly Target[], b: readonly Target[]): boolean => {
  const key = (l: readonly Target[]) => l.map((t) => `${t.x},${t.y},${t.z},${t.r}`).sort().join(';');
  return key(a) === key(b);
};

const snapshot = (l: readonly Target[]): Target[] => l.map((t) => ({ ...t }));

/** The targets by distance from `aim`, nearest first. */
function byDistance(list: readonly Target[], aim: Aim): Target[] {
  return [...list].sort((p, q) => apart(angles(p).aim, aim) - apart(angles(q).aim, aim));
}

/** Clicks the target dead centre (search only: the drills' respawns depend on the order of hits, not on where or when). */
function hitCentre(run: Run, t: number, tg: Target): void {
  const a = angles(tg).aim;
  const k = run.cfg.degPerCount;
  run.move(t, Math.round((run.aim.yaw - a.yaw) / k), Math.round((run.aim.pitch - a.pitch) / k));
  if (!run.down(t)) throw new Error('clip search: a centre click missed');
}

/** When the searches' clicks are: after any still, inside the still run's length. */
const SEARCH_MS = 25_000;

/** The drill's run played up to its still (search only). */
function atStill(drill: ClickDrill, hits: number): Run {
  const run = stillRun(drill);
  stillPlay(run, hits);
  return run;
}

/** How far `p` is off the straight way from `y` to `x`, and how far along it (0 at y, 1 at x). */
function offWay(y: Aim, p: Aim, x: Aim): { off: number; along: number } {
  const dy = x.yaw - y.yaw;
  const dp = x.pitch - y.pitch;
  const d = Math.hypot(dy, dp);
  return { off: Math.abs((p.yaw - y.yaw) * dp - (p.pitch - y.pitch) * dy) / d, along: ((p.yaw - y.yaw) * dy + (p.pitch - y.pitch) * dp) / (d * d) };
}

/**
 * Gridshot: snaps between the three live targets, mostly to the nearest. The hits are chosen so the
 * grid comes back to the still's layout, the last from a cell whose way to the first target passes
 * the still's camera.
 */
function gridshotClip(): ClipInput {
  const s = STYLES.gridshot;
  const ms = clipMs('gridshot');
  const { aim: p } = stillScene('gridshot');
  const opening = snapshot(atStill('gridshot', STILL_HITS.gridshot).targets());
  const pick = mulberry32(0x6721);
  for (let attempt = 0; attempt < 4000; attempt++) {
    const run = atStill('gridshot', STILL_HITS.gridshot);
    const first = opening[attempt % opening.length];
    const hits: Target[] = [];
    let tg = run.targets().find((t) => t.id === first.id)!;
    for (let k = 0; k < 20; k++) {
      hits.push({ ...tg });
      hitCentre(run, SEARCH_MS + k, tg);
      if (hits.length >= 12 && sameSet(run.targets(), opening)) {
        const y = angles(hits[hits.length - 1]).aim;
        const x = angles(hits[0]);
        const way = offWay(y, p, x.aim);
        if (way.off <= 1 && way.along >= 0.15 && way.along <= 0.85) {
          const rand = mulberry32(attempt);
          const points = hits.map((h) => {
            const { aim, rad } = angles(h);
            return { aim: clickPoint(aim, rad, rand), rad };
          });
          const last = points[points.length - 1];
          const seam = flowSeam(last.aim, p, points[0].aim, x.rad, s, rand, s.react);
          const legs = legsThrough(points, s, rand);
          if (misfit(seam, legs, ms) <= MISFIT_MAX) return writeLoop('gridshot', STILL_HITS.gridshot, seam, legs);
        }
      }
      // from where the aim is: the hit target itself has already moved to its new cell
      const next = byDistance(run.targets(), angles(hits[hits.length - 1]).aim);
      const u = pick();
      tg = next[u < 0.6 ? 0 : u < 0.88 ? 1 : 2];
    }
  }
  throw new Error('clip gridshot: no loop found');
}

/**
 * Flicks: from the still's camera on to the centre target (its click brings the still's outer
 * target), then out to each outer target and back; the last outer's way back passes the camera, and
 * the centre is up again at the seam as it was at the start.
 */
function flicksClip(): ClipInput {
  const s = STYLES.flicks;
  const ms = clipMs('flicks');
  const { aim: p } = stillScene('flicks');
  // one hit short of the still: the centre is up, and its click brings the still's outer target
  const still = STILL_HITS.flicks - 1;
  const run = atStill('flicks', still);
  const centre = angles(run.targets()[0]);
  const outers: Target[] = [];
  for (let k = 0; k < 6; k++) {
    hitCentre(run, SEARCH_MS + 2 * k, run.targets()[0]);
    outers.push({ ...run.targets()[0] });
    hitCentre(run, SEARCH_MS + 2 * k + 1, run.targets()[0]);
  }
  let best: { seam: Seam; legs: Leg[]; score: number } | null = null;
  for (let trips = 2; trips <= outers.length; trips++) {
    const rand = mulberry32(0xf11c + trips);
    const start = clickPoint(centre.aim, centre.rad, rand);
    const points = [{ aim: start, rad: centre.rad }];
    for (let k = 0; k < trips; k++) {
      const o = angles(outers[k]);
      points.push({ aim: clickPoint(o.aim, o.rad, rand), rad: o.rad });
      if (k < trips - 1) points.push({ aim: clickPoint(centre.aim, centre.rad, rand), rad: centre.rad });
    }
    const legs = legsThrough(points, s, rand, (i) => (i % 2 === 0 ? s.react : BACK_REACT));
    const seam = flowSeam(points[points.length - 1].aim, p, start, centre.rad, s, rand, BACK_REACT);
    // fill the clip, and come back past the camera as straight as the outers allow
    const way = offWay(seam.y, p, start);
    const score = misfit(seam, legs, ms) + way.off / 20 + (way.along < 0 || way.along > 1 ? 1 : 0);
    if (!best || score < best.score) best = { seam, legs, score };
  }
  return writeLoop('flicks', still, best!.seam, best!.legs);
}

/**
 * Precision: from the still's camera, a correction onto the small target beside it, then on from each
 * target to a near one, settling onto each. The precision targets never come back to their places, so
 * the clip ends on a main movement towards a target near the camera that lands just short of it, on
 * the camera: the hits are chosen so such a target is up at the end, on the way from the last one.
 */
function precisionClip(): ClipInput {
  const s = STYLES.precision;
  const ms = clipMs('precision');
  const { aim: p } = stillScene('precision');
  const opening = atStill('precision', STILL_HITS.precision);
  const first = byDistance(opening.targets(), p)[0];
  const x = angles(first);
  const pick = mulberry32(0x9e1c);
  for (let attempt = 0; attempt < 4000; attempt++) {
    const run = atStill('precision', STILL_HITS.precision);
    const hits: Target[] = [];
    let tg = run.targets().find((t) => t.id === first.id)!;
    for (let k = 0; k < 12; k++) {
      hits.push({ ...tg });
      hitCentre(run, SEARCH_MS + k, tg);
      const y = angles(hits[hits.length - 1]).aim;
      const towards = (t: Target) => {
        const z = angles(t).aim;
        const way = offWay(y, p, z);
        return apart(p, z) <= 2.5 && way.off <= 1 && way.along >= 0.6 && way.along <= 1;
      };
      if (hits.length >= 5 && run.targets().some(towards)) {
        const rand = mulberry32(attempt);
        const points = hits.map((h) => {
          const { aim, rad } = angles(h);
          return { aim: clickPoint(aim, rad, rand, 0.35), rad };
        });
        const seam = restSeam(points[points.length - 1].aim, p, points[0].aim, x.rad, s, rand);
        const legs = legsThrough(points, s, rand);
        if (misfit(seam, legs, ms) <= MISFIT_MAX) return writeLoop('precision', STILL_HITS.precision, seam, legs);
      }
      // from where the aim is: the hit target itself has already moved to its new place
      const next = byDistance(run.targets(), y);
      tg = next[pick() < 0.75 ? 0 : 1];
    }
  }
  throw new Error('clip precision: no run found');
}

/**
 * Clusters: quick taps through the first wave around the still's camera, each to a near target, on a
 * short round from the camera through the nearest targets and back past it.
 */
function clustersClip(): ClipInput {
  const s = STYLES.clusters;
  const ms = clipMs('clusters');
  const { aim: p } = stillScene('clusters');
  const wave = snapshot(atStill('clusters', STILL_HITS.clusters).targets());
  let best: { seam: Seam; legs: Leg[]; fit: number } | null = null;
  for (let n = 18; n <= 36; n++) {
    const round = shortRound(byDistance(wave, p).slice(0, n), p);
    const rand = mulberry32(0xc1 + n);
    const points = round.map((tg) => {
      const { aim, rad } = angles(tg);
      return { aim: clickPoint(aim, rad, rand), rad };
    });
    const legs = legsThrough(points, s, rand);
    const seam = flowSeam(points[points.length - 1].aim, p, points[0].aim, points[0].rad, s, rand, s.react);
    const fit = misfit(seam, legs, ms);
    if (!best || fit < best.fit) best = { seam, legs, fit };
  }
  return writeLoop('clusters', STILL_HITS.clusters, best!.seam, best!.legs);
}

/** A short round from `p` through `set` and back to `p` (the targets in order): nearest neighbour, then 2-opt. */
function shortRound(set: readonly Target[], p: Aim): Target[] {
  const at = new Map(set.map((t) => [t, angles(t).aim]));
  const pos = (t: Target | null) => (t ? at.get(t)! : p);
  const d = (a: Target | null, b: Target | null) => apart(pos(a), pos(b));
  const rest = [...set];
  const path: (Target | null)[] = [null];
  while (rest.length > 0) {
    const cur = path[path.length - 1];
    let k = 0;
    for (let i = 1; i < rest.length; i++) if (d(cur, rest[i]) < d(cur, rest[k])) k = i;
    path.push(rest.splice(k, 1)[0]);
  }
  path.push(null);
  for (let improved = true; improved; ) {
    improved = false;
    for (let i = 1; i < path.length - 2; i++) {
      for (let j = i + 1; j < path.length - 1; j++) {
        const gain = d(path[i - 1], path[i]) + d(path[j], path[j + 1]) - d(path[i - 1], path[j]) - d(path[i], path[j + 1]);
        if (gain > 1e-9) {
          path.splice(i, j - i + 1, ...path.slice(i, j + 1).reverse());
          improved = true;
        }
      }
    }
  }
  return path.slice(1, -1) as Target[];
}

/**
 * Tracking's run and window: seed TRACKING_SEED from TRACKING_FROM_MS, where 5 s on the target is
 * back within 0.1 degree of where it was, moving the same way (to within 0.1 degree over the 6 frames
 * either side). Found by searching the first 60 s of 200 seeds from 0xc11b for the closest such pair
 * of moments (`trackingSeamError` measures one); the still's own run has none near its still.
 */
const TRACKING_SEED = 0xc17b;
const TRACKING_FROM_MS = 28734;
/** Tracking: the aim a little behind the target (an average of where it was these many ms ago), with a slow sway. */
const TRACK_LAG_MS = [10, 22, 34, 46, 58, 70];
/** Frames either side of the seam that must match. */
const SEAM_FRAMES = 6;

/** The most the tracking target's place differs a clip's length apart, over the frames either side of `fromMs`. */
export function trackingSeamError(seed: number, fromMs: number): number {
  const frameMs = 1000 / CLIP_FPS;
  const ms = clipMs('tracking');
  const run = new Run(trackingConfig(seed));
  const at = (t: number): Aim => {
    run.advance(t);
    const tg = run.targets()[0];
    return anglesTo(tg.x, tg.y, tg.z);
  };
  const before: Aim[] = [];
  for (let j = -SEAM_FRAMES; j <= SEAM_FRAMES; j++) before.push(at(fromMs + j * frameMs));
  let err = 0;
  for (let j = -SEAM_FRAMES; j <= SEAM_FRAMES; j++) err = Math.max(err, apart(before[j + SEAM_FRAMES], at(fromMs + ms + j * frameMs)));
  return err;
}

function trackingConfig(seed: number): RunConfig {
  return { ...stillRun('tracking').cfg, seed, durationMs: 120_000 };
}

function trackingClip(): ClipInput {
  const ms = clipMs('tracking');
  const from = TRACKING_FROM_MS;
  const cfg = trackingConfig(TRACKING_SEED);
  // the target's angles each tick, from before the clip (for the lag) to its end
  const probe = new Run(cfg);
  const tick = 2;
  const first = Math.floor((from - 100) / tick);
  const path: Aim[] = [];
  for (let k = first; k * tick <= from + ms; k++) {
    probe.advance(k * tick);
    const t = probe.targets()[0];
    path.push(anglesTo(t.x, t.y, t.z));
  }
  const targetAt = (t: number): Aim => path[Math.floor(t / tick) - first];
  const tau = 2 * Math.PI;
  const aimAt = (t: number): Aim => {
    let yaw = 0;
    let pitch = 0;
    for (const lag of TRACK_LAG_MS) {
      const a = targetAt(t - lag);
      yaw += a.yaw;
      pitch += a.pitch;
    }
    // a sway that repeats every clip, so it too meets itself at the seam
    const u = (t - from) / ms;
    yaw = yaw / TRACK_LAG_MS.length + 0.32 * Math.sin(tau * 2 * u + 0.7) + 0.2 * Math.sin(tau * 5 * u + 2.1) + 0.08 * Math.sin(tau * 13 * u);
    pitch = pitch / TRACK_LAG_MS.length + 0.18 * Math.sin(tau * 3 * u + 1.3) + 0.08 * Math.sin(tau * 7 * u + 0.4);
    return { yaw, pitch };
  };
  const m = new Mirror(cfg);
  for (let t = from; t <= from + ms; t += REPORT_MS) m.moveTo(t, aimAt(t));
  return { cfg, fromMs: from, evs: m.evs };
}

/**
 * How a player plays the line, ms: a rest after a kill (the aim coasting to a stop), a flick to the
 * nearest target at a Fitts time that ends on it and moving with it, then on it (switchflick: a short
 * rest before the click; switchtrack: held on it until it dies). On a target the aim sways a little
 * about a point near its centre, within SWAY_SHARE of its radius.
 */
const STRAFE_STYLE = { react: 150, dwell: 45, a: 70, b: 85 };
const SWAY_SHARE = 0.35;
/** A target's direction and angular radius, by id; null once it has gone (killed and replaced). */
function strafeTarget(run: Run, id: number): { aim: Aim; rad: number } | null {
  const t = run.targets().find((x) => x.id === id);
  return t ? angles(t) : null;
}

/** The target nearest `aim` in yaw, other than `not`. */
function nearestOnLine(run: Run, aim: Aim, not: number): Target {
  let best: Target | null = null;
  let d = Infinity;
  for (const t of run.targets()) {
    if (t.id === not) continue;
    const e = Math.abs(angles(t).aim.yaw - aim.yaw);
    if (e < d) {
      d = e;
      best = t;
    }
  }
  return best!;
}

/**
 * A switching drill's clip from `fromMs` of the run seeded `seed`: the aim opens on the target nearest
 * the line's middle (switchtrack: the button pressed there and held to the end), then plays as
 * STRAFE_STYLE. `seamErr` is how far the aim ends from where it began (degrees) plus how far its last
 * frame's step is from its first one's; `lastPopMs` is the run time of the clip's last kill (or hit).
 */
export function strafeClip(drill: 'switchtrack' | 'switchflick', seed: number, fromMs: number): { input: ClipInput; seamErr: number; lastPopMs: number } {
  const s = STRAFE_STYLE;
  // Switch tracking in one lane: the clip is pinned to the single eye-level line (its default is now three lanes).
  const cfg: RunConfig = { ...(drill === 'switchtrack' ? stillRun('switchtrack', { lanes: 1 }) : stillRun('switchflick')).cfg, seed, durationMs: 120_000 };
  const m = new Mirror(cfg);
  const run = m.run;
  const end = fromMs + clipMs(drill);
  const rand = mulberry32(seed ^ fromMs);
  const tau = 2 * Math.PI;
  run.advance(fromMs);
  let id = nearestOnLine(run, { yaw: 0, pitch: 0 }, -1).id;
  // The sway's phases, new on each target.
  let ph = [rand() * tau, rand() * tau, rand() * tau];
  const sway = (t: number, rad: number): Aim => {
    const k = SWAY_SHARE * rad;
    return {
      yaw: k * (0.6 * Math.sin(tau * 1.3 * (t / 1000) + ph[0]) + 0.4 * Math.sin(tau * 3.1 * (t / 1000) + ph[1])),
      pitch: k * 0.7 * Math.sin(tau * 2.2 * (t / 1000) + ph[2]),
    };
  };
  const on = (t: number, g: { aim: Aim; rad: number }): Aim => {
    const o = sway(t, g.rad);
    return { yaw: g.aim.yaw + o.yaw, pitch: g.aim.pitch + o.pitch };
  };
  const first = strafeTarget(run, id)!;
  const start = on(fromMs, first);
  m.moveTo(fromMs, start);
  if (drill === 'switchtrack') m.down(fromMs);
  let phase: 'on' | 'react' | 'flick' = 'on';
  let phaseAt = fromMs;
  let flickMs = 0;
  let a0: Aim = start;
  let v: Aim = { yaw: 0, pitch: 0 };
  let prev: Aim = start;
  let kills = run.liveHits();
  let lastPopMs = -Infinity;
  let gone = -1;
  for (let t = fromMs + REPORT_MS; t <= end; t += REPORT_MS) {
    run.advance(t);
    let aim: Aim;
    if (phase === 'on') {
      const g = strafeTarget(run, id);
      if (g === null) {
        // switchtrack: it died on a tick since the last report
        phase = 'react';
        phaseAt = t;
        gone = id;
        aim = { yaw: prev.yaw + v.yaw * REPORT_MS, pitch: prev.pitch + v.pitch * REPORT_MS };
      } else {
        aim = on(t, g);
        // switchflick: the click after a short rest on it, none in the ring's life before the seam
        if (drill === 'switchflick' && t - phaseAt >= s.dwell && t <= end - LAST_RING_MS) {
          m.moveTo(t, aim);
          m.click(t);
          lastPopMs = t;
          phase = 'react';
          phaseAt = t;
          gone = id;
          prev = { ...run.aim };
          continue;
        }
      }
    } else if (phase === 'react') {
      // coasting to a stop
      const k = Math.exp(-REPORT_MS / 40);
      v = { yaw: v.yaw * k, pitch: v.pitch * k };
      aim = { yaw: prev.yaw + v.yaw * REPORT_MS, pitch: prev.pitch + v.pitch * REPORT_MS };
      if (t - phaseAt >= s.react * (0.85 + 0.3 * rand())) {
        id = nearestOnLine(run, aim, gone).id;
        const g = strafeTarget(run, id)!;
        a0 = aim;
        flickMs = s.a + s.b * Math.log2(apart(a0, g.aim) / (2 * g.rad) + 1);
        ph = [rand() * tau, rand() * tau, rand() * tau];
        phase = 'flick';
        phaseAt = t;
      }
    } else {
      // a minimum-jerk flick onto a moving point: it ends on the target, moving with it
      const g = strafeTarget(run, id)!;
      const u = Math.min(1, (t - phaseAt) / flickMs);
      const p = minJerk(u);
      const goal = on(t, g);
      aim = { yaw: a0.yaw + (goal.yaw - a0.yaw) * p, pitch: a0.pitch + (goal.pitch - a0.pitch) * p };
      if (u >= 1) {
        phase = 'on';
        phaseAt = t;
      }
    }
    m.moveTo(t, aim);
    const now = run.aim;
    v = { yaw: (now.yaw - prev.yaw) / REPORT_MS, pitch: (now.pitch - prev.pitch) / REPORT_MS };
    prev = { ...now };
    if (run.liveHits() !== kills) {
      kills = run.liveHits();
      lastPopMs = t;
    }
  }
  const input: ClipInput = { cfg, fromMs, evs: m.evs };
  const { start: s0, end: s1 } = aimEndsOf(input);
  return { input, seamErr: apart(s0.aim, s1.aim) + apart(s0.step, s1.step), lastPopMs };
}

/** The aim on a clip's first and last frames, each with its step to the next frame (the last's: from the frame before). */
function aimEndsOf(input: ClipInput): { start: { aim: Aim; step: Aim }; end: { aim: Aim; step: Aim } } {
  const player = clipPlayer(input);
  const aims: Aim[] = [];
  for (let k = 0; k < player.frames; k++) aims.push(player.step().aim);
  const step = (a: Aim, b: Aim): Aim => ({ yaw: b.yaw - a.yaw, pitch: b.pitch - a.pitch });
  const n = aims.length;
  return { start: { aim: aims[0], step: step(aims[0], aims[1]) }, end: { aim: aims[n - 1], step: step(aims[n - 2], aims[n - 1]) } };
}

/**
 * The switching clips' runs and windows: found by searching seeds 0x5a17 to 0x5a19 from 3 s to 60 s in
 * steps of 50 ms for the least seamErr with no kill (or hit) in a ring's life before the seam.
 */
export const STRAFE_CLIPS = { switchtrack: { seed: 0x5a19, fromMs: 50500 }, switchflick: { seed: 0x5a19, fromMs: 4900 } } as const;

/** The clip's seeded run and the input that plays it. */
export function clipInput(drill: DrillId): ClipInput {
  switch (drill) {
    case 'gridshot':
      return gridshotClip();
    case 'flicks':
      return flicksClip();
    case 'precision':
      return precisionClip();
    case 'tracking':
      return trackingClip();
    case 'clusters':
      return clustersClip();
    case 'switchtrack':
    case 'switchflick':
      return strafeClip(drill, STRAFE_CLIPS[drill].seed, STRAFE_CLIPS[drill].fromMs).input;
  }
}

/** A hit's pop: where and when (run time) it starts. */
export interface ClipPop {
  t: number;
  x: number;
  y: number;
  z: number;
  r: number;
}

/**
 * One frame: its run time, the aim, the live targets (the run's own list: copy to keep), the hits since
 * the last frame (switchtrack: its kills), and switchtrack's targets' health in list order (else null).
 */
export interface ClipFrame {
  t: number;
  aim: Aim;
  targets: readonly Target[];
  pops: ClipPop[];
  health: number[] | null;
}

export interface ClipPlayer {
  frames: number;
  /** The next frame (the first is at `fromMs`): the input due by its time applied to the run. */
  step(): ClipFrame;
}

/**
 * Plays a clip's input into its Run frame by frame, as the play page does: each click's target is
 * the first the aim ray hits (in list order), noted before the click, and a hit pops it. Switchtrack
 * kills on its hold, not on clicks: as the play page does, a target gone since the last frame pops
 * where that frame drew it.
 */
export function clipPlayer(input: ClipInput): ClipPlayer {
  const run = new Run(input.cfg);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const hold = input.cfg.drill === 'switchtrack';
  let drawn: Target[] = [];
  let next = 0;
  let k = 0;
  const play = (until: number): ClipPop[] => {
    const pops: ClipPop[] = [];
    const { evs } = input;
    while (next < evs.length && evs[next][0] <= until) {
      const [t, kind, dx, dy] = evs[next++];
      if (kind === 0) {
        run.move(t, dx, dy);
        continue;
      }
      run.advance(t);
      if (run.finished) continue;
      aimDir(run.aim, dir);
      const aimed = run.targets().find((tg) => rayHitsSphere(dir, tg));
      const pop = aimed && { t, x: aimed.x, y: aimed.y, z: aimed.z, r: aimed.r };
      // a ring already over by `until` (the still's clicks, before the first frame) is not drawn
      if (run.down(t) && pop && t + POP_MS > until) pops.push(pop);
    }
    run.advance(until);
    return pops;
  };
  return {
    frames: clipFrames(input.cfg.drill),
    step() {
      const t = input.fromMs + (k * 1000) / CLIP_FPS;
      k++;
      const pops = play(t);
      if (!hold) return { t, aim: { ...run.aim }, targets: run.targets(), pops, health: null };
      const list = run.targets();
      // the first frame has no frame before it, so nothing to pop
      for (let i = 0; i < drawn.length; i++) if (list[i].id !== drawn[i].id) pops.push({ t, x: drawn[i].x, y: drawn[i].y, z: drawn[i].z, r: drawn[i].r });
      drawn = list.map((tg) => ({ ...tg }));
      return { t, aim: { ...run.aim }, targets: list, pops, health: list.map((_, i) => run.liveHealth(i)) };
    },
  };
}

/** The aim on the clip's first frame and on its last. */
export function clipAimEnds(drill: DrillId): { start: Aim; end: Aim } {
  const player = clipPlayer(clipInput(drill));
  const start = player.step().aim;
  let end = start;
  for (let k = 1; k < player.frames; k++) end = player.step().aim;
  return { start, end };
}
