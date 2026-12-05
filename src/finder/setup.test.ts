import { describe, expect, it } from 'vitest';
import { checkDue, parseSetupKey, poolKeyOf, poolMarks, samePool } from './setup';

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

describe('pool key', () => {
  it('samePool: the same dpi and game, nothing else', () => {
    const a = poolKeyOf({ dpi: 800, gameId: 'valorant' });
    expect(a).toEqual({ dpi: 800, gameId: 'valorant' });
    expect(samePool(a, poolKeyOf({ dpi: 800, gameId: 'valorant' }))).toBe(true);
    expect(samePool(a, poolKeyOf({ dpi: 1600, gameId: 'valorant' }))).toBe(false);
    expect(samePool(a, poolKeyOf({ dpi: 800, gameId: 'cs2' }))).toBe(false);
    expect(samePool(a, poolKeyOf({ dpi: 800, gameId: null }))).toBe(false);
    expect(samePool(poolKeyOf({ dpi: 800, gameId: null }), poolKeyOf({ dpi: 800, gameId: null }))).toBe(true);
  });

  it('poolMarks: whether any pooled session was played without raw input', () => {
    expect(poolMarks([])).toEqual({ rawOff: false });
    expect(poolMarks([{ raw: true }, { raw: true }])).toEqual({ rawOff: false });
    expect(poolMarks([{ raw: true }, { raw: false }])).toEqual({ rawOff: true });
  });
});
