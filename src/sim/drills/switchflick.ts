import { FlickField } from '../field';
import { aimDir, rayHitsSphere } from '../math';
import type { SwitchFlickParams } from '../params';
import { TICK_MS, type Aim, type DrillLogic, type DrillResult, type RunConfig, type Vec3 } from '../types';
import { wrapYaw } from './switchtrack';

/**
 * Switch flicking: a FlickField of `count` still targets. The button is held from onDown (which
 * returns false and counts no shot) to onUp. Each held tick, the first target in list order the aim
 * ray meets gains TICK_MS of progress and every other target's goes to 0; with the button up, or off
 * every target, all go to 0. A target dies when its progress reaches `holdMs` and is replaced at once,
 * at least minSpawnDeg from the aim. Score = kills; hits = shots = kills (no misses); accuracy = ticks
 * held on a target / ticks held, 0 if never held. No modifiers, no arcade. Nothing is allocated after setup.
 */
export function createSwitchFlick(cfg: RunConfig, rng: () => number, p: SwitchFlickParams): DrillLogic {
  const field = new FlickField(p, rng);
  const list = field.targets;
  const n = list.length;
  // Time the aim has rested on each target, ms.
  const progress = new Float64Array(n);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let held = false;
  let on = false;
  let kills = 0;
  let heldTicks = 0;
  let heldOnTicks = 0;

  return {
    targets: () => list,
    onDown(): boolean {
      held = true;
      return false;
    },
    onUp(): void {
      held = false;
      on = false;
      progress.fill(0);
    },
    onTick(_t: number, aim: Aim): void {
      on = false;
      if (!held) {
        progress.fill(0);
        return;
      }
      heldTicks++;
      aimDir(aim, dir);
      let hit = -1;
      for (let i = 0; i < n; i++) {
        if (rayHitsSphere(dir, list[i])) {
          hit = i;
          break;
        }
      }
      for (let i = 0; i < n; i++) if (i !== hit) progress[i] = 0;
      if (hit < 0) return;
      on = true;
      heldOnTicks++;
      progress[hit] += TICK_MS;
      if (progress[hit] >= p.holdMs) {
        kills++;
        field.respawn(hit, wrapYaw(aim.yaw), aim.pitch);
        progress[hit] = 0;
      }
    },
    over: () => false,
    liveScore: () => kills,
    liveHits: () => kills,
    liveShots: () => kills,
    liveOnTarget: () => on,
    liveHealth: (i: number) => (i >= 0 && i < n ? 1 - progress[i] / p.holdMs : 0),
    liveAccuracy: () => (heldTicks === 0 ? 0 : heldOnTicks / heldTicks),
    result(durationMs: number): DrillResult {
      const accuracy = heldTicks === 0 ? 0 : heldOnTicks / heldTicks;
      return { drill: cfg.drill, durationMs, score: kills, hits: kills, shots: kills, accuracy };
    },
  };
}
