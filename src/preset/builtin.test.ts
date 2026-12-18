import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS, RETIRED_PRESETS } from './builtin';
import { presetHash } from './hash';
import { repairPreset } from './repair';
import { PRESET_MAX_MS } from './types';

describe('BUILTIN_PRESETS', () => {
  it('has the three retired ids, still in BUILTIN_PRESETS', () => {
    expect(RETIRED_PRESETS.map((p) => p.id)).toEqual(['builtin-warmup', 'builtin-precision', 'builtin-reflex']);
    expect(RETIRED_PRESETS.map((p) => p.name)).toEqual(['warm-up', 'precision', 'reflex']);
    for (const p of RETIRED_PRESETS) expect(BUILTIN_PRESETS).toContain(p);
  });
  it('keeps each built-in\'s hash through the rename (bests are stored by hash, and the hash ignores the name)', () => {
    expect(RETIRED_PRESETS.map((p) => presetHash(p))).toEqual(['019c6ca10bcd98', '054a5b9ff5b6be', '034545cf5a911a']);
    expect(presetHash({ ...RETIRED_PRESETS[0], name: 'anything' } as typeof RETIRED_PRESETS[0])).toBe(presetHash(RETIRED_PRESETS[0]));
  });
  it('is already valid and within the limits', () => {
    for (const p of BUILTIN_PRESETS) {
      expect(p.builtin).toBe(true);
      expect({ ...repairPreset(p, p.id, 'x'), builtin: true }).toEqual(p);
      expect(p.steps.reduce((a, s) => a + s.durationMs, 0)).toBeLessThanOrEqual(PRESET_MAX_MS);
    }
  });
  it('is deeply frozen', () => {
    'use strict';
    const p = RETIRED_PRESETS[2];
    expect(Object.isFrozen(BUILTIN_PRESETS) && Object.isFrozen(p) && Object.isFrozen(p.steps)).toBe(true);
    expect(Object.isFrozen(p.steps[0]) && Object.isFrozen(p.steps[0].params) && Object.isFrozen(p.steps[0].modifiers)).toBe(true);
    expect(() => { p.steps[0].durationMs = 1; }).toThrow(TypeError);
    expect(() => { (p.steps[0].modifiers as { lifetimeMs: number | null }).lifetimeMs = 1; }).toThrow(TypeError);
    expect(() => { p.steps.push(p.steps[0]); }).toThrow(TypeError);
    expect(p.steps[0].durationMs).toBe(30000);
  });
  it('holds the specified steps', () => {
    const [w, pr, r] = RETIRED_PRESETS;
    expect(w.steps.map((s) => [s.drill, s.durationMs])).toEqual([['gridshot', 30000], ['flicks', 30000], ['tracking', 30000]]);
    expect(pr.steps.map((s) => [s.drill, s.durationMs])).toEqual([['precision', 45000], ['flicks', 45000]]);
    expect(pr.steps[1].params).toMatchObject({ radius: 0.25 });
    expect(r.steps[0].modifiers.lifetimeMs).toBe(900);
    expect(r.steps[1].modifiers).toMatchObject({ shrinkTo: 0.4, lifetimeMs: 1500 });
  });
});
