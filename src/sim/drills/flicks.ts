import { throughputOf } from '../fitts';
import { aimDir, rayHitsSphere } from '../math';
import { angularRadiusDeg, minPitchDeg, type FlicksParams } from '../params';
import { EYE, type Aim, type DrillLogic, type RunConfig, type RunResult, type Target, type Vec3 } from '../types';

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

/**
 * Centre and back: a centre target (yaw 0, pitch 0); hitting it brings an outer target at a seeded
 * direction, hitting that brings the centre back. Misses count as shots and change nothing else.
 */
export function createFlicks(cfg: RunConfig, rng: () => number, p: FlicksParams): DrillLogic {
  const target: Target = { id: 0, x: 0, y: 0, z: 0, r: p.radius };
  const list: readonly Target[] = [target];
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const tAim: Aim = { yaw: 0, pitch: 0 };
  let outer = false;
  // A hit from no further than this from the centre was no flick: it counts, but records no trial.
  // This covers the opening centre hit (the aim starts on it).
  const noFlickDeg = angularRadiusDeg(p.radius, p.distance);
  // Downward pitch cap keeping every target clear of the floor.
  const lowPitch = minPitchDeg(p.radius, p.distance);
  // Aim at the moment the current target appeared.
  let fromYaw = 0;
  let fromPitch = 0;
  let spawnT = 0;
  let nextId = 1;
  let hits = 0;
  let shots = 0;

  // Per-trial data in typed arrays sized once for the run; once full, every click is ignored.
  let n = 0;
  const cap = Math.ceil(cfg.durationMs / 20) + 1;
  const dist = new Float64Array(cap);
  const mt = new Float64Array(cap);
  const err = new Float64Array(cap);
  const scratch = { distanceDeg: 0, errDeg: 0 };

  /**
   * Planar distance from centre in [minDeg, maxDeg]; |pitch| <= min(maxPitchDeg, distance), so it
   * never needs a re-roll. Pitch is then raised to the floor cap if below it; yaw is solved after,
   * so the distance is kept. Always three draws.
   */
  const pickOuter = (): void => {
    const d = p.minDeg + rng() * (p.maxDeg - p.minDeg);
    const pitchMax = p.maxPitchDeg < d ? p.maxPitchDeg : d;
    const drawn = (rng() * 2 - 1) * pitchMax;
    const pitch = drawn < lowPitch ? lowPitch : drawn;
    const yaw = Math.sqrt(d * d - pitch * pitch);
    tAim.yaw = rng() < 0.5 ? -yaw : yaw;
    tAim.pitch = pitch;
  };

  const show = (t: number, aim: Aim): void => {
    if (outer) pickOuter();
    else {
      tAim.yaw = 0;
      tAim.pitch = 0;
    }
    aimDir(tAim, dir);
    target.x = EYE.x + dir.x * p.distance;
    target.y = EYE.y + dir.y * p.distance;
    target.z = EYE.z + dir.z * p.distance;
    target.id = nextId++;
    fromYaw = aim.yaw;
    fromPitch = aim.pitch;
    spawnT = t;
  };

  const score = (): number => (shots === 0 ? 0 : throughputOf(n, dist, mt, err) * (hits / shots));

  show(0, { yaw: 0, pitch: 0 });

  return {
    targets: () => list,
    onDown(t: number, aim: Aim): boolean {
      if (n === cap) return false;
      shots++;
      aimDir(aim, dir);
      if (!rayHitsSphere(dir, target)) return false;
      hits++;
      measureTrial(fromYaw, fromPitch, tAim.yaw, tAim.pitch, aim.yaw, aim.pitch, scratch);
      if (scratch.distanceDeg > noFlickDeg) {
        dist[n] = scratch.distanceDeg;
        mt[n] = t - spawnT;
        err[n] = scratch.errDeg;
        n++;
      }
      outer = !outer;
      show(t, aim);
      return true;
    },
    onTick(): void {},
    liveScore: score,
    result(durationMs: number): RunResult {
      const tp = throughputOf(n, dist, mt, err);
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score: tp * accuracy, hits, shots, accuracy, throughput: tp };
    },
  };
}
