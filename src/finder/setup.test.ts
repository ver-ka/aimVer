import { describe, expect, it } from 'vitest';
import { DAYS_GOAL, checkDue, daysText, distinctDays, localDay, parseSetupKey, poolSetup } from './setup';

/** An ISO time at a local wall-clock time (so the tests hold in any time zone). */
const at = (y: number, m: number, d: number, h = 12, min = 0): string => new Date(y, m - 1, d, h, min).toISOString();

describe('checkDue', () => {
  const key = { dpi: 800, cm360: 34, gameId: 'valorant' };

  it('is due before any check has passed', () => {
    expect(checkDue(null, key)).toBe(true);
  });

  it('is not due at the settings of the last passed check', () => {
    expect(checkDue({ ...key }, key)).toBe(false);
    expect(checkDue({ dpi: 800, cm360: 34, gameId: null }, { dpi: 800, cm360: 34, gameId: null })).toBe(false);
  });

  it('is due again when the dpi, cm/360 or game differs', () => {
    expect(checkDue(key, { ...key, dpi: 1600 })).toBe(true);
    expect(checkDue(key, { ...key, cm360: 34.1 })).toBe(true);
    expect(checkDue(key, { ...key, cm360: 34.000001 })).toBe(true);
    expect(checkDue(key, { ...key, gameId: 'cs2' })).toBe(true);
    expect(checkDue(key, { ...key, gameId: null })).toBe(true);
  });
});

describe('parseSetupKey', () => {
  it('reads a stored check', () => {
    expect(parseSetupKey({ dpi: 800, cm360: 34, gameId: null })).toEqual({ dpi: 800, cm360: 34, gameId: null });
    expect(parseSetupKey({ dpi: 1600, cm360: 46.67, gameId: 'valorant', extra: 1 })).toEqual({ dpi: 1600, cm360: 46.67, gameId: 'valorant' });
  });

  it('refuses anything else', () => {
    for (const v of [null, undefined, 3, 'x', {}, { dpi: 800, cm360: 34 }, { dpi: 0, cm360: 34, gameId: null }, { dpi: 800, cm360: NaN, gameId: null }, { dpi: '800', cm360: 34, gameId: null }, { dpi: 800, cm360: 34, gameId: 5 }]) {
      expect(parseSetupKey(v)).toBeNull();
    }
  });
});

describe('days', () => {
  it('a local day per calendar date', () => {
    expect(localDay(at(2026, 12, 3, 9))).toBe('2026-12-3');
    expect(localDay(at(2026, 12, 3, 23, 59))).toBe('2026-12-3');
    expect(localDay(at(2026, 12, 4, 0, 1))).toBe('2026-12-4');
    expect(localDay('not a time')).toBeNull();
  });

  it('counts distinct local calendar days, not sessions or 24 h spans', () => {
    expect(distinctDays([])).toBe(0);
    expect(distinctDays([{ at: at(2026, 12, 3, 9) }, { at: at(2026, 12, 3, 21) }, { at: at(2026, 12, 3, 23, 59) }])).toBe(1);
    // Two minutes apart across midnight: two days.
    expect(distinctDays([{ at: at(2026, 12, 3, 23, 59) }, { at: at(2026, 12, 4, 0, 1) }])).toBe(2);
    // The same date in other months and years are other days.
    expect(distinctDays([{ at: at(2026, 11, 3) }, { at: at(2026, 12, 3) }, { at: at(2025, 12, 3) }])).toBe(3);
    expect(distinctDays([{ at: at(2026, 12, 1) }, { at: 'bad' }, { at: at(2026, 12, 1, 8) }])).toBe(1);
  });

  it('poolSetup: the days and whether any pooled session was played without raw input', () => {
    expect(poolSetup([])).toEqual({ days: 0, rawOff: false });
    expect(poolSetup([{ at: at(2026, 12, 1), raw: true }, { at: at(2026, 12, 2), raw: true }])).toEqual({ days: 2, rawOff: false });
    expect(poolSetup([{ at: at(2026, 12, 1), raw: true }, { at: at(2026, 12, 1, 18), raw: false }])).toEqual({ days: 1, rawOff: true });
  });

  it('shows n / 3 from one day until the third', () => {
    expect(DAYS_GOAL).toBe(3);
    expect(daysText(0)).toBeNull();
    expect(daysText(1)).toBe('1 / 3');
    expect(daysText(2)).toBe('2 / 3');
    expect(daysText(3)).toBeNull();
    expect(daysText(5)).toBeNull();
  });
});
