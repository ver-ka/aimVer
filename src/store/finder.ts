import { FINDER_RULES, type BlockConfig } from '../finder/block';
import type { FinderEstimate } from '../finder/estimate';
import type { FinderBlockRecord } from '../finder/record';
import type { BlockLog } from '../finder/trials';
import { OPEN_ATTEMPTS, OPEN_TIMEOUT_MS, done, wrap } from './db';

/**
 * The sens finder keeps its own database, apart from `aimver`: the drills' database keeps its version,
 * so a tab still running older code is never locked out of it. Finder sessions never appear in run
 * history or bests.
 */
export const FINDER_DB = 'aimver-finder';
export const SESSIONS = 'sessions';
export const BLOCK_LOGS = 'logs';
/** 1: sessions, logs. */
const FINDER_DB_VERSION = 1;

/** A completed sens finder session as stored. */
export interface FinderSession {
  id: string;
  at: string;
  /** FINDER_RULES when played; only sessions of the current rules pool (`currentSessions`). */
  rules: number;
  seed: number;
  centre: number;
  ratio: number;
  /** The tested cm/360 values, ascending. */
  values: number[];
  /** Indices into `values`, in play order. */
  order: number[];
  /** The warm-up's log id, or null if it was not kept. */
  warmupLogId: string | null;
  /** Per block, in play order: its flicks and diagnostics, enough to refit and bootstrap. */
  blocks: FinderBlockRecord[];
  /** The estimate over every session up to and including this one, as shown when it ended. */
  result: FinderEstimate | null;
  mouseId: string;
  dpi: number;
  /** Raw input was in use: without it OS acceleration applies and a cm/360 is not well defined. */
  raw: boolean;
  gameId: string | null;
}

/** Block logs are kept for the newest this many sessions (about 55 logs, as history keeps 50). */
export const MAX_FINDER_LOG_SESSIONS = 5;

interface StoredBlockLog {
  id: string;
  cfg: BlockConfig;
  n: number;
  t: Float64Array;
  dx: Int32Array;
  dy: Int32Array;
  kind: Uint8Array;
}

const oldestFirst = (a: FinderSession, b: FinderSession): number =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(FINDER_DB, FINDER_DB_VERSION);
    let abandoned = false;
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of [SESSIONS, BLOCK_LOGS]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (abandoned) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      abandoned = true;
      reject(new Error('blocked'));
    };
  });
}

class OpenTimedOut extends Error {}

function openWithTimeout(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new OpenTimedOut('open timed out'));
    }, OPEN_TIMEOUT_MS);
    open().then(
      (db) => {
        clearTimeout(timer);
        if (settled) db.close();
        else {
          settled = true;
          resolve(db);
        }
      },
      (e: unknown) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(e);
        }
      },
    );
  });
}

/** As `withDb` in db.ts, on the finder's database: any failure resolves to the fallback. */
async function withFinderDb<T>(fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  let db: IDBDatabase | undefined;
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        db = await openWithTimeout();
        break;
      } catch (e) {
        if (!(e instanceof OpenTimedOut) || attempt >= OPEN_ATTEMPTS) throw e;
      }
    }
    return await fn(db);
  } catch {
    return fallback;
  } finally {
    db?.close();
  }
}

