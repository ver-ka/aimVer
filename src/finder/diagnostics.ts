import { turnAim } from '../sim/math';
import type { Aim } from '../sim/types';
import type { ExtractedBlock, BlockLog } from './trials';

/**
 * Diagnostics from the raw move stream. They never enter the score.
 *
 * The rule, per flick (from the target's appearance to the click):
 * 1. Speed profile. Each move event's displacement is spread evenly over the time since the previous
 *    event (at most SPREAD_MAX_MS: the poll or frame it arrived in, so one move per frame at 60 Hz
 *    still reads as smooth), binned into BIN_MS bins, and the 2D aim
 *    speed per bin (deg/s) smoothed by two passes of a centred SMOOTH_BINS-bin moving average.
 * 2. Submovements. Speed peaks and the minima between them, found with a hysteresis of `delta`:
 *    a peak counts once the speed has fallen `delta` below it, a minimum once it has risen `delta`
 *    above it. delta = max(DELTA_MIN, DELTA_FRAC x peak speed, DELTA_PER_COUNT x degPerCount), the
 *    last term keeping single coarse counts at a high sens from making peaks. A rise of `delta` from
 *    the last minimum that the click cuts off still counts as a peak.
 * 3. The primary movement is the fastest peak from PRIMARY_FROM_MS on (the whole flick if it is
 *    shorter); corrective submovements are the peaks after it (one per minimum after the primary
 *    that is followed by a rise).
 * 4. The primary ends at the first minimum after its peak, or where the speed first falls to
 *    END_FRAC of its peak, whichever is earlier; with neither, at the click.
 * 5. Overshoot: the aim where the primary ended, projected on the line from the start aim to the
 *    target centre, lies past the centre.
 * 6. Settle time: from the primary's end to the click. Click speed: the aim's path over the last
 *    CLICK_WINDOW_MS before the click (or the whole flick if shorter), deg/s, divided by the time
 *    those bins actually cover (the last bin ends at the click).
 * A flick whose peak speed stays under MOVE_MIN (deg/s) did not move: no corrections, no overshoot.
 */
export const BIN_MS = 4;
export const SMOOTH_BINS = 5;
export const SPREAD_MAX_MS = 20;
/** The primary is the fastest peak from this long after the target appeared: earlier motion is the return settling. */
export const PRIMARY_FROM_MS = 100;
export const DELTA_MIN = 4;
export const DELTA_FRAC = 0.02;
export const DELTA_PER_COUNT = 100;
export const END_FRAC = 0.1;
export const CLICK_WINDOW_MS = 20;
export const MOVE_MIN = 10;

/** Aim samples from the target's appearance: sample 0 is (spawn time, start aim); then one per move event. */
export interface Movement {
  n: number;
  t: ArrayLike<number>;
  yaw: ArrayLike<number>;
  pitch: ArrayLike<number>;
}

export interface FlickDiagnostics {
  /** False when the aim never reached MOVE_MIN deg/s. */
  moved: boolean;
  corrections: number;
  overshoot: boolean;
  /** Since the target appeared, ms. */
  primaryEndMs: number;
  settleMs: number;
  /** deg/s. */
  clickSpeed: number;
  peakSpeed: number;
}

export interface BlockDiagnostics {
  /** Scored flicks read. */
  flicks: number;
  /** Mean corrective submovements per flick. */
  corrections: number;
  /** Share (0..1) of the flicks that moved whose primary movement overshot (past the centre, so 0.5 is neutral). */
  overshootShare: number;
  /** Median aim speed at the click, deg/s. */
  clickSpeed: number;
  /** Median settle time of the flicks that moved, ms. */
  settleMs: number;
  perFlick: FlickDiagnostics[];
}

function smooth(src: Float64Array, w: number): Float64Array {
  const out = new Float64Array(src.length);
  const h = (w - 1) >> 1;
  for (let i = 0; i < src.length; i++) {
    let s = 0;
    let c = 0;
    for (let j = i - h; j <= i + h; j++) {
      if (j < 0 || j >= src.length) continue;
      s += src[j];
      c++;
    }
    out[i] = s / c;
  }
  return out;
}

