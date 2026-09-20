import type { Run } from "@sens/sim";
import { openDb, RUNS_STORE } from "./db";

export async function saveRun(run: Run): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RUNS_STORE, "readwrite");
    tx.objectStore(RUNS_STORE).put(run);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getRun(id: string): Promise<Run | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RUNS_STORE, "readonly");
    const req = tx.objectStore(RUNS_STORE).get(id);
    req.onsuccess = () => resolve(req.result as Run | undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Most recent runs first. */
export async function listRuns(limit = 50): Promise<Run[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RUNS_STORE, "readonly");
    const index = tx.objectStore(RUNS_STORE).index("createdAt");
    const results: Run[] = [];
    const req = index.openCursor(null, "prev");
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor && results.length < limit) {
        results.push(cursor.value as Run);
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteRun(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RUNS_STORE, "readwrite");
    tx.objectStore(RUNS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
