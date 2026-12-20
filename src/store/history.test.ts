import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_CLUSTERS_KEYS } from '../preset';
import { CLUSTERS_CAP_MS, DEFAULT_PARAMS, RULES_VERSION, SWITCH_RULES, type RunLog } from '../sim';
import { OPEN_ATTEMPTS } from './db';
import { setStatus } from '../sync/db';
import { runsToSend } from '../sync/merge';
import { FINDER_DB, deleteFinderSessions, listFinderSessions, putFinderSessions, saveBlockLog, type FinderSession } from './finder';
import { MAX_LOGS, OPEN_TIMEOUT_MS, VERIFIED_WAIT_MS, bestKey, bestOf, bestScore, bestsOf, recentScores, dailyBestOf, isFunboxRun, isPlainRun, getLog, getRun, isCurrentRun, listRuns, putSummaries, saveRun, scoredAsClusters, type RunSummary } from './history';
import { putPlaylists, type PlaylistResult } from './playlists';

function summary(i: number, over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: `run-${String(i).padStart(3, '0')}`,
    at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    drill: 'gridshot',
    durationMs: 30000,
    seed: i,
    score: i * 10,
    hits: i,
    shots: i + 1,
    accuracy: 0.5,
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
}

function log(n: number): RunLog {
  const t = new Float64Array(n);
  const dx = new Int32Array(n);
  const dy = new Int32Array(n);
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = i * 8.5;
    dx[i] = i - 3;
    dy[i] = 3 - i;
    kind[i] = i % 2;
  }
  return { cfg: { drill: 'gridshot', seed: 1, durationMs: 30000, degPerCount: 0.01 }, n, t, dx, dy, kind };
}

describe('isCurrentRun and switching rules', () => {
  it('a switching run is current only with the switching rules number', () => {
    expect(isCurrentRun({ drill: 'switchflick', rules: RULES_VERSION })).toBe(false);
    expect(isCurrentRun({ drill: 'switchtrack', rules: RULES_VERSION, switchRules: SWITCH_RULES - 1 })).toBe(false);
    expect(isCurrentRun({ drill: 'switchflick', rules: RULES_VERSION, switchRules: SWITCH_RULES })).toBe(true);
    expect(isCurrentRun({ drill: 'switchflick', rules: RULES_VERSION - 1, switchRules: SWITCH_RULES })).toBe(false);
  });
  it('any other drill is judged by rules alone', () => {
    expect(isCurrentRun({ drill: 'gridshot', rules: RULES_VERSION })).toBe(true);
    expect(isCurrentRun({ drill: 'gridshot', rules: RULES_VERSION, switchRules: 1 })).toBe(true);
    expect(isCurrentRun({ drill: 'gridshot', rules: RULES_VERSION - 1 })).toBe(false);
  });
});

