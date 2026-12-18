import { describe, expect, it } from 'vitest';
import { angularRadiusDeg } from './params';
import { mulberry32 } from './rng';
import { SPAWN_GAP_DEG, StrafeLine, strafeFits, type StrafeParams } from './strafe';
import { EYE, TICK_MS } from './types';

const def: StrafeParams = { count: 3, radius: 0.45, distance: 14, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 22, minSpawnDeg: 10 };
const aOf = (p: StrafeParams): number => angularRadiusDeg(p.radius, p.distance);
const EPS = 1e-9;

/** A line with hand-set yaws and per-tick velocities (degrees). */
function built(p: StrafeParams, yaws: number[], vels: number[]): StrafeLine {
  const s = new StrafeLine(p, mulberry32(1));
  yaws.forEach((y, i) => { s.yaw[i] = y; (s as unknown as { vel: Float64Array }).vel[i] = vels[i]; });
  (s as unknown as { sortOrder(): void }).sortOrder();
  return s;
}
const velOf = (s: StrafeLine, i: number): number => (s as unknown as { vel: Float64Array }).vel[i];

describe('StrafeLine', () => {
  it('places count targets at pitch 0, non-touching, inside ±rangeYawDeg', () => {
    const a = aOf(def);
    for (let seed = 1; seed <= 50; seed++) {
      const s = new StrafeLine(def, mulberry32(seed));
      expect(s.targets.length).toBe(3);
      s.targets.forEach((t, i) => {
        expect(Math.abs(t.y - EYE.y)).toBeLessThan(EPS);
        expect(Math.abs(s.yaw[i])).toBeLessThanOrEqual(def.rangeYawDeg);
        expect(t.id).toBe(i + 1);
      });
      for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(Math.abs(s.yaw[i] - s.yaw[j])).toBeGreaterThanOrEqual(2 * a);
    }
  });

  it('moves at constant speed in a straight line until a bounce', () => {
    const p = { ...def, count: 1, minSpeedDegPerSec: 20, maxSpeedDegPerSec: 20, rangeYawDeg: 5 };
    const s = new StrafeLine(p, mulberry32(3));
    const d = (20 * TICK_MS) / 1000;
    let prev = s.yaw[0];
    const dir = Math.sign(velOf(s, 0));
    let bounced = false;
    for (let k = 0; k < 2000; k++) {
      s.step();
      const dy = s.yaw[0] - prev;
      if (!bounced && Math.abs(s.yaw[0]) < p.rangeYawDeg) expect(dy).toBeCloseTo(dir * d, 9);
      if (Math.abs(s.yaw[0]) === p.rangeYawDeg) {
        bounced = true;
        expect(Math.sign(velOf(s, 0))).toBe(-Math.sign(s.yaw[0]));
      }
      expect(Math.abs(s.yaw[0])).toBeLessThanOrEqual(p.rangeYawDeg);
      prev = s.yaw[0];
    }
    expect(bounced).toBe(true);
  });

  it('never overlaps after any tick', () => {
    const big = { count: 6, radius: 0.8, distance: 8, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 0, minSpawnDeg: 10 };
    const a = aOf(big);
    big.rangeYawDeg = Math.floor((6 * (2 * a + SPAWN_GAP_DEG)) / 2 * 100) / 100 + 0.01;
    expect(strafeFits(big)).toBe(true);
    const sets: StrafeParams[] = [big, def, { ...def, count: 6, maxSpeedDegPerSec: 40 }];
    for (const p of sets) {
      const ar = aOf(p);
      for (let seed = 1; seed <= 200; seed++) {
        const rng = mulberry32(seed);
        const pick = mulberry32(seed + 9999);
        const s = new StrafeLine(p, rng);
        for (let k = 1; k <= 30000; k++) {
          s.step();
          if (k % 250 === 0) s.respawn(Math.floor(pick() * p.count), (pick() * 2 - 1) * p.rangeYawDeg);
          for (let i = 0; i < p.count; i++) {
            if (Math.abs(s.yaw[i]) > p.rangeYawDeg) throw new Error(`out of range seed ${seed} tick ${k}`);
            for (let j = i + 1; j < p.count; j++) if (Math.abs(s.yaw[i] - s.yaw[j]) < 2 * ar - EPS) throw new Error(`overlap seed ${seed} tick ${k}`);
          }
        }
      }
    }
  }, 120000);

  it('head-on bounce reverses both; catch-up exchanges speeds', () => {
    const a = aOf(def);
    const h = built({ ...def, count: 2 }, [0, 2 * a + 0.04], [0.05, -0.05]);
    h.step();
    expect(velOf(h, 0)).toBe(-0.05);
    expect(velOf(h, 1)).toBe(0.05);
    expect(h.yaw[1] - h.yaw[0]).toBeCloseTo(2 * a, 12);
    const c = built({ ...def, count: 2 }, [0, 2 * a + 0.02], [0.08, 0.02]);
    c.step();
    expect(velOf(c, 0)).toBe(0.02);
    expect(velOf(c, 1)).toBe(0.08);
    expect(c.yaw[1] - c.yaw[0]).toBeCloseTo(2 * a, 12);
  });

  it('respawn keeps minSpawnDeg from the aim and SPAWN_GAP_DEG from live targets when there is room', () => {
    const a = aOf(def);
    for (let seed = 1; seed <= 100; seed++) {
      const s = new StrafeLine(def, mulberry32(seed));
      const before = s.targets[1].id;
      s.respawn(1, 5);
      expect(s.targets[1].id).toBeGreaterThan(before);
      expect(Math.abs(s.yaw[1] - 5)).toBeGreaterThanOrEqual(def.minSpawnDeg);
      for (const j of [0, 2]) expect(Math.abs(s.yaw[1] - s.yaw[j])).toBeGreaterThanOrEqual(2 * a + SPAWN_GAP_DEG);
    }
  });

  it('falls back deterministically when there is none', () => {
    const p = { ...def, count: 4, rangeYawDeg: 8, minSpawnDeg: 30 };
    const a = aOf(p);
    const run = (): number => {
      const s = new StrafeLine(p, mulberry32(5));
      s.respawn(2, 0);
      for (let j = 0; j < 4; j++) if (j !== 2) expect(Math.abs(s.yaw[2] - s.yaw[j])).toBeGreaterThanOrEqual(2 * a);
      return s.yaw[2];
    };
    expect(run()).toBe(run());
  });

  it('is deterministic', () => {
    const mk = (): StrafeLine => {
      const s = new StrafeLine({ ...def, count: 5 }, mulberry32(11));
      for (let k = 1; k <= 10000; k++) { s.step(); if (k % 300 === 0) s.respawn(k % 5, 3); }
      return s;
    };
    expect(Array.from(mk().yaw)).toEqual(Array.from(mk().yaw));
  });

  it('strafeFits', () => {
    expect(strafeFits(def)).toBe(true);
    expect(strafeFits({ count: 6, radius: 0.8, distance: 8, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 8, minSpawnDeg: 10 })).toBe(false);
  });
});
