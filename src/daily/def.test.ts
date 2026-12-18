import { describe, expect, it } from 'vitest';
import { CLASSIC_DRILLS, DRILL_IDS, resolveParams } from '../sim';
import pinned from './dailies-pinned.json';
import { isBoard } from '../account/boards';
import { DAILY_TWISTS, twistsFor } from './twists';
import { addDays, dailyConfig, dailyDate, dailyFor, dailyNumber, dayIndex, easternDate, epochOf } from './def';

// Every test passes its epoch: none depends on DAILY_EPOCH's value (it moves to the go-live day).
const EPOCH = '2026-12-01';

describe('easternDate', () => {
  it('the daily turns at midnight eastern', () => {
    expect(dailyNumber(easternDate(Date.parse('2026-12-15T03:00:00Z')), '2026-12-09')).toBe(6);
    const nums: number[] = [];
    const start = Date.parse('2026-12-14T00:00:00Z');
    for (let h = 0; h <= 48; h++) nums.push(dailyNumber(easternDate(start + h * 3600e3), '2026-12-09'));
    for (let i = 1; i < nums.length; i++) {
      const step = nums[i] - nums[i - 1];
      expect(step === 0 || step === 1).toBe(true);
      expect(step === 1).toBe(new Date(start + i * 3600e3).toISOString().endsWith('T05:00:00.000Z'));
    }
  });
});

describe('dates', () => {
  it('dayIndex and addDays', () => {
    expect(addDays('2026-12-09', 0)).toBe('2026-12-09');
    expect(addDays('2026-12-09', 1)).toBe('2026-12-10');
    expect(dayIndex('1970-01-01')).toBe(0);
    expect(dayIndex('1970-01-02')).toBe(1);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    for (const bad of ['2026-13-01', '2026-02-30', '2026-1-01', '20261201', '', 'x', '2026-12-01T00:00:00Z']) expect(dayIndex(bad), bad).toBeNaN();
  });

  it('a bad day gives nothing, never a throw', () => {
    expect(addDays('abc', 1)).toBeNull();
    expect(addDays('2026-12-01', NaN)).toBeNull();
    expect(addDays('2026-12-01', 0.5)).toBeNull();
    expect(addDays('1970-01-01', -1)).toBeNull();
    for (const n of [NaN, 0, -1, 1.5, Infinity]) expect(dailyDate(n, EPOCH), String(n)).toBeNull();
    expect(dailyDate(1, 'nope')).toBeNull();
    expect(dailyNumber('abc', EPOCH)).toBeNaN();
    expect(epochOf({ number: 1, date: 'abc', drill: 'gridshot', durationMs: 30000, twist: 'tiny' })).toBeNull();
  });

  it('an epoch before 1970 is no epoch', () => {
    expect(dailyNumber('2026-12-09', '1969-12-31')).toBeNaN();
    expect(dailyFor('1969-12-31', '1969-01-01')).toBeNull();
    expect(dailyFor('2026-12-09', '1969-12-31')).toBeNull();
    expect(dailyDate(1, '1969-12-31')).toBeNull();
    expect(dailyFor('1970-01-01', '1970-01-01')?.number).toBe(1);
  });
});

