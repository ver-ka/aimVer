import { aimDir, rayHitsSphere } from '../math';
import type { PrecisionParams } from '../params';
import { EYE, type Aim, type DrillLogic, type RunConfig, type RunResult, type Target, type Vec3 } from '../types';
import { scoreAfter } from './gridshot';

/** Re-rolls before a spawn gives up on separation and keeps the last candidate. */
const MAX_ATTEMPTS = 64;

export function createPrecision(cfg: RunConfig, rng: () => number, p: PrecisionParams): DrillLogic {
  const { live, spreadYawDeg, spreadPitchDeg, minSepDeg } = p;
  const list: Target[] = [];
  // Angles of each live target; a target not yet placed is skipped by `placed`.
  const yaws = new Float64Array(live);
  const pitches = new Float64Array(live);
  let placed = 0;
  const tAim: Aim = { yaw: 0, pitch: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let nextId = 1;
  let hits = 0;
  let shots = 0;
  let score = 0;

  const separated = (i: number, yaw: number, pitch: number): boolean => {
    for (let j = 0; j < placed; j++) {
      if (j !== i && Math.hypot(yaw - yaws[j], pitch - pitches[j]) < minSepDeg) return false;
    }
    return true;
  };

  const spawn = (i: number): void => {
    let yaw = 0;
    let pitch = 0;
    for (let a = 0; a < MAX_ATTEMPTS; a++) {
      yaw = (rng() * 2 - 1) * spreadYawDeg;
      pitch = (rng() * 2 - 1) * spreadPitchDeg;
      if (separated(i, yaw, pitch)) break;
    }
    yaws[i] = yaw;
    pitches[i] = pitch;
    tAim.yaw = yaw;
    tAim.pitch = pitch;
    aimDir(tAim, dir);
    const target = list[i];
    target.x = EYE.x + dir.x * p.distance;
    target.y = EYE.y + dir.y * p.distance;
    target.z = EYE.z + dir.z * p.distance;
    target.id = nextId++;
  };

  for (let i = 0; i < live; i++) {
    list.push({ id: 0, x: 0, y: 0, z: 0, r: p.radius });
    spawn(i);
    placed++;
  }

  return {
    targets: () => list,
    onDown(_t: number, aim: Aim): boolean {
      shots++;
      aimDir(aim, dir);
      for (let i = 0; i < live; i++) {
        if (!rayHitsSphere(dir, list[i])) continue;
        hits++;
        score = scoreAfter(score, true);
        spawn(i);
        return true;
      }
      score = scoreAfter(score, false);
      return false;
    },
    onTick(): void {},
    liveScore: () => score,
    result(durationMs: number): RunResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score, hits, shots, accuracy };
    },
  };
}
