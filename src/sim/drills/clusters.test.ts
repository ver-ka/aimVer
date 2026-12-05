import { describe, expect, it } from 'vitest';
import { aimDir, anglesTo } from '../math';
import {
  CLUSTERS_CAP_MS,
  CLUSTERS_WAVES,
  DEFAULT_PARAMS,
  FLOOR_CLEARANCE,
  PARAM_BOUNDS,
  VIEW_PITCH_DEG,
  VIEW_YAW_DEG,
  angularRadiusDeg,
  clustersFit,
  minPitchDeg,
  resolveModifiers,
  resolveParams,
  roomGrid,
  waveRoom,
  type ClustersParams,
  type RoomGrid,
  type WaveRoom,
} from '../params';
import { mulberry32 } from '../rng';
import { Run } from '../run';
import { EYE, NO_MODIFIERS, TICK_MS, WALL, type RunConfig, type Target } from '../types';
import { clustersScore, planClusters, waveRadius } from './clusters';

const K = 0.01;
const cfg: RunConfig = { drill: 'clusters', seed: 13, durationMs: CLUSTERS_CAP_MS, degPerCount: K };
const defaults: ClustersParams = { total: 150, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 13 };
const EPS = 1e-9;
const DEG = 180 / Math.PI;

// The back wall as seen from the eye, from first principles: an edge h above (or below) the eye on the
// plane d ahead is at pitch atan(h cos(yaw) / d); the side edges are at yaw atan(halfWidth / d).
const WALL_D = EYE.z - WALL.z;
const WALL_YAW = Math.atan(WALL.halfWidth / WALL_D) * DEG;
/** A silhouette of angular radius `ang` spans this much yaw either side at the steepest pitch on the wall. */
const sideDeg = (ang: number) => Math.asin(Math.sin(ang / DEG) / Math.cos(Math.atan((WALL.height - EYE.y) / WALL_D))) * DEG;
const wallLowDeg = (ang: number, yaw: number) => -Math.atan((EYE.y * Math.cos((yaw + sideDeg(ang)) / DEG)) / WALL_D) * DEG + ang;
const wallHighDeg = (ang: number, yaw: number) => Math.atan(((WALL.height - EYE.y) * Math.cos((yaw + sideDeg(ang)) / DEG)) / WALL_D) * DEG - ang;

const room = (p: ClustersParams, k: number): WaveRoom => waveRoom(p, k, { ang: 0, yaw: 0, low: 0, high: 0 });
const grid = (p: ClustersParams, k: number): RoomGrid => roomGrid(room(p, k), { cols: 0, rows: 0, yawStep: 0, pitchStep: 0, yaw0: 0, pitch0: 0 });
/** The most targets per wave the wave with the least room holds. */
const capacity = (p: ClustersParams): number => Math.min(...[0, 1, 2].map((k) => grid(p, k).cols * grid(p, k).rows));
/** The largest total (a multiple of 3) these sizes fit. */
const fullTotal = (p: Partial<ClustersParams>): number => 3 * capacity({ ...defaults, ...p });

/**
 * Parameter sets that push waves towards their limits: the defaults, the most targets, one target a
 * wave, near, far and big, a thin strip, and waves exactly as full as their lattice allows.
 */
const SETS: Partial<ClustersParams>[] = [
  {},
  { total: 300, radius1: 0.1, radius2: 0.15, radius3: 0.05 },
  { total: 3 },
  { total: 60, distance: 6, radius1: 0.2, radius2: 0.3, radius3: 0.1 },
  { total: 30, radius1: 0.05, radius2: 0.05, radius3: 0.05, spreadYawDeg: 1, spreadPitchDeg: 1 },
  { total: 30, radius1: 1, radius2: 1, radius3: 1, distance: 16, spreadYawDeg: 35, spreadPitchDeg: 25 },
  { spreadPitchDeg: 1, total: fullTotal({ spreadPitchDeg: 1 }) },
  { total: fullTotal({}) },
  { total: fullTotal({ distance: 6, radius1: 0.3, radius2: 0.3, radius3: 0.3 }), distance: 6, radius1: 0.3, radius2: 0.3, radius3: 0.3 },
];

