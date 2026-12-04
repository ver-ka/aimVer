import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FINDER_RULES, blockConfig, type BlockConfig } from '../finder/block';
import type { BlockLog } from '../finder/trials';
import { RULES_VERSION } from '../sim';
import {
  BLOCK_LOGS,
  FINDER_DB,
  MAX_FINDER_LOG_SESSIONS,
  SESSIONS,
  clearFinder,
  currentSessions,
  deleteFinderSessions,
  getBlockLog,
  listFinderSessions,
  putFinderSessions,
  saveBlockLog,
  saveFinderSession,
  type FinderSession,
} from './finder';
import { listRuns, saveRun, type RunSummary } from './history';

function session(i: number, over: Partial<FinderSession> = {}): FinderSession {
  return {
    id: `fs-${String(i).padStart(3, '0')}`,
    at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    rules: FINDER_RULES,
    seed: i,
    centre: 34,
    ratio: 1.24,
    values: [22.1, 27.4, 34, 42.2, 52.3],
    order: [2, 0, 4, 1, 3, 3, 1, 4, 0, 2],
    warmupLogId: `fs-${i}-w`,
    blocks: [
      {
        index: 0, cm360: 34, seed: 9, degPerCount: 0.0168, unscored: 4, complete: true, logId: `fs-${i}-b0`,
        distanceDeg: [3, 10, 20], mtMs: [300, 420, 610], errDeg: [0.1, -0.4, 0.8], hit: [1, 1, 0], diag: [],
        returns: { distanceDeg: [3.1, 9.6, 20.8], mtMs: [280, 390, 520], errDeg: [-0.1, 0.2, 0.3], hit: [1, 1, 1] },
      },
    ],
    result: null,
    mouseId: 'm',
    dpi: 800,
    raw: true,
    gameId: null,
    ...over,
  };
}

function blockLog(n: number, seed = 1): BlockLog {
  const cfg: BlockConfig = blockConfig(seed, 0.02);
  const t = new Float64Array(n);
  const dx = new Int32Array(n);
  const dy = new Int32Array(n);
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = i * 4;
    dx[i] = i - 2;
    dy[i] = 2 - i;
    kind[i] = i % 3 === 2 ? 1 : 0;
  }
  return { cfg, n, t, dx, dy, kind };
}

function dbNames(f: IDBFactory): Promise<string[]> {
  return f.databases().then((d) => d.map((x) => x.name ?? '').sort());
}

