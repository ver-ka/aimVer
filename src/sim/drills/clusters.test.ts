import { describe, expect, it } from 'vitest';
import { CLUSTER_GAP, fitCluster, hexPoints } from '../hexfit';
import { aimDir, anglesTo } from '../math';
import {
  CLUSTERS_CAP_MS,
  DEFAULT_PARAMS,
  FLOOR_CLEARANCE,
  PARAM_BOUNDS,
  VIEW_PITCH_DEG,
  VIEW_YAW_DEG,
  angularRadiusDeg,
  clusterFits,
  minPitchDeg,
  resolveModifiers,
  resolveParams,
  waveRoom,
  type ClustersParams,
} from '../params';
import { mulberry32 } from '../rng';
import { Run } from '../run';
import { EYE, NO_MODIFIERS, TICK_MS, type RunConfig, type Target } from '../types';
import { clustersScore, planClusters, waveRadius } from './clusters';

const K = 0.01;
const cfg: RunConfig = { drill: 'clusters', seed: 13, durationMs: CLUSTERS_CAP_MS, degPerCount: K };
const defaults: ClustersParams = { total: 150, perWave: 25, startRadius: 0.22, endRadius: 0.08, clusterDeg: 12, distance: 14, spreadYawDeg: 16, spreadPitchDeg: 9 };
const EPS = 1e-9;

