import { throughput, type Trial } from '../fitts';
import { aimDir, rayHitsSphere } from '../math';
import { EYE, type Aim, type DrillLogic, type RunConfig, type RunResult, type Target, type Vec3 } from '../types';

const DIST = 14;
const YAW = 30;
const PITCH = 12;
const MIN_DEG = 8;
const RADII = [0.25, 0.35, 0.5] as const;

/** Trial geometry in the (yaw, pitch) plane: distance from spawn aim to centre, and the click's signed offset from the centre along that axis (overshoot positive). */
export function measureTrial(
  fromYaw: number, fromPitch: number, tYaw: number, tPitch: number,
  clickYaw: number, clickPitch: number,
  out: { distanceDeg: number; errDeg: number },
): void {
  const ay = tYaw - fromYaw;
  const ap = tPitch - fromPitch;
  const d = Math.hypot(ay, ap);
  out.distanceDeg = d;
  out.errDeg = d === 0 ? 0 : ((clickYaw - tYaw) * ay + (clickPitch - tPitch) * ap) / d;
}

export function createFlicks(cfg: RunConfig, rng: () => number): DrillLogic {
  const target: Target = { id: 0, x: 0, y: 0, z: 0, r: RADII[0] };
  const list: readonly Target[] = [target];
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const tAim: Aim = { yaw: 0, pitch: 0 };
  // Aim at the moment the current target spawned.
  let fromYaw = 0;
  let fromPitch = 0;
  let spawnT = 0;
  let nextId = 1;
  let hits = 0;
  let shots = 0;

  // Per-trial data in typed arrays sized once for the run; clicks beyond capacity are ignored.
  let n = 0;
  const cap = Math.ceil(cfg.durationMs / 20) + 1;
  const dist = new Float64Array(cap);
  const mt = new Float64Array(cap);
  const err = new Float64Array(cap);
  const scratch = { distanceDeg: 0, errDeg: 0 };

  const spawn = (t: number, aim: Aim): void => {
    for (;;) {
      const yaw = (rng() * 2 - 1) * YAW;
      const pitch = (rng() * 2 - 1) * PITCH;
      const r = RADII[Math.floor(rng() * RADII.length)];
      if (Math.hypot(yaw - aim.yaw, pitch - aim.pitch) < MIN_DEG) continue;
      tAim.yaw = yaw;
      tAim.pitch = pitch;
      aimDir(tAim, dir);
      target.x = EYE.x + dir.x * DIST;
      target.y = EYE.y + dir.y * DIST;
      target.z = EYE.z + dir.z * DIST;
      target.r = r;
      target.id = nextId++;
      fromYaw = aim.yaw;
      fromPitch = aim.pitch;
      spawnT = t;
      return;
    }
  };

  const record = (t: number, aim: Aim): void => {
    measureTrial(fromYaw, fromPitch, tAim.yaw, tAim.pitch, aim.yaw, aim.pitch, scratch);
    dist[n] = scratch.distanceDeg;
    mt[n] = t - spawnT;
    err[n] = scratch.errDeg;
    n++;
  };

  spawn(0, { yaw: 0, pitch: 0 });

  const trials = (): Trial[] => {
    const out: Trial[] = [];
    for (let i = 0; i < n; i++) out.push({ distanceDeg: dist[i], mtMs: mt[i], errDeg: err[i] });
    return out;
  };

  return {
    targets: () => list,
    onDown(t: number, aim: Aim): boolean {
      if (n === cap) return false;
      shots++;
      aimDir(aim, dir);
      const hit = rayHitsSphere(dir, target);
      if (hit) hits++;
      record(t, aim);
      spawn(t, aim);
      return hit;
    },
    onTick(): void {},
    result(durationMs: number): RunResult {
      const tp = throughput(trials());
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score: tp, hits, shots, accuracy, throughput: tp };
    },
  };
}
