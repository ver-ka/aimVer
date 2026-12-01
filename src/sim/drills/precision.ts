import { aimDir, rayHitsSphere } from '../math';
import { TargetMods } from '../modifiers';
import { MOVE_RANGE_DEG, angularRadiusDeg, minPitchDeg, viewYawLimitDeg, type PrecisionParams } from '../params';
import { EYE, NO_MODIFIERS, type Aim, type DrillLogic, type DrillResult, type Modifiers, type RunConfig, type Target, type Vec3 } from '../types';
import { scoreAfter } from './gridshot';

/** Re-rolls before a spawn gives up on separation and keeps the last candidate. */
const MAX_ATTEMPTS = 64;

/**
 * Live targets at seeded angles within the spread, kept apart by minSepDeg. With modifiers a target
 * slides in yaw, shrinks and expires (see TargetMods). A moving target spawns with its whole slide
 * range in view, and its range is kept apart from the others' by at least the angular diameter; when
 * no attempt finds room for the full range, the roomiest attempt is used with its range cut to fit.
 */
export function createPrecision(cfg: RunConfig, rng: () => number, p: PrecisionParams, m: Modifiers = NO_MODIFIERS): DrillLogic {
  const { live, spreadPitchDeg } = p;
  const mods = new TargetMods(m, cfg.seed, live);
  const moving = mods.moving;
  const angDiameter = 2 * angularRadiusDeg(p.radius, p.distance);
  const minSepDeg = moving ? Math.max(p.minSepDeg, angDiameter) : p.minSepDeg;
  const spreadYawDeg = moving ? Math.min(p.spreadYawDeg, viewYawLimitDeg(p.radius, p.distance) - MOVE_RANGE_DEG) : p.spreadYawDeg;
  const list: Target[] = [];
  // Angles of each live target; a target not yet placed is skipped by `placed`.
  const yaws = new Float64Array(live);
  const pitches = new Float64Array(live);
  let placed = 0;
  // Floor cap on downward pitch, and the gap a respawn keeps from the spot it vacates.
  const lowPitch = minPitchDeg(p.radius, p.distance);
  const leaveDeg = Math.max(minSepDeg, angDiameter);
  const tAim: Aim = { yaw: 0, pitch: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let nextId = 1;
  let hits = 0;
  let shots = 0;
  let score = 0;

  /** Clear of every other placed target, and (on a respawn) of the spot target `i` is leaving. */
  const separated = (i: number, yaw: number, pitch: number, respawn: boolean): boolean => {
    for (let j = 0; j < placed; j++) {
      if (j !== i && Math.hypot(yaw - yaws[j], pitch - pitches[j]) < minSepDeg) return false;
    }
    return !respawn || Math.hypot(yaw - yaws[i], pitch - pitches[i]) >= leaveDeg;
  };

  /** Largest slide range a target at (yaw, pitch) can have and stay `sep` from target j's range; negative if none. */
  const roomFrom = (yaw: number, pitch: number, j: number, sep: number): number => {
    const dp = pitch - pitches[j];
    const need = sep * sep - dp * dp;
    return need <= 0 ? MOVE_RANGE_DEG : Math.abs(yaw - yaws[j]) - mods.range[j] - Math.sqrt(need);
  };

  /** The moving counterpart of `separated`: the largest range (up to MOVE_RANGE_DEG) that keeps the same gaps between ranges. */
  const room = (i: number, yaw: number, pitch: number, respawn: boolean): number => {
    let r = MOVE_RANGE_DEG;
    for (let j = 0; j < placed; j++) if (j !== i) r = Math.min(r, roomFrom(yaw, pitch, j, minSepDeg));
    return respawn ? Math.min(r, roomFrom(yaw, pitch, i, leaveDeg)) : r;
  };

  /** Puts target `i` at angles `a`. */
  const placeAt = (i: number, a: Aim): void => {
    aimDir(a, dir);
    const target = list[i];
    target.x = EYE.x + dir.x * p.distance;
    target.y = EYE.y + dir.y * p.distance;
    target.z = EYE.z + dir.z * p.distance;
  };

  /** Two draws per attempt; pitch is raised to the floor cap before the separation check. */
  const spawn = (i: number, respawn: boolean): void => {
    let yaw = 0;
    let pitch = 0;
    // Moving: the roomiest attempt so far, and its room.
    let bestYaw = 0;
    let bestPitch = 0;
    let best = -Infinity;
    for (let a = 0; a < MAX_ATTEMPTS; a++) {
      yaw = (rng() * 2 - 1) * spreadYawDeg;
      pitch = (rng() * 2 - 1) * spreadPitchDeg;
      if (pitch < lowPitch) pitch = lowPitch;
      if (!moving) {
        if (separated(i, yaw, pitch, respawn)) break;
        continue;
      }
      const r = room(i, yaw, pitch, respawn);
      if (r > best) {
        best = r;
        bestYaw = yaw;
        bestPitch = pitch;
      }
      if (r >= MOVE_RANGE_DEG) break;
    }
    if (moving) {
      yaw = bestYaw;
      pitch = bestPitch;
    }
    // Ranges are read by `room` from the slot's old target until here.
    const range = best >= MOVE_RANGE_DEG ? MOVE_RANGE_DEG : best > 0 ? best : 0;
    yaws[i] = yaw;
    pitches[i] = pitch;
    tAim.yaw = yaw;
    tAim.pitch = pitch;
    placeAt(i, tAim);
    list[i].r = p.radius;
    list[i].id = nextId++;
    mods.spawn(i, range);
  };

  for (let i = 0; i < live; i++) {
    list.push({ id: 0, x: 0, y: 0, z: 0, r: p.radius });
    spawn(i, false);
    placed++;
  }
  mods.stagger();
  // Staggered ages already show as shrinking.
  for (let i = 0; i < live; i++) list[i].r = mods.radius(i, p.radius);

  return {
    targets: () => list,
    onDown(_t: number, aim: Aim): boolean {
      shots++;
      aimDir(aim, dir);
      for (let i = 0; i < live; i++) {
        if (!rayHitsSphere(dir, list[i])) continue;
        hits++;
        score = scoreAfter(score, true);
        spawn(i, true);
        return true;
      }
      score = scoreAfter(score, false);
      mods.miss();
      return false;
    },
    onTick(): void {
      if (!mods.ticking) return;
      for (let i = 0; i < live; i++) {
        if (mods.tick(i)) {
          // Expired: a miss, replaced as if hit.
          shots++;
          score = scoreAfter(score, false);
          spawn(i, true);
          mods.miss();
          if (mods.over) return;
          continue;
        }
        if (moving) {
          tAim.yaw = yaws[i] + mods.offset[i];
          tAim.pitch = pitches[i];
          placeAt(i, tAim);
        }
        list[i].r = mods.radius(i, p.radius);
      }
    },
    over: () => mods.over,
    liveScore: () => score,
    result(durationMs: number): DrillResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score, hits, shots, accuracy };
    },
  };
}
