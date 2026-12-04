export const OPEN_TIMEOUT_MS = 2000;
/** Opens tried before giving up: a slow first open (cold disk, busy machine) usually makes the next one fast. */
export const OPEN_ATTEMPTS = 2;
export const RUNS = 'runs';
export const LOGS = 'logs';
export const PLAYLISTS = 'playlists';

/** A database this app opens: its name, version, and the upgrade that adds what an older copy lacks. */
export interface DbSpec {
  name: string;
  version: number;
  upgrade(db: IDBDatabase): void;
}

const AIMVER: DbSpec = {
  name: 'aimver',
  version: 2,
  upgrade(db) {
    // Add only what is missing so a version-1 database keeps its runs and logs.
    for (const name of [RUNS, LOGS, PLAYLISTS]) {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
    }
  },
};

function open(spec: DbSpec): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(spec.name, spec.version);
    let abandoned = false;
    req.onupgradeneeded = () => spec.upgrade(req.result);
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

function openWithTimeout(spec: DbSpec): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new OpenTimedOut('open timed out'));
    }, OPEN_TIMEOUT_MS);
    open(spec).then(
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
async function openPatiently(spec: DbSpec): Promise<IDBDatabase> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await openWithTimeout(spec);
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

/** Runs fn on the open `spec` database and closes it; any failure, including a missing database, resolves to the fallback. */
export async function withDatabase<T>(spec: DbSpec, fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  let db: IDBDatabase | undefined;
  try {
    db = await openPatiently(spec);
    return await fn(db);
  } catch {
    return fallback;
  } finally {
    db?.close();
  }
}

/** Runs fn on the open `aimver` database and closes it; any failure, including a missing database, resolves to the fallback. */
export function withDb<T>(fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  return withDatabase(AIMVER, fallback, fn);
}
