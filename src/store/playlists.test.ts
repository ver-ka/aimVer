import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RETIRED_PRESETS, playlistTotal, presetHash, stepRating } from '../preset';
import { DEFAULT_PARAMS, NO_MODIFIERS, RULES_VERSION, SWITCH_RULES, type RunLog } from '../sim';
import { setStatus } from '../sync/db';
import { OPEN_ATTEMPTS } from './db';
import { OPEN_TIMEOUT_MS, bestScore, getLog, listRuns, putSummaries, type RunSummary } from './history';
import { bestPlaylistTotal, bestPlaylistTotals, countsForRoutine, isCurrentPlaylist, listPlaylists, putPlaylists, savePlaylist, type PlaylistResult } from './playlists';

const preset = RETIRED_PRESETS[1]; // precision 45 s, flicks 45 s
const hash = presetHash(preset);

function log(n: number): RunLog {
  return { cfg: { drill: 'gridshot', seed: 1, durationMs: 45000, degPerCount: 0.01 }, n, t: new Float64Array(n), dx: new Int32Array(n), dy: new Int32Array(n), kind: new Uint8Array(n) };
}

function runs(id: string, i: number, scores: [number, number]): { summary: RunSummary; log: RunLog }[] {
  const drills = ['precision', 'flicks'] as const;
  return drills.map((drill, k) => ({
    summary: {
      id: `${id}-${k}`,
      at: new Date(1_700_000_000_000 + i * 1000 + k).toISOString(),
      drill,
      durationMs: 45000,
      seed: i,
      score: scores[k],
      hits: 1,
      shots: 2,
      accuracy: 0.5,
      mouseId: 'm',
      mouseName: 'mouse',
      dpi: 800,
      cm360: 34,
      gameId: null,
      raw: true,
      rules: RULES_VERSION,
    },
    log: log(2),
  }));
}

function result(id: string, i: number, scores: [number, number], over: Partial<PlaylistResult> = {}): PlaylistResult {
  return {
    id,
    at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    rules: RULES_VERSION,
    presetId: preset.id,
    presetHash: hash,
    presetName: preset.name,
    preset,
    seed: i,
    steps: (['precision', 'flicks'] as const).map((drill, k) => ({
      runId: `${id}-${k}`,
      drill,
      plannedMs: 45000,
      endedAtMs: 45000,
      score: scores[k],
      hits: 1,
      shots: 2,
      accuracy: 0.5,
    })),
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    ...over,
  };
}

async function save(id: string, i: number, scores: [number, number], over: Partial<PlaylistResult> = {}): Promise<boolean> {
  return savePlaylist(result(id, i, scores, over), runs(id, i, scores));
}

