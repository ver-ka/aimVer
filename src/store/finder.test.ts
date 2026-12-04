import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blockConfig, type BlockConfig } from '../finder/block';
import type { BlockLog } from '../finder/trials';
import { RULES_VERSION } from '../sim';
import { DB_VERSION, FINDER, FINDER_LOGS, LOGS, PLAYLISTS, RUNS } from './db';
import {
  MAX_FINDER_LOGS,
  clearFinder,
  getBlockLog,
  listFinderSessions,
  saveBlockLog,
  saveFinderSession,
  type FinderSession,
} from './finder';
import { getLog, listRuns, saveRun, type RunSummary } from './history';
import { listPlaylists } from './playlists';

function session(i: number, over: Partial<FinderSession> = {}): FinderSession {
  return {
    id: `fs-${String(i).padStart(3, '0')}`,
    at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    seed: i,
    centre: 34,
    ratio: 1.24,
    values: [22.1, 27.4, 34, 42.2, 52.3],
    order: [2, 0, 4, 1, 3, 3, 1, 4, 0, 2],
    blocks: [
      {
        index: 0, cm360: 34, seed: 9, degPerCount: 0.0168, unscored: 4, complete: true, logId: `fs-${i}-b0`,
        distanceDeg: [3, 10, 20], mtMs: [300, 420, 610], errDeg: [0.1, -0.4, 0.8], hit: [1, 1, 0], diag: [],
      },
    ],
    result: null,
    mouseId: 'm',
    dpi: 800,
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

describe('finder store', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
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

  it('keeps the newest MAX_FINDER_LOGS block logs', async () => {
    expect(MAX_FINDER_LOGS).toBe(50);
    for (let i = 1; i <= 53; i++) await saveBlockLog(`b-${String(i).padStart(3, '0')}`, blockLog(2, i));
    for (let i = 1; i <= 3; i++) expect(await getBlockLog(`b-${String(i).padStart(3, '0')}`)).toBeNull();
    for (let i = 4; i <= 53; i++) expect(await getBlockLog(`b-${String(i).padStart(3, '0')}`)).not.toBeNull();
  });

  it('clear removes every session and block log and nothing else', async () => {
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

  it('block logs never touch run history, and saving runs never prunes block logs', async () => {
    await saveBlockLog('b-1', blockLog(2));
    expect(await listRuns()).toEqual([]);
    const summary = (i: number): RunSummary => ({
      id: `run-${String(i).padStart(3, '0')}`, at: new Date(1_700_000_000_000 + i).toISOString(), drill: 'gridshot', durationMs: 30000, seed: i, score: 1, hits: 1, shots: 1,
      accuracy: 1, mouseId: 'm', mouseName: 'mouse', dpi: 800, cm360: 34, gameId: null, raw: true, rules: RULES_VERSION,
    });
    for (let i = 1; i <= 52; i++) await saveRun(summary(i), { cfg: { drill: 'gridshot', seed: 1, durationMs: 30000, degPerCount: 0.01 }, n: 0, t: new Float64Array(0), dx: new Int32Array(0), dy: new Int32Array(0), kind: new Uint8Array(0) });
    expect(await getBlockLog('b-1')).not.toBeNull();
  });
});

describe('finder database upgrade', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A version-2 database as the app left it: runs, logs and playlists, each with a record. */
  function openV2(factory: IDBFactory): Promise<void> {
    return new Promise((resolve, reject) => {
      const req = factory.open('aimver', 2);
      req.onupgradeneeded = () => {
        for (const name of ['runs', 'logs', 'playlists']) req.result.createObjectStore(name, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['runs', 'logs', 'playlists'], 'readwrite');
        tx.objectStore('runs').put({ id: 'run-1', at: '2026-01-01T00:00:00.000Z', drill: 'gridshot', rules: RULES_VERSION, score: 5 });
        tx.objectStore('logs').put({ id: 'run-1', cfg: { drill: 'gridshot', seed: 1, durationMs: 30000, degPerCount: 0.01 }, n: 1, t: new Float64Array(1), dx: new Int32Array(1), dy: new Int32Array(1), kind: new Uint8Array(1) });
        tx.objectStore('playlists').put({ id: 'pl-1', at: '2026-01-01T00:00:00.000Z', steps: [] });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }

  function inspect(factory: IDBFactory): Promise<{ version: number; names: string[] }> {
    return new Promise((resolve, reject) => {
      const req = factory.open('aimver');
      req.onsuccess = () => {
        const out = { version: req.result.version, names: Array.from(req.result.objectStoreNames).sort() };
        req.result.close();
        resolve(out);
      };
      req.onerror = () => reject(req.error);
    });
  }

  it('bumps the version and adds the finder stores', () => {
    expect(DB_VERSION).toBe(3);
    expect(FINDER).toBe('finder');
    expect(FINDER_LOGS).toBe('finderLogs');
  });

  it('upgrades a version-2 database keeping its runs, logs and playlists', async () => {
    const f = new IDBFactory();
    await openV2(f);
    vi.stubGlobal('indexedDB', f);
    expect(await listFinderSessions()).toEqual([]);
    expect(await inspect(f)).toEqual({ version: 3, names: [FINDER, FINDER_LOGS, LOGS, PLAYLISTS, RUNS].sort() });
    expect((await listRuns()).map((r) => r.id)).toEqual(['run-1']);
    expect((await getLog('run-1'))!.n).toBe(1);
    expect((await listPlaylists()).map((p) => p.id)).toEqual(['pl-1']);
    expect(await saveFinderSession(session(1))).toBe(true);
    expect(await listFinderSessions()).toEqual([session(1)]);
    expect((await listRuns()).map((r) => r.id)).toEqual(['run-1']);
  });

  it('upgrades a version-1 database (runs and logs only) to every store', async () => {
    const f = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const req = f.open('aimver', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('runs', { keyPath: 'id' });
        req.result.createObjectStore('logs', { keyPath: 'id' });
        req.transaction!.objectStore('runs').put({ id: 'run-1', at: '2026-01-01T00:00:00.000Z', drill: 'gridshot', rules: RULES_VERSION });
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
    vi.stubGlobal('indexedDB', f);
    await saveBlockLog('b-1', blockLog(2));
    expect(await inspect(f)).toEqual({ version: 3, names: [FINDER, FINDER_LOGS, LOGS, PLAYLISTS, RUNS].sort() });
    expect((await listRuns()).map((r) => r.id)).toEqual(['run-1']);
    expect(await getBlockLog('b-1')).not.toBeNull();
  });
});
