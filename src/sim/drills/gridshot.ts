import { aimDir, rayHitsSphere } from '../math';
import { TargetMods } from '../modifiers';
import { MOVE_RANGE_DEG, VIEW_YAW_DEG, angularRadiusDeg, type GridshotParams } from '../params';
import { EYE, NO_MODIFIERS, type Aim, type DrillLogic, type DrillResult, type Modifiers, type RunConfig, type Target, type Vec3 } from '../types';

export const HIT_POINTS = 100;
export const MISS_POINTS = -50;

/** Points after one shot: the floor at 0 applies on every change. */
export function scoreAfter(score: number, hit: boolean): number {
  const next = score + (hit ? HIT_POINTS : MISS_POINTS);
  return next < 0 ? 0 : next;
}

const DEG = 180 / Math.PI;

/**
 * Yaw range (degrees) a moving grid target may slide either side of its cell: MOVE_RANGE_DEG,
 * reduced so that two neighbours sliding towards each other never touch and the outer columns stay
 * in view. Targets slide in their own plane, so the widest slide is the outer column's outward one.
 */
export function gridMoveRangeDeg(p: GridshotParams): number {
  const d = p.distance;
  const outer = Math.atan(((p.cols - 1) / 2) * p.spacingX / d) * DEG;
  const apart = Math.atan((((p.cols - 1) / 2) * p.spacingX + p.spacingX / 2 - p.radius) / d) * DEG - outer;
  const inView = VIEW_YAW_DEG - angularRadiusDeg(p.radius, d) - outer;
  const range = Math.min(MOVE_RANGE_DEG, apart, inView);
  return range > 0 ? range : 0;
}

/**
 * Targets sit on the cells of a grid in the plane z = -distance. With modifiers, a target slides in
 * x so that its yaw is its cell's yaw plus the offset, shrinks, and expires (see TargetMods).
 */
export function createGridshot(cfg: RunConfig, rng: () => number, p: GridshotParams, m: Modifiers = NO_MODIFIERS): DrillLogic {
  const { cols, rows, spacingX, spacingY } = p;
  const cells = cols * rows;
  // resolveParams already clamps; kept here so a respawn always has a free cell to pick.
  const live = Math.min(p.live, cells - 1);
  const list: Target[] = [];
  const cellOf = new Int32Array(live).fill(-1);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const mods = new TargetMods(m, cfg.seed, live);
  const moveRange = mods.moving ? gridMoveRangeDeg(p) : 0;
  // Each target's cell yaw, degrees (moving only).
  const cellYaw = new Float64Array(live);
  let nextId = 1;
  let hits = 0;
  let shots = 0;
  let score = 0;

  const place = (i: number, cell: number): void => {
    const target = list[i];
    cellOf[i] = cell;
    target.x = ((cell % cols) - (cols - 1) / 2) * spacingX;
    target.y = EYE.y + (Math.floor(cell / cols) - (rows - 1) / 2) * spacingY;
    target.r = p.radius;
    target.id = nextId++;
    if (mods.moving) cellYaw[i] = Math.atan2(-target.x, p.distance) * DEG;
    mods.spawn(i, moveRange);
  };

  const isFree = (cell: number): boolean => {
    for (let i = 0; i < live; i++) if (cellOf[i] === cell) return false;
    return true;
  };

  // The caller's own cell is still occupied here, so a respawn never lands on it.
  const pickCell = (): number => {
    for (;;) {
      const c = Math.floor(rng() * cells);
      if (isFree(c)) return c;
    }
  };

  for (let i = 0; i < live; i++) {
    list.push({ id: 0, x: 0, y: 0, z: -p.distance, r: p.radius });
    place(i, pickCell());
  }
  mods.stagger();
  // Staggered ages already show as shrinking.
  for (let i = 0; i < live; i++) list[i].r = mods.radius(i, p.radius);

  return {
    targets: () => list,
    onDown(_t: number, aim: Aim): boolean {
      shots++;
      aimDir(aim, dir);
      for (let i = 0; i < list.length; i++) {
        if (!rayHitsSphere(dir, list[i])) continue;
        hits++;
        score = scoreAfter(score, true);
        place(i, pickCell());
        return true;
      }
      score = scoreAfter(score, false);
      mods.miss();
      return false;
    },
    onTick(): void {
      if (!mods.ticking) return;
      for (let i = 0; i < live; i++) {
        const target = list[i];
        if (mods.tick(i)) {
          // Expired: a miss, replaced as if hit.
          shots++;
          score = scoreAfter(score, false);
          place(i, pickCell());
          mods.miss();
          if (mods.over) return;
          continue;
        }
        if (mods.moving) target.x = -p.distance * Math.tan((cellYaw[i] + mods.offset[i]) / DEG);
        target.r = mods.radius(i, p.radius);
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
