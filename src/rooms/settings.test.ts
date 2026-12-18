import { describe, expect, it } from 'vitest';
import { defaultStep, encodePreset, type Preset } from '../preset';
import { ARCADE_DRILLS, CLASSIC_DRILLS, CLUSTERS_CAP_MS, DRILL_IDS, RULES_VERSION, resolveParams, type ArcadeWin } from '../sim';
import { arcadeInput, ROOM_LENGTHS, type ArcadeChange, ARCADE_DEFAULT_MS, ARCADE_LENGTHS, DEFAULT_ROOM_SETTINGS, resolveRoomSettings, roundRunConfig, storedSettingsOf, type StoredRoomSettings } from './settings';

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

describe('rooms play only the classic drills', () => {
  const SWITCH = ['switchtrack', 'switchflick'] as const;

  it('a built-in switch drill is refused, plain or arcade, at every length and twist', () => {
    for (const drill of SWITCH) {
      for (const durationMs of [...ROOM_LENGTHS, ...ARCADE_LENGTHS.score, ...ARCADE_LENGTHS.knockout]) {
        for (const twist of [null, 'tiny', 'mirrored'] as const) {
          expect(resolveRoomSettings({ drill, durationMs, twist, match: 'one' }, NOW)).toBeNull();
        }
        for (const win of ['score', 'knockout'] as const) expect(resolveRoomSettings({ drill, durationMs, twist: null, match: 'one', arcade: { win } }, NOW)).toBeNull();
      }
    }
    for (const drill of CLASSIC_DRILLS) expect(resolveRoomSettings({ drill, durationMs: 30000, twist: null, match: 'one' }, NOW), drill).not.toBeNull();
  });

  it('a code whose step is a switch drill is refused', () => {
    for (const drill of SWITCH) expect(resolveRoomSettings({ code: encodePreset(preset([defaultStep(drill)])), match: 'one' }, NOW)).toBeNull();
  });

  it('a stored switch drill reads back as nothing', () => {
    const built = resolveRoomSettings({ drill: 'tracking', durationMs: 30000, twist: null, match: 'one' }, NOW) as StoredRoomSettings;
    const code = resolveRoomSettings({ code: encodePreset(preset([defaultStep('tracking')])), match: 'one' }, NOW) as StoredRoomSettings;
    for (const drill of SWITCH) {
      const step = defaultStep(drill);
      const doctoredBuilt = { ...built, drill: { ...built.drill, drill }, config: { ...built.config, drill, params: resolveParams(drill) } };
      const doctoredCode = { ...code, drill: { kind: 'code', name: 'mine', step }, config: { drill, durationMs: step.durationMs, params: { ...step.params }, modifiers: { ...step.modifiers } } };
      expect(storedSettingsOf(JSON.parse(JSON.stringify(doctoredBuilt)))).toBeNull();
      expect(storedSettingsOf(JSON.parse(JSON.stringify(doctoredCode)))).toBeNull();
    }
  });

  it('the picker repairs a switch drill to the default, gridshot', () => {
    for (const drill of SWITCH) {
      for (const arcade of [null, { win: 'score' as const }, { win: 'knockout' as const }]) {
        const cur = { drill: 'flicks' as const, durationMs: arcade ? ARCADE_DEFAULT_MS[arcade.win] : 30000, twist: null, match: 'one' as const, arcade };
        const r = arcadeInput(cur, { drill });
        expect(r.drill).toBe('gridshot');
        expect(resolveRoomSettings(r, NOW)).not.toBeNull();
      }
      const r = arcadeInput({ drill, durationMs: 30000, twist: 'tiny', match: 'one', arcade: null }, { durationMs: 60000 });
      expect(r).toMatchObject({ drill: 'gridshot', durationMs: 60000 });
      expect(resolveRoomSettings(r, NOW)).not.toBeNull();
    }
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

describe('arcade settings', () => {
  const wins: ArcadeWin[] = ['score', 'knockout'];
  it('exports the lengths and defaults', () => {
    expect(ARCADE_LENGTHS).toEqual({ score: [30000, 60000, 90000], knockout: [60000, 90000, 120000] });
    expect(ARCADE_DEFAULT_MS).toEqual({ score: 60000, knockout: 90000 });
  });
  it('resolves arcade for each win x drill x length', () => {
    for (const win of wins) {
      for (const drill of ARCADE_DRILLS[win]) {
        for (const ms of ARCADE_LENGTHS[win]) {
          const s = resolveRoomSettings({ drill, durationMs: ms, twist: null, match: 'one', arcade: { win } }, NOW) as StoredRoomSettings;
          const len = drill === 'clusters' ? CLUSTERS_CAP_MS : ms;
          expect(s.drill).toEqual({ kind: 'builtin', drill, durationMs: len });
          expect(s.arcade).toEqual({ win });
          expect(s.config.durationMs).toBe(len);
          expect(storedSettingsOf(JSON.parse(JSON.stringify(s)))).toEqual(s);
        }
      }
    }
  });
  it('config.arcade is { v: 1, win } and classic carries no arcade key', () => {
    const s = resolveRoomSettings({ drill: 'flicks', durationMs: 60000, twist: null, match: 'ft3', arcade: { win: 'score' } }, NOW) as StoredRoomSettings;
    expect(s.config.arcade).toEqual({ v: 1, win: 'score' });
    for (const a of [undefined, null]) {
      const c = resolveRoomSettings({ drill: 'flicks', durationMs: 60000, twist: null, match: 'one', arcade: a }, NOW) as StoredRoomSettings;
      expect(c).not.toHaveProperty('arcade');
      expect(c.config).not.toHaveProperty('arcade');
    }
  });
  it('refuses clusters in knockout, a twist, a classic length, a code input with arcade, a bad win', () => {
    const a = { win: 'knockout' as const };
    expect(resolveRoomSettings({ drill: 'clusters', durationMs: 90000, twist: null, match: 'one', arcade: a }, NOW)).toBeNull();
    expect(resolveRoomSettings({ drill: 'gridshot', durationMs: 90000, twist: 'tiny', match: 'one', arcade: a }, NOW)).toBeNull();
    expect(resolveRoomSettings({ drill: 'gridshot', durationMs: 15000, twist: null, match: 'one', arcade: a }, NOW)).toBeNull();
    expect(resolveRoomSettings({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one', arcade: { win: 'score' } }, NOW)).not.toBeNull();
    expect(resolveRoomSettings({ drill: 'gridshot', durationMs: 120000, twist: null, match: 'one', arcade: { win: 'score' } }, NOW)).toBeNull();
    expect(resolveRoomSettings({ drill: 'gridshot', durationMs: 90000, twist: null, match: 'one', arcade: { win: 'x' } }, NOW)).toBeNull();
    expect(resolveRoomSettings({ code: encodePreset(preset([flicks45])), match: 'one', arcade: a }, NOW)).toBeNull();
  });
  it('a stored classic room without the key resolves unchanged', () => {
    const stored = {
      drill: { kind: 'builtin', drill: 'gridshot', durationMs: 30000 },
      twist: 'tiny',
      match: 'ft3',
      config: { drill: 'gridshot', durationMs: 30000, params: resolveParams('gridshot'), variant: { sizeMul: 0.6 } },
    };
    expect(storedSettingsOf(stored)).toEqual(stored);
  });
  it('storedSettingsOf refuses a doctored arcade (win changed in config only)', () => {
    const s = resolveRoomSettings({ drill: 'gridshot', durationMs: 60000, twist: null, match: 'one', arcade: { win: 'knockout' } }, NOW) as StoredRoomSettings;
    const v = structuredClone(s) as unknown as { config: { arcade: { win: string } } };
    v.config.arcade.win = 'score';
    expect(storedSettingsOf(v)).toBeNull();
    const w = structuredClone(s) as unknown as { config: { arcade?: unknown } };
    delete w.config.arcade;
    expect(storedSettingsOf(w)).toBeNull();
    const c = structuredClone(storedSettingsOf(resolveRoomSettings(DEFAULT_ROOM_SETTINGS, NOW)) as StoredRoomSettings) as unknown as { config: { arcade?: unknown } };
    c.config.arcade = { v: 1, win: 'score' };
    expect(storedSettingsOf(c)).toBeNull();
  });
  it('roundRunConfig adds the seat, throws without one, and classic has no arcade key', () => {
    const s = resolveRoomSettings({ drill: 'gridshot', durationMs: 60000, twist: null, match: 'one', arcade: { win: 'knockout' } }, NOW) as StoredRoomSettings;
    expect(roundRunConfig(s.config, 5, 0.02, { slot: 2, roster: 4 }).arcade).toEqual({ v: 1, win: 'knockout', slot: 2, roster: 4 });
    expect(() => roundRunConfig(s.config, 5, 0.02)).toThrow();
    const c = resolveRoomSettings(DEFAULT_ROOM_SETTINGS, NOW) as StoredRoomSettings;
    expect(roundRunConfig(c.config, 5, 0.02)).not.toHaveProperty('arcade');
    expect(roundRunConfig(c.config, 5, 0.02, { slot: 0, roster: 2 })).not.toHaveProperty('arcade');
  });
});

describe('arcadeInput', () => {
  const ok = (i: Parameters<typeof resolveRoomSettings>[0]) => resolveRoomSettings(i, NOW) as StoredRoomSettings;
  it('switching to knockout from clusters 120 s yields gridshot 90 s', () => {
    const cur = { drill: 'clusters', durationMs: 120000, twist: null, match: 'one', arcade: { win: 'score' } } as const;
    const r = arcadeInput(cur, { win: 'knockout' });
    expect(r).toMatchObject({ drill: 'gridshot', durationMs: 90000, arcade: { win: 'knockout' } });
    expect(ok(r)).not.toBeNull();
  });
  it('switching to arcade clears the twist', () => {
    const r = arcadeInput({ drill: 'gridshot', durationMs: 30000, twist: 'tiny', match: 'ft3', arcade: null }, { mode: 'arcade' });
    expect(r).toEqual({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'ft3', arcade: { win: 'score' } });
    expect(ok(r)).not.toBeNull();
  });
  it('classic clusters becomes score-race clusters at its cap', () => {
    expect(arcadeInput({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, twist: null, match: 'one', arcade: null }, { mode: 'arcade' })).toMatchObject({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS });
  });
  it('a length arcade lacks falls to the win default; arcade back to classic keeps or resets', () => {
    expect(arcadeInput({ drill: 'flicks', durationMs: 15000, twist: null, match: 'one', arcade: null }, { mode: 'arcade' }).durationMs).toBe(60000);
    expect(arcadeInput({ drill: 'flicks', durationMs: 90000, twist: null, match: 'one', arcade: { win: 'score' } }, { mode: 'classic' })).toEqual({ drill: 'flicks', durationMs: 30000, twist: null, match: 'one', arcade: null });
    expect(arcadeInput({ drill: 'flicks', durationMs: 60000, twist: null, match: 'one', arcade: { win: 'score' } }, { mode: 'classic' }).durationMs).toBe(60000);
  });
  it('every state and change resolves', () => {
    const wins: (ArcadeWin | null)[] = [null, 'score', 'knockout'];
    const lengths = [...new Set([...ROOM_LENGTHS, ...ARCADE_LENGTHS.score, ...ARCADE_LENGTHS.knockout, CLUSTERS_CAP_MS])];
    const changes: ArcadeChange[] = [{ mode: 'classic' }, { mode: 'arcade' }, { win: 'score' }, { win: 'knockout' }, ...DRILL_IDS.map((drill) => ({ drill })), ...lengths.map((durationMs) => ({ durationMs }))];
    let n = 0;
    for (const win of wins) for (const drill of DRILL_IDS) for (const durationMs of lengths) {
      // only states the lobby can hold: valid under builtin()
      const cur = { drill, durationMs, twist: null, match: 'one' as const, arcade: win && { win } };
      if (resolveRoomSettings(cur, NOW) === null) continue;
      for (const c of changes) {
        if ('win' in c && !win) continue; // the win row exists only in arcade
        const r = arcadeInput(cur, c);
        expect(resolveRoomSettings(r, NOW), JSON.stringify([cur, c, r])).not.toBeNull();
        n++;
      }
    }
    expect(n).toBeGreaterThan(500);
  });
});
