// The sync engine's own IndexedDB database. It is separate from `aimver` (which stays at version 2),
// so the game's stores never wait on, or break with, anything here.

import { done, withDatabase, wrap, type DbSpec } from '../store/db';

export const QUEUE = 'queue';
export const META = 'meta';
export const STATUS = 'status';
export const SYNCED = 'synced';
/** The queue's index on [userId, seq]: one user's jobs in the order queued. */
export const BY_USER = 'byUser';
/** The `synced` and `status` stores' index on userId. */
export const OF_USER = 'ofUser';

const SYNC: DbSpec = {
  name: 'aimver-sync',
  version: 1,
  upgrade(db) {
    if (!db.objectStoreNames.contains(QUEUE)) db.createObjectStore(QUEUE, { keyPath: 'key' }).createIndex(BY_USER, ['userId', 'seq']);
    if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
    if (!db.objectStoreNames.contains(STATUS)) db.createObjectStore(STATUS, { keyPath: 'id' }).createIndex(OF_USER, 'userId');
    if (!db.objectStoreNames.contains(SYNCED)) db.createObjectStore(SYNCED, { keyPath: 'id' }).createIndex(OF_USER, 'userId');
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
      const unique = [...new Set(ids)];
      const found = await Promise.all(unique.map((id) => wrap(store.getKey(id))));
      unique.forEach((id, i) => {
        if (found[i] === undefined) store.add({ id, userId } satisfies SyncedRow);
      });
    }),
  );
}

/**
 * The account each of these ids was recorded under; an id never recorded is absent. Null when the
 * database cannot be read: a caller tries again later rather than take every row for no account's.
 */
export function syncedTo(ids: readonly string[]): Promise<Map<string, string> | null> {
  return withSyncDb<Map<string, string> | null>(null, async (db) => {
    const store = db.transaction(SYNCED).objectStore(SYNCED);
    const rows = (await Promise.all(ids.map((id) => wrap(store.get(id))))) as (SyncedRow | undefined)[];
    return new Map(rows.filter((r) => r !== undefined).map((r) => [r.id, r.userId]));
  });
}

/** Every recorded id and its account (one read of the whole store); null when the database cannot be read. */
export function allSynced(): Promise<Map<string, string> | null> {
  return withSyncDb<Map<string, string> | null>(null, async (db) => {
    const rows = (await wrap(db.transaction(SYNCED).objectStore(SYNCED).getAll())) as SyncedRow[];
    return new Map(rows.map((r) => [r.id, r.userId]));
  });
}

interface StatusRow { id: string; userId: string; status: unknown }

/** Stores a run's status (Task 17's RunStatus) under the account it was submitted to; a failure is dropped. */
export function setStatus(runId: string, userId: string, status: unknown): Promise<void> {
  return withSyncDb(undefined, (db) => inTx(db, STATUS, 'readwrite', async (tx) => void tx.objectStore(STATUS).put({ id: runId, userId, status } satisfies StatusRow)));
}

/** A run's stored status and its account, or null. */
export function getStatus<T>(runId: string): Promise<{ userId: string; status: T } | null> {
  return withSyncDb<{ userId: string; status: T } | null>(null, async (db) => {
    const row = (await wrap(db.transaction(STATUS).objectStore(STATUS).get(runId))) as StatusRow | undefined;
    return row === undefined ? null : { userId: row.userId, status: row.status as T };
  });
}

/** The owner a deleted account's synced rows are kept under, so no later account adopts them. */
export const deletedOwner = (userId: string) => `deleted:${userId}`;

/**
 * Clears this database for a deleted account (preflight S12), in one transaction: its queued jobs,
 * its meta (every key ending in `:<userId>`, the convention for per-user keys, as in
 * `merged:<userId>`) and its status rows. Its synced rows stay, re-keyed to deletedOwner(userId):
 * they are another account's than any that signs in later, so toUpload never hands them to it. Local
 * game data is not here and stays. A failure is dropped.
 */
export function clearUserData(userId: string): Promise<void> {
  const suffix = `:${userId}`;
  return withSyncDb(undefined, (db) =>
    inTx(db, [QUEUE, META, SYNCED, STATUS], 'readwrite', async (tx) => {
      const queue = tx.objectStore(QUEUE);
      const meta = tx.objectStore(META);
      const synced = tx.objectStore(SYNCED);
      const status = tx.objectStore(STATUS);
      const [jobs, metaKeys, syncedIds, statusIds] = await Promise.all([
        wrap(queue.index(BY_USER).getAllKeys(userRange(userId))),
        wrap(meta.getAllKeys()),
        wrap(synced.index(OF_USER).getAllKeys(IDBKeyRange.only(userId))),
        wrap(status.index(OF_USER).getAllKeys(IDBKeyRange.only(userId))),
      ]);
      for (const k of jobs) queue.delete(k);
      for (const k of metaKeys) if (typeof k === 'string' && k.endsWith(suffix)) meta.delete(k);
      for (const id of syncedIds) synced.put({ id: id as string, userId: deletedOwner(userId) } satisfies SyncedRow);
      for (const k of statusIds) status.delete(k);
    }),
  );
}
