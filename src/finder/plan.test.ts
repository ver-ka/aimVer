import { describe, expect, it } from 'vitest';
import {
  CM360_MAX,
  CM360_MIN,
  DEFAULT_CM360,
  FIRST_RATIO,
  LATER_RATIO,
  SENS_COUNT,
  blockOrder,
  firstPlan,
  fitCentre,
  nextPlan,
  planSession,
  sensValues,
  startCm360,
} from './plan';

describe('sens values', () => {
  it('are log spaced around the centre: 0.65x, 0.81x, 1x, 1.24x, 1.54x at the first ratio', () => {
    const v = sensValues(34, FIRST_RATIO);
    expect(v).toHaveLength(SENS_COUNT);
    const x = v.map((c) => c / 34);
    expect(x.map((r) => r.toFixed(2))).toEqual(['0.65', '0.81', '1.00', '1.24', '1.54']);
    for (let i = 1; i < v.length; i++) expect(Math.log(v[i]) - Math.log(v[i - 1])).toBeCloseTo(Math.log(FIRST_RATIO), 12);
    expect(v[2]).toBe(34);
  });

  it('use the later ratio 1.12 when asked', () => {
    const v = sensValues(40, LATER_RATIO);
    expect(v[3] / v[2]).toBeCloseTo(1.12, 12);
    expect(v[0]).toBeCloseTo(40 / 1.12 ** 2, 12);
  });

  it('stay within 10-120 by moving the whole set, never by piling values on a bound', () => {
    for (const [centre, ratio] of [[5, FIRST_RATIO], [11, FIRST_RATIO], [118, FIRST_RATIO], [400, LATER_RATIO], [10, LATER_RATIO]] as const) {
      const v = sensValues(centre, ratio);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(CM360_MIN - 1e-9);
      expect(Math.max(...v)).toBeLessThanOrEqual(CM360_MAX + 1e-9);
      expect(new Set(v).size).toBe(SENS_COUNT);
      for (let i = 1; i < v.length; i++) expect(v[i] / v[i - 1]).toBeCloseTo(ratio, 12);
    }
    expect(sensValues(5, FIRST_RATIO)[0]).toBeCloseTo(CM360_MIN, 12);
    expect(sensValues(400, LATER_RATIO)[4]).toBeCloseTo(CM360_MAX, 12);
  });

  it('fitCentre keeps a centre that fits and moves one that does not', () => {
    expect(fitCentre(34, FIRST_RATIO)).toBe(34);
    expect(fitCentre(12, FIRST_RATIO)).toBeCloseTo(CM360_MIN * FIRST_RATIO ** 2, 12);
    expect(fitCentre(119, LATER_RATIO)).toBeCloseTo(CM360_MAX / LATER_RATIO ** 2, 12);
  });
});

describe('start cm/360', () => {
  it('is the current cm/360, or 35 when there is none', () => {
    expect(DEFAULT_CM360).toBe(35);
    expect(startCm360(34)).toBe(34);
    for (const bad of [undefined, null, NaN, 0, -3, Infinity, '34']) expect(startCm360(bad)).toBe(35);
  });
});

describe('block order', () => {
  it('is a seeded permutation of the values, then the same permutation reversed', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const o = blockOrder(seed);
      expect(o).toHaveLength(2 * SENS_COUNT);
      const first = o.slice(0, SENS_COUNT);
      expect([...first].sort()).toEqual([0, 1, 2, 3, 4]);
      expect(o.slice(SENS_COUNT)).toEqual([...first].reverse());
    }
  });

  it('is deterministic by seed and differs between seeds', () => {
    expect(blockOrder(7)).toEqual(blockOrder(7));
    const seen = new Set<string>();
    for (let seed = 1; seed <= 50; seed++) seen.add(blockOrder(seed).join());
    expect(seen.size).toBeGreaterThan(20);
  });
});

describe('session plan', () => {
  it('holds centre, ratio, values, order and a seed per block and for the warm-up', () => {
    const p = planSession(40, LATER_RATIO, 99);
    expect(p.seed).toBe(99);
    expect(p.centre).toBe(40);
    expect(p.ratio).toBe(LATER_RATIO);
    expect(p.values).toEqual(sensValues(40, LATER_RATIO));
    expect(p.order).toEqual(blockOrder(99));
    expect(p.blockSeeds).toHaveLength(10);
    expect(new Set(p.blockSeeds).size).toBe(10);
    for (const s of p.blockSeeds) expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true);
    expect(p.blockSeeds).not.toContain(p.warmupSeed);
    expect(planSession(40, LATER_RATIO, 99)).toEqual(p);
  });

  it('records the centre it actually used when the set had to move', () => {
    const p = planSession(118, FIRST_RATIO, 1);
    expect(p.centre).toBeCloseTo(CM360_MAX / FIRST_RATIO ** 2, 12);
    expect(p.values[2]).toBe(p.centre);
  });

  it('first plan: centred on the current cm/360 at 1.24, or on 35', () => {
    expect(firstPlan(30, 5).values).toEqual(sensValues(30, FIRST_RATIO));
    expect(firstPlan(null, 5).centre).toBe(35);
    expect(firstPlan(30, 5).ratio).toBe(FIRST_RATIO);
  });
});

describe('next plan', () => {
  it('centres a found or flat result on its estimate at 1.12', () => {
    for (const state of ['found', 'flat'] as const) {
      const p = nextPlan({ state, estimate: 31.5 }, 3);
      expect(p.centre).toBe(31.5);
      expect(p.ratio).toBe(LATER_RATIO);
      expect(p.values).toEqual(sensValues(31.5, LATER_RATIO));
      expect(p.seed).toBe(3);
    }
  });

  it('centres an edge result on the edge value it points past', () => {
    expect(nextPlan({ state: 'edge', edge: 'slower', edgeCm: 52.4 }, 3).centre).toBe(52.4);
    expect(nextPlan({ state: 'edge', edge: 'faster', edgeCm: 22.1 }, 3).centre).toBe(22.1);
    expect(nextPlan({ state: 'edge', edge: 'faster', edgeCm: 22.1 }, 3).ratio).toBe(LATER_RATIO);
  });

  it('still keeps every value within bounds', () => {
    const p = nextPlan({ state: 'edge', edge: 'slower', edgeCm: 120 }, 3);
    expect(Math.max(...p.values)).toBeCloseTo(CM360_MAX, 12);
  });
});