function aimAt(run: Run, target: Target, t: number): void {
  const a = anglesTo(target.x, target.y, target.z);
  run.move(t, Math.round(-(a.yaw - run.aim.yaw) / K), Math.round(-(a.pitch - run.aim.pitch) / K));
}

/** Hits the first listed target at t (moving there 1 ms before). */
function hitFirst(run: Run, t: number): boolean {
  aimAt(run, run.targets()[0], t - 1);
  return run.down(t);
}

/** A click straight up at t (moving there 1 ms before): always a miss. */
function miss(run: Run, t: number): boolean {
  run.move(t - 1, 0, -1e6);
  return run.down(t);
}

/** Angle between two target centres as seen from the eye, degrees. */
function angleBetween(a: Target, b: Target): number {
  const ax = a.x - EYE.x;
  const ay = a.y - EYE.y;
  const az = a.z - EYE.z;
  const bx = b.x - EYE.x;
  const by = b.y - EYE.y;
  const bz = b.z - EYE.z;
  const cos = (ax * bx + ay * by + az * bz) / (Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz));
  return (Math.acos(Math.min(1, cos)) * 180) / Math.PI;
}

const plan = (seed: number, params?: Partial<ClustersParams>) => planClusters(mulberry32(seed), resolveParams('clusters', params));

