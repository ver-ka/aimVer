import { describe, expect, it } from 'vitest';
import { FlickField } from './field';
import { aimDir, anglesTo } from './math';
import { DEFAULT_PARAMS, angularRadiusDeg, flickFits, flickGrid, flickRoom, minPitchDeg, resolveParams, viewPitchLimitDeg, viewYawLimitDeg, type SwitchFlickParams } from './params';
import { mulberry32 } from './rng';
import { SPAWN_GAP_DEG } from './strafe';
import { EYE, type Target, type Vec3 } from './types';

const def: SwitchFlickParams = DEFAULT_PARAMS.switchflick;
const EPS = 1e-6;
const DEG = 180 / Math.PI;

/** The angle (degrees) between two target centres, seen from the eye. */
function between(a: Target, b: Target): number {
  const va = { x: a.x - EYE.x, y: a.y - EYE.y, z: a.z - EYE.z };
  const vb = { x: b.x - EYE.x, y: b.y - EYE.y, z: b.z - EYE.z };
  const dot = (va.x * vb.x + va.y * vb.y + va.z * vb.z) / (Math.hypot(va.x, va.y, va.z) * Math.hypot(vb.x, vb.y, vb.z));
  return Math.acos(Math.min(1, Math.max(-1, dot))) * DEG;
}

/** The angle between target `t`'s centre and the aim (yaw, pitch). */
function fromAim(t: Target, yaw: number, pitch: number): number {
  const d: Vec3 = aimDir({ yaw, pitch }, { x: 0, y: 0, z: 0 });
  const len = Math.hypot(t.x - EYE.x, t.y - EYE.y, t.z - EYE.z);
  const dot = (d.x * (t.x - EYE.x) + d.y * (t.y - EYE.y) + d.z * (t.z - EYE.z)) / len;
  return Math.acos(Math.min(1, Math.max(-1, dot))) * DEG;
}

function inRoom(p: SwitchFlickParams, t: Target): void {
  const room = flickRoom(p, { yaw: 0, low: 0, high: 0 });
  const a = anglesTo(t.x, t.y, t.z);
  expect(Math.abs(a.yaw)).toBeLessThanOrEqual(room.yaw + EPS);
  expect(a.pitch).toBeGreaterThanOrEqual(room.low - EPS);
  expect(a.pitch).toBeLessThanOrEqual(room.high + EPS);
  expect(Math.abs(a.yaw)).toBeLessThanOrEqual(Math.min(p.spreadYawDeg, viewYawLimitDeg(p.radius, p.distance)) + EPS);
  expect(a.pitch).toBeGreaterThanOrEqual(minPitchDeg(p.radius, p.distance) - EPS);
  expect(a.pitch).toBeLessThanOrEqual(viewPitchLimitDeg(p.radius, p.distance) + EPS);
  expect(Math.hypot(t.x - EYE.x, t.y - EYE.y, t.z - EYE.z)).toBeCloseTo(p.distance, 9);
}

