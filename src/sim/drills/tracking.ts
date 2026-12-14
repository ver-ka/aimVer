import { aimDir, rayHitsSphere } from '../math';
import { MIN_TARGET_RADIUS, minPitchDeg, resolveParams, type TrackingParams } from '../params';
import { mulberry32 } from '../rng';
import { EYE, TICK_MS, type Aim, type DrillLogic, type DrillResult, type RunConfig, type Target, type Vec3 } from '../types';

/**
 * Motion state, angles in degrees: position (yaw, pitch), unit heading (hx along yaw, hy along
 * pitch), time left until the next spontaneous change, and the box and per-tick step it moves by.
 */
interface Motion { yaw: number; pitch: number; hx: number; hy: number; holdMs: number; step: number; yawMax: number; pitchMax: number; pitchMin: number }

const newMotion = (): Motion => ({ yaw: 0, pitch: 0, hx: 1, hy: 0, holdMs: 0, step: 0, yawMax: 0, pitchMax: 0, pitchMin: 0 });

const TAU = 2 * Math.PI;
/** A spontaneous change turns the heading by 60..300 deg, so it always differs by at least 60 deg. */
const MIN_TURN = Math.PI / 3;
const TURN_SPAN = TAU - 2 * MIN_TURN;

const holdOf = (rng: () => number, p: TrackingParams): number => p.minHoldMs + rng() * (p.maxHoldMs - p.minHoldMs);

/** Draw order is fixed: heading, then the first hold. With no pitch range the heading is left or right. */
function motionStart(rng: () => number, p: TrackingParams, m: Motion): void {
  m.yaw = 0;
  m.pitch = 0;
  m.step = (p.speedDegPerSec * TICK_MS) / 1000;
  m.yawMax = p.rangeYawDeg;
  m.pitchMax = p.rangePitchDeg;
  m.pitchMin = -Math.min(p.rangePitchDeg, -minPitchDeg(p.radius, p.distance));
  const u = rng();
  if (p.rangePitchDeg === 0) {
    m.hx = u < 0.5 ? -1 : 1;
    m.hy = 0;
  } else {
    m.hx = Math.cos(u * TAU);
    m.hy = Math.sin(u * TAU);
  }
  m.holdMs = holdOf(rng, p);
}

/**
 * One fixed tick: move one step along the heading; at an edge, clamp onto it and flip that axis of
 * the heading if it points out; then, when the hold runs out, a spontaneous change. Every change
 * draws exactly two numbers: the turn (unused for a pure strafe, which reverses), then the next
 * hold. Reflections do not touch the hold.
 */
function motionStep(rng: () => number, p: TrackingParams, m: Motion): void {
  m.yaw += m.hx * m.step;
  m.pitch += m.hy * m.step;
  if (m.yaw >= m.yawMax) {
    m.yaw = m.yawMax;
    if (m.hx > 0) m.hx = -m.hx;
  } else if (m.yaw <= -m.yawMax) {
    m.yaw = -m.yawMax;
    if (m.hx < 0) m.hx = -m.hx;
  }
  if (m.pitch >= m.pitchMax) {
    m.pitch = m.pitchMax;
    if (m.hy > 0) m.hy = -m.hy;
  } else if (m.pitch <= m.pitchMin) {
    m.pitch = m.pitchMin;
    if (m.hy < 0) m.hy = -m.hy;
  }
  m.holdMs -= TICK_MS;
  if (m.holdMs > 0) return;
  const u = rng();
  if (p.rangePitchDeg === 0) {
    m.hx = -m.hx;
  } else {
    const a = Math.atan2(m.hy, m.hx) + MIN_TURN + u * TURN_SPAN;
    m.hx = Math.cos(a);
    m.hy = Math.sin(a);
  }
  m.holdMs = holdOf(rng, p);
}

/**
 * The tracking target's angles at the last whole tick at or before `tMs`: a pure function of seed,
 * params and tick count, equal to the drill's at every tick. For tests and offline checks only: it
 * re-steps from tick 0 on every call (O(ticks)) and allocates, so never call it per frame.
 */
export function trackingAim(seed: number, tMs: number, params?: Partial<TrackingParams>): Aim {
  const p = resolveParams('tracking', params);
  const rng = mulberry32(seed);
  const m = newMotion();
  motionStart(rng, p, m);
  const ticks = tMs > 0 && Number.isFinite(tMs) ? Math.floor(tMs / TICK_MS) : 0;
  for (let k = 0; k < ticks; k++) motionStep(rng, p, m);
  return { yaw: m.yaw, pitch: m.pitch };
}

/** One target moving by `motionStep`. Arcade's tiny and big scale it live (`scale`), from p.radius. */
export function createTracking(cfg: RunConfig, rng: () => number, p: TrackingParams): DrillLogic {
  const motion = newMotion();
  motionStart(rng, p, motion);
  const target: Target = { id: 0, x: 0, y: 0, z: 0, r: p.radius };
  const list: readonly Target[] = [target];
  const angles: Aim = { yaw: 0, pitch: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let onTicks = 0;
  let totalTicks = 0;
  let on = false;

  const place = (): void => {
    angles.yaw = motion.yaw;
    angles.pitch = motion.pitch;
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
      motionStep(rng, p, motion);
      place();
      totalTicks++;
      aimDir(aim, dir);
      on = rayHitsSphere(dir, target);
      if (on) onTicks++;
    },
    over: () => false,
    liveScore: () => (totalTicks === 0 ? 0 : (100 * onTicks) / totalTicks),
    liveHits: () => 0,
    liveShots: () => 0,
    liveOnTarget: () => on,
    scale(mul: number): void {
      const r = p.radius * mul;
      target.r = r < MIN_TARGET_RADIUS ? MIN_TARGET_RADIUS : r;
    },
    result(durationMs: number): DrillResult {
      const pct = totalTicks === 0 ? 0 : (100 * onTicks) / totalTicks;
      return { drill: cfg.drill, durationMs, score: pct, hits: 0, shots: 0, accuracy: 0, onTargetPct: pct };
    },
  };
}
