import { blockDiagnostics, type FlickDiagnostics } from './diagnostics';
import type { FinderBlockData } from './estimate';
import { blockTrials, type BlockLog } from './trials';

/** A played block as a session stores it: enough to refit and bootstrap without its log. */
export interface FinderBlockRecord extends FinderBlockData {
  seed: number;
  degPerCount: number;
  /** All its flicks, and the return from the last, were done before the cap. */
  complete: boolean;
  /** Its log's id in the finder logs, or null if it was not kept. */
  logId: string | null;
  distanceDeg: number[];
  mtMs: number[];
  errDeg: number[];
  hit: number[];
  diag: FlickDiagnostics[];
  /**
   * The return after each flick (entry k after flick k), as the flicks' own fields. Every record written
   * under FINDER_RULES 2 and later has it; a stored record of FINDER_RULES 1 does not.
   */
  returns?: { distanceDeg: number[]; mtMs: number[]; errDeg: number[]; hit: number[] };
}

/** A block's record from its log: `index` is its place in the session's order, `cm360` its sens. */
export function blockRecord(log: BlockLog, index: number, cm360: number, logId: string | null): FinderBlockRecord {
  const ex = blockTrials(log);
  const tr = ex.trials;
  const n = tr.count;
  const rt = ex.returns;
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
    returns: {
      distanceDeg: Array.from(rt.distanceDeg.subarray(0, rt.count)),
      mtMs: Array.from(rt.mtMs.subarray(0, rt.count)),
      errDeg: Array.from(rt.errDeg.subarray(0, rt.count)),
      hit: Array.from(rt.hit.subarray(0, rt.count)),
    },
  };
}