describe('FlickField', () => {
  it('places count targets in the spread, apart, with ids 1..count', () => {
    const w = 2 * angularRadiusDeg(def.radius, def.distance);
    for (let seed = 1; seed <= 100; seed++) {
      const f = new FlickField(def, mulberry32(seed));
      expect(f.targets.length).toBe(3);
      f.targets.forEach((t, i) => {
        expect(t.id).toBe(i + 1);
        expect(t.r).toBe(def.radius);
        inRoom(def, t);
      });
      for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(between(f.targets[i], f.targets[j])).toBeGreaterThanOrEqual(w + SPAWN_GAP_DEG - EPS);
    }
  });

  it('500 seeded respawns at the defaults: in the spread, apart, minSpawnDeg from the aim', () => {
    const w = 2 * angularRadiusDeg(def.radius, def.distance);
    const f = new FlickField(def, mulberry32(7));
    const pick = mulberry32(99);
    for (let k = 0; k < 500; k++) {
      const i = k % 3;
      // The aim on the target being replaced, as a kill has it, or anywhere in the spread.
      const a = k % 2 === 0 ? anglesTo(f.targets[i].x, f.targets[i].y, f.targets[i].z) : { yaw: (pick() * 2 - 1) * 20, pitch: (pick() * 2 - 1) * 7 };
      const before = f.targets[i].id;
      f.respawn(i, a.yaw, a.pitch);
      expect(f.targets[i].id).toBeGreaterThan(before);
      inRoom(def, f.targets[i]);
      expect(fromAim(f.targets[i], a.yaw, a.pitch), `k ${k}`).toBeGreaterThanOrEqual(def.minSpawnDeg - EPS);
      for (let j = 0; j < 3; j++) if (j !== i) expect(between(f.targets[i], f.targets[j]), `k ${k}`).toBeGreaterThanOrEqual(w + SPAWN_GAP_DEG - EPS);
    }
  });

  it('a still field: only a respawn changes a target', () => {
    const f = new FlickField(def, mulberry32(3));
    const snap = f.targets.map((t) => ({ ...t }));
    f.respawn(1, 0, 0);
    expect(f.targets[0]).toEqual(snap[0]);
    expect(f.targets[2]).toEqual(snap[2]);
    expect(f.targets[1]).not.toEqual(snap[1]);
  });

  it('the smallest spread with the largest count and radius: lowered until it fits, and 500 respawns never overlap', () => {
    const p = resolveParams('switchflick', { count: 6, radius: 0.8, distance: 8, spreadYawDeg: 4, spreadPitchDeg: 2 });
    expect(p.count).toBeLessThan(6);
    expect(flickFits(p)).toBe(true);
    // Lowered only as far as needed.
    if (p.count > 1) expect(flickFits({ ...p, count: p.count + 1 })).toBe(false);
    const w = 2 * angularRadiusDeg(p.radius, p.distance);
    const f = new FlickField(p, mulberry32(5));
    const pick = mulberry32(6);
    for (let i = 0; i < p.count; i++) for (let j = i + 1; j < p.count; j++) expect(between(f.targets[i], f.targets[j])).toBeGreaterThanOrEqual(w - EPS);
    for (let k = 0; k < 500; k++) {
      const i = k % p.count;
      f.respawn(i, (pick() * 2 - 1) * 10, (pick() * 2 - 1) * 5);
      inRoom(p, f.targets[i]);
      for (let a = 0; a < p.count; a++) for (let b = a + 1; b < p.count; b++) expect(between(f.targets[a], f.targets[b]), `k ${k}`).toBeGreaterThanOrEqual(w - EPS);
    }
  });

  it('never overlaps across the editor edges, counts lowered to fit', () => {
    for (const count of [2, 4, 6]) {
      for (const radius of [0.2, 0.45, 0.8]) {
        for (const distance of [8, 14, 16]) {
          for (const [spreadYawDeg, spreadPitchDeg] of [[4, 2], [8, 3], [12, 5], [20, 7.5], [35, 25]]) {
            const p = resolveParams('switchflick', { count, radius, distance, spreadYawDeg, spreadPitchDeg, minSpawnDeg: 20 });
            const w = 2 * angularRadiusDeg(p.radius, p.distance);
            for (let seed = 1; seed <= 6; seed++) {
              const f = new FlickField(p, mulberry32(seed));
              const pick = mulberry32(seed + 100);
              for (let k = 0; k < 60; k++) {
                f.respawn(Math.floor(pick() * p.count), (pick() * 2 - 1) * 20, (pick() * 2 - 1) * 8);
                for (let a = 0; a < p.count; a++) for (let b = a + 1; b < p.count; b++) {
                  if (between(f.targets[a], f.targets[b]) < w - EPS) throw new Error(`overlap ${JSON.stringify(p)} seed ${seed} k ${k}`);
                }
              }
            }
          }
        }
      }
    }
  });

  it('adversarial: count - 1 gap-clear targets blocking the lattice never leave the last respawn touching', () => {
    const settings: Partial<SwitchFlickParams>[] = [
      { count: 5, radius: 0.79, distance: 11.29, spreadYawDeg: 10, spreadPitchDeg: 6.5 },
      { count: 6, radius: 0.5, distance: 12, spreadYawDeg: 20, spreadPitchDeg: 10 },
      { count: 4, radius: 0.8, distance: 8, spreadYawDeg: 14, spreadPitchDeg: 8 },
      { count: 6, radius: 0.3, distance: 16, spreadYawDeg: 12, spreadPitchDeg: 6 },
      { count: 3, radius: 0.8, distance: 8, spreadYawDeg: 12, spreadPitchDeg: 5 },
    ];
    for (const set of settings) {
      const p = { ...resolveParams('switchflick', { ...set, minSpawnDeg: 0 }) };
      const room = flickRoom(p, { yaw: 0, low: 0, high: 0 });
      const g = flickGrid(p, room, { cols: 0, rows: 0, yawStep: 0, pitchStep: 0 });
      const w = 2 * angularRadiusDeg(p.radius, p.distance);
      // The others sit at lattice cell centres (each blocks the 4 corners), then every try of the last one lands on the first.
      const spots: number[][] = [];
      for (let c = 0; c + 1 < g.cols && spots.length < p.count - 1; c++) for (let r = 0; r + 1 < g.rows && spots.length < p.count - 1; r++) spots.push([-room.yaw + (c + 0.5) * g.yawStep, room.low + (r + 0.5) * g.pitchStep]);
      // Every lattice point can be blocked by count - 1 others only if the lattice is smaller than the fit rule's 4 (count - 1) + 1.
      expect(g.cols * g.rows, JSON.stringify(p)).toBeGreaterThanOrEqual(4 * p.count - 3);
      if (p.count - 1 > spots.length) continue;
      const draws: number[] = [];
      for (const [y, q] of spots) draws.push((y / room.yaw + 1) / 2, (q - room.low) / (room.high - room.low));
      const first = [draws[0], draws[1]];
      let k = 0;
      const rng = (): number => (k < draws.length ? draws[k++] : first[k++ % 2 === 0 ? 0 : 1]);
      const f = new FlickField(p, rng);
      for (let n = 0; n < 3; n++) {
        f.respawn(p.count - 1, 0, 0);
        for (let a = 0; a < p.count; a++) for (let b = a + 1; b < p.count; b++) expect(between(f.targets[a], f.targets[b]), JSON.stringify(p)).toBeGreaterThanOrEqual(w + SPAWN_GAP_DEG - EPS);
      }
    }
  });

  it('falls back deterministically when no try is valid', () => {
    const p = { ...def, minSpawnDeg: 20, spreadYawDeg: 8 };
    const run = (): number[] => {
      const f = new FlickField(p, mulberry32(5));
      f.respawn(1, 0, 0);
      return [f.targets[1].x, f.targets[1].y, f.targets[1].z];
    };
    expect(run()).toEqual(run());
  });

  it('is deterministic', () => {
    const mk = (): number[] => {
      const f = new FlickField({ ...def, count: 5 }, mulberry32(11));
      for (let k = 0; k < 300; k++) f.respawn(k % 5, 3, 1);
      return f.targets.flatMap((t) => [t.id, t.x, t.y, t.z]);
    };
    expect(mk()).toEqual(mk());
  });

  it('flickFits: a grid of 2a + gap over the spread holds count + 1 cells; one always fits', () => {
    expect(flickFits(def)).toBe(true);
    expect(flickFits({ ...def, count: 6, radius: 0.8, distance: 8, spreadYawDeg: 4, spreadPitchDeg: 2 })).toBe(false);
    expect(flickFits({ ...def, count: 1, radius: 0.8, distance: 8, spreadYawDeg: 4, spreadPitchDeg: 2 })).toBe(true);
    const p = { ...def, radius: 0.8, distance: 8, spreadYawDeg: 30, spreadPitchDeg: 12 };
    const g = flickGrid(p, flickRoom(p, { yaw: 0, low: 0, high: 0 }), { cols: 0, rows: 0, yawStep: 0, pitchStep: 0 });
    const cells = g.cols * g.rows;
    expect(cells).toBeGreaterThan(2);
    expect(flickFits({ ...p, count: 3 })).toBe(cells >= 9);
    expect(flickFits({ ...p, count: Math.floor((cells + 3) / 4) })).toBe(true);
    expect(flickFits({ ...p, count: Math.floor((cells + 3) / 4) + 1 })).toBe(false);
  });
});