describe('clusters params', () => {
  it('holds the specified defaults: 150 in 3 waves of 0.30, 0.45 and 0.09 at 14, spread 22 by 13, a 120 s cap', () => {
    expect(DEFAULT_PARAMS.clusters).toEqual(defaults);
    expect(resolveParams('clusters')).toEqual(defaults);
    expect(CLUSTERS_CAP_MS).toBe(120000);
    expect(CLUSTERS_WAVES).toBe(3);
    expect(clustersFit(defaults)).toBe(true);
    // The defaults' spreads are within every wave's view and wall, so they are used as typed; below,
    // the wall's bottom edge (as seen, at the room's widest) is what stops a wave, not the floor.
    for (let k = 0; k < 3; k++) {
      const rm = room(defaults, k);
      expect(rm.yaw).toBe(22);
      expect(rm.high).toBe(13);
      expect(rm.low).toBeCloseTo(wallLowDeg(rm.ang, 22), 12);
      expect(rm.low).toBeGreaterThan(minPitchDeg(waveRadius(defaults, k), 14));
    }
    // Every wave still holds its 50 in its lattice: the large wave the least.
    expect(capacity(defaults)).toBe(72);
  });

  it('total is a whole multiple of 3 from 3 to 300, else the default', () => {
    expect(PARAM_BOUNDS.clusters.total).toEqual({ min: 3, max: 300, integer: true, multipleOf: 3 });
    for (const total of [3, 6, 60, 99, 150]) expect(resolveParams('clusters', { total }).total).toBe(total);
    for (const total of [0, 1, 2, 4, 37, 151, 301, 303, 7.5, NaN, Infinity]) expect(resolveParams('clusters', { total }).total).toBe(150);
  });

  it('resolves per field; a wave that does not fit resets the sizes and spreads, then total', () => {
    expect(resolveParams('clusters', { radius1: 0.04, radius2: 1.01, distance: 5, spreadYawDeg: 0.5 })).toEqual(defaults);
    // Bigger targets in fewer, smaller waves are kept.
    const big = { total: 30, radius1: 0.6, radius2: 0.9, radius3: 0.2, distance: 12, spreadYawDeg: 30, spreadPitchDeg: 15 };
    expect(resolveParams('clusters', big)).toEqual(big);
    // The same sizes in waves of 50 do not fit: sizes and spreads revert, the count stays.
    expect(clustersFit({ ...big, total: 150 })).toBe(false);
    expect(resolveParams('clusters', { ...big, total: 150 })).toEqual(defaults);
    expect(resolveParams('clusters', { ...big, total: 90 })).toEqual({ ...defaults, total: 90 });
    // More than the default sizes hold: total reverts too.
    const over = fullTotal({}) + 3;
    expect(clustersFit({ ...defaults, total: over })).toBe(false);
    expect(resolveParams('clusters', { total: over })).toEqual(defaults);
    expect(resolveParams('clusters', { total: over - 3 })).toEqual({ ...defaults, total: over - 3 });
    // Valid sizes and spreads with too many targets: only the count goes back.
    expect(clustersFit({ ...defaults, total: 300, spreadYawDeg: 30 })).toBe(false);
    expect(clustersFit({ ...defaults, spreadYawDeg: 30 })).toBe(true);
    expect(resolveParams('clusters', { total: 300, spreadYawDeg: 30 })).toEqual({ ...defaults, spreadYawDeg: 30 });
    expect(resolveParams('clusters', { total: 300, radius2: 0.55 })).toEqual({ ...defaults, radius2: 0.55 });
    // Small targets fit the most.
    const small = { total: 300, radius1: 0.1, radius2: 0.15, radius3: 0.05 };
    expect(resolveParams('clusters', small)).toEqual({ ...defaults, ...small });
    for (const set of SETS) {
      const once = resolveParams('clusters', set);
      expect(once).toEqual({ ...defaults, ...set, spreadYawDeg: once.spreadYawDeg, spreadPitchDeg: once.spreadPitchDeg });
      expect(clustersFit(once)).toBe(true);
      expect(resolveParams('clusters', once)).toEqual(once);
    }
  });

  it('every bound alone resolves to a set that fits and resolves to itself', () => {
    const bounds = PARAM_BOUNDS.clusters as Record<string, { min: number; max: number }>;
    for (const k of Object.keys(bounds)) {
      for (const v of [bounds[k].min, bounds[k].max]) {
        const p = resolveParams('clusters', { [k]: v });
        expect(clustersFit(p)).toBe(true);
        expect(resolveParams('clusters', p)).toEqual(p);
      }
    }
    // The small end of every size, and the far end of distance, are kept with the other defaults.
    for (const k of ['radius1', 'radius2', 'radius3']) expect(resolveParams('clusters', { [k]: 0.05 })).toEqual({ ...defaults, [k]: 0.05 });
    expect(resolveParams('clusters', { distance: 16 })).toEqual({ ...defaults, distance: 16 });
  });

  it('reduces the spreads to the most any wave can use, which moves no target', () => {
    for (const set of [{}, { distance: 6, radius1: 0.5, radius2: 0.5, radius3: 0.5, total: 30 }, { radius1: 1, radius2: 1, radius3: 1, total: 9, distance: 7 }]) {
      expect(resolveParams('clusters', set)).toMatchObject(set);
      const wide = resolveParams('clusters', { ...set, spreadYawDeg: 35, spreadPitchDeg: 25 });
      const angs = [0, 1, 2].map((k) => angularRadiusDeg(waveRadius(wide, k), wide.distance));
      const yawOf = (ang: number) => Math.min(VIEW_YAW_DEG - ang, WALL_YAW - sideDeg(ang));
      const yaw = Math.max(...angs.map(yawOf));
      expect(wide.spreadYawDeg).toBeCloseTo(Math.min(35, yaw), 12);
      // Each wave's pitch room at the yaw it keeps: up to the view or the wall's top, down to the floor or the wall's bottom.
      const pitch = Math.max(
        ...angs.map((ang, k) => {
          const y = Math.min(wide.spreadYawDeg, yawOf(ang));
          return Math.max(Math.min(VIEW_PITCH_DEG - ang, wallHighDeg(ang, y)), -Math.max(minPitchDeg(waveRadius(wide, k), wide.distance), wallLowDeg(ang, y)));
        }),
      );
      expect(wide.spreadPitchDeg).toBeCloseTo(Math.min(25, pitch), 12);
      expect(wide.spreadYawDeg).toBeLessThan(35);
      expect(wide.spreadPitchDeg).toBeLessThan(25);
      expect(resolveParams('clusters', wide)).toEqual(wide);
      for (let seed = 1; seed <= 4; seed++) {
        const typed = { ...wide, spreadYawDeg: 35, spreadPitchDeg: 25 };
        expect(planClusters(mulberry32(seed), wide)).toEqual(planClusters(mulberry32(seed), typed));
      }
    }
    // Big targets near the eye: the wall's sides cap the yaw spread further in.
    expect(resolveParams('clusters', { radius1: 1, radius2: 1, radius3: 1, total: 9, distance: 7, spreadYawDeg: 35 }).spreadYawDeg).toBeLessThan(
      resolveParams('clusters', { total: 9, spreadYawDeg: 35 }).spreadYawDeg,
    );
  });

  it('has no modifiers: any given are ignored', () => {
    expect(resolveModifiers('clusters', { lifetimeMs: 600, shrinkTo: 0.5, moveDegPerSec: 10, suddenDeath: true })).toEqual(NO_MODIFIERS);
    const a = new Run(cfg);
    const b = new Run({ ...cfg, modifiers: { lifetimeMs: 300, suddenDeath: true } });
    for (let t = 10; t < 3000; t += 10) {
      a.advance(t);
      b.advance(t);
    }
    expect(b.targets()).toEqual(a.targets());
    expect(b.finished).toBe(false);
  });
});

