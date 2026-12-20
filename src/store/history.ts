import type { TwistId } from '../daily/twists';
import { firstClustersParams } from '../preset';
import { RULES_VERSION, SWITCH_RULES, clustersScore, isSwitchDrill, type DrillId, type RunLog } from '../sim';
import { verifiedAmong } from '../sync/db';
import { LOGS, OPEN_TIMEOUT_MS, PLAYLISTS, RUNS, done, wrap, withDb } from './db';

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
  /** The SWITCH_RULES the run was played under; set on switching drills only. A switching run without it is of older rules. */
  switchRules?: number;
  /** Set on a step saved through a playlist: such runs never count toward single-drill bests. */
  playlistId?: string;
  /** The twist a funbox or daily run was played with: such runs never count toward plain bests. */
  twist?: TwistId;
  /** A daily run's day number: such runs never count toward plain bests. */
  daily?: number;
  /** A room run's room id and round number: such runs never count toward any best and are never synced. */
  room?: { id: string; round: number };
  /** An arcade knockout run's placement (RunResult.standing): higher is better. */
  standing?: number;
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
export function isCurrentRun(r: Pick<RunSummary, 'rules' | 'firstClusters' | 'drill' | 'switchRules'>): boolean {
  if (isSwitchDrill(r.drill) && r.switchRules !== SWITCH_RULES) return false;
  return r.rules === RULES_VERSION && r.firstClusters !== true;
}

/** A single-drill run with no twist, not a daily's and not a room's: the only kind that counts toward local bests, the week and the graphs. */
export function isPlainRun(r: Pick<RunSummary, 'playlistId' | 'twist' | 'daily' | 'room'>): boolean {
  return r.playlistId === undefined && r.twist === undefined && r.daily === undefined && r.room === undefined;
}

