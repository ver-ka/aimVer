import type { RunLog } from '../sim/log';
import { FINDER_RULES, FinderBlock, type BlockConfig, type BlockResult, type BlockTrials } from './block';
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
 *
 * Throws for a log played under other FINDER_RULES: the block here is the current rules' block, and
 * would replay such a log to other trials than the ones that were played (under rules 1 a block ended
 * on its last flick and had no returns).
 */
export function blockTrials(log: BlockLog): ExtractedBlock {
  if (log.cfg.rules !== FINDER_RULES) throw new Error(`finder log of rules ${log.cfg.rules} cannot be replayed under rules ${FINDER_RULES}`);
  const b = new FinderBlock(log.cfg);
  const tr = b.trials;
  const cap = tr.spawnT.length;
  const startIdx = new Int32Array(cap);
  const endIdx = new Int32Array(cap);
  let pending = -1;
  for (let i = 0; i < log.n; i++) {
    // Kinds as src/sim/log.ts EV_MOVE (0) and EV_DOWN (1), not imported: that would bring the run in.
    const kind = log.kind[i];
    if (kind === 0) {
      b.move(log.t[i], log.dx[i], log.dy[i]);
      continue;
    }
    // Only a click is one: a block log has no other kind, and a stray one is never taken for a click.
    if (kind !== 1) continue;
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
 * The weight on the returns' throughput in a block's score; the flicks' throughput takes the rest. The
 * weights are on the two throughputs as they come, and a return's is the higher (no reaction time in
 * its movement time): about 1.2 to 1.4 times the flicks' on simulated players, so the returns make up
 * about 35 to 37% of a block's score there, not 30%. The value is measured, not derived: on simulated players 0.3
 * cut the noise of the fit as much as 0.5 did, and 0.5 pulled results toward the sens the player
 * already uses.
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