/** Parameter sets that push waves towards their limits: dense, wide, near, far, growing, a partial last wave. */
const SETS: Partial<ClustersParams>[] = [
  {},
  { perWave: 40, startRadius: 0.5, endRadius: 0.05, clusterDeg: 2 },
  { perWave: 40, clusterDeg: 15, distance: 16, spreadYawDeg: 35, spreadPitchDeg: 25 },
  { distance: 6, spreadPitchDeg: 25 },
  { startRadius: 0.05, endRadius: 0.5, total: 120, perWave: 30 },
  { total: 37, perWave: 10, spreadPitchDeg: 1, spreadYawDeg: 1 },
  { perWave: 2, clusterDeg: 15, startRadius: 0.5, endRadius: 0.5, distance: 6 },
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

/** The most yaw and pitch spread any wave of `p` can use (each wave's own room, see waveRoom). */
function maxRoom(p: ClustersParams): { yaw: number; pitch: number } {
  const fit = { sep: 0, step: 0, jitter: 0, extent: 0 };
  const room = { extent: 0, yaw: 0, low: 0, high: 0 };
  let yaw = -Infinity;
  let pitch = -Infinity;
  for (let k = 0; k < Math.ceil(p.total / p.perWave); k++) {
    waveRoom(p, k, fit, room);
    yaw = Math.max(yaw, room.yaw);
    pitch = Math.max(pitch, room.high, -room.low);
  }
  return { yaw, pitch };
}

describe('clusters', () => {
  it('holds the specified defaults, and every bound alone fits with the other defaults', () => {
    expect(DEFAULT_PARAMS.clusters).toEqual(defaults);
    expect(CLUSTERS_CAP_MS).toBe(120000);
    const bounds = PARAM_BOUNDS.clusters as Record<string, { min: number; max: number }>;
    const room = maxRoom(defaults);
    for (const k of Object.keys(bounds)) {
      for (const v of [bounds[k].min, bounds[k].max]) {
        // A spread past what any wave can use is kept at that.
        const kept = k === 'spreadYawDeg' ? Math.min(v, room.yaw) : k === 'spreadPitchDeg' ? Math.min(v, room.pitch) : v;
        expect(resolveParams('clusters', { [k]: v })).toEqual({ ...defaults, [k]: kept });
      }
    }
    // The defaults' spreads are within every wave's room.
    expect(room.yaw).toBeGreaterThan(defaults.spreadYawDeg);
    expect(room.pitch).toBeGreaterThan(defaults.spreadPitchDeg);
  });

  it('reduces the spreads to the most any wave can use, which moves no wave', () => {
    for (const set of [{}, { clusterDeg: 4 }, { perWave: 40, clusterDeg: 15, distance: 16 }, { distance: 6 }, { total: 37, perWave: 10, startRadius: 0.05, endRadius: 0.5 }]) {
      const wide = resolveParams('clusters', { ...set, spreadYawDeg: 35, spreadPitchDeg: 25 });
      const room = maxRoom(wide);
      expect(wide.spreadYawDeg).toBe(Math.min(35, Math.max(1, room.yaw)));
      expect(wide.spreadPitchDeg).toBe(Math.min(25, Math.max(1, room.pitch)));
      expect(resolveParams('clusters', wide)).toEqual(wide);
      for (let seed = 1; seed <= 6; seed++) {
        // The same layout as with the spreads as typed.
        const typed = { ...wide, spreadYawDeg: 35, spreadPitchDeg: 25 };
        expect(planClusters(mulberry32(seed), wide)).toEqual(planClusters(mulberry32(seed), typed));
      }
    }
    // Below the room, a spread is kept as typed.
    expect(resolveParams('clusters', { spreadYawDeg: 20, spreadPitchDeg: 12 })).toEqual({ ...defaults, spreadYawDeg: 20, spreadPitchDeg: 12 });
  });

  it('a kills edit never resets the other fields: the fit takes perWave targets whatever total is', () => {
    // 40 targets of 0.5 at distance 6 do not fit, even when total would hold fewer than 40.
    const big = { perWave: 40, startRadius: 0.5, endRadius: 0.5, distance: 6 };
    expect(clusterFits({ ...defaults, ...big, total: 10 })).toBe(false);
    for (const total of [10, 15, 39, 40, 500]) {
      expect(resolveParams('clusters', { ...big, total })).toEqual({ ...defaults, total });
    }
    // A fitting set keeps every field at every total.
    const fits = { perWave: 40, startRadius: 0.3, endRadius: 0.1, clusterDeg: 15, distance: 12, spreadYawDeg: 10, spreadPitchDeg: 4 };
    for (const total of [10, 15, 39, 40, 41, 150, 500]) {
      expect(resolveParams('clusters', { ...fits, total })).toEqual({ ...fits, total });
    }
  });

  it('resolves params per field, and falls back as a group when the largest wave cannot fit', () => {
    expect(resolveParams('clusters', { total: 9.5, perWave: 41, startRadius: 0.04, clusterDeg: NaN, distance: 5 })).toEqual(defaults);
    // Targets may grow over the run as well as shrink.
    expect(resolveParams('clusters', { startRadius: 0.1, endRadius: 0.3 })).toEqual({ ...defaults, startRadius: 0.1, endRadius: 0.3 });
    // 40 targets of radius 0.5 at distance 6 need a cluster far wider than the view: the group reverts, the rest stays.
    const tooBig = { total: 200, perWave: 40, startRadius: 0.5, endRadius: 0.4, clusterDeg: 10, distance: 6, spreadYawDeg: 20, spreadPitchDeg: 4 };
    expect(clusterFits(tooBig)).toBe(false);
    expect(resolveParams('clusters', tooBig)).toEqual({ ...defaults, total: 200, spreadYawDeg: 20, spreadPitchDeg: 4 });
    for (const set of SETS) {
      const once = resolveParams('clusters', set);
      expect(clusterFits(once)).toBe(true);
      expect(resolveParams('clusters', once)).toEqual(once);
    }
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

  it('is deterministic per seed', () => {
    const waves = (seed: number) => plan(seed).waves.map((w) => w.map((x) => ({ ...x })));
    expect(waves(13)).toEqual(waves(13));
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

  it('waves: perWave each, the last holding what is left of total, ids fresh, one size per wave', () => {
    for (const set of SETS) {
      const p = resolveParams('clusters', set);
      const { waves } = plan(5, set);
      expect(waves).toHaveLength(Math.ceil(p.total / p.perWave));
      expect(waves.reduce((n, w) => n + w.length, 0)).toBe(p.total);
      waves.forEach((w, k) => {
        expect(w).toHaveLength(k < waves.length - 1 ? p.perWave : p.total - k * p.perWave);
        for (const tg of w) {
          expect(tg.r).toBe(w[0].r);
          expect(Math.hypot(tg.x - EYE.x, tg.y - EYE.y, tg.z - EYE.z)).toBeCloseTo(p.distance, 9);
        }
      });
      const ids = waves.flat().map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('fits a wave to about half the lattice sites when the cluster holds 2n, else to n, else grows the cluster', () => {
    const fit = { sep: 0, step: 0, jitter: 0, extent: 0 };
    const cases = { half: 0, full: 0, grown: 0 };
    for (const ang of [0.2, 0.33, 0.6, 0.9, 1.31, 2]) {
      for (const n of [1, 2, 7, 13, 25, 31, 40]) {
        for (const clusterDeg of [2, 4, 7, 12, 15]) {
          fitCluster(ang, n, clusterDeg, fit);
          expect(fit.sep).toBeCloseTo(2 * ang * (1 + CLUSTER_GAP), 12);
          expect(fit.jitter).toBeCloseTo((fit.step - fit.sep) / 2, 12);
          const room = hexPoints(fit.sep, clusterDeg);
          if (room < n) {
            cases.grown++;
            expect(fit.step).toBe(fit.sep);
            expect(hexPoints(fit.sep, fit.extent)).toBeGreaterThanOrEqual(n);
            expect(hexPoints(fit.sep, fit.extent * 0.999)).toBeLessThan(n);
            continue;
          }
          const sites = room >= 2 * n ? 2 * n : n;
          if (sites === 2 * n) cases.half++;
          else cases.full++;
          expect(fit.extent).toBe(clusterDeg);
          expect(hexPoints(fit.step, clusterDeg)).toBeGreaterThanOrEqual(sites);
          // The largest such spacing (up to the cluster's whole width).
          if (fit.step < 2 * clusterDeg + fit.sep) expect(hexPoints(fit.step * 1.001, clusterDeg)).toBeLessThan(sites);
        }
      }
    }
    expect(Math.min(cases.half, cases.full, cases.grown)).toBeGreaterThan(5);
    // The defaults' first wave: 25 of 55 sites, so a loose group with jitter.
    fitCluster(angularRadiusDeg(0.22, 14), 25, 12, fit);
    expect(hexPoints(fit.step, fit.extent)).toBe(55);
    expect(fit.extent).toBe(12);
    expect(fit.jitter).toBeGreaterThan(0.5);
  });

  it('no two targets of a wave overlap: centres keep their angular diameter plus a gap', () => {
    // Smallest margins seen (negative = broken), so the pair loop makes no assertions.
    const worst = { lattice: Infinity, gap: Infinity, touch: Infinity };
    // The lattice keeps (1 + CLUSTER_GAP) diameters in yaw and pitch; on the sphere that shrinks by at most cos(28 deg).
    const sphere = 0.999 * (1 + CLUSTER_GAP) * Math.cos((VIEW_PITCH_DEG * Math.PI) / 180);
    let pairs = 0;
    for (const set of SETS) {
      const p = resolveParams('clusters', set);
      for (let seed = 1; seed <= 12; seed++) {
        for (const w of plan(seed, set).waves) {
          const diameter = 2 * angularRadiusDeg(w[0].r, p.distance);
          for (let i = 0; i < w.length; i++) {
            for (let j = 0; j < i; j++) {
              const angle = angleBetween(w[i], w[j]);
              worst.lattice = Math.min(worst.lattice, angle - diameter * sphere);
              worst.gap = Math.min(worst.gap, angle - diameter * 1.05);
              worst.touch = Math.min(worst.touch, Math.hypot(w[i].x - w[j].x, w[i].y - w[j].y, w[i].z - w[j].z) - 2 * w[i].r);
              pairs++;
            }
          }
        }
      }
    }
    for (const margin of Object.values(worst)) expect(margin).toBeGreaterThan(0);
    expect(pairs).toBeGreaterThan(20000);
  });

  it('shrinks geometrically from startRadius on the first wave to endRadius on the last, rounded to 1e-6', () => {
    const { waves } = plan(3);
    expect(waves).toHaveLength(6);
    const ratio = Math.pow(0.08 / 0.22, 1 / 5);
    waves.forEach((w, k) => {
      expect(w[0].r).toBeCloseTo(0.22 * Math.pow(ratio, k), 6);
      expect(Math.abs(w[0].r * 1e6 - Math.round(w[0].r * 1e6))).toBeLessThan(1e-6);
      expect(waveRadius(defaults, k)).toBe(w[0].r);
      if (k > 0) expect(w[0].r / waves[k - 1][0].r).toBeCloseTo(ratio, 5);
    });
    expect(waves.map((w) => w[0].r)).toEqual([0.22, 0.179703, 0.146788, 0.119901, 0.097939, 0.08]);
    // One wave only: the start size.
    expect(plan(3, { total: 20, perWave: 25 }).waves.map((w) => w[0].r)).toEqual([0.22]);
  });

  it('shows the next wave the moment the last target of the current wave is hit', () => {
    const run = new Run(cfg);
    const first = run.targets().map((x) => x.id);
    expect(first).toHaveLength(25);
    let t = 0;
    for (let i = 0; i < 24; i++) {
      expect(hitFirst(run, (t += 40))).toBe(true);
      expect(run.targets()).toHaveLength(24 - i);
      for (const x of run.targets()) expect(first).toContain(x.id);
    }
    expect(hitFirst(run, (t += 40))).toBe(true);
    const next = run.targets();
    expect(next).toHaveLength(25);
    for (const x of next) expect(x.id).toBeGreaterThan(Math.max(...first));
    expect(next[0].r).toBeCloseTo(waveRadius(defaults, 1), 15);
    expect(run.result().hits).toBe(25);
  });

  it('centres each new cluster at least one cluster across from the previous one when there is room', () => {
    let checked = 0;
    // Sets with room for it: smaller clusters, or the widest spreads.
    for (const set of [{ clusterDeg: 4 }, { clusterDeg: 6 }, { spreadYawDeg: 35, spreadPitchDeg: 25 }]) {
      for (let seed = 1; seed <= 40; seed++) {
        const pl = plan(seed, set);
        for (let k = 1; k < pl.waves.length; k++) {
          const gap = Math.hypot(pl.yaw[k] - pl.yaw[k - 1], pl.pitch[k] - pl.pitch[k - 1]);
          expect(gap).toBeGreaterThanOrEqual(pl.extent[k] + pl.extent[k - 1] - EPS);
          checked++;
        }
      }
    }
    expect(checked).toBe(3 * 40 * 5);
    // The defaults leave room for it in most wave changes; the rest keep the farthest try.
    let met = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const pl = plan(seed);
      for (let k = 1; k < pl.waves.length; k++) {
        if (Math.hypot(pl.yaw[k] - pl.yaw[k - 1], pl.pitch[k] - pl.pitch[k - 1]) >= pl.extent[k] + pl.extent[k - 1] - EPS) met++;
      }
    }
    expect(met).toBeGreaterThanOrEqual(0.75 * 40 * 5);
    // Every target lies within its wave's extent of its centre.
    const pl = plan(8);
    pl.waves.forEach((w, k) => {
      for (const tg of w) {
        const a = anglesTo(tg.x, tg.y, tg.z);
        expect(Math.hypot(a.yaw - pl.yaw[k], a.pitch - pl.pitch[k])).toBeLessThanOrEqual(pl.extent[k] + EPS);
      }
    });
  });

  it('with no room for a far centre, still places every wave (the farthest try)', () => {
    const pl = plan(2, { spreadYawDeg: 1, spreadPitchDeg: 1, total: 100 });
    expect(pl.waves).toHaveLength(4);
    for (const w of pl.waves) expect(w).toHaveLength(25);
  });

  it('keeps every target in view, above the floor and before the wall, across waves and seeds', () => {
    const worst = { yaw: Infinity, pitch: Infinity, low: Infinity, floor: Infinity, wall: Infinity };
    let checked = 0;
    for (const set of SETS) {
      const p = resolveParams('clusters', set);
      for (let seed = 1; seed <= 12; seed++) {
        for (const w of plan(seed, set).waves) {
          for (const tg of w) {
            const ang = angularRadiusDeg(tg.r, p.distance);
            const a = anglesTo(tg.x, tg.y, tg.z);
            worst.yaw = Math.min(worst.yaw, VIEW_YAW_DEG - ang - Math.abs(a.yaw));
            worst.pitch = Math.min(worst.pitch, VIEW_PITCH_DEG - ang - Math.abs(a.pitch));
            worst.low = Math.min(worst.low, a.pitch - minPitchDeg(tg.r, p.distance));
            worst.floor = Math.min(worst.floor, tg.y - tg.r - FLOOR_CLEARANCE);
            worst.wall = Math.min(worst.wall, 17.5 - Math.abs(tg.z) - tg.r);
            checked++;
          }
        }
      }
    }
    for (const margin of Object.values(worst)) expect(margin).toBeGreaterThanOrEqual(-EPS);
    expect(checked).toBeGreaterThan(5000);
  });

  it('ends at total kills: endedAtMs records when, no targets are left, later input is ignored', () => {
    const run = new Run(cfg);
    let t = 0;
    for (let i = 0; i < 149; i++) expect(hitFirst(run, (t += 43))).toBe(true);
    expect(run.finished).toBe(false);
    expect(hitFirst(run, (t += 43))).toBe(true);
    expect(run.finished).toBe(true);
    expect(run.targets()).toHaveLength(0);
    const r = run.result();
    expect(r.endedAtMs).toBe(Math.floor(t / TICK_MS) * TICK_MS);
    expect(r).toMatchObject({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, hits: 150, shots: 150, accuracy: 1 });
    expect(run.down(t + 50)).toBe(false);
    run.advance(CLUSTERS_CAP_MS);
    expect(run.result()).toEqual(r);

    // A custom count with a partial last wave: 10, 10, 10 and 7.
    const small = new Run({ ...cfg, params: { total: 37, perWave: 10 } });
    t = 0;
    const sizes: number[] = [];
    for (let i = 0; i < 37; i++) {
      if (i % 10 === 0) sizes.push(small.targets().length);
      hitFirst(small, (t += 51));
    }
    expect(sizes).toEqual([10, 10, 10, 7]);
    expect(small.finished).toBe(true);
    expect(small.result().endedAtMs).toBe(Math.floor(t / TICK_MS) * TICK_MS);
  });

  it('ends at the 120 s cap when the count is not reached, whatever the planned length', () => {
    for (const durationMs of [CLUSTERS_CAP_MS, 200000]) {
      const run = new Run({ ...cfg, durationMs });
      let t = 0;
      for (let i = 0; i < 10; i++) hitFirst(run, (t += 100));
      run.move(t + 10, 0, -1e6);
      for (let i = 0; i < 10; i++) run.down(t + 20 + i);
      run.advance(durationMs + 1000);
      expect(run.finished).toBe(true);
      const r = run.result();
      expect(r).toMatchObject({ hits: 10, shots: 20, endedAtMs: CLUSTERS_CAP_MS, durationMs });
      // round(10 x 0.5 x 60000 / 120000) = round(2.5)
      expect(r.score).toBe(3);
    }
    const idle = new Run(cfg);
    idle.advance(CLUSTERS_CAP_MS);
    expect(idle.finished).toBe(true);
    expect(idle.result()).toMatchObject({ hits: 0, shots: 0, accuracy: 0, score: 0, endedAtMs: CLUSTERS_CAP_MS });
    // A shorter planned length (the e2e override) ends the run there instead.
    const short = new Run({ ...cfg, durationMs: 5000 });
    hitFirst(short, 1000);
    short.advance(5000);
    expect(short.result()).toMatchObject({ endedAtMs: 5000, score: 12 });
  });

  it('scores round(hits x accuracy x 60000 / ms to the end), 0 with no hits', () => {
    expect(clustersScore(0, 0, 1000)).toBe(0);
    expect(clustersScore(0, 7, 1000)).toBe(0);
    expect(clustersScore(150, 150, 60000)).toBe(150);
    expect(clustersScore(150, 160, 45000)).toBe(Math.round((150 * (150 / 160) * 60000) / 45000));
    expect(clustersScore(1, 1, 0)).toBe(Math.round(60000 / TICK_MS));

    const run = new Run(cfg);
    let t = 0;
    let misses = 0;
    for (let i = 0; i < 150; i++) {
      if (i % 15 === 7) {
        run.move((t += 20), 0, -1e6);
        expect(run.down((t += 20))).toBe(false);
        misses++;
      }
      expect(hitFirst(run, (t += 97))).toBe(true);
    }
    const r = run.result();
    expect(misses).toBe(10);
    expect(r.shots).toBe(160);
    expect(r.accuracy).toBe(150 / 160);
    expect(r.score).toBe(Math.round((150 * (150 / 160) * 60000) / r.endedAtMs));
    expect(run.liveScore()).toBe(r.score);
  });

  it('a miss leaves the targets alone, and the live counts follow every shot', () => {
    const run = new Run(cfg);
    const before = run.targets().map((x) => ({ ...x }));
    run.move(10, 0, -1e6);
    expect(run.down(20)).toBe(false);
    expect(run.targets()).toEqual(before);
    expect(run.liveHits()).toBe(0);
    expect(run.liveShots()).toBe(1);
    expect(hitFirst(run, 40)).toBe(true);
    expect(run.liveHits()).toBe(1);
    expect(run.liveShots()).toBe(2);
    // The aim ray still meets nothing where the hit target was.
    const dir = aimDir(run.aim, { x: 0, y: 0, z: 0 });
    expect(run.targets().every((x) => Math.hypot(x.x - EYE.x - dir.x * 14, x.y - EYE.y - dir.y * 14, x.z - EYE.z - dir.z * 14) > x.r)).toBe(true);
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
