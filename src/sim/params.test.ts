import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, PARAM_BOUNDS, resolveParams, type DrillParamsOf } from './params';
import { Run } from './run';
import { DRILL_IDS, type DrillId } from './types';

describe('DEFAULT_PARAMS', () => {
  it('holds the specified defaults', () => {
    expect(DEFAULT_PARAMS).toEqual({
      gridshot: { cols: 3, rows: 3, spacingX: 1.3, spacingY: 1.3, radius: 0.5, distance: 12, live: 3 },
      flicks: { radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 },
      precision: { live: 6, radius: 0.14, distance: 14, spreadYawDeg: 9, spreadPitchDeg: 6, minSepDeg: 2 },
      tracking: { radius: 0.5, distance: 14, speedDegPerSec: 22, rangeYawDeg: 24, minHoldMs: 350, maxHoldMs: 1400 },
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
      gridshot: { cols: 5, rows: 4, spacingX: 2, spacingY: 0.8, radius: 0.3, distance: 20, live: 7 },
      flicks: { radius: 0.2, distance: 25, minDeg: 3, maxDeg: 50, maxPitchDeg: 0 },
      precision: { live: 12, radius: 0.05, distance: 40, spreadYawDeg: 40, spreadPitchDeg: 1, minSepDeg: 0 },
      tracking: { radius: 2, distance: 4, speedDegPerSec: 200, rangeYawDeg: 2, minHoldMs: 50, maxHoldMs: 50 },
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
          if (!['minDeg', 'maxDeg', 'minHoldMs', 'maxHoldMs', 'live', 'cols', 'rows'].includes(k)) expect(got[k]).toBe(v);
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
