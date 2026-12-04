import { firstClustersParams } from '../preset';
import { RULES_VERSION, clustersScore, type DrillId, type RunLog } from '../sim';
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
  /**
   * Set when read (listRuns), never stored: a clusters run played under clusters' first rules, which
   * RULES_VERSION 5 also covered. Such a run counts as older rules: shown dim, never a best, not replayed.
   */
  firstClusters?: true;
}

/** Whether a summary is of a run under the current rules (its RULES_VERSION, and not clusters' first rules). */
export function isCurrentRun(r: Pick<RunSummary, 'rules' | 'firstClusters'>): boolean {
  return r.rules === RULES_VERSION && r.firstClusters !== true;
}

/**
 * Whether a clusters summary's score is what the current rules give its own hits, misses and end
 * (endedAtMs, else durationMs, as the run was scored). Every run under them passes; a first-rules run
 * (kills per minute) only by chance.
 */
export function scoredAsClusters(r: RunSummary): boolean {
  const end = typeof r.endedAtMs === 'number' && Number.isFinite(r.endedAtMs) ? r.endedAtMs : r.durationMs;
  return r.score === clustersScore(r.hits, r.shots - r.hits, end);
}

/** Verdicts by run id: a stored log never changes, so a run's verdict does not either; each log is read once a session. */
const firstClustersById = new Map<string, boolean>();

/**
 * Marks the clusters runs played under clusters' first rules (`firstClusters`). A run's log decides
 * when it has one: its params hold a key only the first rules had (firstClustersParams). Without a log
 * (pruned), the summary does: one whose score is not the current rules' score of its own hits, misses
 * and end (scoredAsClusters) was played under the first rules. Only clusters runs of RULES_VERSION are read.
 */
async function markFirstClusters(tx: IDBTransaction, runs: RunSummary[]): Promise<RunSummary[]> {
  const logs = tx.objectStore(LOGS);
  const pending = runs.filter((r) => r.drill === 'clusters' && r.rules === RULES_VERSION && !firstClustersById.has(r.id));
  const found = await Promise.all(pending.map((r) => wrap(logs.get(r.id)) as Promise<StoredLog | undefined>));
  pending.forEach((r, i) => {
    const log = found[i];
    firstClustersById.set(r.id, log ? firstClustersParams(log.cfg?.params) : !scoredAsClusters(r));
  });
  return runs.map((r) => (r.drill === 'clusters' && r.rules === RULES_VERSION && firstClustersById.get(r.id) ? { ...r, firstClusters: true } : r));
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

/**
 * Keeps the logs of the newest MAX_LOGS runs that have one; summaries stay. Runs with no log (pulled
 * from the account, or pruned before) do not count, so pulling newer runs never pushes this device's
 * logs out. A log with no summary goes. Call after the puts, inside the same transaction.
 */
export async function pruneLogs(tx: IDBTransaction): Promise<void> {
  const logs = tx.objectStore(LOGS);
  const keys = new Set((await wrap(logs.getAllKeys())) as string[]);
  const all = (await wrap(tx.objectStore(RUNS).getAll())) as RunSummary[];
  const keep = new Set(all.filter((r) => keys.has(r.id)).sort(newestFirst).slice(0, MAX_LOGS).map((r) => r.id));
  for (const k of keys) if (!keep.has(k)) logs.delete(k);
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

/**
 * Writes summaries pulled from the account into the runs store only: an id already stored is left
 * alone, and no log is written or pruned. True once written (an empty list writes nothing).
 */
export function putSummaries(list: readonly RunSummary[]): Promise<boolean> {
  if (list.length === 0) return Promise.resolve(true);
  return withDb(false, async (db) => {
    const tx = db.transaction(RUNS, 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    try {
      const runs = tx.objectStore(RUNS);
      const stored = new Set(await wrap(runs.getAllKeys()));
      for (const r of list) {
        if (stored.has(r.id)) continue;
        stored.add(r.id);
        runs.put(r);
      }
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

/** Every summary, newest first, clusters' first-rules runs marked (`firstClusters`). */
export function listRuns(): Promise<RunSummary[]> {
  return withDb<RunSummary[]>([], async (db) => {
    const tx = db.transaction([RUNS, LOGS]);
    const all = (await wrap(tx.objectStore(RUNS).getAll())) as RunSummary[];
    return (await markFirstClusters(tx, all)).sort(newestFirst);
  });
}

/** Best score among these runs of this drill and duration played under the current rules, playlist steps aside. */
export function bestOf(runs: readonly RunSummary[], drill: DrillId, durationMs: number): number | null {
  let best: number | null = null;
  for (const r of runs) {
    if (r.playlistId !== undefined || !isCurrentRun(r) || r.drill !== drill || r.durationMs !== durationMs) continue;
    if (best === null || r.score > best) best = r.score;
  }
  return best;
}

/** Best score among runs of this drill and duration played under the current rules; other runs stay in history. */
export async function bestScore(drill: DrillId, durationMs: number): Promise<number | null> {
  return bestOf(await listRuns(), drill, durationMs);
}

export function getLog(id: string): Promise<RunLog | null> {
  return withDb<RunLog | null>(null, async (db) => {
    const rec = (await wrap(db.transaction(LOGS).objectStore(LOGS).get(id))) as StoredLog | undefined;
    if (!rec) return null;
    return { cfg: rec.cfg, n: rec.n, t: rec.t, dx: rec.dx, dy: rec.dy, kind: rec.kind };
  });
}
