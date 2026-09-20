const DB_NAME = "sens-finder";
const DB_VERSION = 2;
export const RUNS_STORE = "runs";
export const SWEEP_PLANS_STORE = "sweep_plans";
export const SWEEP_SESSIONS_STORE = "sweep_sessions";

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RUNS_STORE)) {
        const store = db.createObjectStore(RUNS_STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt");
      }
      if (!db.objectStoreNames.contains(SWEEP_PLANS_STORE)) {
        const store = db.createObjectStore(SWEEP_PLANS_STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt");
      }
      if (!db.objectStoreNames.contains(SWEEP_SESSIONS_STORE)) {
        const store = db.createObjectStore(SWEEP_SESSIONS_STORE, { keyPath: "id" });
        store.createIndex("planId", "planId");
        store.createIndex("createdAt", "createdAt");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
