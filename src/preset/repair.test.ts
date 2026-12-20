import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, DRILL_IDS, resolveModifiers, resolveParams } from '../sim';
import { defaultStep, repairName, repairPreset, repairStep } from './repair';
import { MAX_STEPS, PRESET_MAX_MS, type Preset } from './types';

const NOW = '2026-12-01T10:00:00.000Z';
const hostile = [null, undefined, 0, 7, NaN, 'gridshot', '', true, [], [1, 2, 3], () => 1, Symbol('x')];

describe('repairStep warmup', () => {
  const base = { drill: 'gridshot', durationMs: 60000 };
  it('keeps warmup: true', () => expect(repairStep({ ...base, warmup: true }).warmup).toBe(true));
  it('drops false and non-boolean values, leaving no key', () => {
    expect('warmup' in repairStep({ ...base, warmup: false })).toBe(false);
    expect('warmup' in repairStep({ ...base, warmup: 'yes' })).toBe(false);
    expect('warmup' in repairStep(base)).toBe(false);
  });
});

describe('defaultStep', () => {
  it('is 30 s (clusters: its 120 s cap) with default params and no modifiers', () => {
    for (const d of DRILL_IDS) {
      const durationMs = d === 'clusters' ? 120000 : 30000;
      expect(defaultStep(d)).toEqual({ drill: d, durationMs, params: DEFAULT_PARAMS[d], modifiers: resolveModifiers(d) });
    }
  });
  it('a clusters step is always its cap long, and keeps no modifiers', () => {
    for (const durationMs of [5000, 30000, 120000, 999999, NaN, undefined]) {
      expect(repairStep({ drill: 'clusters', durationMs }).durationMs).toBe(120000);
    }
    const s = repairStep({ drill: 'clusters', params: { total: 60, radius2: 0.6, distance: 99 }, modifiers: { suddenDeath: true, lifetimeMs: 900 } });
    expect(s.params).toEqual({ ...DEFAULT_PARAMS.clusters, total: 60, radius2: 0.6 });
    expect(s.modifiers).toEqual(resolveModifiers('clusters'));
    expect(s.modifiers.suddenDeath).toBe(false);
  });
  it('a clusters step saved under the first rules (per wave, start and end radius, cluster size) loads with the defaults', () => {
    const first = { total: 60, perWave: 12, startRadius: 0.3, endRadius: 0.1, clusterDeg: 8, distance: 12, spreadYawDeg: 20, spreadPitchDeg: 6 };
    for (const old of [first, { perWave: 25 }, { total: 150, clusterDeg: 12 }, { startRadius: 0.22, distance: 9 }, { endRadius: 0.08, spreadYawDeg: 10 }]) {
      expect(repairStep({ drill: 'clusters', durationMs: 120000, params: old })).toEqual(defaultStep('clusters'));
    }
    const p = repairPreset({ name: 'old', steps: [{ drill: 'gridshot', durationMs: 30000 }, { drill: 'clusters', durationMs: 120000, params: first }] }, 'id', NOW);
    expect(p!.steps[1]).toEqual(defaultStep('clusters'));
    // Only clusters: the other drills ignore keys they do not have, as before.
    expect(repairStep({ drill: 'precision', params: { radius: 0.2, perWave: 5 } }).params).toEqual({ ...DEFAULT_PARAMS.precision, radius: 0.2 });
    // Today's params are kept.
    expect(repairStep({ drill: 'clusters', params: { total: 60, radius2: 0.6 } }).params).toEqual({ ...DEFAULT_PARAMS.clusters, total: 60, radius2: 0.6 });
  });
  it('does not share params with the defaults', () => {
    const s = defaultStep('flicks');
    expect(s.params).not.toBe(DEFAULT_PARAMS.flicks);
  });
});

