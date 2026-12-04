import type { RunLog } from '../sim/log';
import { FinderBlock, type BlockConfig, type BlockResult, type BlockTrials } from './block';
import { finderThroughput } from './throughput';

/** A block's (or warm-up's) input log, in the same format as a run's. */
export type BlockLog = RunLog<BlockConfig>;

export interface ExtractedBlock {
  trials: BlockTrials;
  /** Per trial, the log index of the centre click that showed the target, and of the click that ended the trial. */
  startIdx: Int32Array;
  endIdx: Int32Array;
  result: BlockResult;
}

/**
 * Replays a block log, as `replay` does a run's: every event in order, then the block advanced to
 * its durationMs. Returns its trials (movement time, distance, signed endpoint error, hit or miss)
 * and where each trial lies in the log.
 */
export function blockTrials(log: BlockLog): ExtractedBlock {
  const b = new FinderBlock(log.cfg);
  const tr = b.trials;
  const cap = tr.spawnT.length;
  const startIdx = new Int32Array(cap);
  const endIdx = new Int32Array(cap);
  let pending = -1;
  for (let i = 0; i < log.n; i++) {
    if (log.kind[i] === 0) {
      b.move(log.t[i], log.dx[i], log.dy[i]);
      continue;
    }
    const wasOuter = b.outerShown;
    const before = tr.count;
    b.down(log.t[i]);
    if (!wasOuter && b.outerShown) pending = i;
    if (tr.count > before) {
      startIdx[before] = pending;
      endIdx[before] = i;
    }
  }
  b.advance(log.cfg.durationMs);
  return { trials: tr, startIdx, endIdx, result: b.result() };
}

type ScoredTrials = Pick<BlockTrials, 'count' | 'distanceDeg' | 'mtMs' | 'errDeg'>;

/** Effective throughput (bits/s, `finderThroughput`) over the trials after the first `unscored`; 0 below two. */
export function scoredThroughput(tr: ScoredTrials, unscored: number): number {
  const k = Math.min(Math.max(0, unscored), tr.count);
  return finderThroughput(tr.count - k, tr.distanceDeg.subarray(k), tr.mtMs.subarray(k), tr.errDeg.subarray(k));
}

/** Misses among the trials after the first `unscored`. */
export function scoredMisses(tr: Pick<BlockTrials, 'count' | 'hit'>, unscored: number): number {
  let n = 0;
  for (let i = Math.max(0, unscored); i < tr.count; i++) if (tr.hit[i] === 0) n++;
  return n;
}
