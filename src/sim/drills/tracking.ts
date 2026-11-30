import { aimDir, rayHitsSphere } from '../math';
import { resolveParams, type TrackingParams } from '../params';
import { mulberry32 } from '../rng';
import { EYE, TICK_MS, type Aim, type DrillLogic, type RunConfig, type RunResult, type Target, type Vec3 } from '../types';

/** Strafe state: yaw in degrees, direction +1 or -1, time left until the next spontaneous reversal. */
interface Strafe { yaw: number; dir: number; holdMs: number; step: number }

const holdOf = (rng: () => number, p: TrackingParams): number => p.minHoldMs + rng() * (p.maxHoldMs - p.minHoldMs);

/** Draw order is fixed: direction, then the first hold. */
function strafeStart(rng: () => number, p: TrackingParams, s: Strafe): void {
  s.yaw = 0;
  s.step = (p.speedDegPerSec * TICK_MS) / 1000;
  s.dir = rng() < 0.5 ? -1 : 1;
  s.holdMs = holdOf(rng, p);
}

/** One fixed tick: move, then reverse at the range edge (clamped onto it) or when the hold runs out. Any reversal draws a new hold. */
function strafeStep(rng: () => number, p: TrackingParams, s: Strafe): void {
  const range = p.rangeYawDeg;
  s.yaw += s.dir * s.step;
  s.holdMs -= TICK_MS;
  let dir = s.dir;
  if (s.yaw >= range) {
    s.yaw = range;
    dir = -1;
  } else if (s.yaw <= -range) {
    s.yaw = -range;
    dir = 1;
  } else if (s.holdMs <= 0) {
    dir = -dir;
  }
  if (dir !== s.dir || s.holdMs <= 0) {
    s.dir = dir;
    s.holdMs = holdOf(rng, p);
  }
}

/**
 * The tracking target's yaw at the last whole tick at or before `tMs`: a pure function of seed,
 * params and tick count. Pitch is always 0. For tests and offline checks only: it re-steps from
 * tick 0 on every call (O(ticks)) and allocates, so never call it per frame.
 */
export function trackingYaw(seed: number, tMs: number, params?: Partial<TrackingParams>): number {
  const p = resolveParams('tracking', params);
  const rng = mulberry32(seed);
  const s: Strafe = { yaw: 0, dir: 1, holdMs: 0, step: 0 };
  strafeStart(rng, p, s);
  const ticks = tMs > 0 && Number.isFinite(tMs) ? Math.floor(tMs / TICK_MS) : 0;
  for (let k = 0; k < ticks; k++) strafeStep(rng, p, s);
  return s.yaw;
}

export function createTracking(cfg: RunConfig, rng: () => number, p: TrackingParams): DrillLogic {
  const strafe: Strafe = { yaw: 0, dir: 1, holdMs: 0, step: 0 };
  strafeStart(rng, p, strafe);
  const target: Target = { id: 0, x: 0, y: 0, z: 0, r: p.radius };
  const list: readonly Target[] = [target];
  const angles: Aim = { yaw: 0, pitch: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let onTicks = 0;
  let totalTicks = 0;

  const place = (): void => {
    angles.yaw = strafe.yaw;
    aimDir(angles, dir);
    target.x = EYE.x + dir.x * p.distance;
    target.y = EYE.y + dir.y * p.distance;
    target.z = EYE.z + dir.z * p.distance;
  };
  place();

  return {
    targets: () => list,
    onDown: () => false,
    onTick(_t: number, aim: Aim): void {
      strafeStep(rng, p, strafe);
      place();
      totalTicks++;
      aimDir(aim, dir);
      if (rayHitsSphere(dir, target)) onTicks++;
    },
    liveScore: () => (totalTicks === 0 ? 0 : (100 * onTicks) / totalTicks),
    result(durationMs: number): RunResult {
      const pct = totalTicks === 0 ? 0 : (100 * onTicks) / totalTicks;
      return { drill: cfg.drill, durationMs, score: pct, hits: 0, shots: 0, accuracy: 0, onTargetPct: pct };
    },
  };
}
