/**
 * Test support: synthetic finder sessions with a known throughput curve. Not used by the app.
 *
 * Each block's flicks have log-spread distances, endpoint errors drawn from a normal of `errSd` deg,
 * and movement times set so the block's effective throughput is the curve's value at its sens and
 * place (ID_e / TP), times log-normal noise of `mtNoise`.
 */
import { mulberry32 } from '../sim/rng';
import type { FinderBlockData, FinderSessionData } from './estimate';
import { BLOCK_FLICKS, UNSCORED_FLICKS, planSession, type SessionPlan } from './plan';

/**
 * The step between a synthetic first session's values. These curves are parabolas in log sens, drawn
 * for a 1.35 step: at the finder's own RATIO (1.65) such a parabola reaches zero at the outer values,
 * which no hand does. So the estimator's recovery tests keep 1.35, whatever RATIO is; the finder at its
 * own RATIO is measured on the simulated players (playerSim tests), whose curves are not parabolas.
 */
export const SYNTHETIC_RATIO = 1.35;

export interface Curve {
  /** cm/360 of the true peak. */
  peakCm: number;
  /** Throughput at the peak, bits/s. */
  peak: number;
  /** Fractional fall per unit (ln cm/360 from the peak)^2; 0 is flat. */
  curvature: number;
  /** Change per block, bits/s (warm-up gain if positive). */
  drift: number;
}

function normal(rng: () => number): number {
  const u = 1 - rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function trueThroughput(c: Curve, cm: number, index: number): number {
  const dx = Math.log(cm) - Math.log(c.peakCm);
  return c.peak * (1 - c.curvature * dx * dx) + c.drift * index;
}

export function syntheticBlock(c: Curve, cm: number, index: number, rng: () => number, opts: { errSd?: number; mtNoise?: number; flicks?: number; unscored?: number } = {}): FinderBlockData {
  const { errSd = 0.8, mtNoise = 0.2, flicks = BLOCK_FLICKS, unscored = UNSCORED_FLICKS } = opts;
  const tp = trueThroughput(c, cm, index);
  const we = 4.133 * errSd;
  const distanceDeg: number[] = [];
  const mtMs: number[] = [];
  const errDeg: number[] = [];
  const hit: number[] = [];
  for (let i = 0; i < flicks; i++) {
    const d = 3 * Math.exp(Math.log(35 / 3) * rng());
    const e = errSd * normal(rng);
    const id = Math.log2(d / we + 1);
    distanceDeg.push(d);
    errDeg.push(e);
    mtMs.push(((1000 * id) / tp) * Math.exp(mtNoise * normal(rng) - (mtNoise * mtNoise) / 2));
    hit.push(Math.abs(e) < 1 ? 1 : 0);
  }
  return { index, cm360: cm, unscored, distanceDeg, mtMs, errDeg, hit };
}

/** A whole session played on `plan` against curve `c`. */
export function syntheticSession(c: Curve, plan: SessionPlan, seed: number, opts: { errSd?: number; mtNoise?: number } = {}): FinderSessionData {
  const rng = mulberry32(seed);
  return { blocks: plan.order.map((v, k) => syntheticBlock(c, plan.values[v], k, rng, opts)) };
}

/** A first session centred on `centre` (at SYNTHETIC_RATIO), against `c`. */
export function syntheticFirst(c: Curve, centre: number, seed: number, opts: { errSd?: number; mtNoise?: number } = {}): { plan: SessionPlan; session: FinderSessionData } {
  const plan = planSession(centre, SYNTHETIC_RATIO, seed);
  return { plan, session: syntheticSession(c, plan, seed ^ 0x5bd1e995, opts) };
}