describe('finder store', () => {
  let factory: IDBFactory;
  beforeEach(() => {
    factory = new IDBFactory();
    vi.stubGlobal('indexedDB', factory);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lives in its own database, never in aimver', async () => {
    expect(FINDER_DB).toBe('aimver-finder');
    await saveFinderSession(session(1));
    await saveBlockLog('b-1', blockLog(2));
    expect(await dbNames(factory)).toEqual(['aimver-finder']);
    const names = await new Promise<string[]>((resolve, reject) => {
      const req = factory.open(FINDER_DB);
      req.onsuccess = () => {
        const out = Array.from(req.result.objectStoreNames).sort();
        req.result.close();
        resolve(out);
      };
      req.onerror = () => reject(req.error);
    });
    expect(names).toEqual([BLOCK_LOGS, SESSIONS].sort());
  });

  it('saves and lists sessions, oldest first (the order they pool in)', async () => {
    expect(await listFinderSessions()).toEqual([]);
    expect(await saveFinderSession(session(2))).toBe(true);
    expect(await saveFinderSession(session(1))).toBe(true);
    expect((await listFinderSessions()).map((s) => s.seed)).toEqual([1, 2]);
    expect((await listFinderSessions())[0]).toEqual(session(1));
  });

  it('saving the same id again replaces it', async () => {
    await saveFinderSession(session(1));
    await saveFinderSession(session(1, { centre: 40 }));
    const all = await listFinderSessions();
    expect(all).toHaveLength(1);
    expect(all[0].centre).toBe(40);
  });

  it('a session stored under rules 1 has no returns in its blocks: it reads back as it is and is not a current session', async () => {
    const old = session(9, { rules: 1 });
    old.blocks = old.blocks.map((b) => {
      const rest = { ...b };
      delete rest.returns;
      return rest;
    });
    expect(await saveFinderSession(old)).toBe(true);
    const [got] = await listFinderSessions();
    expect(got).toEqual(old);
    expect('returns' in got.blocks[0]).toBe(false);
    expect(got.blocks[0].returns?.mtMs).toBeUndefined();
    expect(currentSessions([got])).toEqual([]);
  });

  it('current sessions: only those played under the current finder rules', () => {
    const all = [session(1), session(2, { rules: FINDER_RULES - 1 }), session(3), session(4, { rules: FINDER_RULES + 1 })];
    expect(currentSessions(all).map((s) => s.seed)).toEqual([1, 3]);
  });

  it('saves block logs as typed arrays and reads them back', async () => {
    const l = blockLog(7);
    expect(await saveBlockLog('b-1', l)).toBe(true);
    const got = await getBlockLog('b-1');
    expect(got).not.toBeNull();
    expect(got!.cfg).toEqual(l.cfg);
    expect(got!.n).toBe(7);
    expect(got!.t).toBeInstanceOf(Float64Array);
    expect(got!.dx).toBeInstanceOf(Int32Array);
    expect(got!.kind).toBeInstanceOf(Uint8Array);
    expect(Array.from(got!.dy)).toEqual(Array.from(l.dy));
    expect(await getBlockLog('nope')).toBeNull();
  });

  it('stores only the used length of a block log', async () => {
    const l = blockLog(3);
    await saveBlockLog('b-1', { ...l, t: Float64Array.from([...l.t, 99, 99]), dx: Int32Array.from([...l.dx, 9, 9]), dy: Int32Array.from([...l.dy, 9, 9]), kind: Uint8Array.from([...l.kind, 1, 1]) });
    expect((await getBlockLog('b-1'))!.t.length).toBe(3);
  });

  it('saving a session keeps the logs of the newest sessions only, whole sessions at a time', async () => {
    expect(MAX_FINDER_LOG_SESSIONS).toBe(5);
    const total = MAX_FINDER_LOG_SESSIONS + 2;
    for (let i = 1; i <= total; i++) {
      await saveBlockLog(`fs-${i}-w`, blockLog(2, i));
      await saveBlockLog(`fs-${i}-b0`, blockLog(2, i));
      // A log from a block that was restarted and never kept by its session.
      await saveBlockLog(`fs-${i}-stray`, blockLog(2, i));
      await saveFinderSession(session(i));
    }
    for (let i = 1; i <= total; i++) {
      const kept = i > total - MAX_FINDER_LOG_SESSIONS;
      expect(await getBlockLog(`fs-${i}-w`) !== null).toBe(kept);
      expect(await getBlockLog(`fs-${i}-b0`) !== null).toBe(kept);
      expect(await getBlockLog(`fs-${i}-stray`)).toBeNull();
    }
    // Sessions themselves are never pruned.
    expect(await listFinderSessions()).toHaveLength(total);
  });

  it('logs saved during a session that has not been saved yet stay until a session is saved', async () => {
    await saveBlockLog('next-b0', blockLog(2));
    await saveBlockLog('next-b1', blockLog(2));
    expect(await getBlockLog('next-b0')).not.toBeNull();
    expect(await getBlockLog('next-b1')).not.toBeNull();
  });

  it('clear removes every session and block log, and nothing of aimver', async () => {
    const run: RunSummary = {
      id: 'run-1', at: new Date().toISOString(), drill: 'flicks', durationMs: 30000, seed: 1, score: 3, hits: 1, shots: 1, accuracy: 1,
      mouseId: 'm', mouseName: 'mouse', dpi: 800, cm360: 34, gameId: null, raw: true, rules: RULES_VERSION,
    };
    await saveRun(run, { cfg: { drill: 'flicks', seed: 1, durationMs: 30000, degPerCount: 0.01 }, n: 0, t: new Float64Array(0), dx: new Int32Array(0), dy: new Int32Array(0), kind: new Uint8Array(0) });
    await saveFinderSession(session(1));
    await saveBlockLog('b-1', blockLog(2));
    expect(await clearFinder()).toBe(true);
    expect(await listFinderSessions()).toEqual([]);
    expect(await getBlockLog('b-1')).toBeNull();
    expect(await listRuns()).toEqual([run]);
  });

  it('a finder failure resolves to its fallback', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no db'); } });
    expect(await saveFinderSession(session(1))).toBe(false);
    expect(await listFinderSessions()).toEqual([]);
    expect(await getBlockLog('b-1')).toBeNull();
  });
});

describe('pulled finder sessions', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('putFinderSessions adds new ids and leaves an existing one alone', async () => {
    await saveFinderSession(session(1));
    expect(await putFinderSessions([session(1, { centre: 99 }), session(2)])).toBe(true);
    expect(await listFinderSessions()).toEqual([session(1), session(2)]);
  });

  it('putFinderSessions prunes no block logs', async () => {
    for (let i = 1; i <= MAX_FINDER_LOG_SESSIONS; i++) {
      await saveBlockLog(`fs-${i}-b0`, blockLog(2, i));
      await saveFinderSession(session(i));
    }
    await putFinderSessions([10, 11, 12].map((i) => session(i)));
    for (let i = 1; i <= MAX_FINDER_LOG_SESSIONS; i++) expect(await getBlockLog(`fs-${i}-b0`)).not.toBeNull();
  });

  it('deleteFinderSessions removes the sessions and their block logs, and no others', async () => {
    for (const i of [1, 2, 3]) {
      await saveBlockLog(`fs-${i}-w`, blockLog(2, i));
      await saveBlockLog(`fs-${i}-b0`, blockLog(2, i));
      await saveFinderSession(session(i));
    }
    await saveBlockLog('next-b0', blockLog(2));
    expect(await deleteFinderSessions([session(1).id, session(3).id, 'never-stored'])).toBe(true);
    expect((await listFinderSessions()).map((s) => s.id)).toEqual([session(2).id]);
    for (const i of [1, 3]) {
      expect(await getBlockLog(`fs-${i}-w`)).toBeNull();
      expect(await getBlockLog(`fs-${i}-b0`)).toBeNull();
    }
    expect(await getBlockLog('fs-2-w')).not.toBeNull();
    expect(await getBlockLog('fs-2-b0')).not.toBeNull();
    expect(await getBlockLog('next-b0')).not.toBeNull();
  });

  it('a failure resolves to false', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no db'); } });
    expect(await putFinderSessions([session(1)])).toBe(false);
    expect(await deleteFinderSessions(['x'])).toBe(false);
  });
});
