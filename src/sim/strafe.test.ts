import { describe, expect, it } from 'vitest';
import { angularRadiusDeg } from './params';
import { aimDir } from './math';
import { mulberry32 } from './rng';
import { SPAWN_GAP_DEG, StrafeLine, laneCount, lanePitchDeg, strafeFits, type LanedStrafeParams, type StrafeParams } from './strafe';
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
          if (k % 250 === 0) s.respawn(Math.floor(pick() * p.count), (pick() * 2 - 1) * p.rangeYawDeg, 0);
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
      s.respawn(1, 5, 0);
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
      s.respawn(2, 0, 0);
      for (let j = 0; j < 4; j++) if (j !== 2) expect(Math.abs(s.yaw[2] - s.yaw[j])).toBeGreaterThanOrEqual(2 * a);
      return s.yaw[2];
    };
    expect(run()).toBe(run());
  });

  it('is deterministic', () => {
    const mk = (): StrafeLine => {
      const s = new StrafeLine({ ...def, count: 5 }, mulberry32(11));
      for (let k = 1; k <= 10000; k++) { s.step(); if (k % 300 === 0) s.respawn(k % 5, 3, 0); }
      return s;
    };
    expect(Array.from(mk().yaw)).toEqual(Array.from(mk().yaw));
  });

  it('strafeFits', () => {
    expect(strafeFits(def)).toBe(true);
    expect(strafeFits({ count: 6, radius: 0.8, distance: 8, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 8, minSpawnDeg: 10 })).toBe(false);
  });
});

const laned: LanedStrafeParams = { ...def, lanes: 3, laneGapDeg: 6 };
const laneOf = (s: StrafeLine): number[] => Array.from(s.lane);
/** The 2D angle (degrees) between two directions given as yaw and pitch. */
function angleBetween(y1: number, p1: number, y2: number, p2: number): number {
  const a = { yaw: y1, pitch: p1 };
  const b = { yaw: y2, pitch: p2 };
  const da = { x: 0, y: 0, z: 0 };
  const db = { x: 0, y: 0, z: 0 };
  aimDir(a, da);
  aimDir(b, db);
  return (Math.acos(Math.min(1, Math.max(-1, da.x * db.x + da.y * db.y + da.z * db.z))) * 180) / Math.PI;
}