describe('playlists', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a playlist save keeps the log of a board's best run not known verified, as a run save does", async () => {
    await save('c', 0, [100, 100]);
    await save('a', 1, [9000, 900]);
    await setStatus('a-0', 'u', { state: 'verified', rank: 1, total: 1 });
    for (let i = 2; i <= 27; i++) await save(`b${i}`, i, [1, 1]);
    // a-0 holds the precision board's best score; c-0 is the best precision run the server did not rank.
    expect(await getLog('a-0')).not.toBeNull();
    expect(await getLog('c-0')).not.toBeNull();
    // c-1 is neither of flicks' best runs (a-1 is the best and unranked).
    expect(await getLog('c-1')).toBeNull();
  });

  it('saves a playlist and lists it with its steps, newest first', async () => {
    expect(await save('a', 1, [1000, 5])).toBe(true);
    expect(await save('b', 2, [2000, 6])).toBe(true);
    const got = await listPlaylists();
    expect(got.map((p) => p.id)).toEqual(['b', 'a']);
    expect(got[1]).toEqual(result('a', 1, [1000, 5]));
  });

  it('saves each step as a replayable run linked to the playlist', async () => {
    await save('a', 1, [1000, 5]);
    const saved = await listRuns();
    expect(saved).toHaveLength(2);
    expect(saved.every((r) => r.playlistId === 'a')).toBe(true);
    expect((await getLog('a-0'))!.n).toBe(2);
    expect(await bestScore('precision', 45000)).toBeNull();
  });

  it('counts step logs toward pruning', async () => {
    for (let i = 0; i < 26; i++) await save(`p${String(i).padStart(2, '0')}`, i, [1, 1]);
    expect(await getLog('p00-0')).toBeNull();
    expect(await getLog('p25-1')).not.toBeNull();
    expect(await listRuns()).toHaveLength(52);
  });

  it('bestPlaylistTotal is the highest total for that hash, rated at read time', async () => {
    await save('a', 1, [1000, 2]);
    await save('b', 2, [20000, 8]);
    await save('c', 3, [99999, 99], { presetHash: 'other' });
    const expected = (s: [number, number]): number =>
      playlistTotal([
        { rating: stepRating('precision', s[0], 45000), plannedMs: 45000 },
        { rating: stepRating('flicks', s[1], 45000), plannedMs: 45000 },
      ]);
    expect(await bestPlaylistTotal(hash)).toBe(expected([20000, 8]));
    expect(await bestPlaylistTotal('other')).toBe(expected([99999, 99]));
    // the list page reads every preset's best at once
    expect([...(await bestPlaylistTotals())].sort()).toEqual([[hash, expected([20000, 8])], ['other', expected([99999, 99])]].sort());
    expect(await bestPlaylistTotal('none')).toBeNull();
  });

  it('bestPlaylistTotals leaves warm-up steps out of the total', async () => {
    const warm = { ...preset, steps: [{ ...preset.steps[0], warmup: true as const }, preset.steps[1]] };
    const wh = presetHash(warm);
    await save('a', 1, [99999, 2], { preset: warm, presetHash: wh });
    await save('b', 2, [0, 8], { preset: warm, presetHash: wh });
    const flicks = (n: number): number => stepRating('flicks', n, 45000);
    expect((await bestPlaylistTotals()).get(wh)).toBe(Math.max(flicks(2), flicks(8)));
  });

  it('bestPlaylistTotals rates a clusters step on the kill count of the preset as played', async () => {
    const played = { ...preset, steps: [preset.steps[0], { drill: 'clusters' as const, durationMs: 120000, params: { ...DEFAULT_PARAMS.clusters, total: 30 }, modifiers: NO_MODIFIERS }] };
    const r = result('a', 1, [1000, 240], { preset: played, presetHash: 'c30' });
    r.steps[1] = { ...r.steps[1], drill: 'clusters', plannedMs: 120000 };
    await savePlaylist(r, runs('a', 1, [1000, 240]));
    const totals = await bestPlaylistTotals();
    expect(totals.get('c30')).toBe(
      playlistTotal([
        { rating: stepRating('precision', 1000, 45000), plannedMs: 45000 },
        { rating: 80, plannedMs: 120000 },
      ]),
    );
  });

  it("bestPlaylistTotals leaves out a result whose clusters step was made for clusters' first rules", async () => {
    const first = { ...preset, steps: [preset.steps[0], { drill: 'clusters' as const, durationMs: 120000, params: { total: 150, perWave: 25 } as never, modifiers: NO_MODIFIERS }] };
    const r = result('f', 1, [1000, 172], { preset: first, presetHash: 'first' });
    r.steps[1] = { ...r.steps[1], drill: 'clusters', plannedMs: 120000 };
    await savePlaylist(r, runs('f', 1, [1000, 172]));
    expect(isCurrentPlaylist(r)).toBe(false);
    expect(isCurrentPlaylist(result('a', 1, [1, 1]))).toBe(true);
    expect(isCurrentPlaylist(result('a', 1, [1, 1], { rules: RULES_VERSION - 1 }))).toBe(false);
    expect(isCurrentPlaylist(result('a', 1, [1, 1], { preset: {} as never }))).toBe(true);
    expect((await bestPlaylistTotals()).has('first')).toBe(false);
  });

  it('bestPlaylistTotal uses the planned duration, not when the step ended', async () => {
    const r = result('a', 1, [1000, 5]);
    r.steps[0].endedAtMs = 1000;
    await savePlaylist(r, runs('a', 1, [1000, 5]));
    expect(await bestPlaylistTotal(hash)).toBe(
      playlistTotal([
        { rating: stepRating('precision', 1000, 45000), plannedMs: 45000 },
        { rating: stepRating('flicks', 5, 45000), plannedMs: 45000 },
      ]),
    );
  });

  it('bestPlaylistTotal ignores other rules versions and is null when none', async () => {
    expect(await bestPlaylistTotal(hash)).toBeNull();
    await save('a', 1, [20000, 8], { rules: RULES_VERSION - 1 });
    expect(await bestPlaylistTotal(hash)).toBeNull();
    expect(await listPlaylists()).toHaveLength(1);
  });

  it('leaves no playlist and no step runs when the save fails mid-transaction', async () => {
    const bad = runs('a', 1, [1, 1]);
    bad[1] = { ...bad[1], log: { ...bad[1].log, t: { slice: () => { throw new Error('boom'); } } as unknown as Float64Array } };
    expect(await savePlaylist(result('a', 1, [1, 1]), bad)).toBe(false);
    expect(await listPlaylists()).toEqual([]);
    expect(await listRuns()).toEqual([]);
    expect(await getLog('a-0')).toBeNull();
  });

  it('leaves nothing behind when the playlist put is rejected', async () => {
    const bad = result('a', 1, [1, 1], { preset: { fn: () => 1 } as never });
    expect(await savePlaylist(bad, runs('a', 1, [1, 1]))).toBe(false);
    expect(await listPlaylists()).toEqual([]);
    expect(await listRuns()).toEqual([]);
  });

  it('skips one corrupt stored result and still reports the valid best', async () => {
    await save('good', 1, [20000, 8]);
    await save('bad', 2, [1, 1]);
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('aimver');
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('playlists', 'readwrite');
        const store = tx.objectStore('playlists');
        const g = store.get('bad');
        g.onsuccess = () => store.put({ ...(g.result as PlaylistResult), steps: 'nope' });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
    const expected = playlistTotal([
      { rating: stepRating('precision', 20000, 45000), plannedMs: 45000 },
      { rating: stepRating('flicks', 8, 45000), plannedMs: 45000 },
    ]);
    expect(await bestPlaylistTotal(hash)).toBe(expected);
  });

  it('refuses a run count that differs from the step count', async () => {
    const r = runs('a', 1, [1, 1]);
    expect(await savePlaylist(result('a', 1, [1, 1]), r.slice(0, 1))).toBe(false);
    expect(await savePlaylist(result('a', 1, [1, 1]), [...r, ...runs('x', 1, [1, 1])])).toBe(false);
    expect(await listPlaylists()).toEqual([]);
    expect(await listRuns()).toEqual([]);
  });

  it('refuses a step whose runId does not match its run', async () => {
    const r = runs('a', 1, [1, 1]);
    r[1] = { ...r[1], summary: { ...r[1].summary, id: 'other' } };
    expect(await savePlaylist(result('a', 1, [1, 1]), r)).toBe(false);
    expect(await listPlaylists()).toEqual([]);
    expect(await listRuns()).toEqual([]);
  });

  it('degrades without indexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await save('a', 1, [1, 1])).toBe(false);
    expect(await listPlaylists()).toEqual([]);
    expect(await bestPlaylistTotal(hash)).toBeNull();
  });

  it('gives up when opening never settles', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('indexedDB', { open: () => ({}) });
      const p = save('a', 1, [1, 1]);
      await vi.advanceTimersByTimeAsync(OPEN_ATTEMPTS * OPEN_TIMEOUT_MS);
      expect(await p).toBe(false);
      const q = listPlaylists();
      await vi.advanceTimersByTimeAsync(OPEN_ATTEMPTS * OPEN_TIMEOUT_MS);
      expect(await q).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('pulled playlists (putPlaylists)', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stepRuns = (id: string, i: number): RunSummary[] => runs(id, i, [1, 1]).map((r) => ({ ...r.summary, playlistId: id }));

  it('adds a playlist whose runs are stored, and leaves an existing id alone', async () => {
    await save('a', 1, [1000, 5]);
    await putSummaries(stepRuns('b', 2));
    expect(await putPlaylists([result('a', 1, [1, 1], { presetName: 'pulled' }), result('b', 2, [3000, 7])])).toEqual([]);
    const got = await listPlaylists();
    expect(got).toEqual([result('b', 2, [3000, 7]), result('a', 1, [1000, 5])]);
  });

  it('never stores a playlist that would point at missing runs (N20)', async () => {
    await putSummaries(stepRuns('c', 3).slice(0, 1));
    expect(await putPlaylists([result('c', 3, [1, 1]), result('d', 4, [1, 1])])).toEqual(['c', 'd']);
    expect(await listPlaylists()).toEqual([]);
    // Once its runs have landed, the same playlist goes in.
    await putSummaries(stepRuns('c', 3));
    expect(await putPlaylists([result('c', 3, [1, 1])])).toEqual([]);
    expect((await listPlaylists()).map((p) => p.id)).toEqual(['c']);
  });

  it('an empty list answers no skips; a failure answers null', async () => {
    expect(await putPlaylists([])).toEqual([]);
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no db'); } });
    expect(await putPlaylists([result('a', 1, [1, 1])])).toBeNull();
  });

  it('writes no runs or logs', async () => {
    await putSummaries(stepRuns('e', 5));
    await putPlaylists([result('e', 5, [1, 1])]);
    expect(await listRuns()).toHaveLength(2);
    expect(await getLog('e-0')).toBeNull();
  });
});