describe('history', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves and lists a run', async () => {
    const s = summary(1);
    expect(await saveRun(s, log(4))).toBe(true);
    expect(await listRuns()).toEqual([s]);
  });

  it('getRun reads one summary by its id, null for none', async () => {
    const s = summary(1);
    await saveRun(s, log(4));
    await saveRun(summary(2), log(1));
    expect(await getRun(s.id)).toEqual(s);
    expect(await getRun('nope')).toBeNull();
  });

  it('lists newest first', async () => {
    await saveRun(summary(1), log(1));
    await saveRun(summary(2), log(1));
    expect((await listRuns()).map((r) => r.seed)).toEqual([2, 1]);
  });

  it('bestScore is per drill and duration', async () => {
    await saveRun(summary(1, { score: 100 }), log(1));
    await saveRun(summary(2, { score: 300 }), log(1));
    await saveRun(summary(3, { score: 900, drill: 'flicks' }), log(1));
    await saveRun(summary(4, { score: 800, durationMs: 60000 }), log(1));
    expect(await bestScore('gridshot', 30000)).toBe(300);
    expect(await bestScore('gridshot', 60000)).toBe(800);
    expect(await bestScore('tracking', 30000)).toBeNull();
  });

  it('bestScore ignores runs saved under other rules, which stay in history', async () => {
    await saveRun(summary(1, { score: 100 }), log(1));
    await saveRun(summary(2, { score: 900, rules: RULES_VERSION - 1 }), log(1));
    await saveRun(summary(3, { score: 800, rules: RULES_VERSION + 1 }), log(1));
    const legacy: Partial<RunSummary> = summary(4, { score: 700 });
    delete legacy.rules; // saved before summaries carried a rules version
    await saveRun(legacy as RunSummary, log(1));
    expect(await bestScore('gridshot', 30000)).toBe(100);
    expect((await listRuns()).map((r) => r.seed)).toEqual([4, 3, 2, 1]);
  });

  it('a saved room run stays in history and out of every best, the daily and the upload (its label is room alone)', async () => {
    const plainId = '0b6c1f3e-2a4d-4e5f-8a9b-1c2d3e4f5a6b';
    await saveRun(summary(1, { id: plainId, score: 100 }), log(1));
    const room = summary(2, { id: '7d1e2f3a-4b5c-4d6e-9f8a-2b3c4d5e6f7a', score: 9000, room: { id: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', round: 2 } });
    expect(await saveRun(room, log(4))).toBe(true);
    const runs = await listRuns();
    expect(runs.map((r) => r.room ?? null)).toEqual([{ id: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', round: 2 }, null]);
    expect(runs[0].twist).toBeUndefined();
    expect(runs[0].daily).toBeUndefined();
    expect(await bestScore('gridshot', 30000)).toBe(100);
    expect(bestsOf(runs).get(bestKey('gridshot', 30000))).toBe(100);
    expect(dailyBestOf(runs, 2)).toBeNull();
    // the sync engine sends what runsToSend picks from history: never a room run
    expect(runsToSend(runs).map((r) => r.id)).toEqual([plainId]);
  });

  it('bestScore is null when only runs under other rules exist', async () => {
    await saveRun(summary(1, { score: 900, rules: RULES_VERSION - 1 }), log(1));
    expect(await bestScore('gridshot', 30000)).toBeNull();
  });

  it('prunes logs beyond MAX_LOGS but keeps summaries', async () => {
    expect(MAX_LOGS).toBe(50);
    for (let i = 1; i <= 55; i++) await saveRun(summary(i), log(2));
    expect(await listRuns()).toHaveLength(55);
    for (let i = 1; i <= 5; i++) expect(await getLog(`run-${String(i).padStart(3, '0')}`)).toBeNull();
    for (let i = 6; i <= 55; i++) expect(await getLog(`run-${String(i).padStart(3, '0')}`)).not.toBeNull();
  });

  it("keeps the log of a board's best run and of its best unverified run past MAX_LOGS, and prunes the rest", async () => {
    const id = (i: number) => `run-${String(i).padStart(3, '0')}`;
    // Run 1 is the best gridshot run; run 2 the best flicks run; run 3 a lower, unranked gridshot run.
    await saveRun(summary(1, { score: 9000 }), log(2));
    await saveRun(summary(2, { drill: 'flicks', score: 500 }), log(2));
    await saveRun(summary(3, { score: 100 }), log(2));
    for (let i = 4; i <= 60; i++) await saveRun(summary(i, { score: 1 }), log(2));
    expect(await getLog(id(1))).not.toBeNull();
    expect(await getLog(id(2))).not.toBeNull();
    // Run 3 is not the best of its board and is not among the newest 50.
    expect(await getLog(id(3))).toBeNull();
    expect(await getLog(id(4))).toBeNull();
    expect(await getLog(id(60))).not.toBeNull();
    expect(await listRuns()).toHaveLength(60);
  });

  it('keeps the best unverified run when a better one was verified', async () => {
    const id = (i: number) => `run-${String(i).padStart(3, '0')}`;
    await saveRun(summary(1, { score: 9000 }), log(2));
    await saveRun(summary(2, { score: 800 }), log(2));
    await saveRun(summary(3, { score: 100 }), log(2));
    await setStatus(id(1), 'u', { state: 'verified', rank: 1, total: 1 });
    for (let i = 4; i <= 60; i++) await saveRun(summary(i, { score: 1 }), log(2));
    // Verified run 1 still holds the board's best score; run 2 is the best one the server did not rank.
    expect(await getLog(id(1))).not.toBeNull();
    expect(await getLog(id(2))).not.toBeNull();
    expect(await getLog(id(3))).toBeNull();
  });

  it('a sync database that never answers delays a save by VERIFIED_WAIT_MS at most, and loses nothing', async () => {
    await saveRun(summary(1, { score: 5 }), log(2)); // makes the history database
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const real = indexedDB;
      vi.stubGlobal('indexedDB', {
        open: (...a: Parameters<IDBFactory['open']>) => real.open(...a),
        databases: () => new Promise(() => undefined),
      });
      const p = saveRun(summary(2, { score: 6 }), log(2));
      await vi.advanceTimersByTimeAsync(VERIFIED_WAIT_MS);
      expect(await p).toBe(true);
      expect(await getLog('run-002')).not.toBeNull();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.stubGlobal('indexedDB', new IDBFactory());
    }
  });

  it('saving a run reads only the summaries of runs with a log, never every run', async () => {
    const pulled = Array.from({ length: 300 }, (_, i) => summary(100 + i));
    expect(await putSummaries(pulled)).toBe(true);
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    try {
      await saveRun(summary(1), log(2));
      expect(getAll).not.toHaveBeenCalled();
    } finally {
      getAll.mockRestore();
    }
    expect(await getLog('run-001')).not.toBeNull();
  });

  it('getLog returns equal typed arrays', async () => {
    const l = log(6);
    await saveRun(summary(1), l);
    const got = await getLog('run-001');
    expect(got).not.toBeNull();
    expect(got!.n).toBe(6);
    expect(got!.cfg).toEqual(l.cfg);
    expect(got!.t).toBeInstanceOf(Float64Array);
    expect(got!.dx).toBeInstanceOf(Int32Array);
    expect(got!.kind).toBeInstanceOf(Uint8Array);
    expect(Array.from(got!.t)).toEqual(Array.from(l.t));
    expect(Array.from(got!.dx)).toEqual(Array.from(l.dx));
    expect(Array.from(got!.dy)).toEqual(Array.from(l.dy));
    expect(Array.from(got!.kind)).toEqual(Array.from(l.kind));
  });

  it('stores only the used length', async () => {
    const l = log(4);
    const big: RunLog = { ...l, t: new Float64Array(64), dx: new Int32Array(64), dy: new Int32Array(64), kind: new Uint8Array(64) };
    big.t.set(l.t);
    await saveRun(summary(1), big);
    const got = await getLog('run-001');
    expect(got!.t.length).toBe(4);
  });

  it('returns null for an unknown log', async () => {
    expect(await getLog('nope')).toBeNull();
  });

  it('degrades without indexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await saveRun(summary(1), log(1))).toBe(false);
    expect(await listRuns()).toEqual([]);
    expect(await bestScore('gridshot', 30000)).toBeNull();
    expect(await getLog('x')).toBeNull();
  });

  it('leaves nothing behind when the log write fails mid-transaction', async () => {
    const bad = { ...log(2), t: { slice: () => { throw new Error('boom'); } } as unknown as Float64Array };
    expect(await saveRun(summary(1), bad)).toBe(false);
    expect(await listRuns()).toEqual([]);
  });

  it('leaves nothing behind when a put is rejected', async () => {
    const bad = { ...log(2), cfg: { fn: () => 1 } as unknown as RunLog['cfg'] };
    expect(await saveRun(summary(1), bad)).toBe(false);
    expect(await listRuns()).toEqual([]);
  });

  it('gives up when opening never settles', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('indexedDB', { open: () => ({}) });
      const p = saveRun(summary(1), log(1));
      await vi.advanceTimersByTimeAsync(OPEN_ATTEMPTS * OPEN_TIMEOUT_MS);
      expect(await p).toBe(false);
      const q = listRuns();
      await vi.advanceTimersByTimeAsync(OPEN_ATTEMPTS * OPEN_TIMEOUT_MS);
      expect(await q).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tries the open again after a timeout, so one slow open loses nothing', async () => {
    const real = indexedDB;
    let opens = 0;
    // only the timeout's own timer is faked; the database keeps its real scheduling
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // the first open of the history database never settles; later ones (and the sync database's) are the real thing
      vi.stubGlobal('indexedDB', {
        open: (...args: Parameters<IDBFactory['open']>) => (args[0] === 'aimver' && ++opens === 1 ? {} : real.open(...args)),
      });
      const p = saveRun(summary(1), log(1));
      await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
      expect(await p).toBe(true);
      expect(opens).toBe(2);
      expect((await listRuns()).map((r) => r.id)).toEqual(['run-001']);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('history database upgrade', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function openV1(factory: IDBFactory): Promise<void> {
    return new Promise((resolve, reject) => {
      const req = factory.open('aimver', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('runs', { keyPath: 'id' });
        req.result.createObjectStore('logs', { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['runs', 'logs'], 'readwrite');
        tx.objectStore('runs').put(summary(1));
        tx.objectStore('logs').put({ id: 'run-001', cfg: log(2).cfg, n: 2, t: new Float64Array(2), dx: new Int32Array(2), dy: new Int32Array(2), kind: new Uint8Array(2) });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }

  function storeNames(factory: IDBFactory): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const req = factory.open('aimver');
      req.onsuccess = () => {
        const names = Array.from(req.result.objectStoreNames).sort();
        req.result.close();
        resolve(names);
      };
      req.onerror = () => reject(req.error);
    });
  }

  it('keeps runs and logs when upgrading a version-1 database', async () => {
    const f = new IDBFactory();
    await openV1(f);
    vi.stubGlobal('indexedDB', f);
    expect(await listRuns()).toEqual([summary(1)]);
    expect((await getLog('run-001'))!.n).toBe(2);
    expect(await storeNames(f)).toEqual(['logs', 'playlists', 'runs']);
  });

  it('creates every store on a fresh database and re-opens an upgraded one', async () => {
    const f = new IDBFactory();
    vi.stubGlobal('indexedDB', f);
    expect(await saveRun(summary(1), log(1))).toBe(true);
    expect(await storeNames(f)).toEqual(['logs', 'playlists', 'runs']);
    expect(await saveRun(summary(2), log(1))).toBe(true);
    expect((await listRuns()).map((r) => r.seed)).toEqual([2, 1]);
  });

  it('bestScore ignores runs that belong to a playlist', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveRun(summary(1, { score: 100 }), log(1));
    await saveRun(summary(2, { score: 900, playlistId: 'pl-1' }), log(1));
    expect(await bestScore('gridshot', 30000)).toBe(100);
    expect(await listRuns()).toHaveLength(2);
  });
});

describe("clusters runs under clusters' first rules", () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // 150 hits and 1 miss, cleared at 34.3 s: 1152 under the current rules; 172 kills x accuracy a minute under the first.
  const cleared = (id: string, over: Partial<RunSummary> = {}): RunSummary =>
    summary(1, { id, drill: 'clusters', durationMs: CLUSTERS_CAP_MS, endedAtMs: 34300, total: 150, hits: 150, shots: 151, score: 1152, ...over });
  const clustersLog = (params: Record<string, number>): RunLog => ({ ...log(2), cfg: { drill: 'clusters', seed: 1, durationMs: CLUSTERS_CAP_MS, degPerCount: 0.01, params } });
  const FIRST = { total: 150, perWave: 25, startRadius: 0.22, endRadius: 0.08, clusterDeg: 12, distance: 14, spreadYawDeg: 16, spreadPitchDeg: 9 };

  /** Writes a summary with no log, as one whose log was pruned. */
  async function putSummaryOnly(s: RunSummary): Promise<void> {
    await listRuns(); // opens (and so creates) the database first
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('aimver');
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('runs', 'readwrite');
        tx.objectStore('runs').put(s);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  it('the shared list of keys only the first rules had', () => {
    expect(FIRST_CLUSTERS_KEYS).toEqual(['perWave', 'startRadius', 'endRadius', 'clusterDeg']);
    expect(scoredAsClusters(cleared('x'))).toBe(true);
    expect(scoredAsClusters(cleared('x', { score: 172 }))).toBe(false);
    // Not cleared: scored at the cap (or the planned length).
    expect(scoredAsClusters(cleared('x', { endedAtMs: undefined, hits: 140, shots: 150, score: 0 }))).toBe(false);
    expect(scoredAsClusters(cleared('x', { endedAtMs: undefined, hits: 140, shots: 150, score: 150 }))).toBe(true);
  });

  it("a run whose log's params hold a first-rules key is marked, shown as older rules and never a best", async () => {
    await saveRun(cleared('fc-first', { score: 2000 }), clustersLog(FIRST));
    await saveRun(cleared('fc-now'), clustersLog(DEFAULT_PARAMS.clusters as unknown as Record<string, number>));
    const runs = await listRuns();
    expect(runs.find((r) => r.id === 'fc-first')?.firstClusters).toBe(true);
    expect(runs.find((r) => r.id === 'fc-now')?.firstClusters).toBeUndefined();
    expect(isCurrentRun(runs.find((r) => r.id === 'fc-first')!)).toBe(false);
    expect(isCurrentRun(runs.find((r) => r.id === 'fc-now')!)).toBe(true);
    expect(await bestScore('clusters', CLUSTERS_CAP_MS)).toBe(1152);
  });

  it('the log decides even when the score happens to fit the current rules', async () => {
    await saveRun(cleared('fc-coincide'), clustersLog({ ...FIRST, perWave: 30 }));
    expect((await listRuns())[0].firstClusters).toBe(true);
    expect(await bestScore('clusters', CLUSTERS_CAP_MS)).toBeNull();
  });

  it('without a log, a score the current rules would not give its own hits, misses and end marks it', async () => {
    await putSummaryOnly(cleared('fc-pruned-first', { score: 172 }));
    await putSummaryOnly(cleared('fc-pruned-now', { at: new Date(1_700_000_001_000 + 5000).toISOString() }));
    const runs = await listRuns();
    expect(runs.find((r) => r.id === 'fc-pruned-first')?.firstClusters).toBe(true);
    expect(runs.find((r) => r.id === 'fc-pruned-now')?.firstClusters).toBeUndefined();
    expect(await bestScore('clusters', CLUSTERS_CAP_MS)).toBe(1152);
  });

  it('other drills and older rules are never marked', async () => {
    await saveRun(summary(3, { id: 'fc-grid', score: 7 }), log(2));
    await putSummaryOnly(cleared('fc-old', { score: 172, rules: RULES_VERSION - 1 }));
    const runs = await listRuns();
    expect(runs.every((r) => r.firstClusters === undefined)).toBe(true);
    expect(await bestScore('gridshot', 30000)).toBe(7);
  });
});

describe('pulled summaries (putSummaries)', () => {
  let factory: IDBFactory;
  beforeEach(() => {
    factory = new IDBFactory();
    vi.stubGlobal('indexedDB', factory);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds new ids, never overwrites a stored one, and leaves its log in place', async () => {
    const mine = summary(1);
    await saveRun(mine, log(3));
    expect(await putSummaries([summary(1, { score: 9999 }), summary(2), summary(3)])).toBe(true);
    const runs = await listRuns();
    expect(runs.map((r) => r.id)).toEqual(['run-003', 'run-002', 'run-001']);
    expect(runs.find((r) => r.id === 'run-001')).toEqual(mine);
    expect((await getLog('run-001'))!.n).toBe(3);
    expect(await getLog('run-002')).toBeNull();
  });

  it('a pulled clusters summary with no log is still listed', async () => {
    const pulled = summary(1, { id: 'pulled-c', drill: 'clusters', durationMs: CLUSTERS_CAP_MS, endedAtMs: 34300, total: 150, hits: 150, shots: 151, score: 1152 });
    expect(await putSummaries([pulled])).toBe(true);
    expect(await listRuns()).toEqual([pulled]);
    expect(await bestScore('clusters', CLUSTERS_CAP_MS)).toBe(1152);
  });

  it('an empty list writes nothing and succeeds', async () => {
    expect(await putSummaries([])).toBe(true);
    expect(await listRuns()).toEqual([]);
  });

  it('pulled summaries newer than every local run do not push the local logs out', async () => {
    for (let i = 1; i <= 3; i++) await saveRun(summary(i), log(2));
    await putSummaries(Array.from({ length: MAX_LOGS }, (_, k) => summary(1000 + k)));
    await saveRun(summary(2000), log(2));
    for (const id of ['run-001', 'run-002', 'run-003', 'run-2000']) expect(await getLog(id)).not.toBeNull();
  });

  it('degrades without indexedDB', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no db'); } });
    expect(await putSummaries([summary(1)])).toBe(false);
  });

  it('after every pull write, aimver is still at version 2', async () => {
    const at = summary(1).at;
    const play: PlaylistResult = {
      id: 'pl', at, rules: RULES_VERSION, presetId: 'p', presetHash: 'h', presetName: 'p', preset: { id: 'p', name: 'p', steps: [], createdAt: at, updatedAt: at },
      seed: 1, steps: [{ runId: 'run-001', drill: 'gridshot', plannedMs: 30000, endedAtMs: 30000, score: 1, hits: 1, shots: 1, accuracy: 1 }],
      mouseId: 'm', mouseName: 'mouse', dpi: 800, cm360: 34, gameId: null, raw: true,
    };
    const session: FinderSession = {
      id: 'fs', at, rules: 2, seed: 1, centre: 34, ratio: 1.24, values: [34], order: [0], warmupLogId: 'fs-w', blocks: [],
      result: null, mouseId: 'm', dpi: 800, raw: true, gameId: null,
    };
    expect(await putSummaries([summary(1)])).toBe(true);
    expect(await putPlaylists([play])).toEqual([]);
    expect(await putFinderSessions([session])).toBe(true);
    expect(await saveBlockLog('fs-w', { cfg: { seed: 1 } as never, n: 0, t: new Float64Array(0), dx: new Int32Array(0), dy: new Int32Array(0), kind: new Uint8Array(0) })).toBe(true);
    expect(await deleteFinderSessions(['fs'])).toBe(true);
    expect(await listFinderSessions()).toEqual([]);
    const dbs = await factory.databases();
    expect(dbs.find((d) => d.name === 'aimver')?.version).toBe(2);
    expect(dbs.find((d) => d.name === FINDER_DB)?.version).toBe(1);
  });
});

describe('funbox and daily runs', () => {
  const plain = summary(1, { score: 100 });
  const tiny = summary(2, { score: 900, twist: 'tiny' });
  const daily = summary(3, { score: 800, twist: 'tiny', daily: 12 });
  const dailyPlain = summary(4, { score: 700, daily: 12 });

  it('isPlainRun: no playlist, twist or daily', () => {
    expect(isPlainRun(plain)).toBe(true);
    expect(isPlainRun(tiny)).toBe(false);
    expect(isPlainRun(daily)).toBe(false);
    expect(isPlainRun(dailyPlain)).toBe(false);
    expect(isPlainRun(summary(5, { playlistId: 'p' }))).toBe(false);
  });

  it('isFunboxRun: a twist, not a daily, not a playlist step', () => {
    expect(isFunboxRun(tiny)).toBe(true);
    expect(isFunboxRun(plain)).toBe(false);
    expect(isFunboxRun(daily)).toBe(false);
    expect(isFunboxRun(dailyPlain)).toBe(false);
    expect(isFunboxRun(summary(5, { playlistId: 'p', twist: 'tiny' }))).toBe(false);
  });

  it('bests skip funbox and daily runs', () => {
    const runs = [daily, tiny, dailyPlain, plain];
    expect(bestOf(runs, 'gridshot', 30000)).toBe(100);
    expect(bestsOf(runs).get(bestKey('gridshot', 30000))).toBe(100);
  });

  it('recentScores: bestOf runs only, oldest first, last n', () => {
    const day = (d: number) => `2026-12-${String(d).padStart(2, '0')}T12:00:00.000Z`;
    const order = [4, 9, 1, 7, 10, 2, 8, 5, 3, 6];
    const runs = order.map((d) => summary(d, { id: `r${d}`, at: day(d), score: d }));
    runs.push(
      summary(20, { at: day(20), score: 99, durationMs: 15000 }),
      summary(21, { at: day(21), score: 98, drill: 'flicks' }),
      summary(22, { at: day(22), score: 97, twist: 'tiny' }),
      summary(23, { at: day(23), score: 96, rules: RULES_VERSION - 1 }),
    );
    expect(recentScores(runs, 'gridshot', 30000)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    expect(recentScores(runs, 'gridshot', 30000, 3)).toEqual([8, 9, 10]);
    expect(recentScores(runs, 'tracking', 30000)).toEqual([]);
  });

  it('bestsOf keys funbox runs under their twisted key; daily runs under none', () => {
    expect(bestKey('gridshot', 30000)).toBe('gridshot:30000');
    expect(bestKey('gridshot', 30000, 'tiny')).toBe('gridshot:30000:tiny');
    const bests = bestsOf([daily, tiny, summary(6, { score: 50, twist: 'tiny' }), plain]);
    expect(bests.get('gridshot:30000:tiny')).toBe(900);
    expect([...bests.keys()].sort()).toEqual(['gridshot:30000', 'gridshot:30000:tiny']);
    // a funbox run under older rules is no best either
    expect(bestsOf([summary(7, { score: 5, twist: 'mirrored', rules: RULES_VERSION - 1 })]).size).toBe(0);
  });

  it('a room run is no best', () => {
    const room = { id: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', round: 1 };
    const roomRun = summary(10, { score: 5000, room });
    const roomTwist = summary(11, { score: 6000, twist: 'tiny', room });
    expect(isPlainRun(roomRun)).toBe(false);
    expect(isFunboxRun(roomTwist)).toBe(false);
    expect(bestOf([plain, roomRun, roomTwist], 'gridshot', 30000)).toBe(100);
    const bests = bestsOf([plain, roomRun, roomTwist]);
    expect(bests.get(bestKey('gridshot', 30000))).toBe(100);
    expect(bests.has(bestKey('gridshot', 30000, 'tiny'))).toBe(false);
    expect(bestOf([roomRun], 'gridshot', 30000)).toBeNull();
    expect(bestsOf([roomRun, roomTwist]).size).toBe(0);
  });

  it('dailyBestOf takes that day\'s runs only', () => {
    const other = summary(8, { score: 2000, twist: 'tiny', daily: 11 });
    const old = summary(9, { score: 3000, daily: 12, rules: RULES_VERSION - 1 });
    const runs = [other, old, daily, dailyPlain, tiny, plain];
    expect(dailyBestOf(runs, 12)).toBe(800);
    expect(dailyBestOf(runs, 11)).toBe(2000);
    expect(dailyBestOf(runs, 13)).toBeNull();
    expect(dailyBestOf([], 12)).toBeNull();
  });
});
