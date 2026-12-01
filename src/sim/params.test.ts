import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, PARAM_BOUNDS, resolveParams, type DrillParamsOf } from './params';
import { anglesTo } from './math';
import { Run } from './run';
import { DRILL_IDS, type DrillId } from './types';

describe('DEFAULT_PARAMS', () => {
  it('holds the specified defaults', () => {
    expect(DEFAULT_PARAMS).toEqual({
      gridshot: { cols: 3, rows: 3, spacingX: 1.3, spacingY: 1.3, radius: 0.5, distance: 12, live: 3 },
      flicks: { radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 },
      precision: { live: 6, radius: 0.14, distance: 14, spreadYawDeg: 9, spreadPitchDeg: 6, minSepDeg: 2 },
      tracking: { radius: 0.5, distance: 14, speedDegPerSec: 22, rangeYawDeg: 24, rangePitchDeg: 9, minHoldMs: 350, maxHoldMs: 1400 },
    });
  });

  it.each(DRILL_IDS)('%s: bounds cover exactly the parameter keys and contain every default', (drill) => {
    const def = DEFAULT_PARAMS[drill] as unknown as Record<string, number>;
    const bounds = PARAM_BOUNDS[drill] as Record<string, { min: number; max: number; integer?: boolean }>;
    expect(Object.keys(bounds).sort()).toEqual(Object.keys(def).sort());
    for (const k of Object.keys(def)) {
      expect(def[k]).toBeGreaterThanOrEqual(bounds[k].min);
      expect(def[k]).toBeLessThanOrEqual(bounds[k].max);
      if (bounds[k].integer) expect(Number.isInteger(def[k])).toBe(true);
    }
  });
});

