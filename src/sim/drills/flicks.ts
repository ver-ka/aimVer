import { throughput, type Trial } from '../fitts';
import { aimDir, rayHitsSphere } from '../math';
import { EYE, type Aim, type DrillLogic, type RunConfig, type RunResult, type Target, type Vec3 } from '../types';

const DIST = 14;
const YAW = 30;
const PITCH = 12;
const MIN_DEG = 8;
const RADII = [0.25, 0.35, 0.5] as const;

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

  // Per-trial data in growable typed arrays (doubling, like LogWriter).
  let n = 0;
  let dist = new Float64Array(256);
  let mt = new Float64Array(256);
  let err = new Float64Array(256);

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
    if (n === dist.length) {
      const size = n * 2;
      const grow = (a: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> => {
        const b = new Float64Array(size);
        b.set(a);
        return b;
      };
      dist = grow(dist);
      mt = grow(mt);
      err = grow(err);
    }
    const ay = tAim.yaw - fromYaw;
    const ap = tAim.pitch - fromPitch;
    const d = Math.hypot(ay, ap);
    dist[n] = d;
    mt[n] = t - spawnT;
    // Signed offset of the click from the centre along the movement axis.
    err[n] = d === 0 ? 0 : ((aim.yaw - tAim.yaw) * ay + (aim.pitch - tAim.pitch) * ap) / d;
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