function inTx(stores: string[], fn: (tx: IDBTransaction) => Promise<void> | void): Promise<boolean> {
  return withFinderDb(false, async (db) => {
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

/** The sessions played under the current FINDER_RULES, in the order given: the ones to pool. */
export function currentSessions<T extends { rules: number }>(sessions: readonly T[]): T[] {
  return sessions.filter((s) => s.rules === FINDER_RULES);
}

/**
 * Saves (or replaces, by id) a completed session, then keeps only the block logs of the newest
 * MAX_FINDER_LOG_SESSIONS sessions. It reads log keys only, never their bodies.
 */
export function saveFinderSession(s: FinderSession): Promise<boolean> {
  return inTx([SESSIONS, BLOCK_LOGS], async (tx) => {
    const sessions = tx.objectStore(SESSIONS);
    sessions.put(s);
    const all = ((await wrap(sessions.getAll())) as FinderSession[]).sort(oldestFirst);
    const keep = new Set<string>();
    for (const k of all.slice(-MAX_FINDER_LOG_SESSIONS)) {
      if (k.warmupLogId) keep.add(k.warmupLogId);
      for (const b of k.blocks ?? []) if (b.logId) keep.add(b.logId);
    }
    const logs = tx.objectStore(BLOCK_LOGS);
    for (const key of await wrap(logs.getAllKeys())) if (!keep.has(key as string)) logs.delete(key);
  });
}

/** Every stored session, oldest first; pass them through `currentSessions` before pooling. */
export function listFinderSessions(): Promise<FinderSession[]> {
  return withFinderDb<FinderSession[]>([], async (db) => {
    const all = (await wrap(db.transaction(SESSIONS).objectStore(SESSIONS).getAll())) as FinderSession[];
    return all.sort(oldestFirst);
  });
}

/**
 * Every stored session, oldest first, or null when the database cannot be read (listFinderSessions
 * answers [] then): for the sync engine, which must not take a failed read for none.
 */
export function readFinderSessions(): Promise<FinderSession[] | null> {
  return withFinderDb<FinderSession[] | null>(null, async (db) => ((await wrap(db.transaction(SESSIONS).objectStore(SESSIONS).getAll())) as FinderSession[]).sort(oldestFirst));
}

/** Writes sessions pulled from the account: an id already stored is left alone, and no block log is pruned. */
export function putFinderSessions(list: readonly FinderSession[]): Promise<boolean> {
  if (list.length === 0) return Promise.resolve(true);
  return inTx([SESSIONS], async (tx) => {
    const sessions = tx.objectStore(SESSIONS);
    const stored = new Set(await wrap(sessions.getAllKeys()));
    for (const s of list) {
      if (stored.has(s.id)) continue;
      stored.add(s.id);
      sessions.put(s);
    }
  });
}

/** Removes these sessions and their block logs (warm-up and blocks); an id not stored is ignored. */
export function deleteFinderSessions(ids: readonly string[]): Promise<boolean> {
  if (ids.length === 0) return Promise.resolve(true);
  return inTx([SESSIONS, BLOCK_LOGS], async (tx) => {
    const sessions = tx.objectStore(SESSIONS);
    const logs = tx.objectStore(BLOCK_LOGS);
    const found = (await Promise.all(ids.map((id) => wrap(sessions.get(id))))) as (FinderSession | undefined)[];
    for (const s of found) {
      if (s === undefined) continue;
      sessions.delete(s.id);
      if (s.warmupLogId) logs.delete(s.warmupLogId);
      for (const b of s.blocks ?? []) if (b.logId) logs.delete(b.logId);
    }
  });
}

/** Removes every finder session and block log (the finder page's `reset`). */
export function clearFinder(): Promise<boolean> {
  return inTx([SESSIONS, BLOCK_LOGS], (tx) => {
    tx.objectStore(SESSIONS).clear();
    tx.objectStore(BLOCK_LOGS).clear();
  });
}

/** Saves a block's (or warm-up's) log, as a run's log is kept. Pruning happens when a session is saved. */
export function saveBlockLog(id: string, log: BlockLog): Promise<boolean> {
  return inTx([BLOCK_LOGS], (tx) => {
    const n = log.n;
    // A finished log is already trimmed to n (LogWriter.finish): no second copy then.
    const trim = <A extends Float64Array | Int32Array | Uint8Array>(a: A): A => (a.length === n ? a : (a.slice(0, n) as A));
    const stored: StoredBlockLog = { id, cfg: log.cfg, n, t: trim(log.t), dx: trim(log.dx), dy: trim(log.dy), kind: trim(log.kind) };
    tx.objectStore(BLOCK_LOGS).put(stored);
  });
}

export function getBlockLog(id: string): Promise<BlockLog | null> {
  return withFinderDb<BlockLog | null>(null, async (db) => {
    const rec = (await wrap(db.transaction(BLOCK_LOGS).objectStore(BLOCK_LOGS).get(id))) as StoredBlockLog | undefined;
    if (!rec) return null;
    return { cfg: rec.cfg, n: rec.n, t: rec.t, dx: rec.dx, dy: rec.dy, kind: rec.kind };
  });
}
