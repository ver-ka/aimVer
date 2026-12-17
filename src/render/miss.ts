// Miss marks: where a missed shot lands and how its mark fades. Pure, so the arena's pooled meshes only copy these numbers.

import { EYE, WALL, type Vec3 } from '../sim';

/** A mark's whole life in ms: full strength for MISS_HOLD_MS, then linearly to nothing. */
export const MISS_MS = 1000;
export const MISS_HOLD_MS = 400;
export const MISS_OPACITY = 0.9;
export const MISS_POOL = 8;
/** A mark's size across on screen, in CSS pixels, at any distance. */
export const MISS_PX = 8;
/** How far a mark sits off the back wall (over the grid, frame and turn marker) and off the floor (over its grid). */
export const WALL_LIFT = 0.08;
export const FLOOR_LIFT = 0.03;
/** The floor plane's half-size: it spans |x|, |z| <= FLOOR_HALF. */
export const FLOOR_HALF = 30;

export type MissSurface = 'wall' | 'floor' | 'sky';

export interface MissSpot {
  x: number;
  y: number;
  z: number;
  /** From the eye to the spot. */
  dist: number;
  surface: MissSurface;
}

const SKY_DIST = EYE.z - WALL.z;

/**
 * Where a shot along `dir` (a unit vector from the eye) is marked: on the back wall where it meets
 * it, else on the floor, else in the sky at the back wall's distance. Every spot is on the ray, so
 * the mark sits under the crosshair as it was. Writes into `out`; allocation-free.
 */
export function missSpot(dir: Vec3, out: MissSpot): MissSpot {
  let t = -1;
  if (dir.z < 0) {
    const tw = (WALL.z + WALL_LIFT - EYE.z) / dir.z;
    const x = EYE.x + dir.x * tw;
    const y = EYE.y + dir.y * tw;
    if (Math.abs(x) <= WALL.halfWidth && y >= 0 && y <= WALL.height) {
      t = tw;
      out.surface = 'wall';
    }
  }
  if (t < 0 && dir.y < 0) {
    const tf = (FLOOR_LIFT - EYE.y) / dir.y;
    const x = EYE.x + dir.x * tf;
    const z = EYE.z + dir.z * tf;
    if (Math.abs(x) <= FLOOR_HALF && Math.abs(z) <= FLOOR_HALF) {
      t = tf;
      out.surface = 'floor';
    }
  }
  if (t < 0) {
    t = SKY_DIST;
    out.surface = 'sky';
  }
  out.x = EYE.x + dir.x * t;
  out.y = EYE.y + dir.y * t;
  out.z = EYE.z + dir.z * t;
  if (out.surface === 'wall') out.z = WALL.z + WALL_LIFT;
  else if (out.surface === 'floor') out.y = FLOOR_LIFT;
  out.dist = t;
  return out;
}

/** MISS_OPACITY until MISS_HOLD_MS, then linearly to 0 at MISS_MS; 0 outside [0, MISS_MS). */
export function missOpacity(age: number): number {
  if (age < 0 || age >= MISS_MS) return 0;
  if (age <= MISS_HOLD_MS) return MISS_OPACITY;
  return (MISS_OPACITY * (MISS_MS - age)) / (MISS_MS - MISS_HOLD_MS);
}
