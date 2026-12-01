import { afterEach, describe, expect, it, vi } from 'vitest';
import { presetHash } from './hash';
import { defaultStep, repairStep } from './repair';
import type { Preset } from './types';

const steps = () => [repairStep({ drill: 'gridshot', params: { cols: 4 }, modifiers: { lifetimeMs: 900 } }), defaultStep('tracking')];

describe('presetHash', () => {
  it('is lowercase hex and stable', () => {
    const h = presetHash({ steps: steps() });
    expect(h).toMatch(/^[0-9a-f]{14}$/);
    expect(presetHash({ steps: steps() })).toBe(h);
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