/**
 * The diagnostics of one flick: `m` from the target's appearance (m.t[0], at the start aim) to the
 * click at `clickT`; `target` is the target centre; `degPerCount` the block's.
 */
export function analyzeFlick(
  m: Movement, fromYaw: number, fromPitch: number, targetYaw: number, targetPitch: number, clickT: number, degPerCount: number,
): FlickDiagnostics {
  const t0 = m.t[0];
  const span = Math.max(clickT - t0, BIN_MS);
  const nb = Math.ceil(span / BIN_MS);
  const bx = new Float64Array(nb);
  const by = new Float64Array(nb);
  // Spread each event's displacement over (t - gap, t], gap capped at one poll.
  for (let j = 1; j < m.n; j++) {
    const dx = m.yaw[j] - m.yaw[j - 1];
    const dy = m.pitch[j] - m.pitch[j - 1];
    if (dx === 0 && dy === 0) continue;
    const b = Math.min(m.t[j], clickT) - t0;
    const gap = Math.min(Math.max(m.t[j] - m.t[j - 1], 0), SPREAD_MAX_MS);
    const a = Math.max(b - gap, 0);
    if (b - a <= 0) {
      const i = Math.min(Math.max(Math.ceil(b / BIN_MS) - 1, 0), nb - 1);
      bx[i] += dx;
      by[i] += dy;
      continue;
    }
    const first = Math.min(Math.floor(a / BIN_MS), nb - 1);
    const last = Math.min(Math.max(Math.ceil(b / BIN_MS) - 1, first), nb - 1);
    for (let i = first; i <= last; i++) {
      const lo = Math.max(a, i * BIN_MS);
      const hi = i === last ? b : Math.min(b, (i + 1) * BIN_MS);
      const f = (hi - lo) / (b - a);
      if (f <= 0) continue;
      bx[i] += dx * f;
      by[i] += dy * f;
    }
  }
  const raw = new Float64Array(nb);
  for (let i = 0; i < nb; i++) raw[i] = (Math.hypot(bx[i], by[i]) * 1000) / BIN_MS;
  const s = smooth(smooth(raw, SMOOTH_BINS), SMOOTH_BINS);

  // Click speed from the unsmoothed path over the last window; the last bin ends at the click.
  const mt = clickT - t0;
  const wBins = Math.min(nb, Math.max(1, Math.round(CLICK_WINDOW_MS / BIN_MS)));
  let path = 0;
  for (let i = nb - wBins; i < nb; i++) path += Math.hypot(bx[i], by[i]);
  const covered = Math.max(Math.min(mt, nb * BIN_MS) - (nb - wBins) * BIN_MS, 1e-9);
  const clickSpeed = (path * 1000) / covered;

  const from = mt > PRIMARY_FROM_MS ? Math.min(Math.floor(PRIMARY_FROM_MS / BIN_MS), nb - 1) : 0;
  let p = from;
  for (let i = from + 1; i < nb; i++) if (s[i] > s[p]) p = i;
  const peakSpeed = s[p];
  if (!(peakSpeed >= MOVE_MIN)) {
    return { moved: false, corrections: 0, overshoot: false, primaryEndMs: mt, settleMs: 0, clickSpeed, peakSpeed };
  }

  const delta = Math.max(DELTA_MIN, DELTA_FRAC * peakSpeed, DELTA_PER_COUNT * degPerCount);
  // Hysteresis sweep from the primary peak on: alternately look for a minimum, then a peak.
  let corrections = 0;
  let firstMin = -1;
  let lookingForMin = true;
  // The running extreme: the lowest speed while looking for a minimum, the highest while looking for a peak.
  let ext = p;
  let extV = peakSpeed;
  for (let i = p + 1; i < nb; i++) {
    const v = s[i];
    if (lookingForMin) {
      if (v < extV) {
        extV = v;
        ext = i;
      } else if (v >= extV + delta) {
        // `ext` was a minimum; a new submovement has started.
        if (firstMin < 0) firstMin = ext;
        corrections++;
        lookingForMin = false;
        extV = v;
        ext = i;
      }
    } else if (v > extV) {
      extV = v;
      ext = i;
    } else if (v <= extV - delta) {
      lookingForMin = true;
      extV = v;
      ext = i;
    }
  }
  // A correction counts once it has risen `delta` above its minimum, whether or not the click cut it off.

  let endBin = -1;
  for (let i = p + 1; i < nb; i++) {
    if (s[i] <= END_FRAC * peakSpeed) {
      endBin = i;
      break;
    }
  }
  if (firstMin >= 0 && (endBin < 0 || firstMin < endBin)) endBin = firstMin;
  const primaryEndMs = endBin < 0 ? mt : Math.min((endBin + 1) * BIN_MS, mt);

  // Aim at the primary's end: start aim plus the binned displacement up to it.
  let ex = 0;
  let ey = 0;
  const upTo = endBin < 0 ? nb - 1 : endBin;
  for (let i = 0; i <= upTo; i++) {
    ex += bx[i];
    ey += by[i];
  }
  const ay = targetYaw - fromYaw;
  const ap = targetPitch - fromPitch;
  const d = Math.hypot(ay, ap);
  const proj = d === 0 ? 0 : (ex * ay + ey * ap) / d;
  return { moved: true, corrections, overshoot: d > 0 && proj > d, primaryEndMs, settleMs: mt - primaryEndMs, clickSpeed, peakSpeed };
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const a = [...xs].sort((x, y) => x - y);
  const h = a.length >> 1;
  return a.length % 2 === 1 ? a[h] : (a[h - 1] + a[h]) / 2;
}

