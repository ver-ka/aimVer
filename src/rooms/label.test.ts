import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../app/copy';
import { defaultStep } from '../preset';
import { CLUSTERS_CAP_MS } from '../sim';
import { roomPhaseText, roomSettingsText } from './label';
import type { RoomSettings } from './settings';

const flicks45 = { ...defaultStep('flicks'), durationMs: 45000 };
const cases: [RoomSettings, string][] = [
  [{ drill: { kind: 'builtin', drill: 'gridshot', durationMs: 30000 }, twist: 'tiny', match: 'ft3' }, 'gridshot · 30 s · tiny targets · first to 3'],
  [{ drill: { kind: 'builtin', drill: 'gridshot', durationMs: 30000 }, twist: null, match: 'one' }, 'gridshot · 30 s · one round'],
  [{ drill: { kind: 'code', name: 'My Preset', step: flicks45 }, twist: null, match: 'one' }, 'custom · flicks · 45 s · one round'],
  [{ drill: { kind: 'builtin', drill: 'gridshot', durationMs: 90000 }, twist: null, match: 'one', arcade: { win: 'knockout' } }, 'arcade · knockout · gridshot · 90 s · one round'],
  [{ drill: { kind: 'builtin', drill: 'flicks', durationMs: 60000 }, twist: null, match: 'ft3', arcade: { win: 'score' } }, 'arcade · score race · flicks · 60 s · first to 3'],
  [{ drill: { kind: 'builtin', drill: 'clusters', durationMs: CLUSTERS_CAP_MS }, twist: 'mirrored', match: 'one' }, 'clusters · 150 kills · mirrored aim · one round'],
];

describe('roomSettingsText', () => {
  it('reads drill, length, twist and match', () => {
    for (const [s, want] of cases) expect(roomSettingsText(s)).toBe(want);
  });
  it('never shows the preset name', () => {
    const t = roomSettingsText({ drill: { kind: 'code', name: 'xx rude xx', step: flicks45 }, twist: null, match: 'ft3' });
    expect(t).not.toContain('rude');
    expect(t).toBe('custom · flicks · 45 s · first to 3');
  });
  it('every text passes labelCaseOk', () => {
    for (const [s] of cases) expect(labelCaseOk(roomSettingsText(s))).toBe(true);
  });
});

describe('roomPhaseText', () => {
  it('lobby, in game (a round and between rounds), finished; never the raw phase', () => {
    expect(roomPhaseText('lobby')).toBe('lobby');
    expect(roomPhaseText('round')).toBe('in game');
    expect(roomPhaseText('between')).toBe('in game');
    expect(roomPhaseText('over')).toBe('finished');
    for (const p of ['lobby', 'round', 'between', 'over'] as const) expect(labelCaseOk(roomPhaseText(p))).toBe(true);
  });
});
