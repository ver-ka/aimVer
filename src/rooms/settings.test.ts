import { describe, expect, it } from 'vitest';
import { defaultStep, encodePreset, type Preset } from '../preset';
import { CLUSTERS_CAP_MS, RULES_VERSION, resolveParams } from '../sim';
import { DEFAULT_ROOM_SETTINGS, resolveRoomSettings, roundRunConfig, storedSettingsOf, type StoredRoomSettings } from './settings';

const NOW = '2026-12-09T10:00:00.000Z';
const b64 = (s: string) => 'aimver1.' + Buffer.from(s).toString('base64url');
const preset = (steps: Preset['steps'], name = 'mine'): Preset => ({ id: 'x', name, steps, createdAt: NOW, updatedAt: NOW });
const flicks45 = { ...defaultStep('flicks'), durationMs: 45000, modifiers: { ...defaultStep('flicks').modifiers, suddenDeath: true } };

describe('resolveRoomSettings: built-in', () => {
  it('gridshot 30 s tiny', () => {
    const s = resolveRoomSettings({ drill: 'gridshot', durationMs: 30000, twist: 'tiny', match: 'ft3' }, NOW);
    expect(s).toEqual({
      drill: { kind: 'builtin', drill: 'gridshot', durationMs: 30000 },
      twist: 'tiny',
      match: 'ft3',
      config: { drill: 'gridshot', durationMs: 30000, params: resolveParams('gridshot'), variant: { sizeMul: 0.6 } },
    });
    expect((s as StoredRoomSettings).config).not.toHaveProperty('modifiers');
  });
  it('a twist with modifiers sets modifiers only', () => {
    const s = resolveRoomSettings({ drill: 'flicks', durationMs: 60000, twist: 'shrinking', match: 'one' }, NOW) as StoredRoomSettings;
    expect(s.config.modifiers).toEqual({ shrinkTo: 0.4 });
    expect(s.config).not.toHaveProperty('variant');
  });
  it('the default resolves with no twist keys', () => {
    const s = resolveRoomSettings(DEFAULT_ROOM_SETTINGS, NOW) as StoredRoomSettings;
    expect(s.config).toEqual({ drill: 'gridshot', durationMs: 30000, params: resolveParams('gridshot') });
  });
  it('clusters takes its cap', () => {
    const s = resolveRoomSettings({ drill: 'clusters', durationMs: 15000, twist: null, match: 'one' }, NOW) as StoredRoomSettings;
    expect(s.config.durationMs).toBe(CLUSTERS_CAP_MS);
    expect(s.drill).toEqual({ kind: 'builtin', drill: 'clusters', durationMs: CLUSTERS_CAP_MS });
  });
  it('refuses bad input', () => {
    const ok = { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' };
    expect(resolveRoomSettings({ ...ok, durationMs: 45000 }, NOW)).toBeNull();
    expect(resolveRoomSettings({ ...ok, drill: 'tracking', twist: 'shrinking' }, NOW)).toBeNull();
    expect(resolveRoomSettings({ ...ok, twist: 'Tiny' }, NOW)).toBeNull();
    expect(resolveRoomSettings({ ...ok, match: 'ft5' }, NOW)).toBeNull();
    expect(resolveRoomSettings({ ...ok, drill: 'nope' }, NOW)).toBeNull();
    expect(resolveRoomSettings(null, NOW)).toBeNull();
    expect(resolveRoomSettings([ok], NOW)).toBeNull();
  });
});

describe('resolveRoomSettings: code', () => {
  it('a one-step code gives its step', () => {
    const s = resolveRoomSettings({ code: encodePreset(preset([flicks45])), match: 'one' }, NOW) as StoredRoomSettings;
    expect(s).toEqual({
      drill: { kind: 'code', name: 'mine', step: flicks45 },
      twist: null,
      match: 'one',
      config: { drill: 'flicks', durationMs: 45000, params: flicks45.params, modifiers: flicks45.modifiers },
    });
  });
  it('a two-step code is one_drill', () => {
    expect(resolveRoomSettings({ code: encodePreset(preset([flicks45, defaultStep('gridshot')])), match: 'one' }, NOW)).toBe('one_drill');
  });
  it('old rules and garbage are null', () => {
    const old = b64(JSON.stringify({ v: 1, rules: RULES_VERSION - 1, name: 'old', steps: [flicks45] }));
    expect(resolveRoomSettings({ code: old, match: 'one' }, NOW)).toBeNull();
    expect(resolveRoomSettings({ code: 'aimver1.!!', match: 'one' }, NOW)).toBeNull();
    expect(resolveRoomSettings({ code: encodePreset(preset([flicks45])), match: 'x' }, NOW)).toBeNull();
  });
});

describe('storedSettingsOf', () => {
  const built = resolveRoomSettings({ drill: 'precision', durationMs: 15000, twist: 'mirrored', match: 'ft3' }, NOW) as StoredRoomSettings;
  const code = resolveRoomSettings({ code: encodePreset(preset([flicks45])), match: 'ft3' }, NOW) as StoredRoomSettings;

  it('a resolved value round-trips', () => {
    for (const s of [built, code]) expect(storedSettingsOf(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it('an edited config is null', () => {
    const v = structuredClone(built) as unknown as { config: { params: { radius: number } } };
    v.config.params.radius += 0.1;
    expect(storedSettingsOf(v)).toBeNull();
    const w = structuredClone(code) as unknown as { config: { params: { radius: number } } };
    w.config.params.radius += 0.1;
    expect(storedSettingsOf(w)).toBeNull();
  });
  it('a step edited outside the repair bounds is null', () => {
    const v = structuredClone(code) as unknown as { drill: { step: { durationMs: number } }; config: { durationMs: number } };
    v.drill.step.durationMs = 500000;
    v.config.durationMs = 500000;
    expect(storedSettingsOf(v)).toBeNull();
  });
  it('junk is null', () => {
    expect(storedSettingsOf(null)).toBeNull();
    expect(storedSettingsOf({ ...built, twist: 'flashlight', drill: { ...built.drill, drill: 'nope' } })).toBeNull();
    expect(storedSettingsOf({ ...code, twist: 'tiny' })).toBeNull();
  });
});

describe('roundRunConfig', () => {
  it('adds seed and sensitivity, copying the parts', () => {
    const s = resolveRoomSettings({ drill: 'gridshot', durationMs: 30000, twist: 'tiny', match: 'one' }, NOW) as StoredRoomSettings;
    const r = roundRunConfig(s.config, 42, 0.02);
    expect(r).toEqual({ ...s.config, seed: 42, degPerCount: 0.02 });
    expect(r.params).not.toBe(s.config.params);
    expect(r.variant).not.toBe(s.config.variant);
    expect(r).not.toHaveProperty('modifiers');
  });
});
