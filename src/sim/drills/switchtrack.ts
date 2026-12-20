import { aimDir, rayHitsSphere } from '../math';
import type { SwitchTrackParams } from '../params';
import { StrafeLine } from '../strafe';
import { TICK_MS, type Aim, type DrillLogic, type DrillResult, type RunConfig, type Vec3 } from '../types';

/** `yaw` (degrees, any number of turns) as the same direction within [-180, 180). Allocation-free. */
export function wrapYaw(yaw: number): number {
  const y = (yaw + 180) % 360;
  return (y < 0 ? y + 360 : y) - 180;
}

/**
 * Switch tracking: a StrafeLine of `count` targets in `lanes` height lanes. The button is held from onDown (which returns
 * false and counts no shot) to onUp. Per tick the line steps; then, if held, the aim ray is tested
 * against the targets in list order and the first it meets alone takes TICK_MS of damage. A target
 * dies when `killMs` of damage is done (no regen) and is replaced at once, in another lane, at least minSpawnDeg
 * from the aim. Score = kills; hits = shots = kills (no misses); accuracy = ticks held on a target / ticks
 * held, 0 if never held. No modifiers, no arcade. Nothing is allocated after setup.
 */
export function createSwitchTrack(cfg: RunConfig, rng: () => number, p: SwitchTrackParams): DrillLogic {
  const line = new StrafeLine(p, rng);
  const list = line.targets;
  const n = list.length;
  // Damage left on each target, ms.
  const health = new Float64Array(n).fill(p.killMs);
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
    },
    onTick(_t: number, aim: Aim): void {
      line.step();
      on = false;
      if (!held) return;
      heldTicks++;
      aimDir(aim, dir);
      for (let i = 0; i < n; i++) {
        if (!rayHitsSphere(dir, list[i])) continue;
        on = true;
        heldOnTicks++;
        health[i] -= TICK_MS;
        if (health[i] <= 0) {
          kills++;
          line.respawn(i, wrapYaw(aim.yaw), aim.pitch);
          health[i] = p.killMs;
        }
        return;
      }
    },
    over: () => false,
    liveScore: () => kills,
    liveHits: () => kills,
    liveShots: () => kills,
    liveOnTarget: () => on,
    liveHealth: (i: number) => (i >= 0 && i < n ? health[i] / p.killMs : 0),
    liveAccuracy: () => (heldTicks === 0 ? 0 : heldOnTicks / heldTicks),
    result(durationMs: number): DrillResult {
      const accuracy = heldTicks === 0 ? 0 : heldOnTicks / heldTicks;
      return { drill: cfg.drill, durationMs, score: kills, hits: kills, shots: kills, accuracy };
    },
  };
}
