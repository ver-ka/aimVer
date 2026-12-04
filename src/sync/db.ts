// The sync engine's own IndexedDB database. It is separate from `aimver` (which stays at version 2),
// so the game's stores never wait on, or break with, anything here.

import { done, withDatabase, wrap, type DbSpec } from '../store/db';

export const QUEUE = 'queue';
export const META = 'meta';
export const STATUS = 'status';
export const SYNCED = 'synced';
/** The queue's index on [userId, seq]: one user's jobs in the order queued. */
export const BY_USER = 'byUser';

const SYNC: DbSpec = {
  name: 'aimver-sync',
  version: 1,
  upgrade(db) {
    if (!db.objectStoreNames.contains(QUEUE)) db.createObjectStore(QUEUE, { keyPath: 'key' }).createIndex(BY_USER, ['userId', 'seq']);
    if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
    if (!db.objectStoreNames.contains(STATUS)) db.createObjectStore(STATUS, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(SYNCED)) db.createObjectStore(SYNCED, { keyPath: 'id' });
  },
};

/** Runs fn on the open sync database and closes it; any failure, including no IndexedDB, resolves to the fallback. */
export function withSyncDb<T>(fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  return withDatabase(SYNC, fallback, fn);
}

/** A transaction on `stores` whose completion is awaited by `fn`'s caller; an abort never goes unhandled. */
export async function inTx<T>(db: IDBDatabase, stores: string | string[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const tx = db.transaction(stores, mode);
  const finished = done(tx);
  finished.catch(() => undefined);
  const result = await fn(tx);
  await finished;
  return result;
}

/** One user's range of the queue's BY_USER index. */
export function userRange(userId: string): IDBKeyRange {
  return IDBKeyRange.bound([userId, -Infinity], [userId, Infinity]);
}

interface MetaRow { key: string; value: unknown }

/** The value stored under `key`, or null when there is none (or the database cannot be read). */
export function getMeta<T>(key: string): Promise<T | null> {
  return withSyncDb<T | null>(null, async (db) => {
    const row = (await wrap(db.transaction(META).objectStore(META).get(key))) as MetaRow | undefined;
    return row === undefined ? null : (row.value as T);
  });
}

/** Stores `value` under `key`; a failure is dropped. */
export function setMeta(key: string, value: unknown): Promise<void> {
  return withSyncDb(undefined, (db) => inTx(db, META, 'readwrite', async (tx) => void tx.objectStore(META).put({ key, value } satisfies MetaRow)));
}

/**
 * Removes one user's meta: every key ending in `:<userId>` (the convention for per-user keys, as in
 * `merged:<userId>`). Keys that name no user stay. For a deleted account (preflight S12).
 */
export function clearMeta(userId: string): Promise<void> {
  const suffix = `:${userId}`;
  return withSyncDb(undefined, (db) =>
    inTx(db, META, 'readwrite', async (tx) => {
      const store = tx.objectStore(META);
      const keys = (await wrap(store.getAllKeys())) as string[];
      for (const k of keys) if (typeof k === 'string' && k.endsWith(suffix)) store.delete(k);
    }),
  );
}

interface SyncedRow { id: string; userId: string }

/**
 * Records that these rows (runs, finder sessions, playlists) are on `userId`'s account: every row a
 * pull wrote and every successful upload (preflight S11). An id already recorded keeps its first
 * account, so a row of one account is never handed to another.
 */
export function markSynced(ids: readonly string[], userId: string): Promise<void> {
  return withSyncDb(undefined, (db) =>
    inTx(db, SYNCED, 'readwrite', async (tx) => {
      const store = tx.objectStore(SYNCED);
      const known = new Set((await wrap(store.getAllKeys())) as string[]);
      for (const id of ids) {
        if (known.has(id)) continue;
        known.add(id);
        store.put({ id, userId } satisfies SyncedRow);
      }
    }),
  );
}

/** Every recorded row id and the account it went to; empty when the database cannot be read. */
export function syncedTo(): Promise<Map<string, string>> {
  return withSyncDb(new Map<string, string>(), async (db) => {
    const rows = (await wrap(db.transaction(SYNCED).objectStore(SYNCED).getAll())) as SyncedRow[];
    return new Map(rows.map((r) => [r.id, r.userId]));
  });
}
