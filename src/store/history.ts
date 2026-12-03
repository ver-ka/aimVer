import { RULES_VERSION, type DrillId, type RunLog } from '../sim';
import { LOGS, OPEN_TIMEOUT_MS, RUNS, done, wrap, withDb } from './db';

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
  /** Set on a step saved through a playlist: such runs never count toward single-drill bests. */
  playlistId?: string;
  /** When the run ended, set only when that was before durationMs (clusters cleared before its cap). */
  endedAtMs?: number;
  /** Clusters only: the kill count the run was a race to. Summaries saved before it existed lack it. */
  total?: number;
}

export const MAX_LOGS = 50;

export { OPEN_TIMEOUT_MS };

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

/** Queues a run's summary and log in an open readwrite transaction over runs and logs. */
export function putRun(tx: IDBTransaction, summary: RunSummary, log: RunLog): void {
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
  tx.objectStore(RUNS).put(summary);
  tx.objectStore(LOGS).put(stored);
}

/** Drops logs beyond the newest MAX_LOGS runs; summaries stay. Call after the puts, inside the same transaction. */
export async function pruneLogs(tx: IDBTransaction): Promise<void> {
  const logs = tx.objectStore(LOGS);
  const all = (await wrap(tx.objectStore(RUNS).getAll())) as RunSummary[];
  const keep = new Set(all.sort(newestFirst).slice(0, MAX_LOGS).map((r) => r.id));
  const keys = await wrap(logs.getAllKeys());
  for (const k of keys) if (!keep.has(k as string)) logs.delete(k);
}

export function saveRun(summary: RunSummary, log: RunLog): Promise<boolean> {
  return withDb(false, async (db) => {
    const tx = db.transaction([RUNS, LOGS], 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    try {
      putRun(tx, summary, log);
      await pruneLogs(tx);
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
    if (r.playlistId !== undefined || r.rules !== RULES_VERSION || r.drill !== drill || r.durationMs !== durationMs) continue;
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
