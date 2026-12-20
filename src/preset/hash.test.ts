import { afterEach, describe, expect, it, vi } from 'vitest';
import { presetHash } from './hash';
import { DEFAULT_PARAMS, DRILL_IDS } from '../sim';
import { defaultStep, repairStep } from './repair';
import { ROUTINES } from './routines';
import type { Preset } from './types';

const steps = () => [repairStep({ drill: 'gridshot', params: { cols: 4 }, modifiers: { lifetimeMs: 900 } }), defaultStep('tracking')];

describe('presetHash is unchanged by the switching rework', () => {
  it('keeps the hash of every clicking routine level', () => {
    const clicking = ROUTINES.find((r) => r.id === 'clicking')!;
    expect(clicking.levels.map((l) => presetHash(l))).toEqual(['15794538c7ad56', '10ce92fa3f0c13', '1f0c0690774e1a']);
  });
  it('keeps the hash of a gridshot-only custom preset', () => {
    expect(presetHash({ steps: [defaultStep('gridshot'), defaultStep('flicks')] })).toBe('015c08e3bbb38d');
  });
});

describe('presetHash', () => {
  it('is lowercase hex and stable', () => {
    const h = presetHash({ steps: steps() });
    expect(h).toMatch(/^[0-9a-f]{14}$/);
    expect(presetHash({ steps: steps() })).toBe(h);
  });
  it('keeps the hash of a step without a warm-up flag', () => {
    expect(presetHash({ steps: steps() })).toBe('114b5ec8176bdb');
  });
  it('changes when a step is a warm-up', () => {
    const s = steps();
    const base = presetHash({ steps: s });
    s[0].warmup = true;
    expect(presetHash({ steps: s })).not.toBe(base);
  });
  it('ignores key order, name, id and dates', () => {
    const a: Preset = { id: 'a', name: 'one', steps: steps(), createdAt: 'x', updatedAt: 'y' };
    const reordered = steps().map((s) => ({ modifiers: s.modifiers, params: Object.fromEntries(Object.entries(s.params).reverse()), durationMs: s.durationMs, drill: s.drill })) as Preset['steps'];
    expect(presetHash({ steps: reordered })).toBe(presetHash(a));
    expect(presetHash({ ...a, id: 'b', name: 'two', createdAt: 'z' } as Preset)).toBe(presetHash(a));
  });
  it('changes with any step field', () => {
    const base = presetHash({ steps: steps() });
    const variants: ((s: Preset['steps']) => void)[] = [
      (s) => { s[0].drill = 'flicks'; },
      (s) => { s[0].durationMs += 1000; },
      (s) => { (s[0].params as { cols: number }).cols = 5; },
      (s) => { s[0].modifiers.lifetimeMs = 901; },
      (s) => { s[0].modifiers.shrinkTo = 0.5; },
      (s) => { s[0].modifiers.moveDegPerSec = 5; },
      (s) => { s[0].modifiers.suddenDeath = true; },
      (s) => { s.reverse(); },
      (s) => { s.pop(); },
    ];
    const seen = new Set([base]);
    for (const mutate of variants) {
      const s = steps();
      mutate(s);
      seen.add(presetHash({ steps: s }));
    }
    expect(seen.size).toBe(variants.length + 1);
  });
  it('hashes -0 and 0 equally', () => {
    const a = steps();
    const b = steps();
    (a[1].params as { maxPitchDeg?: number }).maxPitchDeg = 0;
    (b[1].params as { maxPitchDeg?: number }).maxPitchDeg = -0;
    a[0].modifiers.moveDegPerSec = 0;
    b[0].modifiers.moveDegPerSec = -0;
    expect(presetHash({ steps: a })).toBe(presetHash({ steps: b }));
  });
  it('changes with each individual param and modifier field', () => {
    for (const drill of DRILL_IDS) {
      const base = presetHash({ steps: [defaultStep(drill)] });
      const seen = new Set([base]);
      let n = 1;
      for (const key of Object.keys(DEFAULT_PARAMS[drill])) {
        const s = defaultStep(drill);
        (s.params as unknown as Record<string, number>)[key] += 0.5;
        seen.add(presetHash({ steps: [s] }));
        n++;
      }
      const mods: [string, number | boolean][] = [['lifetimeMs', 900], ['shrinkTo', 0.5], ['moveDegPerSec', 5], ['suddenDeath', true]];
      for (const [key, v] of mods) {
        const s = defaultStep(drill);
        (s.modifiers as unknown as Record<string, unknown>)[key] = v;
        seen.add(presetHash({ steps: [s] }));
        n++;
      }
      expect(seen.size).toBe(n);
    }
  });
  it('is empty-safe', () => {
    expect(presetHash({ steps: [] })).toMatch(/^[0-9a-f]{14}$/);
  });
});

describe('presetHash and the rules version', () => {
  afterEach(() => {
    vi.doUnmock('../sim');
    vi.resetModules();
  });
  it('changes with a different RULES_VERSION', async () => {
    const real = presetHash({ steps: steps() });
    vi.resetModules();
    vi.doMock('../sim', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sim')>()), RULES_VERSION: 99 }));
    const mocked = await import('./hash');
    expect(mocked.presetHash({ steps: steps() })).not.toBe(real);
  });
});
