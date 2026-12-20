import { aimDir, rayHitsSphere } from '../math';
import type { SwitchFlickParams } from '../params';
import { StrafeLine } from '../strafe';
import type { Aim, DrillLogic, DrillResult, RunConfig, Vec3 } from '../types';
import { scoreAfter } from './gridshot';
import { wrapYaw } from './switchtrack';

/**
 * Switch flicking: a StrafeLine of `count` targets; the line steps every tick. A click is a shot: the
 * first target in list order the aim ray meets is a hit and is replaced at once, at least
 * minSpawnDeg from the aim; a click on nothing is a miss. Points as gridshot's (scoreAfter: +100 a
 * hit, -50 a miss, floored at 0). No modifiers, no arcade. Nothing is allocated after setup.
 */
export function createSwitchFlick(cfg: RunConfig, rng: () => number, p: SwitchFlickParams): DrillLogic {
  const line = new StrafeLine(p, rng);
  const list = line.targets;
  const n = list.length;
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let hits = 0;
  let shots = 0;
  let score = 0;
  let lastHit = 0;

  return {
    targets: () => list,
    onDown(_t: number, aim: Aim): boolean {
      shots++;
      aimDir(aim, dir);
      for (let i = 0; i < n; i++) {
        if (!rayHitsSphere(dir, list[i])) continue;
        hits++;
        score = scoreAfter(score, true);
        lastHit = list[i].id;
        // Pitch 0: this line is at eye level; the still-target field replaces it.
        line.respawn(i, wrapYaw(aim.yaw), 0);
        return true;
      }
      score = scoreAfter(score, false);
      return false;
    },
    onTick(): void {
      line.step();
    },
    over: () => false,
    liveScore: () => score,
    liveHits: () => hits,
    liveShots: () => shots,
    lastHitId: () => lastHit,
    result(durationMs: number): DrillResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score, hits, shots, accuracy };
    },
  };
}
