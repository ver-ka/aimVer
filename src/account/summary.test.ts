import { describe, expect, it } from 'vitest';
import { parseRunSummary } from './summary';
import { SWITCH_RULES } from '../sim';
import { humanRun, perfectRun, runCfg, scriptedSwitchFlickRun, scriptedSwitchTrackRun, summaryFor } from './testing';

describe('parseRunSummary', () => {
  const s = summaryFor(humanRun(runCfg('gridshot', 15000, 7)));

  it('a summaryOf result round-trips, through JSON too', () => {
    expect(parseRunSummary(s)).toEqual(s);
    expect(parseRunSummary(JSON.parse(JSON.stringify(s)))).toEqual(s);
    const early = summaryFor(perfectRun(runCfg('clusters', 120000, 3), 120));
    expect(early.endedAtMs).toBeTypeOf('number');
    expect(early.total).toBe(150);
    expect(parseRunSummary(early)).toEqual(early);
    expect(parseRunSummary({ ...s, playlistId: 'p', gameId: null })).toEqual({ ...s, playlistId: 'p', gameId: null });
  });

  describe('switchRules', () => {
    const track = summaryFor(scriptedSwitchTrackRun(3, 15000));
    const flick = summaryFor(scriptedSwitchFlickRun(3, 15000));

    it('a switching summary keeps switchRules, through JSON too', () => {
      for (const sw of [track, flick]) {
        expect(sw.switchRules).toBe(SWITCH_RULES);
        expect(parseRunSummary(sw)).toEqual(sw);
        expect(parseRunSummary(JSON.parse(JSON.stringify(sw)))?.switchRules).toBe(SWITCH_RULES);
      }
    });

    it('a switching summary without it stays without it (older rules), and any other value is dropped', () => {
      const old: Record<string, unknown> = { ...flick };
      delete old.switchRules;
      expect(parseRunSummary(old)).toEqual(old);
      for (const v of [1, 3, 0, '2', true, null]) {
        const out = parseRunSummary({ ...flick, switchRules: v });
        expect(out, String(v)).toEqual(old);
        expect(out && 'switchRules' in out).toBe(false);
      }
    });

    it('a non-switching summary never gains or keeps the key', () => {
      expect('switchRules' in s).toBe(false);
      expect(parseRunSummary(s) && 'switchRules' in parseRunSummary(s)!).toBe(false);
      const out = parseRunSummary({ ...s, switchRules: SWITCH_RULES });
      expect(out).toEqual(s);
      expect(out && 'switchRules' in out).toBe(false);
    });
  });

  it('refuses a missing, mistyped or out-of-range field', () => {
    const noScore: Record<string, unknown> = { ...s };
    delete noScore.score;
    expect(parseRunSummary(noScore)).toBeNull();
    expect(parseRunSummary({ ...s, dpi: '800' })).toBeNull();
    expect(parseRunSummary({ ...s, accuracy: NaN })).toBeNull();
    expect(parseRunSummary({ ...s, score: Infinity })).toBeNull();
    expect(parseRunSummary({ ...s, id: 'not-a-uuid' })).toBeNull();
    expect(parseRunSummary({ ...s, mouseName: 'm'.repeat(65) })).toBeNull();
    expect(parseRunSummary({ ...s, mouseName: 'm'.repeat(64) })).not.toBeNull();
    expect(parseRunSummary({ ...s, gameId: 'g'.repeat(33) })).toBeNull();
    expect(parseRunSummary({ ...s, drill: 'aimlab' })).toBeNull();
    expect(parseRunSummary({ ...s, raw: 1 })).toBeNull();
    expect(parseRunSummary({ ...s, at: 'yesterday' })).toBeNull();
    expect(parseRunSummary({ ...s, at: '2026-12-04T10:00:00Z' })).toBeNull();
    expect(parseRunSummary({ ...s, at: '2026-12-04T10:00:00.000+00:00' })).toBeNull();
    expect(parseRunSummary({ ...s, at: '2026-12-04' })).toBeNull();
    expect(parseRunSummary({ ...s, at: '2026-02-30T10:00:00.000Z' })).toBeNull();
    expect(parseRunSummary({ ...s, at: '2026-12-04T10:00:00.000Z' })).not.toBeNull();
    expect(parseRunSummary({ ...s, mouseId: 'i'.repeat(64) })).not.toBeNull();
    expect(parseRunSummary({ ...s, mouseId: 'i'.repeat(65) })).toBeNull();
    expect(parseRunSummary({ ...s, playlistId: 'p'.repeat(64) })).not.toBeNull();
    expect(parseRunSummary({ ...s, playlistId: 'p'.repeat(65) })).toBeNull();
    expect(parseRunSummary({ ...s, rules: '5' })).toBeNull();
    expect(parseRunSummary({ ...s, endedAtMs: '9000' })).toBeNull();
    expect(parseRunSummary({ ...s, playlistId: 3 })).toBeNull();
    expect(parseRunSummary(null)).toBeNull();
    expect(parseRunSummary([s])).toBeNull();
    expect(parseRunSummary('x')).toBeNull();
  });

  it('a summary saved before rules existed parses without it, as the store holds it', () => {
    const old: Record<string, unknown> = { ...s };
    delete old.rules;
    const out = parseRunSummary(old);
    expect(out).toEqual(old);
    expect(out && 'rules' in out).toBe(false);
    expect(parseRunSummary({ ...s, rules: null })).toEqual(old);
  });

  it('drops unknown keys and firstClusters; a null optional field is absent', () => {
    const out = parseRunSummary({ ...s, extra: 1, firstClusters: true, endedAtMs: null, total: null, playlistId: null });
    expect(out).toEqual(s);
    expect(out && Object.keys(out)).not.toContain('extra');
    expect(out && Object.keys(out)).not.toContain('firstClusters');
    expect(out && Object.keys(out)).not.toContain('endedAtMs');
  });

  it('room label', () => {
    const room = { id: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', round: 2 };
    expect(parseRunSummary({ ...s, room })).toEqual({ ...s, room });
    expect(parseRunSummary({ ...s, room: { ...room, round: 0 } })).toBeNull();
    expect(parseRunSummary({ ...s, room: { ...room, round: 1.5 } })).toBeNull();
    expect(parseRunSummary({ ...s, room: { ...room, id: 'x' } })).toBeNull();
    expect(parseRunSummary({ ...s, room: 'a' })).toBeNull();
    const out = parseRunSummary({ ...s, room: null });
    expect(out).toEqual(s);
    expect(out && Object.keys(out)).not.toContain('room');
  });

  it('twist and daily', () => {
    expect(parseRunSummary({ ...s, twist: 'tiny' })).toEqual({ ...s, twist: 'tiny' });
    expect(parseRunSummary({ ...s, twist: 'mirrored', daily: 12 })).toEqual({ ...s, twist: 'mirrored', daily: 12 });
    expect(parseRunSummary({ ...s, daily: 1 })).toEqual({ ...s, daily: 1 });
    expect(parseRunSummary({ ...s, twist: 'nope' })).toBeNull();
    expect(parseRunSummary({ ...s, twist: '' })).toBeNull();
    expect(parseRunSummary({ ...s, twist: 3 })).toBeNull();
    expect(parseRunSummary({ ...s, daily: 0 })).toBeNull();
    expect(parseRunSummary({ ...s, daily: -1 })).toBeNull();
    expect(parseRunSummary({ ...s, daily: 1.5 })).toBeNull();
    expect(parseRunSummary({ ...s, daily: '3' })).toBeNull();
    expect(parseRunSummary({ ...s, daily: 2 ** 53 })).toBeNull();
    const out = parseRunSummary({ ...s, twist: null, daily: null });
    expect(out).toEqual(s);
    expect(out && Object.keys(out)).not.toContain('twist');
    expect(out && Object.keys(out)).not.toContain('daily');
  });

  it('keeps a finite standing and drops a non-finite one', () => {
    expect(parseRunSummary({ ...s, standing: 12345.5 })?.standing).toBe(12345.5);
    expect(parseRunSummary({ ...s, standing: 0 })?.standing).toBe(0);
    for (const bad of [NaN, Infinity, '5', null]) {
      const r = parseRunSummary({ ...s, standing: bad });
      expect(r).not.toBeNull();
      expect(r).not.toHaveProperty('standing');
    }
    expect(parseRunSummary(s)).not.toHaveProperty('standing');
  });
});