describe('clusters layout', () => {
  it('3 waves of total / 3, ids fresh, one size per wave, on the sphere at distance', () => {
    for (const set of SETS) {
      const p = resolveParams('clusters', set);
      const { waves } = plan(5, set);
      expect(waves).toHaveLength(3);
      waves.forEach((w, k) => {
        expect(w).toHaveLength(p.total / 3);
        for (const tg of w) {
          expect(tg.r).toBe(waveRadius(p, k));
          expect(Math.hypot(tg.x - EYE.x, tg.y - EYE.y, tg.z - EYE.z)).toBeCloseTo(p.distance, 9);
        }
      });
      const ids = waves.flat().map((x) => x.id);
      expect(ids).toEqual(ids.map((_, i) => i + 1));
    }
  });

  it('sizes in order: medium, large, small', () => {
    const { waves } = plan(3);
    expect(waves.map((w) => w[0].r)).toEqual([0.3, 0.45, 0.09]);
    expect(waves[1][0].r).toBeGreaterThan(waves[0][0].r);
    expect(waves[2][0].r).toBeLessThan(waves[0][0].r);
    expect(waves.map((w) => w.length)).toEqual([50, 50, 50]);
    // Custom sizes keep their own order.
    expect(plan(3, { radius1: 0.2, radius2: 0.1, radius3: 0.4 }).waves.map((w) => w[0].r)).toEqual([0.2, 0.1, 0.4]);
  });

  it('is deterministic per seed', () => {
    const waves = (seed: number, set?: Partial<ClustersParams>) => plan(seed, set).waves.map((w) => w.map((x) => ({ ...x })));
    for (const set of SETS) expect(waves(13, set)).toEqual(waves(13, set));
    expect(waves(14)).not.toEqual(waves(13));
    const a = new Run(cfg).targets().map((x) => ({ ...x }));
    expect(new Run(cfg).targets()).toEqual(a);
    expect(a).toEqual(waves(13)[0]);
    const play = () => {
      const run = new Run(cfg);
      let t = 0;
      for (let i = 0; i < 80; i++) hitFirst(run, (t += 37));
      return { targets: run.targets().map((x) => ({ ...x })), result: run.result() };
    };
    expect(play()).toEqual(play());
  });

  it('no two targets of a wave overlap: centres keep at least two angular radii (touching is fine)', () => {
    let worst = Infinity;
    let worstWorld = Infinity;
    let pairs = 0;
    for (const set of SETS) {
      const p = resolveParams('clusters', set);
      for (let seed = 1; seed <= 10; seed++) {
        for (const w of plan(seed, set).waves) {
          const sep = 2 * angularRadiusDeg(w[0].r, p.distance);
          for (let i = 0; i < w.length; i++) {
            for (let j = 0; j < i; j++) {
              worst = Math.min(worst, angleBetween(w[i], w[j]) - sep);
              worstWorld = Math.min(worstWorld, Math.hypot(w[i].x - w[j].x, w[i].y - w[j].y, w[i].z - w[j].z) - 2 * w[i].r);
              pairs++;
            }
          }
        }
      }
    }
    expect(worst).toBeGreaterThanOrEqual(-EPS);
    expect(worstWorld).toBeGreaterThanOrEqual(-EPS);
    expect(pairs).toBeGreaterThan(100000);
  });

  it('a wave the pushes cannot clear takes random points of its lattice: none overlap, all in its room', () => {
    // Found by search: waves exactly as full as their lattice, where pushing pairs apart gets stuck.
    for (const [set, seed, k] of [[{ spreadPitchDeg: 2, total: 72 }, 10, 1], [{ radius1: 0.4, radius2: 0.4, radius3: 0.4, distance: 6, total: 54 }, 47, 0]] as const) {
      const p = resolveParams('clusters', set);
      expect(p).toMatchObject(set);
      const g = grid(p, k);
      expect(g.cols * g.rows).toBe(p.total / 3);
      const w = plan(seed, set).waves[k];
      const seen = new Set<number>();
      for (const tg of w) {
        const a = anglesTo(tg.x, tg.y, tg.z);
        const col = (a.yaw - g.yaw0) / g.yawStep;
        const row = (a.pitch - g.pitch0) / g.pitchStep;
        expect(Math.abs(col - Math.round(col))).toBeLessThan(1e-6);
        expect(Math.abs(row - Math.round(row))).toBeLessThan(1e-6);
        seen.add(Math.round(row) * g.cols + Math.round(col));
      }
      expect(seen.size).toBe(w.length);
      const sep = 2 * angularRadiusDeg(w[0].r, p.distance);
      for (let i = 0; i < w.length; i++) for (let j = 0; j < i; j++) expect(angleBetween(w[i], w[j])).toBeGreaterThanOrEqual(sep);
      const rm = room(p, k);
      for (const tg of w) {
        const a = anglesTo(tg.x, tg.y, tg.z);
        expect(Math.abs(a.yaw)).toBeLessThanOrEqual(rm.yaw + EPS);
        expect(a.pitch).toBeGreaterThanOrEqual(rm.low - EPS);
        expect(a.pitch).toBeLessThanOrEqual(rm.high + EPS);
      }
    }
  });

  it('keeps every target in view, above the floor, before the wall and within its spread', () => {
    const worst = { yaw: Infinity, pitch: Infinity, low: Infinity, floor: Infinity, wall: Infinity, spreadYaw: Infinity, spreadPitch: Infinity };
    let checked = 0;
    for (const set of SETS) {
      const p = resolveParams('clusters', set);
      for (let seed = 1; seed <= 10; seed++) {
        for (const w of plan(seed, set).waves) {
          for (const tg of w) {
            const ang = angularRadiusDeg(tg.r, p.distance);
            const a = anglesTo(tg.x, tg.y, tg.z);
            worst.yaw = Math.min(worst.yaw, VIEW_YAW_DEG - ang - Math.abs(a.yaw));
            worst.pitch = Math.min(worst.pitch, VIEW_PITCH_DEG - ang - Math.abs(a.pitch));
            worst.low = Math.min(worst.low, a.pitch - minPitchDeg(tg.r, p.distance));
            worst.floor = Math.min(worst.floor, tg.y - tg.r - FLOOR_CLEARANCE);
            worst.wall = Math.min(worst.wall, 17.5 - Math.abs(tg.z) - tg.r);
            worst.spreadYaw = Math.min(worst.spreadYaw, p.spreadYawDeg - Math.abs(a.yaw));
            worst.spreadPitch = Math.min(worst.spreadPitch, p.spreadPitchDeg - Math.abs(a.pitch));
            checked++;
          }
        }
      }
    }
    for (const margin of Object.values(worst)) expect(margin).toBeGreaterThanOrEqual(-EPS);
    expect(checked).toBeGreaterThan(9000);
  });

  it('shows every target of every wave wholly against the back wall: its outline, seen from the eye, inside the wall', () => {
    // The outline is where the sight lines graze the sphere; each sampled point is carried along its
    // sight line to the wall's plane and must land inside the wall's rectangle.
    const SAMPLES = 48;
    const worst = { left: Infinity, right: Infinity, bottom: Infinity, top: Infinity };
    let checked = 0;
    const check = (tg: Target): void => {
      const vx = tg.x - EYE.x;
      const vy = tg.y - EYE.y;
      const vz = tg.z - EYE.z;
      const d2 = vx * vx + vy * vy + vz * vz;
      const d = Math.sqrt(d2);
      // The tangent circle: centred on the sight line at d - r^2 / d, radius r * sqrt(d^2 - r^2) / d.
      const k = 1 - (tg.r * tg.r) / d2;
      const rho = (tg.r * Math.sqrt(d2 - tg.r * tg.r)) / d;
      // Two unit vectors square to the sight line.
      let ax = -vz;
      let ay = 0;
      let az = vx;
      let al = Math.hypot(ax, ay, az);
      if (al < 1e-9) {
        ax = 1;
        al = 1;
      }
      ax /= al;
      ay /= al;
      az /= al;
      const bx = (vy * az - vz * ay) / d;
      const by = (vz * ax - vx * az) / d;
      const bz = (vx * ay - vy * ax) / d;
      for (let i = 0; i < SAMPLES; i++) {
        const c = Math.cos((2 * Math.PI * i) / SAMPLES);
        const s = Math.sin((2 * Math.PI * i) / SAMPLES);
        const px = vx * k + rho * (c * ax + s * bx);
        const py = vy * k + rho * (c * ay + s * by);
        const pz = vz * k + rho * (c * az + s * bz);
        const t = (WALL.z - EYE.z) / pz;
        const x = EYE.x + t * px;
        const y = EYE.y + t * py;
        worst.left = Math.min(worst.left, x + WALL.halfWidth);
        worst.right = Math.min(worst.right, WALL.halfWidth - x);
        worst.bottom = Math.min(worst.bottom, y);
        worst.top = Math.min(worst.top, WALL.height - y);
      }
      checked++;
    };
    for (let seed = 1; seed <= 200; seed++) for (const w of plan(seed).waves) for (const tg of w) check(tg);
    for (const set of SETS) for (let seed = 1; seed <= 20; seed++) for (const w of plan(seed, set).waves) for (const tg of w) check(tg);
    // The widest spreads every size can take, near and far.
    for (const set of [{}, { distance: 6, radius1: 0.5, radius2: 0.5, radius3: 0.5, total: 30 }, { radius1: 1, radius2: 1, radius3: 1, total: 9, distance: 16 }, { radius1: 0.05, radius2: 0.05, radius3: 0.05, total: 300, distance: 6 }]) {
      for (let seed = 1; seed <= 20; seed++) for (const w of plan(seed, { ...set, spreadYawDeg: 35, spreadPitchDeg: 25 }).waves) for (const tg of w) check(tg);
    }
    for (const margin of Object.values(worst)) expect(margin).toBeGreaterThanOrEqual(-EPS);
    // The defaults reach close to the wall's bottom edge.
    expect(worst.bottom).toBeLessThan(0.05);
    expect(checked).toBeGreaterThan(30000);
  }, 20000); // slow by design (over 30 000 targets, 48 points each): about 1.3 s alone, over 6 s beside the database suites

  it('scatters each wave over most of the wall; medium and large targets come close together', () => {
    for (let seed = 1; seed <= 20; seed++) {
      plan(seed).waves.forEach((w, k) => {
        const rm = room(defaults, k);
        const yaws = w.map((tg) => anglesTo(tg.x, tg.y, tg.z).yaw);
        const pitches = w.map((tg) => anglesTo(tg.x, tg.y, tg.z).pitch);
        expect(Math.max(...yaws) - Math.min(...yaws)).toBeGreaterThan(0.8 * 2 * rm.yaw);
        expect(Math.max(...pitches) - Math.min(...pitches)).toBeGreaterThan(0.7 * (rm.high - rm.low));
        if (k === 2) return;
        // Not a lattice: some pair of the medium or large targets within half a diameter of touching.
        let closest = Infinity;
        for (let i = 0; i < w.length; i++) for (let j = 0; j < i; j++) closest = Math.min(closest, angleBetween(w[i], w[j]) / (2 * rm.ang));
        expect(closest).toBeLessThan(1.5);
      });
    }
  });

  it('shows the next wave the moment the last target of the current wave is hit', () => {
    const run = new Run(cfg);
    const first = run.targets().map((x) => x.id);
    expect(first).toHaveLength(50);
    let t = 0;
    for (let i = 0; i < 49; i++) {
      expect(hitFirst(run, (t += 40))).toBe(true);
      expect(run.targets()).toHaveLength(49 - i);
      for (const x of run.targets()) expect(first).toContain(x.id);
    }
    // Time alone never brings the next wave.
    run.advance(t + 5000);
    expect(run.targets()).toHaveLength(1);
    expect(hitFirst(run, (t += 5040))).toBe(true);
    const next = run.targets();
    expect(next).toHaveLength(50);
    for (const x of next) expect(x.id).toBeGreaterThan(Math.max(...first));
    expect(next[0].r).toBe(0.45);
    for (let i = 0; i < 50; i++) hitFirst(run, (t += 40));
    expect(run.targets()).toHaveLength(50);
    expect(run.targets()[0].r).toBe(0.09);
    expect(run.result().hits).toBe(100);
  });

  it('returns the same target objects and wave arrays: nothing is built while playing', () => {
    const run = new Run(cfg);
    const pl = plan(cfg.seed);
    expect(run.targets()).toEqual(pl.waves[0]);
    const wave = run.targets();
    const objs = [...wave];
    let t = 0;
    for (let i = 0; i < 10; i++) hitFirst(run, (t += 30));
    expect(run.targets()).toBe(wave);
    for (const x of run.targets()) expect(objs).toContain(x);
  });
});

