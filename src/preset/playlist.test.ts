import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS } from './builtin';
import { stepConfig, stepSeed } from './playlist';

describe('stepSeed', () => {
  it('is a deterministic uint32', () => {
    for (const seed of [0, 1, 123456, 2 ** 32 - 1, -5, 1.5e10]) {
      for (let i = 0; i < 12; i++) {
        const v = stepSeed(seed, i);
        expect(v).toBe(stepSeed(seed, i));
        expect(Number.isInteger(v) && v >= 0 && v <= 0xffffffff).toBe(true);
      }
    }
  });
  it('differs across indices and seeds', () => {
    for (const seed of [0, 1, 99, 2 ** 32 - 1]) {
      expect(new Set(Array.from({ length: 12 }, (_, i) => stepSeed(seed, i))).size).toBe(12);
    }
    expect(new Set([0, 1, 2, 3, 4, 5].map((s) => stepSeed(s, 0))).size).toBe(6);
  });
});

describe('stepSeed distinctness', () => {
  it('has no collisions over many related seeds and indices 0..11', () => {
    const c = (i: number) => Math.imul(i + 1, 0x9e3779b9) >>> 0;
    const seeds = new Set<number>();
    for (let s = 0; s < 2000; s++) seeds.add(s);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) for (const s of [0, 1, 12345, 2 ** 31]) seeds.add((s ^ c(i) ^ c(j)) >>> 0);
    const seen = new Set<number>();
    for (const s of seeds) for (let i = 0; i < 12; i++) seen.add(stepSeed(s, i));
    expect(seen.size).toBe(seeds.size * 12);
  });
});

describe('stepConfig', () => {
  const p = BUILTIN_PRESETS[2];
  it('builds the run config', () => {
    const c = stepConfig(p, 1, 42, 0.05);
    expect(c).toEqual({ drill: 'flicks', seed: stepSeed(42, 1), durationMs: 30000, degPerCount: 0.05, params: p.steps[1].params, modifiers: p.steps[1].modifiers });
  });
  it('returns copies', () => {
    const c = stepConfig(p, 0, 1, 0.05);
    expect(c.params).not.toBe(p.steps[0].params);
    expect(c.modifiers).not.toBe(p.steps[0].modifiers);
    (c.modifiers as { lifetimeMs: number }).lifetimeMs = 1;
    expect(p.steps[0].modifiers.lifetimeMs).toBe(900);
  });
  it('rejects a missing step', () => {
    expect(() => stepConfig(p, 9, 1, 0.05)).toThrow(RangeError);
  });
});
