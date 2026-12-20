import { describe, expect, it } from 'vitest';
import { DRILL_IDS } from '../sim';
import { RATING_VERSION, playlistTotal, stepRating, stepTotal } from './rating';

describe('playlistTotal warm-ups', () => {
  it('skips warm-up entries', () => {
    expect(playlistTotal([{ rating: 0, plannedMs: 60000, warmup: true }, { rating: 80, plannedMs: 45000 }])).toBe(80);
  });
  it('totals 0 when every entry is a warm-up', () => {
    expect(playlistTotal([{ rating: 90, plannedMs: 60000, warmup: true }, { rating: 80, plannedMs: 45000, warmup: true }])).toBe(0);
  });
});

describe('stepRating', () => {
  it('has version 1', () => expect(RATING_VERSION).toBe(1));
  it('hits the anchors', () => {
    expect(stepRating('gridshot', 250 * 30, 30000)).toBe(50);
    expect(stepRating('precision', 250 * 45, 45000)).toBe(50);
    expect(stepRating('flicks', 4, 30000)).toBe(50);
  });
  it('passes tracking through and clamps', () => {
    expect(stepRating('tracking', 63.5, 30000)).toBe(63.5);
    expect(stepRating('tracking', 140, 30000)).toBe(100);
  });
  it('is monotonic and below 100', () => {
    for (const d of ['gridshot', 'precision', 'flicks', 'switchtrack', 'switchflick'] as const) {
      let prev = -1;
      for (const s of [0, 1, 10, 100, 1000, 10000, 1e6]) {
        const r = stepRating(d, s, 30000);
        expect(r).toBeGreaterThanOrEqual(prev);
        expect(r).toBeLessThanOrEqual(100);
        prev = r;
      }
    }
  });
  it('cannot overflow and stays monotonic at the extremes', () => {
    for (const d of ['gridshot', 'precision', 'flicks', 'switchtrack', 'switchflick'] as const) {
      const scores = [Number.MIN_VALUE, 1e-300, 1e-10, 1, 1e100, 1e307, 1e308, Number.MAX_VALUE];
      let prev = -1;
      for (const s of scores) {
        const r = stepRating(d, s, 30000);
        expect(r).toBeGreaterThanOrEqual(prev);
        expect(r).toBeLessThanOrEqual(100);
        prev = r;
      }
      expect(stepRating(d, Number.MAX_VALUE, 30000)).toBeGreaterThan(99);
      expect(stepRating(d, 1e308, 30000)).toBeGreaterThan(99);
      expect(stepRating(d, Number.MIN_VALUE, 30000)).toBeGreaterThanOrEqual(0);
    }
    expect(stepRating('gridshot', 1e308, 1)).toBeGreaterThan(99);
    expect(stepRating('tracking', Number.MAX_VALUE, 30000)).toBe(100);
  });
  it('clusters: its points as a share of 10 a kill, whatever the planned length', () => {
    expect(stepRating('clusters', 0, 120000)).toBe(0);
    // The clip's 1152 at the default 150 kills; a clean 25 s clear; a clean 60 s clear.
    expect(stepRating('clusters', 1152, 120000)).toBeCloseTo(76.8, 12);
    expect(stepRating('clusters', 1152, 120000, 150)).toBeCloseTo(76.8, 12);
    expect(stepRating('clusters', 1250, 120000)).toBeCloseTo(83.333333333333, 10);
    expect(stepRating('clusters', 900, 30000)).toBeCloseTo(60, 12);
    expect(stepRating('clusters', 750, 120000)).toBeCloseTo(50, 12);
    expect(stepRating('clusters', 1500, 120000)).toBe(100);
    // Its own count: 15 kills cleared in 3 s is as good as 150 cleared in 30 s.
    expect(stepRating('clusters', 120, 120000, 15)).toBeCloseTo(80, 12);
    expect(stepRating('clusters', 1200, 120000, 150)).toBeCloseTo(80, 12);
    expect(stepRating('clusters', 2400, 120000, 300)).toBeCloseTo(80, 12);
    expect(stepRating('clusters', 1e9, 120000)).toBe(100);
    let prev = -1;
    for (const s of [0, 1, 100, 500, 1000, 1499, 1500, 3000]) {
      const r = stepRating('clusters', s, 120000);
      expect(r).toBeGreaterThanOrEqual(prev);
      expect(r).toBeLessThanOrEqual(100);
      prev = r;
    }
    for (const total of [0, -3, NaN, Infinity]) expect(stepRating('clusters', 900, 120000, total)).toBe(0);
  });
  it('switchtrack: its kills a second, 0.33 rating 50 and 1.3 about 80', () => {
    expect(stepRating('switchtrack', 0, 30000)).toBe(0);
    expect(stepRating('switchtrack', 0.33 * 30, 30000)).toBeCloseTo(50, 12);
    expect(stepRating('switchtrack', 1.3 * 30, 30000)).toBeCloseTo(100 / (1 + 0.33 / 1.3), 12);
    expect(Math.round(stepRating('switchtrack', 1.3 * 30, 30000))).toBe(80);
    expect(Math.round(stepRating('switchtrack', 1.3 * 60, 60000))).toBe(80);
    expect(stepRating('switchtrack', 1e308, 1)).toBeGreaterThan(99);
  });
  it('switchflick: its kills a second, 0.5 (provisional) rating 50', () => {
    expect(stepRating('switchflick', 0, 30000)).toBe(0);
    expect(stepRating('switchflick', 15, 30000)).toBe(50);
    expect(stepRating('switchflick', 0.5 * 15, 15000)).toBe(50);
    expect(stepRating('switchflick', 2 * 30, 30000)).toBeCloseTo(100 / (1 + 0.5 / 2), 12);
    expect(stepRating('switchflick', 1e308, 1)).toBeGreaterThan(99);
  });
  it('a good switching routine level rates well above the middle', () => {
    // 0.8 kills a second on switch flicking, 1.2 on switch tracking: 62 and 78, about 70 across the routine
    const flick = stepRating('switchflick', 0.8 * 30, 30000);
    const track = stepRating('switchtrack', 1.2 * 30, 30000);
    expect(Math.round(flick)).toBe(62);
    expect(Math.round(track)).toBe(78);
    expect(playlistTotal([{ rating: flick, plannedMs: 30000, warmup: true }, { rating: flick, plannedMs: 30000 }, { rating: track, plannedMs: 30000 }, { rating: flick, plannedMs: 30000 }, { rating: track, plannedMs: 30000 }])).toBeGreaterThan(65);
  });
  it('the other drills rate as before', () => {
    expect(stepRating('gridshot', 1000 * 30, 30000)).toBeCloseTo(80, 12);
    expect(stepRating('precision', 1000 * 30, 30000)).toBeCloseTo(80, 12);
    expect(stepRating('flicks', 16, 30000)).toBeCloseTo(80, 12);
    expect(stepRating('tracking', 80, 30000)).toBe(80);
    expect(stepRating('clusters', 1200, 120000)).toBeCloseTo(80, 12);
  });
  it('a step\'s kill count comes from its stored params as the step loads', () => {
    expect(stepTotal('clusters', { total: 60 })).toBe(60);
    expect(stepTotal('clusters', {})).toBe(150);
    expect(stepTotal('clusters', undefined)).toBe(150);
    expect(stepTotal('clusters', { total: 61 })).toBe(150);
    // Saved under the first rules: the step loads with the defaults.
    expect(stepTotal('clusters', { total: 60, perWave: 20 })).toBe(150);
    expect(stepTotal('gridshot', { total: 60 })).toBeUndefined();
  });
  it('is judged on planned duration', () => {
    expect(stepRating('gridshot', 1000, 60000)).toBeLessThan(stepRating('gridshot', 1000, 30000));
  });
  it('rates bad input 0', () => {
    for (const d of DRILL_IDS) {
      for (const s of [-1, NaN, Infinity, -Infinity]) expect(stepRating(d, s, 30000)).toBe(0);
    }
    expect(stepRating('gridshot', 100, 0)).toBe(0);
    expect(stepRating('gridshot', 100, NaN)).toBe(0);
    expect(stepRating('gridshot', 100, -5)).toBe(0);
  });
});

describe('playlistTotal', () => {
  it('weights by planned duration', () => {
    expect(playlistTotal([{ rating: 100, plannedMs: 30000 }, { rating: 40, plannedMs: 90000 }])).toBe(55);
  });
  it('is 0 for empty or zero-weight lists', () => {
    expect(playlistTotal([])).toBe(0);
    expect(playlistTotal([{ rating: 50, plannedMs: 0 }])).toBe(0);
  });
  it('counts a non-finite rating as 0 with its weight', () => {
    expect(playlistTotal([{ rating: NaN, plannedMs: 30000 }, { rating: 100, plannedMs: 30000 }])).toBe(50);
    expect(playlistTotal([{ rating: Infinity, plannedMs: 30000 }, { rating: 80, plannedMs: 30000 }])).toBe(40);
  });
  it('skips entries with a bad duration', () => {
    expect(playlistTotal([{ rating: 10, plannedMs: NaN }, { rating: 20, plannedMs: -5 }, { rating: 80, plannedMs: 30000 }])).toBe(80);
  });
});
