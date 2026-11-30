import { RULES_VERSION, type DrillId, type RunLog } from '../sim';

export interface RunSummary {
  id: string;
  at: string;
  drill: DrillId;
  durationMs: number;
  seed: number;
  score: number;
  hits: number;
  shots: number;
  accuracy: number;
  mouseId: string;
  mouseName: string;
  dpi: number;
  cm360: number;
  gameId: string | null;
  raw: boolean;
  /** The RULES_VERSION the run was played under. Summaries saved before it existed lack it. */
  rules: number;
}

export const MAX_LOGS = 50;

const DB_NAME = 'aimver';
export const OPEN_TIMEOUT_MS = 2000;
const RUNS = 'runs';
const LOGS = 'logs';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(RUNS, { keyPath: 'id' });
      db.createObjectStore(LOGS, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
  });
}

function openWithTimeout(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error('open timed out'));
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

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('aborted'));
  });
}

async function withDb<T>(fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  let db: IDBDatabase | undefined;
  try {
    db = await openWithTimeout();
    return await fn(db);
  } catch {
    return fallback;
  } finally {
    db?.close();
  }
}

const newestFirst = (a: RunSummary, b: RunSummary): number =>
  a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0;

interface StoredLog {
  id: string;
  cfg: RunLog['cfg'];
  n: number;
  t: Float64Array;
  dx: Int32Array;
  dy: Int32Array;
  kind: Uint8Array;
}

export function saveRun(summary: RunSummary, log: RunLog): Promise<boolean> {
  return withDb(false, async (db) => {
    const tx = db.transaction([RUNS, LOGS], 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    try {
      const runs = tx.objectStore(RUNS);
      const logs = tx.objectStore(LOGS);
      const n = log.n;
      const stored: StoredLog = {
        id: summary.id,
        cfg: log.cfg,
        n,
        t: log.t.slice(0, n),
        dx: log.dx.slice(0, n),
        dy: log.dy.slice(0, n),
        kind: log.kind.slice(0, n),
      };
      runs.put(summary);
      logs.put(stored);
      const all = (await wrap(runs.getAll())) as RunSummary[];
      const keep = new Set(all.sort(newestFirst).slice(0, MAX_LOGS).map((r) => r.id));
      const keys = await wrap(logs.getAllKeys());
      for (const k of keys) if (!keep.has(k as string)) logs.delete(k);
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

export function listRuns(): Promise<RunSummary[]> {
  return withDb<RunSummary[]>([], async (db) => {
    const all = (await wrap(db.transaction(RUNS).objectStore(RUNS).getAll())) as RunSummary[];
    return all.sort(newestFirst);
  });
}

/** Best score among runs of this drill and duration played under the current rules; other runs stay in history. */
export async function bestScore(drill: DrillId, durationMs: number): Promise<number | null> {
  const runs = await listRuns();
  let best: number | null = null;
  for (const r of runs) {
    if (r.rules !== RULES_VERSION || r.drill !== drill || r.durationMs !== durationMs) continue;
    if (best === null || r.score > best) best = r.score;
  }
  return best;
}

export function getLog(id: string): Promise<RunLog | null> {
  return withDb<RunLog | null>(null, async (db) => {
    const rec = (await wrap(db.transaction(LOGS).objectStore(LOGS).get(id))) as StoredLog | undefined;
    if (!rec) return null;
    return { cfg: rec.cfg, n: rec.n, t: rec.t, dx: rec.dx, dy: rec.dy, kind: rec.kind };
  });
}
