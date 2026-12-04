import type { BlockConfig } from '../finder/block';
import type { FinderEstimate } from '../finder/estimate';
import type { FinderBlockRecord } from '../finder/record';
import type { BlockLog } from '../finder/trials';
import { FINDER, FINDER_LOGS, done, wrap, withDb } from './db';

/** A completed sens finder session as stored. Finder sessions never appear in run history or bests. */
export interface FinderSession {
  id: string;
  at: string;
  seed: number;
  centre: number;
  ratio: number;
  /** The tested cm/360 values, ascending. */
  values: number[];
  /** Indices into `values`, in play order. */
  order: number[];
  /** Per block, in play order: its flicks and diagnostics, enough to refit and bootstrap. */
  blocks: FinderBlockRecord[];
  /** The estimate over every session up to and including this one, as shown when it ended. */
  result: FinderEstimate | null;
  mouseId: string;
  dpi: number;
  gameId: string | null;
}

/** Block logs kept: the newest this many; sessions keep their flick data regardless. */
export const MAX_FINDER_LOGS = 50;

interface StoredBlockLog {
  id: string;
  at: string;
  cfg: BlockConfig;
  n: number;
  t: Float64Array;
  dx: Int32Array;
  dy: Int32Array;
  kind: Uint8Array;
}

const oldestFirst = (a: { at: string; id: string }, b: { at: string; id: string }): number =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

async function inTx(stores: string[], fn: (tx: IDBTransaction) => Promise<void> | void): Promise<boolean> {
  return withDb(false, async (db) => {
    const tx = db.transaction(stores, 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    try {
      await fn(tx);
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      throw e;
    }
    await finished;
    return true;
  });
}

/** Saves (or replaces, by id) a completed session. */
export function saveFinderSession(s: FinderSession): Promise<boolean> {
  return inTx([FINDER], (tx) => {
    tx.objectStore(FINDER).put(s);
  });
}

/** Every stored session, oldest first: the order they pool in. */
export function listFinderSessions(): Promise<FinderSession[]> {
  return withDb<FinderSession[]>([], async (db) => {
    const all = (await wrap(db.transaction(FINDER).objectStore(FINDER).getAll())) as FinderSession[];
    return all.sort(oldestFirst);
  });
}

/** Removes every finder session and block log (the finder page's `reset`); runs and playlists are untouched. */
export function clearFinder(): Promise<boolean> {
  return inTx([FINDER, FINDER_LOGS], (tx) => {
    tx.objectStore(FINDER).clear();
    tx.objectStore(FINDER_LOGS).clear();
  });
}

/** Saves a block's (or warm-up's) log, as a run's log is kept, then drops all but the newest MAX_FINDER_LOGS. */
export function saveBlockLog(id: string, log: BlockLog, at: string = new Date().toISOString()): Promise<boolean> {
  return inTx([FINDER_LOGS], async (tx) => {
    const n = log.n;
    const stored: StoredBlockLog = { id, at, cfg: log.cfg, n, t: log.t.slice(0, n), dx: log.dx.slice(0, n), dy: log.dy.slice(0, n), kind: log.kind.slice(0, n) };
    const store = tx.objectStore(FINDER_LOGS);
    store.put(stored);
    const all = (await wrap(store.getAll())) as StoredBlockLog[];
    if (all.length <= MAX_FINDER_LOGS) return;
    all.sort(oldestFirst);
    for (let i = 0; i < all.length - MAX_FINDER_LOGS; i++) store.delete(all[i].id);
  });
}

export function getBlockLog(id: string): Promise<BlockLog | null> {
  return withDb<BlockLog | null>(null, async (db) => {
    const rec = (await wrap(db.transaction(FINDER_LOGS).objectStore(FINDER_LOGS).get(id))) as StoredBlockLog | undefined;
    if (!rec) return null;
    return { cfg: rec.cfg, n: rec.n, t: rec.t, dx: rec.dx, dy: rec.dy, kind: rec.kind };
  });
}
