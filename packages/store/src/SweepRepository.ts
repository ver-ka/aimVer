import type { SweepPlan, SweepSessionRecord } from "@sens/sim";
import { openDb, SWEEP_PLANS_STORE, SWEEP_SESSIONS_STORE } from "./db";

export async function saveSweepPlan(plan: SweepPlan): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SWEEP_PLANS_STORE, "readwrite");
    tx.objectStore(SWEEP_PLANS_STORE).put(plan);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getSweepPlan(id: string): Promise<SweepPlan | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SWEEP_PLANS_STORE, "readonly");
    const req = tx.objectStore(SWEEP_PLANS_STORE).get(id);
    req.onsuccess = () => resolve(req.result as SweepPlan | undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Most recently created plans first. */
export async function listSweepPlans(limit = 50): Promise<SweepPlan[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SWEEP_PLANS_STORE, "readonly");
    const index = tx.objectStore(SWEEP_PLANS_STORE).index("createdAt");
    const results: SweepPlan[] = [];
    const req = index.openCursor(null, "prev");
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor && results.length < limit) {
        results.push(cursor.value as SweepPlan);
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveSweepSession(session: SweepSessionRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SWEEP_SESSIONS_STORE, "readwrite");
    tx.objectStore(SWEEP_SESSIONS_STORE).put(session);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getSweepSession(id: string): Promise<SweepSessionRecord | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SWEEP_SESSIONS_STORE, "readonly");
    const req = tx.objectStore(SWEEP_SESSIONS_STORE).get(id);
    req.onsuccess = () => resolve(req.result as SweepSessionRecord | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function listSweepSessionsForPlan(planId: string): Promise<SweepSessionRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SWEEP_SESSIONS_STORE, "readonly");
    const index = tx.objectStore(SWEEP_SESSIONS_STORE).index("planId");
    const req = index.getAll(planId);
    req.onsuccess = () => resolve(req.result as SweepSessionRecord[]);
    req.onerror = () => reject(req.error);
  });
}
