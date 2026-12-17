import { describe, expect, it } from 'vitest';
import { EYE, WALL, aimDir, type Vec3 } from '../sim';
import { FLOOR_HALF, FLOOR_LIFT, MISS_HOLD_MS, MISS_MS, MISS_OPACITY, WALL_LIFT, missOpacity, missSpot, type MissSpot } from './miss';

const spot = (yaw: number, pitch: number): { s: MissSpot; dir: Vec3 } => {
  const dir = aimDir({ yaw, pitch }, { x: 0, y: 0, z: 0 });
  return { s: missSpot(dir, { x: 0, y: 0, z: 0, dist: 0, surface: 'sky' }), dir };
};

/** The spot lies on the ray from the eye along dir, `dist` from the eye. */
const onRay = (s: MissSpot, dir: Vec3): void => {
  const dx = s.x - EYE.x;
  const dy = s.y - EYE.y;
  const dz = s.z - EYE.z;
  const d = Math.hypot(dx, dy, dz);
  expect(s.dist).toBeCloseTo(d, 9);
  expect(dx / d).toBeCloseTo(dir.x, 9);
  expect(dy / d).toBeCloseTo(dir.y, 9);
  expect(dz / d).toBeCloseTo(dir.z, 9);
};

describe('missSpot', () => {
  it('straight ahead lands on the back wall, just in front of it', () => {
    const { s, dir } = spot(0, 0);
    expect(s.surface).toBe('wall');
    expect(s.z).toBe(WALL.z + WALL_LIFT);
    expect(s.x).toBeCloseTo(EYE.x, 9);
    expect(s.y).toBeCloseTo(EYE.y, 9);
    onRay(s, dir);
  });

  it('a wall hit is exactly along the ray', () => {
    const { s, dir } = spot(20, 10);
    expect(s.surface).toBe('wall');
    onRay(s, dir);
  });

  it('low enough lands on the floor in front of the wall', () => {
    const { s, dir } = spot(0, -30);
    expect(s.surface).toBe('floor');
    expect(s.y).toBe(FLOOR_LIFT);
    expect(s.z).toBeGreaterThan(WALL.z);
    onRay(s, dir);
  });

  it('above the wall is sky, at the back wall distance', () => {
    const { s, dir } = spot(0, 60);
    expect(s.surface).toBe('sky');
    expect(s.dist).toBeCloseTo(EYE.z - WALL.z, 9);
    onRay(s, dir);
  });

  it("past the wall's side, level, is sky", () => {
    const { s, dir } = spot(80, 0);
    expect(s.surface).toBe('sky');
    onRay(s, dir);
  });

  it("past the wall's side, downward, is floor while on the floor", () => {
    const { s, dir } = spot(60, -20);
    expect(s.surface).toBe('floor');
    expect(Math.abs(s.x)).toBeLessThanOrEqual(FLOOR_HALF);
    onRay(s, dir);
  });

  it('writes into out and returns it', () => {
    const out: MissSpot = { x: 0, y: 0, z: 0, dist: 0, surface: 'sky' };
    expect(missSpot(aimDir({ yaw: 0, pitch: 0 }, { x: 0, y: 0, z: 0 }), out)).toBe(out);
  });
});

describe('missOpacity', () => {
  it('holds, then fades linearly to 0 at MISS_MS', () => {
    expect(MISS_HOLD_MS).toBe(400);
    expect(MISS_MS).toBe(1000);
    expect(missOpacity(0)).toBe(MISS_OPACITY);
    expect(missOpacity(MISS_HOLD_MS)).toBe(MISS_OPACITY);
    expect(missOpacity(700)).toBeCloseTo(MISS_OPACITY * 0.5, 12);
    expect(missOpacity(MISS_MS)).toBe(0);
    expect(missOpacity(-1)).toBe(0);
  });
});