describe('repairStep', () => {
  it('never throws on hostile input', () => {
    for (const h of hostile) expect(repairStep(h)).toEqual(defaultStep('gridshot'));
  });
  it('falls back per field', () => {
    expect(repairStep({ drill: 'nope', durationMs: 'x', params: 5, modifiers: [] })).toEqual(defaultStep('gridshot'));
    for (const h of hostile) expect(repairStep({ drill: 'flicks', params: h, modifiers: h }).drill).toBe('flicks');
  });
  it('rounds duration to a second and clamps it', () => {
    expect(repairStep({ durationMs: 12400 }).durationMs).toBe(12000);
    expect(repairStep({ durationMs: 12500 }).durationMs).toBe(13000);
    expect(repairStep({ durationMs: 1 }).durationMs).toBe(5000);
    expect(repairStep({ durationMs: 1e9 }).durationMs).toBe(120000);
    expect(repairStep({ durationMs: -Infinity }).durationMs).toBe(30000);
    expect(repairStep({ durationMs: Infinity }).durationMs).toBe(30000);
    expect(repairStep({ durationMs: NaN }).durationMs).toBe(30000);
  });
  it('resolves params and modifiers through the simulation', () => {
    const s = repairStep({ drill: 'gridshot', params: { cols: 99, radius: 0.7, junk: 1 }, modifiers: { shrinkTo: 0.5, suddenDeath: 'yes' } });
    expect(s.params).toEqual(resolveParams('gridshot', { radius: 0.7 }));
    expect(s.modifiers).toEqual(resolveModifiers('gridshot', { shrinkTo: 0.5 }));
    expect(s.modifiers.lifetimeMs).not.toBeNull();
  });
  it('gives tracking no modifiers', () => {
    expect(repairStep({ drill: 'tracking', modifiers: { lifetimeMs: 900 } }).modifiers).toEqual(resolveModifiers('tracking'));
  });
  it('gives the switch drills no modifiers, and keeps their params inside the bounds', () => {
    for (const drill of ['switchtrack', 'switchflick'] as const) {
      const s = repairStep({ drill, durationMs: 15000, params: { count: 5, distance: 20, minSpeedDegPerSec: 12 }, modifiers: { lifetimeMs: 900, suddenDeath: true } });
      expect(s.drill).toBe(drill);
      expect(s.durationMs).toBe(15000);
      expect(s.modifiers).toEqual(resolveModifiers(drill));
      // distance 20 is past the line's 16: the default
      expect(s.params).toEqual(resolveParams(drill, { count: 5, minSpeedDegPerSec: 12 }));
    }
    expect((repairStep({ drill: 'switchtrack', params: { killMs: 800 } }).params as { killMs: number }).killMs).toBe(800);
    expect((repairStep({ drill: 'switchtrack', params: { killMs: 801 } }).params as { killMs: number }).killMs).toBe(500);
  });
  it('a stored switch flicking step of the old rules takes the new defaults, keeping its radius and count', () => {
    const old = { drill: 'switchflick', durationMs: 30000, params: { count: 4, radius: 0.6, distance: 12, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 22, minSpawnDeg: 10 } };
    const params = repairStep(old).params as unknown as Record<string, number>;
    for (const k of ['minSpeedDegPerSec', 'maxSpeedDegPerSec', 'rangeYawDeg']) expect(params).not.toHaveProperty(k);
    expect(params).toMatchObject({ count: 4, radius: 0.6, distance: 12, spreadYawDeg: 20, spreadPitchDeg: 7.5, holdMs: 200, minSpawnDeg: 10 });
    expect(repairStep({ drill: 'switchflick', params: { minSpeedDegPerSec: 10, rangeYawDeg: 22 } }).params).toEqual(DEFAULT_PARAMS.switchflick);
  });
  it('ignores getters, inherited fields and __proto__ keys', () => {
    const evil = { get drill(): string { throw new Error('boom'); }, get params(): object { throw new Error('boom'); } };
    expect(repairStep(evil)).toEqual(defaultStep('gridshot'));
    const proxy = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('boom'); } });
    expect(repairStep(proxy)).toEqual(defaultStep('gridshot'));
    const inherited = Object.create({ drill: 'flicks', durationMs: 60000 });
    expect(repairStep(inherited)).toEqual(defaultStep('gridshot'));
    const proto = JSON.parse('{"__proto__":{"drill":"flicks"},"params":{"__proto__":{"cols":4}}}');
    expect(repairStep(proto)).toEqual(defaultStep('gridshot'));
    expect(({} as Record<string, unknown>).drill).toBeUndefined();
  });
  it('survives very deep nesting and huge arrays in params', () => {
    let deep: unknown = {};
    for (let i = 0; i < 100000; i++) deep = { x: deep };
    expect(repairStep({ params: deep, modifiers: deep }).drill).toBe('gridshot');
    expect(repairStep({ params: new Array(1e7).fill(1) }).drill).toBe('gridshot');
  });
  it('is idempotent and passes a valid step through unchanged', () => {
    const s = repairStep({ drill: 'precision', durationMs: 45000, params: { live: 4 }, modifiers: { lifetimeMs: 1200, suddenDeath: true } });
    expect(repairStep(s)).toEqual(s);
  });
});

describe('repairName', () => {
  it('trims and falls back', () => {
    expect(repairName('  my preset  ')).toBe('my preset');
    for (const h of [null, 3, '', '   ', '\n\t', {}, []]) expect(repairName(h)).toBe('preset');
  });
  it('caps at 32 characters without splitting a surrogate pair', () => {
    expect(repairName('x'.repeat(100))).toHaveLength(32);
    const n = repairName('a'.repeat(31) + '\u{1F600}');
    expect(n).toBe('a'.repeat(31));
    expect(repairName('x'.repeat(5e6))).toHaveLength(32);
  });
  it('replaces control characters', () => {
    expect(repairName('a\u0000b\nc')).toBe('a b c');
  });
  it('removes direction marks and overrides, which could reorder the text around a name', () => {
    expect(repairName('\u202Eevil\u202C')).toBe('evil');
    expect(repairName('a\u200Fb\u2066c\u2069\u061C')).toBe('abc');
  });
  it('treats a name with nothing visible as no name, and leaves joined emoji alone', () => {
    for (const blank of ['\u200B\u200B', '\uFEFF', ' \u200D \u2060', '\u00AD', '\u202E\u202C', '\u2800', '\u3164 \u115F', '\u2063\u034F']) expect(repairName(blank)).toBe('preset');
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(repairName(family)).toBe(family);
  });
  it('is stable: repairing a repaired name changes nothing', () => {
    for (const raw of ['  a\u202Eb  ', '\u200Bx', 'x'.repeat(40) + '\u200E', 'a\u0000\u202E']) {
      const once = repairName(raw);
      expect(repairName(once)).toBe(once);
    }
  });
});

