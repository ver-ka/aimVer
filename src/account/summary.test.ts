import { describe, expect, it } from 'vitest';
import { parseRunSummary } from './summary';
import { humanRun, perfectRun, runCfg, summaryFor } from './testing';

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
    expect(parseRunSummary({ ...s, endedAtMs: '9000' })).toBeNull();
    expect(parseRunSummary({ ...s, playlistId: 3 })).toBeNull();
    expect(parseRunSummary(null)).toBeNull();
    expect(parseRunSummary([s])).toBeNull();
    expect(parseRunSummary('x')).toBeNull();
  });

  it('drops unknown keys and firstClusters; a null optional field is absent', () => {
    const out = parseRunSummary({ ...s, extra: 1, firstClusters: true, endedAtMs: null, total: null, playlistId: null });
    expect(out).toEqual(s);
    expect(out && Object.keys(out)).not.toContain('extra');
    expect(out && Object.keys(out)).not.toContain('firstClusters');
    expect(out && Object.keys(out)).not.toContain('endedAtMs');
  });
});
