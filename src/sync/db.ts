// The sync engine's own IndexedDB database. It is separate from `aimver` (which stays at version 2),
// so the game's stores never wait on, or break with, anything here.

import { done, withDatabase, wrap, type DbSpec } from '../store/db';
import { docsCursorKey, gaveUpKey, runsCursorKey, waitingKey } from './meta';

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

/**
 * A row recorded as an account's. `pulled`: a pull wrote it here and this device never had it before
 * (it is not this browser's own data), so signing out removes it again (purgePulled).
 */
interface SyncedRow { id: string; userId: string; pulled?: true }

/** markSynced's writes, in a transaction over SYNCED that the caller holds (queue.ts records a job's rows with it). */
export async function markIn(store: IDBObjectStore, ids: readonly string[], userId: string, pulled = false): Promise<void> {
  const unique = [...new Set(ids)];
  const found = await Promise.all(unique.map((id) => wrap(store.getKey(id))));
  unique.forEach((id, i) => {
    if (found[i] === undefined) store.add((pulled ? { id, userId, pulled: true } : { id, userId }) satisfies SyncedRow);
  });
}

/**
 * Records that these rows (runs, finder sessions, playlists) are on `userId`'s account: every row a
 * pull wrote and every successful upload (preflight S11). An id already recorded keeps its first
 * account (and origin), so a row of one account is never handed to another. `pulled` for rows a pull
 * wrote that this device lacked.
 */
export function markSynced(ids: readonly string[], userId: string, pulled = false): Promise<void> {
  return withSyncDb(undefined, (db) => inTx(db, SYNCED, 'readwrite', (tx) => markIn(tx.objectStore(SYNCED), ids, userId, pulled)));
}

/** Whether the sync database opens at all (no IndexedDB, or a broken one, answers false). */
export function syncDbOpens(): Promise<boolean> {
  return withSyncDb(false, async () => true);
}

/**
 * The rows only a pull brought here (recorded `pulled`) whose account is not `keep`: every such row
 * when `keep` is null (signed out). Null when the database cannot be read.
 */
export function pulledRows(keep: string | null): Promise<{ id: string; userId: string }[] | null> {
  return withSyncDb<{ id: string; userId: string }[] | null>(null, async (db) => {
    const rows = (await wrap(db.transaction(SYNCED).objectStore(SYNCED).getAll())) as SyncedRow[];
    return rows.filter((r) => r.pulled === true && r.userId !== keep).map((r) => ({ id: r.id, userId: r.userId }));
  });
}

/**
 * Forgets these rows' records and the cursors, waiting playlists and given-up playlists of their
 * accounts, in one transaction, once their local copies are gone: the next pull of each account
 * starts over and brings them back.
 */
export function forgetPulled(rows: readonly { id: string; userId: string }[]): Promise<boolean> {
  return withSyncDb(false, (db) =>
    inTx(db, [SYNCED, META], 'readwrite', async (tx) => {
      const synced = tx.objectStore(SYNCED);
      const meta = tx.objectStore(META);
      for (const r of rows) synced.delete(r.id);
      for (const u of new Set(rows.map((r) => r.userId))) {
        meta.delete(runsCursorKey(u));
        meta.delete(docsCursorKey(u));
        // Their pulled playlists still waiting (or given up on) are theirs too, and a later pull starts over.
        meta.delete(waitingKey(u));
        meta.delete(gaveUpKey(u));
      }
      return true;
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

/** The ids among `ids` whose stored status is verified. Empty when the database cannot be read. */
export async function verifiedAmong(ids: readonly string[]): Promise<Set<string>> {
  // Never create the database: a player who never signed in has none, and that is kept (nothing is verified).
  try {
    const known = await indexedDB.databases();
    if (!known.some((d) => d.name === SYNC.name)) return new Set();
  } catch {
    return new Set();
  }
  return withSyncDb(new Set<string>(), async (db) => {
    const store = db.transaction(STATUS).objectStore(STATUS);
    const rows = (await Promise.all(ids.map((id) => wrap(store.get(id))))) as (StatusRow | undefined)[];
    const out = new Set<string>();
    for (const r of rows) if (r !== undefined && (r.status as { state?: unknown } | null)?.state === 'verified') out.add(r.id);
    return out;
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