describe('resolveParams', () => {
  it('returns the defaults, as a fresh object, when nothing is given', () => {
    for (const drill of DRILL_IDS) {
      const p = resolveParams(drill);
      expect(p).toEqual(DEFAULT_PARAMS[drill]);
      expect(p).not.toBe(DEFAULT_PARAMS[drill]);
      expect(resolveParams(drill, {})).toEqual(DEFAULT_PARAMS[drill]);
    }
  });

  it('fills missing fields from the defaults', () => {
    expect(resolveParams('flicks', { radius: 0.2 })).toEqual({ ...DEFAULT_PARAMS.flicks, radius: 0.2 });
  });

  it('passes valid values through', () => {
    const sets: { [D in DrillId]: DrillParamsOf[D] } = {
      gridshot: { cols: 5, rows: 4, spacingX: 2, spacingY: 0.8, radius: 0.3, distance: 16, live: 7 },
      flicks: { radius: 0.2, distance: 16, minDeg: 3, maxDeg: 50, maxPitchDeg: 0 },
      precision: { live: 12, radius: 0.05, distance: 16, spreadYawDeg: 40, spreadPitchDeg: 1, minSepDeg: 0 },
      tracking: { radius: 1.5, distance: 4, speedDegPerSec: 200, rangeYawDeg: 2, rangePitchDeg: 28, minHoldMs: 50, maxHoldMs: 50 },
    };
    for (const drill of DRILL_IDS) expect(resolveParams(drill, sets[drill])).toEqual(sets[drill]);
  });

  it('replaces non-finite, out-of-bounds and non-integer values per field', () => {
    expect(resolveParams('gridshot', { cols: 2.5, rows: 9, spacingX: NaN, spacingY: Infinity, radius: -1, distance: 41, live: 2 })).toEqual({
      ...DEFAULT_PARAMS.gridshot,
      live: 2,
    });
    expect(resolveParams('precision', { live: 0, radius: 0.04, distance: 4, spreadYawDeg: -Infinity, minSepDeg: 3 })).toEqual({
      ...DEFAULT_PARAMS.precision,
      distance: 4,
      minSepDeg: 3,
    });
    expect(resolveParams('tracking', { speedDegPerSec: 0, rangeYawDeg: 80, minHoldMs: 49 })).toEqual({ ...DEFAULT_PARAMS.tracking, rangeYawDeg: 80 });
    expect(resolveParams('tracking', { radius: 1.51, distance: 16.01 })).toEqual(DEFAULT_PARAMS.tracking);
    expect(resolveParams('tracking', { radius: 1.5, distance: 16 })).toMatchObject({ radius: 1.5, distance: 16 });
  });

  it('tracking: rangePitchDeg defaults to 9, accepts 0 to 28 and replaces anything else', () => {
    expect(resolveParams('tracking', {}).rangePitchDeg).toBe(9);
    expect(resolveParams('tracking', { rangePitchDeg: 0 }).rangePitchDeg).toBe(0);
    expect(resolveParams('tracking', { rangePitchDeg: 28 }).rangePitchDeg).toBe(28);
    expect(resolveParams('tracking', { rangePitchDeg: 4.5 }).rangePitchDeg).toBe(4.5);
    for (const bad of [-0.01, 28.01, NaN, Infinity, -Infinity]) {
      expect(resolveParams('tracking', { rangePitchDeg: bad })).toEqual(DEFAULT_PARAMS.tracking);
    }
    expect(PARAM_BOUNDS.tracking.rangePitchDeg).toEqual({ min: 0, max: 28 });
  });

  it('replaces values that are not numbers and ignores unknown keys', () => {
    const odd = { radius: '0.2', distance: null, extra: 5 } as unknown as Partial<DrillParamsOf['flicks']>;
    expect(resolveParams('flicks', odd)).toEqual(DEFAULT_PARAMS.flicks);
  });

  it('accepts the bounds themselves', () => {
    for (const drill of DRILL_IDS) {
      const bounds = PARAM_BOUNDS[drill] as Record<string, { min: number; max: number }>;
      for (const k of Object.keys(bounds)) {
        for (const v of [bounds[k].min, bounds[k].max]) {
          const got = resolveParams(drill, { [k]: v }) as unknown as Record<string, number>;
          // Pair rules may still override a single extreme; check those separately below.
          if (!['minDeg', 'maxDeg', 'minHoldMs', 'maxHoldMs', 'live', 'cols', 'rows', 'spacingY'].includes(k)) expect(got[k]).toBe(v);
        }
      }
    }
  });

  it('flicks: minDeg must be below maxDeg, else both fall back to the defaults', () => {
    expect(resolveParams('flicks', { minDeg: 10, maxDeg: 11 })).toMatchObject({ minDeg: 10, maxDeg: 11 });
    expect(resolveParams('flicks', { minDeg: 20, maxDeg: 20 })).toMatchObject({ minDeg: 8, maxDeg: 28 });
    expect(resolveParams('flicks', { minDeg: 30, maxDeg: 20 })).toMatchObject({ minDeg: 8, maxDeg: 28 });
    expect(resolveParams('flicks', { minDeg: 40 })).toMatchObject({ minDeg: 8, maxDeg: 28 });
    expect(resolveParams('flicks', { maxDeg: 5 })).toMatchObject({ minDeg: 8, maxDeg: 28 });
    expect(resolveParams('flicks', { minDeg: 30, maxDeg: 20, radius: 0.2 }).radius).toBe(0.2);
  });

  it('tracking: minHoldMs may equal maxHoldMs but not exceed it, else both fall back to the defaults', () => {
    expect(resolveParams('tracking', { minHoldMs: 800, maxHoldMs: 800 })).toMatchObject({ minHoldMs: 800, maxHoldMs: 800 });
    expect(resolveParams('tracking', { minHoldMs: 900, maxHoldMs: 800 })).toMatchObject({ minHoldMs: 350, maxHoldMs: 1400 });
    expect(resolveParams('tracking', { minHoldMs: 2000 })).toMatchObject({ minHoldMs: 350, maxHoldMs: 1400 });
  });

  it('gridshot: live is clamped to one less than the number of cells', () => {
    expect(resolveParams('gridshot', { cols: 2, rows: 2, live: 12 }).live).toBe(3);
    expect(resolveParams('gridshot', { cols: 2, rows: 2 }).live).toBe(3);
    expect(resolveParams('gridshot', { cols: 2, rows: 3, live: 5 }).live).toBe(5);
    expect(resolveParams('gridshot', { cols: 8, rows: 8, live: 12 }).live).toBe(12);
  });

  it('flicks: the outer ring clears the target, raising minDeg or falling back to the defaults', () => {
    const ang = (r: number, d: number) => (Math.asin(r / d) * 180) / Math.PI;
    // Defaults already clear: asin(0.35 / 14) + 1 is about 2.43 deg.
    expect(resolveParams('flicks', {})).toEqual(DEFAULT_PARAMS.flicks);
    expect(resolveParams('flicks', { minDeg: 3 }).minDeg).toBe(3);
    // Raised: radius 1 at 4 covers about 14.48 deg.
    const raised = resolveParams('flicks', { radius: 1, distance: 4, minDeg: 2, maxDeg: 40 });
    expect(raised).toMatchObject({ radius: 1, distance: 4, maxDeg: 40 });
    expect(raised.minDeg).toBeCloseTo(ang(1, 4) + 1, 12);
    // Exactly on the ring is not above it: raised to the same value.
    expect(resolveParams('flicks', { radius: 1, distance: 4, minDeg: raised.minDeg, maxDeg: 40 }).minDeg).toBe(raised.minDeg);
    // Raising would reach maxDeg: radius, distance, minDeg and maxDeg all revert.
    const reverted = resolveParams('flicks', { radius: 1, distance: 4, minDeg: 2, maxDeg: 10, maxPitchDeg: 5 });
    expect(reverted).toEqual({ ...DEFAULT_PARAMS.flicks, maxPitchDeg: 5 });
    // The review's example: radius 2 is now out of bounds; distance 4 with the default radius still
    // needs about 6.02 deg, more than maxDeg 2, so the four fields revert.
    expect(resolveParams('flicks', { radius: 2, distance: 4, minDeg: 1, maxDeg: 2 })).toEqual(DEFAULT_PARAMS.flicks);
  });

  it('gridshot: the bottom row clears the floor, reducing spacingY or falling back to the defaults', () => {
    const bottom = (p: { rows: number; spacingY: number; radius: number }) => 2.6 - ((p.rows - 1) / 2) * p.spacingY - p.radius;
    expect(resolveParams('gridshot', { rows: 3, spacingY: 2 })).toMatchObject({ rows: 3, spacingY: 2 });
    const reduced = resolveParams('gridshot', { rows: 5, spacingY: 2, radius: 0.5 });
    expect(reduced).toMatchObject({ rows: 5, radius: 0.5 });
    expect(reduced.spacingY).toBeCloseTo(1, 12);
    expect(bottom(reduced)).toBeGreaterThanOrEqual(0.1 - 1e-12);
    // rows 8 at radius 1.5 needs spacingY (2.6 - 1.6) / 3.5 < 0.3: rows, spacingY and radius revert.
    const reverted = resolveParams('gridshot', { rows: 8, spacingY: 4, radius: 1.5, cols: 5, live: 9 });
    expect(reverted).toEqual({ ...DEFAULT_PARAMS.gridshot, cols: 5, live: 9 });
    // live is clamped against the reverted rows.
    expect(resolveParams('gridshot', { cols: 2, rows: 8, spacingY: 4, radius: 1.5, live: 12 })).toMatchObject({ rows: 3, live: 5 });
  });

  it('every drill is constructible and playable at the extremes of its bounds', () => {
    for (const drill of DRILL_IDS) {
      const bounds = PARAM_BOUNDS[drill] as Record<string, { min: number; max: number }>;
      for (const side of ['min', 'max'] as const) {
        const params = Object.fromEntries(Object.keys(bounds).map((k) => [k, bounds[k][side]]));
        const run = new Run({ drill, seed: 4, durationMs: 2000, degPerCount: 0.01, params });
        for (let t = 10; t < 2000; t += 10) {
          run.move(t, (t * 7) % 300 - 150, (t * 3) % 100 - 50);
          run.down(t + 1);
        }
        run.advance(2000);
        expect(Number.isFinite(run.result().score)).toBe(true);
      }
    }
  });
});