describe('clusters run and score', () => {
  it('scores round(10 hits - 5 misses - 10 per second), half up, never below 0', () => {
    // The clip check: 150 hits, 1 miss, 34.3 s.
    expect(clustersScore(150, 1, 34300)).toBe(1152);
    expect(clustersScore(0, 0, 0)).toBe(0);
    expect(clustersScore(1, 0, 0)).toBe(10);
    expect(clustersScore(1, 0, 500)).toBe(5);
    expect(clustersScore(1, 1, 500)).toBe(0);
    expect(clustersScore(1, 0, 1200)).toBe(0);
    expect(clustersScore(150, 0, 120000)).toBe(300);
    expect(clustersScore(10, 3, 1234)).toBe(Math.round(100 - 15 - 12.34));
    // Half a point rounds up.
    expect(clustersScore(1, 0, 450)).toBe(6);
    expect(clustersScore(2, 1, 1050)).toBe(5);
    for (const [h, m, ms] of [[150, 7, 41234], [57, 20, 120000], [3, 9, 777], [149, 2, 99998]]) {
      expect(clustersScore(h, m, ms)).toBe(Math.max(0, Math.round(10 * h - 5 * m - (10 * ms) / 1000)));
    }
  });

  it('the clip: 150 hits and 1 miss, the last kill at 34.3 s, scores 1152', () => {
    const run = new Run(cfg);
    expect(miss(run, 300)).toBe(false);
    for (let i = 0; i < 149; i++) expect(hitFirst(run, 400 + i * 200)).toBe(true);
    expect(hitFirst(run, 34300)).toBe(true);
    expect(run.finished).toBe(true);
    expect(run.result()).toEqual({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, score: 1152, hits: 150, shots: 151, accuracy: 150 / 151, endedAtMs: 34300 });
    expect(run.liveScore()).toBe(1152);
  });

  it('ends at kill 150 with the score to then: endedAtMs records when, no targets are left, later input is ignored', () => {
    const run = new Run(cfg);
    let t = 0;
    let misses = 0;
    for (let i = 0; i < 150; i++) {
      if (i % 15 === 7) {
        expect(miss(run, (t += 41))).toBe(false);
        misses++;
      }
      expect(run.finished).toBe(false);
      expect(hitFirst(run, (t += 97))).toBe(true);
    }
    expect(run.finished).toBe(true);
    expect(run.targets()).toHaveLength(0);
    const r = run.result();
    expect(misses).toBe(10);
    expect(r.endedAtMs).toBe(Math.floor(t / TICK_MS) * TICK_MS);
    expect(r).toMatchObject({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, hits: 150, shots: 160, accuracy: 150 / 160 });
    expect(r.score).toBe(Math.round(1500 - 50 - r.endedAtMs / 100));
    expect(r.score).toBe(clustersScore(150, 10, r.endedAtMs));
    expect(run.liveScore()).toBe(r.score);
    expect(run.down(t + 50)).toBe(false);
    run.advance(CLUSTERS_CAP_MS);
    expect(run.result()).toEqual(r);
    expect(run.liveScore()).toBe(r.score);

    // A custom count: 3 waves of 4.
    const small = new Run({ ...cfg, params: { total: 12 } });
    t = 0;
    const sizes: number[] = [];
    for (let i = 0; i < 12; i++) {
      if (i % 4 === 0) sizes.push(small.targets().length);
      hitFirst(small, (t += 51));
    }
    expect(sizes).toEqual([4, 4, 4]);
    expect(small.finished).toBe(true);
    expect(small.result().endedAtMs).toBe(Math.floor(t / TICK_MS) * TICK_MS);
  });

  it('ends at the 120 s cap when the count is not reached, whatever the planned length, scored at the cap', () => {
    for (const durationMs of [CLUSTERS_CAP_MS, 200000]) {
      const run = new Run({ ...cfg, durationMs });
      let t = 0;
      for (let i = 0; i < 149; i++) hitFirst(run, (t += 50));
      miss(run, (t += 50));
      run.advance(durationMs + 1000);
      expect(run.finished).toBe(true);
      const r = run.result();
      expect(r).toMatchObject({ hits: 149, shots: 150, endedAtMs: CLUSTERS_CAP_MS, durationMs });
      // 1490 - 5 - 1200
      expect(r.score).toBe(285);
      expect(run.liveScore()).toBe(285);
    }
    // Floored at 0.
    const slow = new Run(cfg);
    for (let i = 0; i < 10; i++) hitFirst(slow, 100 + i * 100);
    for (let i = 0; i < 10; i++) miss(slow, 2000 + i * 10);
    slow.advance(CLUSTERS_CAP_MS);
    expect(slow.result()).toMatchObject({ hits: 10, shots: 20, score: 0, endedAtMs: CLUSTERS_CAP_MS });
    const idle = new Run(cfg);
    idle.advance(CLUSTERS_CAP_MS);
    expect(idle.finished).toBe(true);
    expect(idle.result()).toMatchObject({ hits: 0, shots: 0, accuracy: 0, score: 0, endedAtMs: CLUSTERS_CAP_MS });
    // A shorter planned length (the e2e override) ends the run there instead, scored to then.
    const short = new Run({ ...cfg, durationMs: 5000 });
    for (let i = 0; i < 8; i++) hitFirst(short, 200 + i * 100);
    short.advance(5000);
    expect(short.result()).toMatchObject({ endedAtMs: 5000, hits: 8, score: 30 });
  });

  it('the live score falls between hits, tick by tick, and jumps 10 on a hit and 5 down on a miss', () => {
    const run = new Run(cfg);
    expect(run.liveScore()).toBe(0);
    hitFirst(run, 100);
    hitFirst(run, 200);
    hitFirst(run, 300);
    // 30 - 3
    expect(run.liveScore()).toBe(27);
    let prev = run.liveScore();
    let falls = 0;
    for (let t = 302; t <= 3000; t += 2) {
      run.advance(t);
      const s = run.liveScore();
      expect(s).toBeLessThanOrEqual(prev);
      if (s < prev) falls++;
      expect(s).toBe(clustersScore(3, 0, t));
      prev = s;
    }
    expect(falls).toBe(27);
    expect(run.liveScore()).toBe(0);
    hitFirst(run, 3500);
    // 40 - 35 = 5, never the drained total below zero.
    expect(run.liveScore()).toBe(5);
    expect(hitFirst(run, 3600)).toBe(true);
    expect(run.liveScore()).toBe(14);
    expect(miss(run, 3700)).toBe(false);
    expect(run.liveScore()).toBe(8);
    // Reading it changes nothing.
    for (let i = 0; i < 5; i++) expect(run.liveScore()).toBe(8);
  });

  it('a miss leaves the targets alone, and the live counts follow every shot', () => {
    const run = new Run(cfg);
    const before = run.targets().map((x) => ({ ...x }));
    expect(miss(run, 20)).toBe(false);
    expect(run.targets()).toEqual(before);
    expect(run.liveHits()).toBe(0);
    expect(run.liveShots()).toBe(1);
    expect(hitFirst(run, 40)).toBe(true);
    expect(run.liveHits()).toBe(1);
    expect(run.liveShots()).toBe(2);
    const dir = aimDir(run.aim, { x: 0, y: 0, z: 0 });
    expect(run.targets().every((x) => Math.hypot(x.x - EYE.x - dir.x * 14, x.y - EYE.y - dir.y * 14, x.z - EYE.z - dir.z * 14) > x.r)).toBe(true);
  });
});
