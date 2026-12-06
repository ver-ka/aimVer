import { describe, expect, it } from 'vitest';
import { honoursTestMode, parseMode } from './mode';

describe('honoursTestMode', () => {
  it('a probe build honours test mode; a production build without the flag does not', () => {
    expect(honoursTestMode('production', '1')).toBe(true);
    expect(honoursTestMode('production', undefined)).toBe(false);
    expect(honoursTestMode('production', '0')).toBe(false);
    expect(honoursTestMode('development', undefined)).toBe(true);
    // only the exact string: a flag that looks on is still off
    for (const almost of ['', 'true', 'yes', ' 1', '1 ', '01']) expect(honoursTestMode('production', almost), almost).toBe(false);
  });
});

describe('parseMode', () => {
  it('is off with an empty query', () => {
    expect(parseMode('', false)).toEqual({ e2e: false, seed: 1, ms: null, cd: null, noRaw: false });
  });

  it('reads every test override with e2e=1', () => {
    expect(parseMode('?e2e=1&seed=7&ms=1500&cd=200&raw=0', false)).toEqual({
      e2e: true,
      seed: 7,
      ms: 1500,
      cd: 200,
      noRaw: true,
    });
  });

  it('ignores ms, cd and raw without e2e=1', () => {
    expect(parseMode('?seed=7&ms=1500&cd=200&raw=0', false)).toEqual({ e2e: false, seed: 7, ms: null, cd: null, noRaw: false });
    expect(parseMode('?e2e=true&ms=1500', false).e2e).toBe(false);
  });

  it('never honours test mode in a production build', () => {
    expect(parseMode('?e2e=1&seed=7&ms=1500&cd=200&raw=0', true)).toEqual({ e2e: false, seed: 7, ms: null, cd: null, noRaw: false });
  });

  it('drops overrides that are not positive finite numbers', () => {
    for (const bad of ['0', '-5', 'abc', '', 'Infinity', 'NaN']) {
      const m = parseMode(`?e2e=1&ms=${bad}&cd=${bad}`, false);
      expect(m.ms).toBeNull();
      expect(m.cd).toBeNull();
    }
  });

  it('keeps raw on unless raw is exactly 0', () => {
    expect(parseMode('?e2e=1', false).noRaw).toBe(false);
    expect(parseMode('?e2e=1&raw=1', false).noRaw).toBe(false);
  });

  it('falls back to seed 1 for a missing seed or one that is not an integer and wraps the rest to uint32', () => {
    expect(parseMode('?e2e=1', false).seed).toBe(1);
    expect(parseMode('?seed=abc', false).seed).toBe(1);
    expect(parseMode('?seed=1.5', false).seed).toBe(1);
    expect(parseMode('?seed=-1', false).seed).toBe(4294967295);
    expect(parseMode('?seed=4294967296', false).seed).toBe(0);
  });
});