/** A funbox run: a twist, played outside the daily, any playlist and any room. Its best is kept apart, under its twisted key (bestsOf). */
export function isFunboxRun(r: Pick<RunSummary, 'playlistId' | 'twist' | 'daily' | 'room'>): boolean {
  return r.twist !== undefined && r.daily === undefined && r.playlistId === undefined && r.room === undefined;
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
 * Keeps the logs of the newest MAX_LOGS runs that have one, and besides them, for each board (drill
 * and duration): the log of its highest-scoring run, and of its highest-scoring run not known to be
 * verified (`verified` holds the ids the server ranked), which a later recovery of unranked runs needs.
 * Summaries stay. Runs with no log (pulled from the account, or pruned before) do not count, so
 * pulling newer runs never pushes this device's logs out. A log with no summary goes. Call after the
 * puts, inside the same transaction. The extra logs are at most two a board.
 */
export async function pruneLogs(tx: IDBTransaction, verified: ReadonlySet<string> = new Set()): Promise<void> {
  const logs = tx.objectStore(LOGS);
  const keys = (await wrap(logs.getAllKeys())) as string[];
  // Only the summaries of runs that have a log (about MAX_LOGS + 1), never every stored run.
  const runs = tx.objectStore(RUNS);
  const found = (await Promise.all(keys.map((k) => wrap(runs.get(k))))) as (RunSummary | undefined)[];
  const withLog = found.filter((r) => r !== undefined);
  const sorted = withLog.sort(newestFirst);
  const keep = new Set(sorted.slice(0, MAX_LOGS).map((r) => r.id));
  // Newest first, so a tie in score keeps the newer run.
  const bestAny = new Map<string, RunSummary>();
  const bestUnverified = new Map<string, RunSummary>();
  for (const r of sorted) {
    const board = `${r.drill}:${r.durationMs}`;
    const a = bestAny.get(board);
    if (a === undefined || r.score > a.score) bestAny.set(board, r);
    if (verified.has(r.id)) continue;
    const u = bestUnverified.get(board);
    if (u === undefined || r.score > u.score) bestUnverified.set(board, r);
  }
  for (const r of bestAny.values()) keep.add(r.id);
  for (const r of bestUnverified.values()) keep.add(r.id);
  for (const k of keys) if (!keep.has(k)) logs.delete(k);
}

/** How long a save waits to learn which logs are verified; past it every log counts as unverified (kept). */
export const VERIFIED_WAIT_MS = 500;

/**
 * The ids among the stored logs that the server has ranked (the sync database's status rows). Empty
 * when it cannot be read, or not within VERIFIED_WAIT_MS, so a slow or hung sync database never delays a save.
 */
export async function verifiedLogs(db: IDBDatabase): Promise<Set<string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<Set<string>>((resolve) => {
    timer = setTimeout(() => resolve(new Set()), VERIFIED_WAIT_MS);
  });
  const read = (async () => {
    try {
      const keys = (await wrap(db.transaction(LOGS).objectStore(LOGS).getAllKeys())) as string[];
      return await verifiedAmong(keys);
    } catch {
      return new Set<string>();
    }
  })();
  try {
    return await Promise.race([read, wait]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Removes these runs (summaries and any logs) and playlist plays; an id not stored is ignored. For
 * rows only a pull brought here, when their player signs out (sync's purgePulled). True once done.
 */
export function deleteRows(ids: readonly string[]): Promise<boolean> {
  if (ids.length === 0) return Promise.resolve(true);
  return withDb(false, async (db) => {
    const tx = db.transaction([RUNS, LOGS, PLAYLISTS], 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    for (const id of ids) {
      tx.objectStore(RUNS).delete(id);
      tx.objectStore(LOGS).delete(id);
      tx.objectStore(PLAYLISTS).delete(id);
    }
    await finished;
    return true;
  });
}

export function saveRun(summary: RunSummary, log: RunLog): Promise<boolean> {
  return withDb(false, async (db) => {
    // Read first: a transaction must not wait on another database.
    const verified = await verifiedLogs(db);
    const tx = db.transaction([RUNS, LOGS], 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    try {
      putRun(tx, summary, log);
      await pruneLogs(tx, verified);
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

/** One summary by its id, as stored (no `firstClusters` mark); null when there is none or the database cannot be read. */
export function getRun(id: string): Promise<RunSummary | null> {
  return withDb<RunSummary | null>(null, async (db) => ((await wrap(db.transaction(RUNS).objectStore(RUNS).get(id))) as RunSummary | undefined) ?? null);
}

/** Best score among these runs of this drill and duration played under the current rules, plain runs only (isPlainRun). */
export function bestOf(runs: readonly RunSummary[], drill: DrillId, durationMs: number): number | null {
  let best: number | null = null;
  for (const r of runs) {
    if (!isPlainRun(r) || !isCurrentRun(r) || r.drill !== drill || r.durationMs !== durationMs) continue;
    if (best === null || r.score > best) best = r.score;
  }
  return best;
}

/** Scores of the last n bestOf-eligible runs of this drill and duration, oldest first (by `at`). */
export function recentScores(runs: readonly RunSummary[], drill: DrillId, durationMs: number, n = 8): number[] {
  const kept = runs.filter((r) => isPlainRun(r) && isCurrentRun(r) && r.drill === drill && r.durationMs === durationMs);
  kept.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return kept.slice(-n).map((r) => r.score);
}

/** A drill and length as one key of bestsOf; with a twist, its funbox best's key. */
export const bestKey = (drill: DrillId, durationMs: number, twist?: TwistId): string =>
  twist === undefined ? `${drill}:${durationMs}` : `${drill}:${durationMs}:${twist}`;

/**
 * bestOf for every drill and length at once, by bestKey: one pass, for a page that keeps the bests in
 * memory. Funbox runs (a twist, no daily, no playlist) are kept apart under their twisted key.
 */
export function bestsOf(runs: readonly RunSummary[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of runs) {
    if (!isCurrentRun(r)) continue;
    let k: string;
    if (isPlainRun(r)) k = bestKey(r.drill, r.durationMs);
    else if (isFunboxRun(r)) k = bestKey(r.drill, r.durationMs, r.twist);
    else continue;
    const b = out.get(k);
    if (b === undefined || r.score > b) out.set(k, r.score);
  }
  return out;
}

/** Best score among these runs of this daily (its day number), played under the current rules; null when none. */
export function dailyBestOf(runs: readonly RunSummary[], day: number): number | null {
  let best: number | null = null;
  for (const r of runs) {
    if (r.daily !== day || !isCurrentRun(r)) continue;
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