const valid = (): Preset => ({
  id: 'p1',
  name: 'mine',
  steps: [defaultStep('gridshot'), { ...defaultStep('flicks'), durationMs: 45000 }],
  createdAt: '2026-11-30T09:00:00.000Z',
  updatedAt: '2026-11-30T09:30:00.000Z',
});

describe('repairPreset', () => {
  it('passes a valid preset through unchanged', () => {
    const p = valid();
    expect(repairPreset(p, 'p1', NOW)).toEqual(p);
  });
  it('returns null without a usable step', () => {
    for (const h of [...hostile, {}, { steps: [] }, { steps: 'abc' }, { steps: { length: 3 } }]) expect(repairPreset(h, 'i', NOW)).toBeNull();
  });
  it('repairs junk steps instead of dropping them', () => {
    const p = repairPreset({ steps: [null, 4, 'x'] }, 'i', NOW);
    expect(p?.steps).toEqual([defaultStep('gridshot'), defaultStep('gridshot'), defaultStep('gridshot')]);
  });
  it('uses at most 12 steps, even from 10,000', () => {
    const steps = Array.from({ length: 10000 }, () => ({ drill: 'flicks', durationMs: 5000 }));
    expect(repairPreset({ steps }, 'i', NOW)?.steps).toHaveLength(MAX_STEPS);
  });
  it('reads a huge sparse array cheaply', () => {
    const steps = new Array(4e9 - 1);
    steps[0] = { drill: 'flicks' };
    expect(repairPreset({ steps }, 'i', NOW)?.steps.length).toBe(MAX_STEPS);
  });
  it('drops steps from the end past 10 minutes', () => {
    const steps = Array.from({ length: 10 }, () => ({ durationMs: 120000 }));
    const p = repairPreset({ steps }, 'i', NOW);
    expect(p?.steps).toHaveLength(5);
    expect(p?.steps.reduce((a, s) => a + s.durationMs, 0)).toBeLessThanOrEqual(PRESET_MAX_MS);
    expect(repairPreset({ steps: Array.from({ length: 12 }, () => ({ durationMs: 120000 })) }, 'i', NOW)?.steps).toHaveLength(5);
  });
  it('repairs dates, name and ignores builtin and id in the input', () => {
    const p = repairPreset({ ...valid(), id: 'evil', builtin: true, createdAt: 'yesterday', updatedAt: 5, name: 12 }, 'mine', NOW);
    expect(p).toMatchObject({ id: 'mine', name: 'preset', createdAt: NOW, updatedAt: NOW });
    expect(p).not.toHaveProperty('builtin');
    expect(repairPreset({ ...valid(), createdAt: '2026-13-45T99:99:99Z' }, 'i', NOW)?.createdAt).toBe(NOW);
  });
  it('never throws on proxies, revoked proxies or array-likes', () => {
    const boom = () => { throw new Error('boom'); };
    const trapped = new Proxy([{ drill: 'flicks' }], { get: boom, getOwnPropertyDescriptor: boom, has: boom, ownKeys: boom });
    expect(repairPreset({ steps: trapped }, 'i', NOW)).toBeNull();
    const lengthOnly = new Proxy([{ drill: 'flicks' }, { drill: 'tracking' }], { getOwnPropertyDescriptor: boom });
    expect(repairPreset({ steps: lengthOnly }, 'i', NOW)?.steps).toHaveLength(2);
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    expect(repairPreset({ steps: revoked.proxy }, 'i', NOW)).toBeNull();
    expect(repairPreset(new Proxy({}, { getOwnPropertyDescriptor: boom }), 'i', NOW)).toBeNull();
    expect(repairPreset(new Proxy({}, { get: boom, ownKeys: boom }), 'i', NOW)).toBeNull();
    const revokedObj = Proxy.revocable({}, {});
    revokedObj.revoke();
    expect(repairPreset(revokedObj.proxy, 'i', NOW)).toBeNull();
    expect(repairPreset({ steps: { get length(): number { throw new Error('boom'); } } }, 'i', NOW)).toBeNull();
    expect(repairStep(revokedObj.proxy)).toEqual(defaultStep('gridshot'));
    expect(repairStep(new Proxy({}, { get: boom, ownKeys: boom, getPrototypeOf: boom }))).toEqual(defaultStep('gridshot'));
  });
  it('is safe on throwing getters', () => {
    expect(repairPreset({ get steps(): unknown[] { throw new Error('boom'); } }, 'i', NOW)).toBeNull();
  });
});
