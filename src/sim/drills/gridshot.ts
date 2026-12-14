import type { Arcade } from '../arcade/layer';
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
 * Yaw range (degrees) a moving grid target of `radius` may slide either side of its cell:
 * MOVE_RANGE_DEG, reduced so that two neighbours sliding towards each other never touch and the outer
 * columns stay in view. Targets slide in their own plane, so the widest slide is the outer column's
 * outward one: with this range no target moves more than spacingX / 2 - radius in x, so each stays
 * inside its own cell, and neighbours of different radii, each with the range of its own, never meet.
 */
export function gridMoveRangeDeg(p: GridshotParams, radius = p.radius): number {
  const d = p.distance;
  const outer = Math.atan(((p.cols - 1) / 2) * p.spacingX / d) * DEG;
  const apart = Math.atan((((p.cols - 1) / 2) * p.spacingX + p.spacingX / 2 - radius) / d) * DEG - outer;
  const inView = VIEW_YAW_DEG - angularRadiusDeg(radius, d) - outer;
  const range = Math.min(MOVE_RANGE_DEG, apart, inView);
  return range > 0 ? range : 0;
}

/** Spacing margin over the bare minimum, as in resolveParams' 2.2 radius rule. */
const SPACING_MARGIN = 1.1;

/**
 * The layout of a moving grid. Moving needs room, so the grid makes it: spacingX is widened to what
 * a full MOVE_RANGE_DEG slide needs (1.1 x (2 radius + twice the slide's width at the outer column))
 * and kept within the view with the slide; if that does not fit, cols drops one at a time (not below
 * 2). Only if no column count fits does the grid keep its params and cut the range instead. So a
 * moving grid may be wider, or have fewer columns, than its params say.
 */
export function movingGridLayout(p: GridshotParams): { cols: number; spacingX: number; range: number } {
  const d = p.distance;
  const t = Math.tan(MOVE_RANGE_DEG / DEG);
  const ang = angularRadiusDeg(p.radius, d);
  for (let cols = p.cols; cols >= 2; cols--) {
    // With k = outer column x per unit spacing / d, the outer slide's width is
    // w(s) = d t (1 + k^2 s^2) / (1 - k s t); the least s with s >= M (2r + 2 w(s)) is the smaller
    // root of a s^2 - b s + c = 0.
    const k = (cols - 1) / (2 * d);
    const a = k * t + 2 * SPACING_MARGIN * d * t * k * k;
    const b = 1 + 2 * SPACING_MARGIN * p.radius * k * t;
    const c = 2 * SPACING_MARGIN * (p.radius + d * t);
    const disc = b * b - 4 * a * c;
    if (disc < 0) continue;
    const need = (b - Math.sqrt(disc)) / (2 * a);
    const fit = (2 * d * Math.tan((VIEW_YAW_DEG - ang - MOVE_RANGE_DEG) / DEG)) / (cols - 1);
    if (need > fit) continue;
    const spacingX = p.spacingX < need ? need : p.spacingX > fit ? fit : p.spacingX;
    return { cols, spacingX, range: gridMoveRangeDeg({ ...p, cols, spacingX }) };
  }
  return { cols: p.cols, spacingX: p.spacingX, range: gridMoveRangeDeg(p) };
}

/** A grid target's radius stays under min(spacingX, spacingY) / this (resolveParams' 2.2 radius rule), so big never reaches a neighbour. */
const GRID_RADIUS_SPACING = 2.2;

/**
 * Targets sit on the cells of a grid in the plane z = -distance. With modifiers, a target slides in
 * x so that its yaw is its cell's yaw plus the offset, shrinks, and expires (see TargetMods). A
 * moving grid is laid out by movingGridLayout, so it may be wider or have fewer columns. With
 * `arcade`, each target takes the arcade layer's spawn rule (TargetMods) on the normal layout: a
 * drifting one slides within gridMoveRangeDeg of its own size at spawn (a bigger one less far), so
 * big never lets it reach a neighbour.
 */
export function createGridshot(cfg: RunConfig, rng: () => number, p: GridshotParams, m: Modifiers = NO_MODIFIERS, arcade: Arcade | null = null): DrillLogic {
  const { rows, spacingY } = p;
  const layout = m.moveDegPerSec !== null ? movingGridLayout(p) : null;
  const cols = layout ? layout.cols : p.cols;
  const spacingX = layout ? layout.spacingX : p.spacingX;
  const moveRange = layout ? layout.range : arcade ? gridMoveRangeDeg(p) : 0;
  const cells = cols * rows;
  // resolveParams already clamps, but a moving grid may have fewer cells; a respawn always has a free cell to pick.
  const live = Math.min(p.live, cells - 1);
  const list: Target[] = [];
  const cellOf = new Int32Array(live).fill(-1);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const maxRadius = Math.min(spacingX, spacingY) / GRID_RADIUS_SPACING;
  const mods = new TargetMods(m, cfg.seed, live, arcade, maxRadius);
  // Each target's cell yaw, degrees (moving only).
  const cellYaw = new Float64Array(live);
  let nextId = 1;
  let lastHit = 0;
  let hits = 0;
  let shots = 0;
  let score = 0;

  /**
   * Arcade: the drift range of a target spawned now, from its radius at spawn (its largest; shrink
   * only makes it smaller). A bigger one gets the range of its own radius, capped as TargetMods caps
   * it; a normal or smaller one keeps the normal range, which already keeps it inside its cell.
   */
  const spawnRange = (a: Arcade): number => {
    const mul = a.spawnRule().sizeMul;
    if (mul <= 1) return moveRange;
    const r = p.radius * mul;
    return gridMoveRangeDeg(p, r < maxRadius ? r : maxRadius);
  };

  const place = (i: number, cell: number): void => {
    const target = list[i];
    cellOf[i] = cell;
    target.x = ((cell % cols) - (cols - 1) / 2) * spacingX;
    target.y = EYE.y + (Math.floor(cell / cols) - (rows - 1) / 2) * spacingY;
    target.r = p.radius;
    target.id = nextId++;
    if (mods.moving) cellYaw[i] = Math.atan2(-target.x, p.distance) * DEG;
    mods.spawn(i, arcade ? spawnRange(arcade) : moveRange);
    // Arcade: a tiny or big target has its size at once, not from the next tick.
    if (arcade) target.r = mods.radius(i, p.radius);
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
        lastHit = list[i].id;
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
    liveHits: () => hits,
    liveShots: () => shots,
    lastHitId: () => lastHit,
    result(durationMs: number): DrillResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score, hits, shots, accuracy };
    },
  };
}
