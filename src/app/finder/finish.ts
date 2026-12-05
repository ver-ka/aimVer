import {
  estimate,
  logIds,
  pooledSessions,
  poolKeyOf,
  poolMarks,
  sensRows,
  sessionRecord,
  type FinderEstimate,
  type FinderProgress,
  type PoolMarks,
  type SensRow,
  type SessionMeta,
} from '../../finder';
import type { FinderSession } from '../../store';

// What happens once a session's last block is done: the result is worked out (after play, never in a
// frame), then the session is saved, record first and logs after, so a tab closed during the log
// writes keeps the session; a reset waits for any save still running.

export interface Computed {
  /** The record to save, its `result` filled in (null if no fit was possible). */
  rec: FinderSession;
  est: FinderEstimate | null;
  /** This session's own diagnostics rows (its five values). */
  rows: SensRow[];
  /** Sessions pooled into the estimate, this one included. */
  pooled: number;
  /** Whether any pooled session was played without raw input. */
  marks: PoolMarks;
}

/**
 * The record of a finished session, the estimate over it and the stored sessions (`before`, oldest
 * first; the newest POOLED_SESSIONS of the current rules, at this session's dpi and game, pool), and its rows. Null when the record
 * cannot be built; an estimate that fails gives `est` null. Never throws.
 */
export function computeResult(progress: FinderProgress, meta: SessionMeta, before: readonly FinderSession[]): Computed | null {
  let rec: FinderSession;
  let rows: SensRow[];
  try {
    rec = sessionRecord(progress, meta);
    rows = sensRows([rec]);
  } catch {
    return null;
  }
  const pool = pooledSessions([...before, rec], poolKeyOf(meta));
  let est: FinderEstimate | null = null;
  try {
    est = estimate(pool, { seed: rec.seed });
  } catch {
    est = null;
  }
  rec.result = est;
  return { rec, est, rows, pooled: pool.length, marks: poolMarks(pool) };
}

/** The finder store's writes (src/store/finder.ts), each resolving false on failure. */
export interface FinderSaver {
  session(s: FinderSession): Promise<boolean>;
  log(id: string, log: NonNullable<FinderProgress['warmupLog']>): Promise<boolean>;
  clear(): Promise<boolean>;
}

/** Saves and resets one at a time, in the order asked. */
export class SaveQueue {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: FinderSaver) {}

  /**
   * Saves `rec`, then the warm-up and block logs under its ids. Resolves whether the record was saved;
   * log failures leave the session without those logs (as a pruned log would).
   */
  save(rec: FinderSession, progress: FinderProgress): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const ok = await this.store.session(rec);
      const ids = logIds(rec.id, progress.logs.length);
      if (progress.warmupLog) await this.store.log(ids.warmup, progress.warmupLog);
      for (let i = 0; i < progress.logs.length; i++) {
        const log = progress.logs[i];
        if (log) await this.store.log(ids.blocks[i], log);
      }
      return ok;
    };
    const p = this.tail.then(run, run);
    this.tail = p.catch(() => undefined);
    return p.catch(() => false);
  }

  /** Clears every finder session and log once any save in flight has finished. */
  reset(): Promise<boolean> {
    const run = () => this.store.clear();
    const p = this.tail.then(run, run);
    this.tail = p.catch(() => undefined);
    return p.catch(() => false);
  }
}