describe('switching rules of a playlist result', () => {
  const withStep = (drill: 'switchtrack' | 'gridshot'): Partial<PlaylistResult> => ({
    preset: { ...preset, steps: [preset.steps[0], { drill, durationMs: 30000, params: {} as never, modifiers: NO_MODIFIERS }] },
  });
  it('a result with a switching step is current only with switchRules', () => {
    expect(isCurrentPlaylist(result('s', 1, [1, 1], withStep('switchtrack')))).toBe(false);
    expect(isCurrentPlaylist(result('s', 1, [1, 1], { ...withStep('switchtrack'), switchRules: SWITCH_RULES - 1 }))).toBe(false);
    expect(isCurrentPlaylist(result('s', 1, [1, 1], { ...withStep('switchtrack'), switchRules: SWITCH_RULES }))).toBe(true);
  });
  it('a result with no switching step is judged by rules alone', () => {
    expect(isCurrentPlaylist(result('g', 1, [1, 1], withStep('gridshot')))).toBe(true);
    expect(isCurrentPlaylist(result('g', 1, [1, 1], { ...withStep('gridshot'), switchRules: 1 }))).toBe(true);
  });
  it('countsForRoutine ignores the switching rules number', () => {
    const r = result('s', 1, [1, 1], withStep('switchtrack'));
    expect(countsForRoutine(r)).toBe(true);
    expect(countsForRoutine({ ...r, rules: RULES_VERSION - 1 })).toBe(false);
  });
  it('countsForRoutine still drops a clusters first-rules step', () => {
    const first = { ...preset, steps: [{ drill: 'clusters' as const, durationMs: 120000, params: { total: 150, perWave: 25 } as never, modifiers: NO_MODIFIERS }] };
    expect(countsForRoutine(result('f', 1, [1, 1], { preset: first }))).toBe(false);
  });
});
