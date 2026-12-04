export const OPEN_TIMEOUT_MS = 2000;
/** Opens tried before giving up: a slow first open (cold disk, busy machine) usually makes the next one fast. */
export const OPEN_ATTEMPTS = 2;
export const RUNS = 'runs';
export const LOGS = 'logs';
export const PLAYLISTS = 'playlists';
/** Sens finder sessions, and the finder's block logs (kept apart from run logs, which are pruned by run). */
export const FINDER = 'finder';
export const FINDER_LOGS = 'finderLogs';

const DB_NAME = 'aimver';
/** 1: runs, logs. 2: + playlists. 3: + finder, finderLogs. */
export const DB_VERSION = 3;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    let abandoned = false;
    req.onupgradeneeded = () => {
      // Add only what is missing so an older database keeps every store it has.
      const db = req.result;
      for (const name of [RUNS, LOGS, PLAYLISTS, FINDER, FINDER_LOGS]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (abandoned) {
        // The open was reported blocked and already rejected; do not leak this late connection.
        db.close();
        return;
      }
      // Let a later schema upgrade in any tab proceed.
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

/** Opens the database, trying again after a timeout (never after a refusal). */
async function openPatiently(): Promise<IDBDatabase> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await openWithTimeout();
    } catch (e) {
      if (!(e instanceof OpenTimedOut) || attempt >= OPEN_ATTEMPTS) throw e;
    }
  }
}

export function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('aborted'));
  });
}

/** Runs fn on an open database and closes it; any failure, including a missing database, resolves to the fallback. */
export async function withDb<T>(fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  let db: IDBDatabase | undefined;
  try {
    db = await openPatiently();
    return await fn(db);
  } catch {
    return fallback;
  } finally {
    db?.close();
  }
}
