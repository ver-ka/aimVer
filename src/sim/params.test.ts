import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, MIN_TARGET_RADIUS, flickFits, PARAM_BOUNDS, VARIANT_BOUNDS, VIEW_PITCH_DEG, VIEW_YAW_DEG, angularRadiusDeg, clustersFit, minPitchDeg, viewPitchLimitDeg, resolveModifiers, resolveParams, resolveVariant, sizedParams, type DrillParamsOf } from './params';
import { SPAWN_GAP_DEG, lanePitchDeg, strafeFits } from './strafe';
import { anglesTo } from './math';
import { Run } from './run';
import { DRILL_IDS, NO_MODIFIERS, NO_VARIANT, type DrillId, type Modifiers, type Target, type Variant } from './types';

describe('DEFAULT_PARAMS', () => {
  it('holds the specified defaults', () => {
    expect(DEFAULT_PARAMS).toEqual({
      gridshot: { cols: 3, rows: 3, spacingX: 1.3, spacingY: 1.3, radius: 0.5, distance: 12, live: 3 },
      flicks: { radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 },
      precision: { live: 6, radius: 0.14, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 9, minSepDeg: 2 },
      tracking: { radius: 0.5, distance: 14, speedDegPerSec: 22, rangeYawDeg: 24, rangePitchDeg: 9, minHoldMs: 350, maxHoldMs: 1400 },
      clusters: { total: 150, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 13 },
      switchtrack: { count: 3, radius: 0.45, distance: 14, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 22, minSpawnDeg: 10, killMs: 500, lanes: 3, laneGapDeg: 6 },
      switchflick: { count: 3, radius: 0.45, distance: 14, spreadYawDeg: 20, spreadPitchDeg: 7.5, minSpawnDeg: 10, holdMs: 200 },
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
      flicks: { radius: 0.2, distance: 16, minDeg: 3, maxDeg: 38, maxPitchDeg: 0 },
      precision: { live: 12, radius: 0.05, distance: 16, spreadYawDeg: 35, spreadPitchDeg: 1, minSepDeg: 0 },
      tracking: { radius: 1.5, distance: 4, speedDegPerSec: 200, rangeYawDeg: 2, rangePitchDeg: 5, minHoldMs: 50, maxHoldMs: 50 },
      clusters: { total: 60, radius1: 0.4, radius2: 0.6, radius3: 0.05, distance: 12, spreadYawDeg: 27, spreadPitchDeg: 4 },
      switchtrack: { count: 5, radius: 0.3, distance: 10, minSpeedDegPerSec: 0, maxSpeedDegPerSec: 40, rangeYawDeg: 30, minSpawnDeg: 0, killMs: 1200, lanes: 2, laneGapDeg: 8 },
      switchflick: { count: 1, radius: 0.8, distance: 16, spreadYawDeg: 4, spreadPitchDeg: 2, minSpawnDeg: 20, holdMs: 1000 },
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
    expect(resolveParams('tracking', { speedDegPerSec: 0, rangeYawDeg: 30, minHoldMs: 49 })).toEqual({ ...DEFAULT_PARAMS.tracking, rangeYawDeg: 30 });
    expect(resolveParams('tracking', { radius: 1.51, distance: 16.01 })).toEqual(DEFAULT_PARAMS.tracking);
    expect(resolveParams('tracking', { radius: 1.5, distance: 16 })).toMatchObject({ radius: 1.5, distance: 16 });
  });

  it('tracking: rangePitchDeg defaults to 9, accepts 0 to 28 (less the view cap) and replaces anything else', () => {
    expect(resolveParams('tracking', {}).rangePitchDeg).toBe(9);
    expect(resolveParams('tracking', { rangePitchDeg: 0 }).rangePitchDeg).toBe(0);
    expect(resolveParams('tracking', { rangePitchDeg: 25 }).rangePitchDeg).toBe(25);
    expect(resolveParams('tracking', { rangePitchDeg: 28 }).rangePitchDeg).toBeCloseTo(28 - angularRadiusDeg(0.5, 14), 12);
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
          // Pair and view rules may still override a single extreme; check those separately below.
          const repaired = ['minDeg', 'maxDeg', 'maxPitchDeg', 'minHoldMs', 'maxHoldMs', 'rangeYawDeg', 'rangePitchDeg', 'live', 'cols', 'rows', 'spacingX', 'spacingY', 'minSpeedDegPerSec', 'maxSpeedDegPerSec', 'laneGapDeg'];
          // Clusters' spreads are reduced to what its waves can use, and a bound a whole wave does not fit
          // with the other defaults resets the group (clusters.test.ts).
          const clusters = drill === 'clusters' && (k.startsWith('spread') || !clustersFit({ ...DEFAULT_PARAMS.clusters, [k]: v }));
          if (repaired.includes(k) || (drill === 'gridshot' && k === 'radius') || clusters) continue;
          expect(got[k]).toBe(v);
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
    expect(resolveParams('gridshot', { cols: 8, rows: 8, radius: 0.2, live: 12 }).live).toBe(12);
  });

  it('flicks: the outer ring clears the target, raising minDeg or falling back to the defaults', () => {
    const ang = (r: number, d: number) => (Math.asin(r / d) * 180) / Math.PI;
    // Defaults already clear: 2 asin(0.35 / 14) + 1 is about 3.87 deg.
    expect(resolveParams('flicks', {})).toEqual(DEFAULT_PARAMS.flicks);
    expect(resolveParams('flicks', { minDeg: 4 }).minDeg).toBe(4);
    // The aim after the centre hit can be anywhere on the centre target, so the ring is twice the angular radius + 1.
    expect(resolveParams('flicks', { minDeg: 3 }).minDeg).toBeCloseTo(2 * ang(0.35, 14) + 1, 12);
    // Raised: radius 0.5 at 4 covers about 7.18 deg, so the ring is about 15.36.
    const raised = resolveParams('flicks', { radius: 0.5, distance: 4, minDeg: 2, maxDeg: 25 });
    expect(raised).toMatchObject({ radius: 0.5, distance: 4, maxDeg: 25 });
    expect(raised.minDeg).toBeCloseTo(2 * ang(0.5, 4) + 1, 12);
    // Exactly on the ring is not above it: raised to the same value.
    expect(resolveParams('flicks', { radius: 0.5, distance: 4, minDeg: raised.minDeg, maxDeg: 25 }).minDeg).toBe(raised.minDeg);
    // Radius 1 at 4: the ring (about 29.96) is past the view's yaw limit (about 25.52), so it cannot be kept.
    expect(resolveParams('flicks', { radius: 1, distance: 4, minDeg: 2, maxDeg: 25 })).toEqual(DEFAULT_PARAMS.flicks);
    // Raising would reach maxDeg: radius, distance, minDeg and maxDeg all revert.
    const reverted = resolveParams('flicks', { radius: 1, distance: 4, minDeg: 2, maxDeg: 10, maxPitchDeg: 5 });
    expect(reverted).toEqual({ ...DEFAULT_PARAMS.flicks, maxPitchDeg: 5 });
    // The review's example: radius 2 is now out of bounds; distance 4 with the default radius still
    // needs about 11.04 deg, more than maxDeg 2, so the four fields revert.
    expect(resolveParams('flicks', { radius: 2, distance: 4, minDeg: 1, maxDeg: 2 })).toEqual(DEFAULT_PARAMS.flicks);
  });

  it('gridshot: the bottom row clears the floor, reducing spacingY or falling back to the defaults', () => {
    const bottom = (p: { rows: number; spacingY: number; radius: number }) => 2.6 - ((p.rows - 1) / 2) * p.spacingY - p.radius;
    expect(resolveParams('gridshot', { rows: 3, spacingY: 2 })).toMatchObject({ rows: 3, spacingY: 2 });
    const reduced = resolveParams('gridshot', { rows: 5, spacingY: 2, radius: 0.4 });
    expect(reduced).toMatchObject({ rows: 5, radius: 0.4 });
    expect(reduced.spacingY).toBeCloseTo(1.05, 12);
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

/**
 * All-min, all-max, defaults and a few steep sets that push targets towards the floor, the wall and the
 * view edges. Clusters (a radius per wave, an end at its kill count) has its own in clusters.test.ts.
 */
const VISIBILITY_SETS: [DrillId, Record<string, number> | undefined][] = [
  ...DRILL_IDS.filter((d) => d !== 'clusters').flatMap((drill) => {
    const bounds = PARAM_BOUNDS[drill] as Record<string, { min: number; max: number }>;
    const side = (s: 'min' | 'max') => Object.fromEntries(Object.keys(bounds).map((k) => [k, bounds[k][s]]));
    return [[drill, undefined], [drill, side('min')], [drill, side('max')]] as [DrillId, Record<string, number> | undefined][];
  }),
  ['flicks', { radius: 1.5, distance: 16, minDeg: 20, maxDeg: 40, maxPitchDeg: 28 }],
  ['flicks', { radius: 1.5, distance: 4, minDeg: 30, maxDeg: 40, maxPitchDeg: 28 }],
  ['flicks', { radius: 0.05, distance: 16, minDeg: 30, maxDeg: 40, maxPitchDeg: 28 }],
  ['flicks', { radius: 1.5, distance: 4, minDeg: 1, maxDeg: 40, maxPitchDeg: 0 }],
  ['precision', { live: 12, radius: 1.5, distance: 4, spreadYawDeg: 35, spreadPitchDeg: 25, minSepDeg: 0 }],
  ['precision', { live: 12, radius: 0.05, distance: 16, spreadYawDeg: 35, spreadPitchDeg: 25, minSepDeg: 5 }],
  ['gridshot', { cols: 8, rows: 8, spacingY: 4, radius: 0.05, distance: 16, live: 12 }],
  ['gridshot', { cols: 8, rows: 7, spacingY: 0.4, radius: 1.5, distance: 16, live: 12 }],
  ['gridshot', { cols: 8, rows: 3, spacingX: 4, spacingY: 4, radius: 0.6, distance: 4, live: 12 }],
  ['gridshot', { cols: 8, rows: 2, spacingX: 0.3, spacingY: 0.3, radius: 0.5, distance: 16, live: 12 }],
  ['tracking', { radius: 1.5, distance: 16, rangeYawDeg: 40, speedDegPerSec: 200 }],
  ['tracking', { radius: 1.5, distance: 4, rangeYawDeg: 40, rangePitchDeg: 28, speedDegPerSec: 200, minHoldMs: 50, maxHoldMs: 50 }],
  ['tracking', { radius: 0.05, distance: 16, rangeYawDeg: 40, rangePitchDeg: 28, speedDegPerSec: 200 }],
];

const MODIFIER_SETS: [string, Partial<Modifiers> | undefined][] = [
  ['none', undefined],
  ['moving', { moveDegPerSec: 30 }],
  ['all', { moveDegPerSec: 30, lifetimeMs: 300, shrinkTo: 0.2 }],
];

const CASES = VISIBILITY_SETS.flatMap(([drill, params]) => MODIFIER_SETS.map(([name, mods]) => [drill, params, name, mods] as const));

describe('every placed target stays visible and fair', () => {
  it.each(CASES)('%s %j, modifiers %s: above the floor, before the wall, in view, apart in a grid, clear of the crosshair in flicks', (drill, params, _name, modifiers) => {
    const EPS = 1e-9;
    const p = resolveParams(drill, params) as unknown as Record<string, number>;
    const ang = angularRadiusDeg(p.radius, p.distance);
    // Smallest margin seen for each rule (negative = broken), so the hot loop makes no assertions.
    const worst = { floor: Infinity, wall: Infinity, yaw: Infinity, pitch: Infinity, apart: Infinity, ring: Infinity };
    let checked = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const run = new Run({ drill, seed, durationMs: 20000, degPerCount: 0.01, params, modifiers });
      // Id of the newest target when the aim last moved.
      let movedAtId = Infinity;
      const check = () => {
        const ts = run.targets();
        ts.forEach((tg: Target, i) => {
          worst.floor = Math.min(worst.floor, tg.y - tg.r - 0.1);
          worst.wall = Math.min(worst.wall, 17.5 - Math.abs(tg.z) - tg.r);
          const a = anglesTo(tg.x, tg.y, tg.z);
          worst.yaw = Math.min(worst.yaw, VIEW_YAW_DEG - ang - Math.abs(a.yaw));
          worst.pitch = Math.min(worst.pitch, VIEW_PITCH_DEG - ang - Math.abs(a.pitch));
          if (drill === 'gridshot') for (let j = 0; j < i; j++) worst.apart = Math.min(worst.apart, Math.hypot(tg.x - ts[j].x, tg.y - ts[j].y) - 2 * p.radius);
          // Flicks shows centre, outer, centre ... so outer targets have even ids. An outer target that
          // appeared after the aim last moved, with the aim on the centre target, never reaches the aim.
          const aim = run.aim;
          if (drill === 'flicks' && tg.id % 2 === 0 && tg.id > movedAtId && Math.hypot(aim.yaw, aim.pitch) <= ang) {
            worst.ring = Math.min(worst.ring, Math.hypot(a.yaw - aim.yaw, a.pitch - aim.pitch) - ang);
          }
          checked++;
        });
      };
      check();
      let t = 0;
      for (let i = 0; i < 60; i++) {
        // Step through the ticks so moving targets are checked across their range.
        for (let k = 0; k < 20; k++) {
          run.advance((t += 2));
          check();
        }
        const ts = run.targets();
        const tg = ts[i % ts.length];
        const a = anglesTo(tg.x, tg.y, tg.z);
        run.move(t, Math.round(-(a.yaw - run.aim.yaw) / 0.01), Math.round(-(a.pitch - run.aim.pitch) / 0.01));
        movedAtId = Math.max(...run.targets().map((x) => x.id));
        // A switching drill's click is the start of a hold, never a hit.
        if (drill !== 'tracking' && drill !== 'switchtrack' && drill !== 'switchflick' && modifiers === undefined) expect(run.down(t)).toBe(true);
        else run.down(t);
        check();
      }
    }
    for (const margin of Object.values(worst)) expect(margin).toBeGreaterThanOrEqual(-EPS);
    expect(checked).toBeGreaterThan(9000);
  });
});

describe('tightened bounds', () => {
  it('caps flick distance, precision spread and tracking range to the view', () => {
    expect(PARAM_BOUNDS.flicks.maxDeg.max).toBe(40);
    expect(PARAM_BOUNDS.flicks.minDeg.max).toBe(38);
    expect(PARAM_BOUNDS.flicks.maxPitchDeg.max).toBe(28);
    expect(PARAM_BOUNDS.precision.spreadYawDeg.max).toBe(35);
    expect(PARAM_BOUNDS.precision.spreadPitchDeg.max).toBe(25);
    expect(PARAM_BOUNDS.tracking.rangeYawDeg.max).toBe(40);
    expect(resolveParams('flicks', { maxDeg: 41 }).maxDeg).toBe(28);
    expect(resolveParams('precision', { spreadYawDeg: 36, spreadPitchDeg: 26 })).toEqual(DEFAULT_PARAMS.precision);
    expect(resolveParams('tracking', { rangeYawDeg: 41 })).toEqual(DEFAULT_PARAMS.tracking);
  });

  it('reduces a value that would put a target centre past the view, less its angular radius', () => {
    const ang = angularRadiusDeg;
    const f = resolveParams('flicks', { radius: 1.5, distance: 8, minDeg: 23, maxDeg: 40, maxPitchDeg: 28 });
    expect(f.maxDeg).toBeCloseTo(40 - ang(1.5, 8), 12);
    expect(f.maxPitchDeg).toBeCloseTo(28 - ang(1.5, 8), 12);
    expect(f.minDeg).toBe(23);
    const pr = resolveParams('precision', { radius: 1.5, distance: 4, spreadYawDeg: 35, spreadPitchDeg: 25 });
    expect(pr.spreadYawDeg).toBeCloseTo(40 - ang(1.5, 4), 12);
    expect(pr.spreadPitchDeg).toBeCloseTo(28 - ang(1.5, 4), 12);
    const tr = resolveParams('tracking', { radius: 1.5, distance: 4, rangeYawDeg: 40, rangePitchDeg: 28 });
    expect(tr.rangeYawDeg).toBeCloseTo(40 - ang(1.5, 4), 12);
    expect(tr.rangePitchDeg).toBeCloseTo(28 - ang(1.5, 4), 12);
    // Capping maxDeg to the view leaves it at or below minDeg: minDeg drops to 1 deg below it, keeping radius and distance.
    const kept = resolveParams('flicks', { radius: 1, distance: 8, minDeg: 36, maxDeg: 40 });
    expect(kept).toMatchObject({ radius: 1, distance: 8 });
    expect(kept.maxDeg).toBeCloseTo(40 - ang(1, 8), 12);
    expect(kept.minDeg).toBe(kept.maxDeg - 1);
    expect(resolveParams('flicks', { minDeg: 38, maxDeg: 40, radius: 0.35, distance: 14 })).toMatchObject({ minDeg: 38, maxDeg: 40 - ang(0.35, 14) });
    // Even then the ring rule fails (radius 1.5 at distance 4 covers 22 deg; the view leaves 18): the flick fields fall back together.
    expect(resolveParams('flicks', { radius: 1.5, distance: 4, minDeg: 20, maxDeg: 40 })).toEqual(DEFAULT_PARAMS.flicks);
    expect(resolveParams('flicks', { radius: 1.5, distance: 4, minDeg: 35, maxDeg: 40, maxPitchDeg: 3 })).toEqual({ ...DEFAULT_PARAMS.flicks, maxPitchDeg: 3 });
  });

  it('gridshot: spacing is reduced to the largest that fits the view', () => {
    const ang = angularRadiusDeg(0.5, 12);
    const wide = resolveParams('gridshot', { cols: 8, spacingX: 4 });
    expect(wide.cols).toBe(8);
    expect((Math.atan((3.5 * wide.spacingX) / 12) * 180) / Math.PI + ang).toBeCloseTo(40, 9);
    const tall = resolveParams('gridshot', { rows: 2, spacingY: 4, distance: 4 });
    expect(tall.rows).toBe(2);
    expect((Math.atan((0.5 * tall.spacingY) / 4) * 180) / Math.PI + angularRadiusDeg(0.5, 4)).toBeCloseTo(28, 9);
  });

  it('gridshot: spacing below 2.2 radius is raised to it', () => {
    const g = resolveParams('gridshot', { spacingX: 0.5, spacingY: 0.6, radius: 0.4 });
    expect(g).toEqual({ ...DEFAULT_PARAMS.gridshot, spacingX: 0.4 * 2.2, spacingY: 0.4 * 2.2, radius: 0.4 });
  });

  it('gridshot: when the view and the minimum spacing conflict, the grid falls back to the defaults', () => {
    // Radius 1.5 at distance 4 needs spacing 3.3, but eight columns fit only about 0.37.
    expect(resolveParams('gridshot', { cols: 8, rows: 2, spacingX: 4, radius: 1.5, distance: 4, live: 9 })).toEqual({ ...DEFAULT_PARAMS.gridshot, distance: 4, live: 8 });
    // Raising spacingY to 2.2 radius would put the bottom row into the floor.
    expect(resolveParams('gridshot', { rows: 5, spacingY: 2, radius: 0.5, spacingX: 2 })).toEqual(DEFAULT_PARAMS.gridshot);
  });

  it('resolving a resolved set changes nothing, so a stored preset plays the same', () => {
    for (const [drill, params] of VISIBILITY_SETS) {
      const once = resolveParams(drill, params);
      expect(resolveParams(drill, once)).toEqual(once);
    }
  });

  it('the defaults are unchanged by the new rules and already fit them at every distance', () => {
    for (const drill of DRILL_IDS) expect(resolveParams(drill, DEFAULT_PARAMS[drill])).toEqual(DEFAULT_PARAMS[drill]);
    for (let distance = 4; distance <= 16; distance += 0.5) {
      for (const drill of DRILL_IDS) {
        if (distance < PARAM_BOUNDS[drill].distance.min) continue;
        // Clusters puts a whole wave of large targets up at once: near distances do not fit (clusters.test.ts).
        if (drill === 'clusters' && !clustersFit({ ...DEFAULT_PARAMS.clusters, distance })) continue;
        // Only flicks' ring rule reacts, at short distances: minDeg 8 is below the ring under about 7.6.
        const ringed = drill === 'flicks' ? { minDeg: Math.max(8, 2 * angularRadiusDeg(0.35, distance) + 1) } : {};
        // Switch tracking's lane gap is raised at short distances, where the targets are wider: 2a + SPAWN_GAP_DEG (6 deg by default).
        const laned = drill === 'switchtrack' ? { laneGapDeg: Math.max(6, 2 * angularRadiusDeg(0.45, distance) + SPAWN_GAP_DEG) } : {};
        expect(resolveParams(drill, { distance })).toEqual({ ...DEFAULT_PARAMS[drill], distance, ...ringed, ...laned });
      }
    }
    const g = DEFAULT_PARAMS.gridshot;
    const gAng = angularRadiusDeg(g.radius, g.distance);
    expect((Math.atan(g.spacingX / g.distance) * 180) / Math.PI + gAng).toBeLessThanOrEqual(VIEW_YAW_DEG);
    expect((Math.atan(g.spacingY / g.distance) * 180) / Math.PI + gAng).toBeLessThanOrEqual(VIEW_PITCH_DEG);
    expect(g.spacingX).toBeGreaterThanOrEqual(2.2 * g.radius);
    const f = DEFAULT_PARAMS.flicks;
    expect(f.maxDeg + angularRadiusDeg(f.radius, f.distance)).toBeLessThanOrEqual(VIEW_YAW_DEG);
    expect(f.maxPitchDeg + angularRadiusDeg(f.radius, f.distance)).toBeLessThanOrEqual(VIEW_PITCH_DEG);
    const pr = DEFAULT_PARAMS.precision;
    expect(pr.spreadYawDeg + angularRadiusDeg(pr.radius, pr.distance)).toBeLessThanOrEqual(VIEW_YAW_DEG);
    expect(pr.spreadPitchDeg + angularRadiusDeg(pr.radius, pr.distance)).toBeLessThanOrEqual(VIEW_PITCH_DEG);
    const tr = DEFAULT_PARAMS.tracking;
    expect(tr.rangeYawDeg + angularRadiusDeg(tr.radius, tr.distance)).toBeLessThanOrEqual(VIEW_YAW_DEG);
    expect(tr.rangePitchDeg + angularRadiusDeg(tr.radius, tr.distance)).toBeLessThanOrEqual(VIEW_PITCH_DEG);
  });
});

describe('resolveVariant', () => {
  it('nothing given, an empty object, both off, or null is no variant', () => {
    expect(resolveVariant(undefined)).toEqual(NO_VARIANT);
    expect(resolveVariant({})).toEqual(NO_VARIANT);
    expect(resolveVariant({ sizeMul: null, mirror: false })).toEqual(NO_VARIANT);
    expect(resolveVariant(null as unknown as Partial<Variant>)).toEqual(NO_VARIANT);
  });

  it('sizeMul outside its bounds, not finite or not a number is off', () => {
    expect(VARIANT_BOUNDS).toEqual({ sizeMul: { min: 0.3, max: 0.9 } });
    expect(resolveVariant({ sizeMul: 0.29 }).sizeMul).toBeNull();
    expect(resolveVariant({ sizeMul: 0.91 }).sizeMul).toBeNull();
    expect(resolveVariant({ sizeMul: NaN }).sizeMul).toBeNull();
    expect(resolveVariant({ sizeMul: '0.6' as unknown as number }).sizeMul).toBeNull();
  });

  it('sizeMul within its bounds is kept', () => {
    expect(resolveVariant({ sizeMul: 0.6 })).toEqual({ sizeMul: 0.6, mirror: false });
  });

  it('mirror only for the literal true', () => {
    expect(resolveVariant({ mirror: 1 as unknown as boolean }).mirror).toBe(false);
    expect(resolveVariant({ mirror: true })).toEqual({ sizeMul: null, mirror: true });
  });

  it('NO_VARIANT is frozen and off', () => {
    expect(NO_VARIANT).toEqual({ sizeMul: null, mirror: false });
    expect(Object.isFrozen(NO_VARIANT)).toBe(true);
  });
});

describe('sizedParams', () => {
  it('multiplies every radius field and floors it at MIN_TARGET_RADIUS, leaving the input unchanged', () => {
    expect(sizedParams('gridshot', resolveParams('gridshot'), 0.6).radius).toBe(0.3);
    const clusters = resolveParams('clusters');
    const sized = sizedParams('clusters', clusters, 0.6);
    expect(sized.radius3).toBeCloseTo(0.054, 12);
    expect(sized.radius1).toBeCloseTo(0.18, 12);
    expect(sized.radius2).toBeCloseTo(0.27, 12);
    expect(sized.total).toBe(clusters.total);
    const precision = resolveParams('precision');
    expect(sizedParams('precision', precision, 0.3).radius).toBe(MIN_TARGET_RADIUS);
    expect(precision).toEqual(resolveParams('precision'));
    expect(clusters).toEqual(resolveParams('clusters'));
    expect(sizedParams('flicks', resolveParams('flicks'), 0.5).radius).toBeCloseTo(0.175, 12);
    expect(sizedParams('tracking', resolveParams('tracking'), 0.6).radius).toBe(0.3);
  });
});

describe('switchtrack and switchflick params', () => {
  it('hold the specified defaults and bounds', () => {
    const line = { count: 3, radius: 0.45, distance: 14, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 22, minSpawnDeg: 10 };
    expect(DEFAULT_PARAMS.switchtrack).toEqual({ ...line, killMs: 500, lanes: 3, laneGapDeg: 6 });
    expect(DEFAULT_PARAMS.switchflick).toEqual({ count: 3, radius: 0.45, distance: 14, spreadYawDeg: 20, spreadPitchDeg: 7.5, minSpawnDeg: 10, holdMs: 200 });
    for (const drill of ['switchtrack', 'switchflick'] as const) {
      const b = PARAM_BOUNDS[drill];
      expect(b.count).toEqual({ min: 1, max: 6, integer: true });
      expect(b.radius).toEqual({ min: 0.2, max: 0.8 });
      // 16, not 20: distance + radius stays within 17.5, in front of the back wall.
      expect(b.distance).toEqual({ min: 8, max: 16 });
      expect(b.minSpawnDeg).toEqual({ min: 0, max: 20 });
    }
    expect(PARAM_BOUNDS.switchtrack.killMs).toEqual({ min: 100, max: 2000, integer: true, multipleOf: 2 });
    expect(PARAM_BOUNDS.switchtrack.minSpeedDegPerSec).toEqual({ min: 0, max: 40 });
    expect(PARAM_BOUNDS.switchtrack.maxSpeedDegPerSec).toEqual({ min: 0, max: 40 });
    expect(PARAM_BOUNDS.switchtrack.rangeYawDeg).toEqual({ min: 8, max: VIEW_YAW_DEG });
    expect('killMs' in PARAM_BOUNDS.switchflick).toBe(false);
    expect(PARAM_BOUNDS.switchflick.spreadYawDeg).toEqual({ min: 4, max: 35 });
    expect(PARAM_BOUNDS.switchflick.spreadPitchDeg).toEqual({ min: 2, max: 25 });
    expect(PARAM_BOUNDS.switchflick.holdMs).toEqual({ min: 100, max: 1000, integer: true, multipleOf: 2 });
    expect('rangeYawDeg' in PARAM_BOUNDS.switchflick).toBe(false);
    expect(PARAM_BOUNDS.switchtrack.lanes).toEqual({ min: 1, max: 4, integer: true });
    expect(PARAM_BOUNDS.switchtrack.laneGapDeg).toEqual({ min: 0, max: 15 });
    expect('lanes' in PARAM_BOUNDS.switchflick).toBe(false);
  });

  it('switch tracking lanes: the gap clears the targets, every lane is in view and above the floor', () => {
    const p = resolveParams('switchtrack', { lanes: 4, laneGapDeg: 15, radius: 0.8, distance: 8 });
    const a = angularRadiusDeg(0.8, 8);
    expect(p.laneGapDeg).toBeGreaterThanOrEqual(2 * a + SPAWN_GAP_DEG);
    for (let k = 0; k < p.lanes; k++) {
      const pitch = lanePitchDeg(p, k);
      expect(pitch).toBeLessThanOrEqual(viewPitchLimitDeg(0.8, 8) + 1e-9);
      expect(pitch).toBeGreaterThanOrEqual(minPitchDeg(0.8, 8) - 1e-9);
    }
    // Every combination at the editor's edges: in view, above the floor, lanes apart; lanes only lowered if they must.
    for (const lanes of [1, 2, 3, 4]) {
      for (const radius of [0.2, 0.45, 0.8]) {
        for (const distance of [8, 12, 16]) {
          for (const laneGapDeg of [0, 1, 6, 15]) {
            const q = resolveParams('switchtrack', { lanes, laneGapDeg, radius, distance });
            const qa = angularRadiusDeg(radius, distance);
            expect(q.lanes).toBeLessThanOrEqual(lanes);
            expect(q.lanes).toBeGreaterThanOrEqual(1);
            const top = lanePitchDeg(q, q.lanes - 1);
            const bottom = lanePitchDeg(q, 0);
            expect(top).toBeLessThanOrEqual(viewPitchLimitDeg(radius, distance) + 1e-9);
            expect(bottom).toBeGreaterThanOrEqual(minPitchDeg(radius, distance) - 1e-9);
            if (q.lanes > 1) expect(q.laneGapDeg).toBeGreaterThanOrEqual(2 * qa + SPAWN_GAP_DEG - 1e-9);
            if (q.lanes < lanes) {
              // One more lane could not have fitted, even at the smallest gap.
              const need = 2 * qa + SPAWN_GAP_DEG;
              const room = Math.min(viewPitchLimitDeg(radius, distance), -minPitchDeg(radius, distance));
              expect((q.lanes * need) / 2).toBeGreaterThan(room - 1e-9);
            }
          }
        }
      }
    }
  });

  it('switch tracking lanes: the defaults are kept; a gap too small is raised, one too large is cut', () => {
    expect(resolveParams('switchtrack')).toMatchObject({ lanes: 3, laneGapDeg: 6 });
    const a = angularRadiusDeg(0.8, 14);
    expect(resolveParams('switchtrack', { radius: 0.8, laneGapDeg: 1 }).laneGapDeg).toBeCloseTo(2 * a + SPAWN_GAP_DEG, 12);
    expect(resolveParams('switchtrack', { lanes: 1, laneGapDeg: 0 })).toMatchObject({ lanes: 1 });
    const cut = resolveParams('switchtrack', { lanes: 4, laneGapDeg: 15, distance: 16, radius: 0.2 });
    expect(cut.lanes).toBe(4);
    expect(cut.laneGapDeg).toBeLessThan(15);
  });

  it('killMs: a whole even number of ms in 100..2000, else the default', () => {
    for (const v of [100, 102, 1000, 2000]) expect(resolveParams('switchtrack', { killMs: v }).killMs).toBe(v);
    for (const v of [99, 98, 101, 500.5, 2002, NaN, -2]) expect(resolveParams('switchtrack', { killMs: v }).killMs, String(v)).toBe(500);
  });

  it('speeds: min above max resets both to the defaults; equal is kept', () => {
    const drill = 'switchtrack';
    expect(resolveParams(drill, { minSpeedDegPerSec: 30, maxSpeedDegPerSec: 20 })).toMatchObject({ minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26 });
    expect(resolveParams(drill, { minSpeedDegPerSec: 40 })).toMatchObject({ minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26 });
    expect(resolveParams(drill, { minSpeedDegPerSec: 18, maxSpeedDegPerSec: 18 })).toMatchObject({ minSpeedDegPerSec: 18, maxSpeedDegPerSec: 18 });
    expect(resolveParams(drill, { minSpeedDegPerSec: 0, maxSpeedDegPerSec: 0 })).toMatchObject({ minSpeedDegPerSec: 0, maxSpeedDegPerSec: 0 });
  });

  it('switch tracking rangeYawDeg is cut to the view, less the angular radius', () => {
    const p = resolveParams('switchtrack', { radius: 0.8, distance: 8, rangeYawDeg: 40 });
    expect(p.rangeYawDeg).toBeCloseTo(VIEW_YAW_DEG - angularRadiusDeg(0.8, 8), 12);
    expect(resolveParams('switchtrack', { rangeYawDeg: 7 }).rangeYawDeg).toBe(22);
  });

  it('switch flicking: the spread is cut to the view, holdMs is a whole even number of ms in 100..1000', () => {
    const p = resolveParams('switchflick', { count: 1, radius: 0.8, distance: 8, spreadYawDeg: 35, spreadPitchDeg: 25 });
    expect(p.spreadYawDeg).toBeCloseTo(VIEW_YAW_DEG - angularRadiusDeg(0.8, 8), 12);
    expect(p.spreadPitchDeg).toBeCloseTo(viewPitchLimitDeg(0.8, 8), 12);
    for (const v of [100, 102, 600, 1000]) expect(resolveParams('switchflick', { holdMs: v }).holdMs).toBe(v);
    for (const v of [99, 98, 101, 200.5, 1002, NaN, -2]) expect(resolveParams('switchflick', { holdMs: v }).holdMs, String(v)).toBe(200);
    expect(resolveParams('switchflick', { spreadYawDeg: 3, spreadPitchDeg: 1 })).toMatchObject({ spreadYawDeg: 20, spreadPitchDeg: 7.5 });
  });

  it('count is lowered until the line holds it, never below 1', () => {
    // Radius 0.8 at 8: each target takes about 12.5 deg with its gap; a range of 8 (16 of centres) holds one.
    const one = resolveParams('switchtrack', { count: 6, radius: 0.8, distance: 8, rangeYawDeg: 8 });
    expect(one.count).toBe(1);
    expect(strafeFits(one)).toBe(true);
    for (let count = 1; count <= 6; count++) {
      for (const radius of [0.2, 0.45, 0.8]) {
        for (const distance of [8, 12, 16]) {
          for (const rangeYawDeg of [8, 12, 20, 40]) {
            const p = resolveParams('switchtrack', { count, radius, distance, rangeYawDeg });
            expect(strafeFits(p)).toBe(true);
            expect(p.count).toBeLessThanOrEqual(count);
            // Lowered only as far as needed.
            if (p.count < count) expect(strafeFits({ ...p, count: p.count + 1 })).toBe(false);
          }
        }
      }
    }
    expect(resolveParams('switchtrack', { count: 6 }).count).toBe(6);
  });

  it('switch flicking count is lowered until the spread holds it (flickFits), never below 1', () => {
    for (let count = 1; count <= 6; count++) {
      for (const radius of [0.2, 0.45, 0.8]) {
        for (const distance of [8, 12, 16]) {
          for (const [spreadYawDeg, spreadPitchDeg] of [[4, 2], [8, 4], [20, 7.5], [35, 25]]) {
            const p = resolveParams('switchflick', { count, radius, distance, spreadYawDeg, spreadPitchDeg });
            expect(flickFits(p)).toBe(true);
            expect(p.count).toBeGreaterThanOrEqual(1);
            expect(p.count).toBeLessThanOrEqual(count);
            if (p.count < count) expect(flickFits({ ...p, count: p.count + 1 })).toBe(false);
          }
        }
      }
    }
    expect(resolveParams('switchflick', { count: 6 }).count).toBe(6);
    expect(resolveParams('switchflick', { count: 6, radius: 0.8, distance: 8, spreadYawDeg: 4, spreadPitchDeg: 2 }).count).toBe(1);
  });

  it('take no modifiers; tiny shrinks the radius', () => {
    for (const drill of ['switchtrack', 'switchflick'] as const) {
      expect(resolveModifiers(drill, { lifetimeMs: 1000, moveDegPerSec: 10, suddenDeath: true })).toEqual(NO_MODIFIERS);
      expect(sizedParams(drill, resolveParams(drill), 0.5).radius).toBeCloseTo(0.225, 12);
    }
  });
});