describe('StrafeLine lanes', () => {
  it('lane k of L has pitch (k - (L - 1) / 2) * laneGapDeg', () => {
    expect(laneCount(laned)).toBe(3);
    expect([0, 1, 2].map((k) => lanePitchDeg(laned, k))).toEqual([-6, 0, 6]);
    expect([0, 1, 2, 3].map((k) => lanePitchDeg({ ...def, lanes: 4, laneGapDeg: 5 }, k))).toEqual([-7.5, -2.5, 2.5, 7.5]);
    // no lanes: one lane at eye level
    expect(laneCount(def)).toBe(1);
    expect(lanePitchDeg(def, 0)).toBe(0);
  });

  it('the starting targets take one lane each, at that lane\'s height', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const s = new StrafeLine(laned, mulberry32(seed));
      expect(laneOf(s).sort()).toEqual([0, 1, 2]);
      s.targets.forEach((t, i) => {
        const pitch = lanePitchDeg(laned, s.lane[i]);
        expect(Math.abs(t.y - (EYE.y + Math.sin((pitch * Math.PI) / 180) * laned.distance))).toBeLessThan(EPS);
      });
    }
    // seeded order: not always the same lane first
    const firsts = new Set<number>();
    for (let seed = 1; seed <= 50; seed++) firsts.add(new StrafeLine(laned, mulberry32(seed)).lane[0]);
    expect(firsts.size).toBe(3);
  });

  it('every target keeps its lane\'s pitch for 20000 ticks; same-lane targets never come within 2a', () => {
    const p = { ...laned, count: 5 };
    const a = aOf(p);
    const s = new StrafeLine(p, mulberry32(1));
    let sharedYaw = false;
    for (let k = 1; k <= 20000; k++) {
      s.step();
      if (k % 400 === 0) s.respawn(k % 5, 0, 0);
      for (let i = 0; i < 5; i++) {
        const pitch = lanePitchDeg(p, s.lane[i]);
        expect(Math.abs(s.targets[i].y - (EYE.y + Math.sin((pitch * Math.PI) / 180) * p.distance))).toBeLessThan(EPS);
        for (let j = i + 1; j < 5; j++) {
          if (s.lane[i] === s.lane[j]) {
            if (Math.abs(s.yaw[i] - s.yaw[j]) < 2 * a - EPS) throw new Error(`overlap tick ${k}`);
          } else if (Math.abs(s.yaw[i] - s.yaw[j]) < 2 * a) sharedYaw = true;
        }
      }
    }
    // targets in different lanes are free to share a yaw
    expect(sharedYaw).toBe(true);
  });

  it('a respawn leaves the dead target\'s lane when there is more than one', () => {
    const s = new StrafeLine(laned, mulberry32(7));
    for (let n = 0; n < 500; n++) {
      const i = n % 3;
      const before = s.lane[i];
      s.respawn(i, 0, 0);
      expect(s.lane[i]).not.toBe(before);
      expect(s.lane[i]).toBeGreaterThanOrEqual(0);
      expect(s.lane[i]).toBeLessThan(3);
      s.step();
    }
  });

  it('with one lane, a respawn stays in lane 0 and the line is exactly as without lanes', () => {
    const one: LanedStrafeParams = { ...def, count: 4, lanes: 1, laneGapDeg: 6 };
    const plain = { ...def, count: 4 };
    const x = new StrafeLine(one, mulberry32(3));
    const y = new StrafeLine(plain, mulberry32(3));
    for (let k = 1; k <= 5000; k++) {
      x.step();
      y.step();
      if (k % 150 === 0) {
        x.respawn(k % 4, 2, 0);
        y.respawn(k % 4, 2, 0);
      }
      expect(Array.from(x.yaw)).toEqual(Array.from(y.yaw));
    }
    expect(laneOf(x)).toEqual([0, 0, 0, 0]);
    expect(x.targets.map((t) => [t.x, t.y, t.z])).toEqual(y.targets.map((t) => [t.x, t.y, t.z]));
  });

  it('a respawn is at least minSpawnDeg (2D) from the aim whenever the scan finds a spot', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const s = new StrafeLine(laned, mulberry32(seed));
      const aimYaw = ((seed % 9) - 4) * 4;
      const aimPitch = ((seed % 5) - 2) * 3;
      const i = seed % 3;
      s.respawn(i, aimYaw, aimPitch);
      const pitch = lanePitchDeg(laned, s.lane[i]);
      expect(angleBetween(s.yaw[i], pitch, aimYaw, aimPitch), `seed ${seed}`).toBeGreaterThanOrEqual(laned.minSpawnDeg - 1e-9);
    }
  });

  it('a respawn is placed clear of same-lane targets even when the other lanes are crowded', () => {
    const p: LanedStrafeParams = { ...def, count: 6, lanes: 2, laneGapDeg: 8, minSpawnDeg: 20 };
    const a = aOf(p);
    for (let seed = 1; seed <= 200; seed++) {
      const s = new StrafeLine(p, mulberry32(seed));
      for (let k = 0; k < 30; k++) {
        s.respawn(k % 6, 0, 0);
        for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
          if (s.lane[i] === s.lane[j]) expect(Math.abs(s.yaw[i] - s.yaw[j]), `seed ${seed} k ${k}`).toBeGreaterThanOrEqual(2 * a - EPS);
        }
      }
    }
  });

  it('is deterministic', () => {
    const mk = (): StrafeLine => {
      const s = new StrafeLine({ ...laned, count: 5 }, mulberry32(11));
      for (let k = 1; k <= 10000; k++) { s.step(); if (k % 300 === 0) s.respawn(k % 5, 3, 1); }
      return s;
    };
    expect(Array.from(mk().yaw)).toEqual(Array.from(mk().yaw));
    expect(laneOf(mk())).toEqual(laneOf(mk()));
  });
});
