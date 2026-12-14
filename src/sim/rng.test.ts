import { describe, expect, it } from 'vitest';
import { mulberry32, mulberry32First } from './rng';

describe('mulberry32', () => {
  it('is deterministic per seed', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    for (let i = 0; i < 5; i++) expect(a()).toBe(b());
  });
  it('differs between seeds', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const xs = Array.from({ length: 5 }, () => a());
    const ys = Array.from({ length: 5 }, () => b());
    expect(xs).not.toEqual(ys);
  });
  it('stays in [0, 1)', () => {
    const r = mulberry32(123);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('mulberry32First', () => {
  it('equals the first draw of mulberry32 for every seed tried, the extremes included', () => {
    const seeds = [0, 1, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff, -1, 2 ** 32, 2 ** 32 + 5];
    const step = mulberry32(2024);
    for (let i = 0; i < 10000; i++) seeds.push(i, Math.floor(step() * 2 ** 32));
    for (const seed of seeds) expect(mulberry32First(seed)).toBe(mulberry32(seed)());
  });
});