/** The aim samples of trial `i` of an extracted block, from its log. */
export function trialMovement(log: BlockLog, ex: ExtractedBlock, i: number): Movement {
  const tr = ex.trials;
  const aim: Aim = { yaw: tr.fromYaw[i], pitch: tr.fromPitch[i] };
  const t = [tr.spawnT[i]];
  const yaw = [aim.yaw];
  const pitch = [aim.pitch];
  for (let j = ex.startIdx[i] + 1; j < ex.endIdx[i]; j++) {
    if (log.kind[j] !== 0) continue;
    turnAim(aim, log.dx[j], log.dy[j], log.cfg.degPerCount);
    t.push(log.t[j]);
    yaw.push(aim.yaw);
    pitch.push(aim.pitch);
  }
  return { n: t.length, t, yaw, pitch };
}

/** Per-flick diagnostics of a block's scored flicks (after the first `unscored`), and their summary. */
export function blockDiagnostics(log: BlockLog, ex: ExtractedBlock, unscored: number): BlockDiagnostics {
  const tr = ex.trials;
  const perFlick: FlickDiagnostics[] = [];
  for (let i = Math.max(0, unscored); i < tr.count; i++) {
    perFlick.push(analyzeFlick(trialMovement(log, ex, i), tr.fromYaw[i], tr.fromPitch[i], tr.targetYaw[i], tr.targetPitch[i], tr.clickT[i], log.cfg.degPerCount));
  }
  return summarise(perFlick);
}

/** The summary over any set of flicks (a block's, or every block's at one sens). */
export function summarise(perFlick: FlickDiagnostics[]): BlockDiagnostics {
  const moved = perFlick.filter((f) => f.moved);
  let corr = 0;
  for (const f of perFlick) corr += f.corrections;
  let over = 0;
  for (const f of moved) if (f.overshoot) over++;
  return {
    flicks: perFlick.length,
    corrections: perFlick.length === 0 ? 0 : corr / perFlick.length,
    overshootShare: moved.length === 0 ? 0 : over / moved.length,
    clickSpeed: median(perFlick.map((f) => f.clickSpeed)),
    settleMs: median(moved.map((f) => f.settleMs)),
    perFlick,
  };
}
