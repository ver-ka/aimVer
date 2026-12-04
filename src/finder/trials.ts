import type { RunLog } from '../sim/log';
import { FinderBlock, type BlockConfig, type BlockResult, type BlockTrials } from './block';
import { finderThroughput } from './throughput';

/** A block's (or warm-up's) input log, in the same format as a run's. */
export type BlockLog = RunLog<BlockConfig>;

export interface ExtractedBlock {
  /** The flicks. */
  trials: BlockTrials;
  /** The return after each flick (see `FinderBlock.returns`). */
  returns: BlockTrials;
  /** Per flick, the log index of the centre click that showed the target, and of the click that ended the trial. */
  startIdx: Int32Array;
  endIdx: Int32Array;
  result: BlockResult;
}

/**
 * Replays a block log, as `replay` does a run's: every event in order, then the block advanced to
 * its durationMs. Returns its flicks and their returns (movement time, distance, signed endpoint error,
 * hit or miss) and where each flick lies in the log.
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
  return { trials: tr, returns: b.returns, startIdx, endIdx, result: b.result() };
}

type ScoredTrials = Pick<BlockTrials, 'count' | 'distanceDeg' | 'mtMs' | 'errDeg'>;

/** Effective throughput (bits/s, `finderThroughput`) over the trials after the first `unscored`; 0 below two. */
export function scoredThroughput(tr: ScoredTrials, unscored: number): number {
  const k = Math.min(Math.max(0, unscored), tr.count);
  return finderThroughput(tr.count - k, tr.distanceDeg.subarray(k), tr.mtMs.subarray(k), tr.errDeg.subarray(k));
}

/**
 * The returns' share of a block's score. Under a half: a return tells less about the sens than a flick
 * (one known target of one size, no reaction), and on simulated players a larger share pulled results
 * toward the sens the player already uses; 0.3 cut the noise of the fit as much as a half did without
 * that pull.
 */
export const RETURN_WEIGHT = 0.3;

/**
 * A block's score, bits/s: the weighted mean of two effective throughputs, one over its scored flicks
 * and one over their returns (RETURN_WEIGHT). They are two tasks (a flick is a reaction to a target at
 * a new place and size; a return is a movement to the one centre target, known ahead and timed from the
 * click before it), so each has its own endpoint spread and its own times, as ISO 9241-9 takes
 * throughput per condition before any mean.
 */
export function blockThroughput(ex: { trials: ScoredTrials; returns: ScoredTrials }, unscored: number): number {
  return (1 - RETURN_WEIGHT) * scoredThroughput(ex.trials, unscored) + RETURN_WEIGHT * scoredThroughput(ex.returns, unscored);
}

/** Misses among the trials after the first `unscored`. */
export function scoredMisses(tr: Pick<BlockTrials, 'count' | 'hit'>, unscored: number): number {
  let n = 0;
  for (let i = Math.max(0, unscored); i < tr.count; i++) if (tr.hit[i] === 0) n++;
  return n;
}