describe('dailyFor', () => {
  it('pinned dates', () => {
    // Recorded from the first green run and never regenerated after merge: a change re-picks live dailies.
    const got = ['2026-12-09', '2026-12-10', '2026-12-31', '2027-01-01', '2027-02-28', '2028-02-29'].map((d) => dailyFor(d, EPOCH));
    expect(got).toEqual(PINNED);
  });

  it('the epoch changes the number only', () => {
    for (const date of ['2026-12-20', '2026-12-31', '2027-06-15']) {
      const a = dailyFor(date, '2026-12-01')!;
      const b = dailyFor(date, '2026-12-20')!;
      expect({ ...a, number: 0 }).toEqual({ ...b, number: 0 });
      expect(a.number - b.number).toBe(19);
    }
  });

  it('1000 consecutive days', () => {
    const counts = new Map<string, number>();
    let prev = null as ReturnType<typeof dailyFor>;
    for (let i = 0; i < 1000; i++) {
      const d = dailyFor(addDays(EPOCH, i)!, EPOCH)!;
      expect(d.number).toBe(i + 1);
      expect(DAILY_TWISTS).toContain(d.twist);
      expect(twistsFor(d.drill)).toContain(d.twist);
      expect(isBoard({ drill: d.drill, durationMs: d.durationMs })).toBe(true);
      if (prev) {
        expect(d.drill, d.date).not.toBe(prev.drill);
        expect(d.twist, d.date).not.toBe(prev.twist);
      }
      counts.set(d.drill, (counts.get(d.drill) ?? 0) + 1);
      prev = d;
    }
    for (const drill of CLASSIC_DRILLS) {
      expect(counts.get(drill), drill).toBeGreaterThanOrEqual(190);
      expect(counts.get(drill), drill).toBeLessThanOrEqual(210);
    }
    // The daily stays on the classic five: never a switch drill.
    expect([...counts.keys()].sort()).toEqual([...CLASSIC_DRILLS].sort());
  });

  it('dailies 1..2000 are unchanged', () => {
    // Captured from the code before DRILL_IDS grew (dailies-pinned.json); never regenerate. The fixture's
    // own epoch numbers them: a pick depends only on the absolute day.
    expect(pinned.dailies.length).toBe(2000);
    const got = [];
    for (let n = 1; n <= 2000; n++) got.push(dailyFor(dailyDate(n, pinned.epoch)!, pinned.epoch));
    expect(got).toEqual(pinned.dailies);
    expect(DRILL_IDS.length).toBe(7);
  });

  it('number below 1 is no daily', () => {
    expect(dailyFor(addDays(EPOCH, -1)!, EPOCH)).toBeNull();
    expect(dailyFor(EPOCH, EPOCH)?.number).toBe(1);
    expect(dailyFor('2026-13-01', EPOCH)).toBeNull();
    expect(dailyFor('2026-12-09', 'nope')).toBeNull();
  });

  it('dailyDate inverts dailyNumber', () => {
    for (const n of [1, 2, 31, 365, 366]) expect(dailyNumber(dailyDate(n, EPOCH)!, EPOCH)).toBe(n);
    expect(dailyDate(1, EPOCH)).toBe(EPOCH);
    expect(dailyDate(32, EPOCH)).toBe('2027-01-01');
  });

  it('epochOf', () => {
    for (const d of PINNED) expect(epochOf(d!)).toBe(EPOCH);
    expect(epochOf(dailyFor('2027-02-28', '2026-12-20')!)).toBe('2026-12-20');
  });
});

describe('dailyConfig', () => {
  it('carries only the twist’s keys', () => {
    const shrinking = dailyConfig({ number: 9, date: '2026-12-09', drill: 'gridshot', durationMs: 30000, twist: 'shrinking', seed: 7 }, 0.022);
    expect(shrinking).toEqual({
      drill: 'gridshot',
      seed: 7,
      durationMs: 30000,
      degPerCount: 0.022,
      params: resolveParams('gridshot'),
      modifiers: { shrinkTo: 0.4 },
    });
    expect('variant' in shrinking).toBe(false);
    const tiny = dailyConfig({ number: 9, date: '2026-12-09', drill: 'tracking', durationMs: 15000, twist: 'tiny', seed: 8 }, 0.05);
    expect(tiny).toEqual({ drill: 'tracking', seed: 8, durationMs: 15000, degPerCount: 0.05, params: resolveParams('tracking'), variant: { sizeMul: 0.6 } });
    expect('modifiers' in tiny).toBe(false);
  });
});

// Recorded 2026-12-08 under epoch 2026-12-01. Never regenerate.
const PINNED: ReturnType<typeof dailyFor>[] = [
  { number: 9, date: '2026-12-09', drill: 'clusters', durationMs: 120000, twist: 'tiny' },
  { number: 10, date: '2026-12-10', drill: 'flicks', durationMs: 15000, twist: 'sudden' },
  { number: 31, date: '2026-12-31', drill: 'flicks', durationMs: 60000, twist: 'tiny' },
  { number: 32, date: '2027-01-01', drill: 'gridshot', durationMs: 30000, twist: 'sudden' },
  { number: 90, date: '2027-02-28', drill: 'flicks', durationMs: 30000, twist: 'mirrored' },
  { number: 456, date: '2028-02-29', drill: 'precision', durationMs: 15000, twist: 'mirrored' },
];