/** All-min, all-max, defaults and a few steep sets that push targets towards the floor and wall. */
const VISIBILITY_SETS: [DrillId, Record<string, number> | undefined][] = [
  ...DRILL_IDS.flatMap((drill) => {
    const bounds = PARAM_BOUNDS[drill] as Record<string, { min: number; max: number }>;
    const side = (s: 'min' | 'max') => Object.fromEntries(Object.keys(bounds).map((k) => [k, bounds[k][s]]));
    return [[drill, undefined], [drill, side('min')], [drill, side('max')]] as [DrillId, Record<string, number> | undefined][];
  }),
  ['flicks', { radius: 1.5, distance: 16, minDeg: 20, maxDeg: 80, maxPitchDeg: 40 }],
  ['flicks', { radius: 1.5, distance: 4, minDeg: 30, maxDeg: 80, maxPitchDeg: 40 }],
  ['flicks', { radius: 0.05, distance: 16, minDeg: 30, maxDeg: 80, maxPitchDeg: 40 }],
  ['precision', { live: 12, radius: 1.5, distance: 4, spreadYawDeg: 40, spreadPitchDeg: 40, minSepDeg: 0 }],
  ['precision', { live: 12, radius: 0.05, distance: 16, spreadYawDeg: 40, spreadPitchDeg: 40, minSepDeg: 5 }],
  ['gridshot', { cols: 8, rows: 8, spacingY: 4, radius: 0.05, distance: 16, live: 12 }],
  ['gridshot', { cols: 8, rows: 7, spacingY: 0.4, radius: 1.5, distance: 16, live: 12 }],
  ['tracking', { radius: 1.5, distance: 16, rangeYawDeg: 80, speedDegPerSec: 200 }],
  ['tracking', { radius: 1.5, distance: 4, rangeYawDeg: 80, rangePitchDeg: 28, speedDegPerSec: 200, minHoldMs: 50, maxHoldMs: 50 }],
  ['tracking', { radius: 0.05, distance: 16, rangePitchDeg: 28, speedDegPerSec: 200 }],
];

describe('every placed target stays visible', () => {
  it.each(VISIBILITY_SETS)('%s %j: y - r >= 0.1 and |z| + r <= 17.5', (drill, params) => {
    const EPS = 1e-9;
    let checked = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const run = new Run({ drill, seed, durationMs: 20000, degPerCount: 0.01, params });
      const check = () => {
        for (const tg of run.targets()) {
          expect(tg.y - tg.r).toBeGreaterThanOrEqual(0.1 - EPS);
          expect(Math.abs(tg.z) + tg.r).toBeLessThanOrEqual(17.5 + EPS);
          checked++;
        }
      };
      check();
      let t = 0;
      for (let i = 0; i < 60; i++) {
        t += 40;
        const ts = run.targets();
        const tg = ts[i % ts.length];
        const a = anglesTo(tg.x, tg.y, tg.z);
        run.move(t, Math.round(-(a.yaw - run.aim.yaw) / 0.01), Math.round(-(a.pitch - run.aim.pitch) / 0.01));
        if (drill !== 'tracking') expect(run.down(t + 1)).toBe(true);
        check();
      }
    }
    expect(checked).toBeGreaterThan(900);
  });
});
