import { aimDir, rayHitsSphere } from '../math';
import { mulberry32 } from '../rng';
import { EYE, type Aim, type DrillLogic, type RunConfig, type RunResult, type Target, type Vec3 } from '../types';

const DIST = 14;
const RADIUS = 0.5;
const TAU = Math.PI * 2;
const YAW_A1 = 18;
const YAW_A2 = 8;
const PITCH_A = 5;

interface Motion { f1: number; f2: number; f3: number; p1: number; p2: number; p3: number }

/** Draw order is fixed: f1, f2, f3, p1, p2, p3. */
function motionFrom(rng: () => number): Motion {
  return {
    f1: 0.15 + rng() * 0.15,
    f2: 0.4 + rng() * 0.3,
    f3: 0.2 + rng() * 0.2,
    p1: rng() * TAU,
    p2: rng() * TAU,
    p3: rng() * TAU,
  };
}

function anglesAt(m: Motion, tMs: number, out: Aim): Aim {
  const t = tMs / 1000;
  out.yaw = YAW_A1 * Math.sin(TAU * m.f1 * t + m.p1) + YAW_A2 * Math.sin(TAU * m.f2 * t + m.p2);
  out.pitch = PITCH_A * Math.sin(TAU * m.f3 * t + m.p3);
  return out;
}

/** Where the tracking target is, as angles from EYE: a pure function of seed and time. */
export function trackingAngles(seed: number, tMs: number): Aim {
  return anglesAt(motionFrom(mulberry32(seed)), tMs, { yaw: 0, pitch: 0 });
}

export function createTracking(cfg: RunConfig, rng: () => number): DrillLogic {
  const motion = motionFrom(rng);
  const target: Target = { id: 0, x: 0, y: 0, z: 0, r: RADIUS };
  const list: readonly Target[] = [target];
  const angles: Aim = { yaw: 0, pitch: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let onTicks = 0;
  let totalTicks = 0;

  const place = (t: number): void => {
    aimDir(anglesAt(motion, t, angles), dir);
    target.x = EYE.x + dir.x * DIST;
    target.y = EYE.y + dir.y * DIST;
    target.z = EYE.z + dir.z * DIST;
  };
  place(0);

  return {
    targets: () => list,
    onDown: () => false,
    onTick(t: number, aim: Aim): void {
      place(t);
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
