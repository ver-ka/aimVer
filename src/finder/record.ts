import { blockDiagnostics, type FlickDiagnostics } from './diagnostics';
import type { FinderBlockData } from './estimate';
import { blockTrials, type BlockLog } from './trials';

/** A played block as a session stores it: enough to refit and bootstrap without its log. */
export interface FinderBlockRecord extends FinderBlockData {
  seed: number;
  degPerCount: number;
  /** All its flicks were done before the cap. */
  complete: boolean;
  /** Its log's id in the finder logs, or null if it was not kept. */
  logId: string | null;
  distanceDeg: number[];
  mtMs: number[];
  errDeg: number[];
  hit: number[];
  diag: FlickDiagnostics[];
}

/** A block's record from its log: `index` is its place in the session's order, `cm360` its sens. */
export function blockRecord(log: BlockLog, index: number, cm360: number, logId: string | null): FinderBlockRecord {
  const ex = blockTrials(log);
  const tr = ex.trials;
  const n = tr.count;
  return {
    index,
    cm360,
    seed: log.cfg.seed,
    degPerCount: log.cfg.degPerCount,
    unscored: log.cfg.unscored,
    complete: ex.result.complete,
    logId,
    distanceDeg: Array.from(tr.distanceDeg.subarray(0, n)),
    mtMs: Array.from(tr.mtMs.subarray(0, n)),
    errDeg: Array.from(tr.errDeg.subarray(0, n)),
    hit: Array.from(tr.hit.subarray(0, n)),
    diag: blockDiagnostics(log, ex, log.cfg.unscored).perFlick,
  };
}
