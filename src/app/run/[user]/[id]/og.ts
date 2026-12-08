import { topLabel } from '../../../../account/boards';
import { formatScore } from '../../../../game/setup';
import type { DrillId } from '../../../../sim';
import type { RunOgData } from '../../../../server/og';
import { accCell } from '../../../leaderboards/logic';
import { runLabel } from '../../../play/result/stats';

// The run share card's text, from the run's public data. Pure (the reads are passed in); the image
// (opengraph-image.tsx) lays the card out.

export interface RunOgModel {
  drill: DrillId;
  /** `30 s`, or a clusters run's `150 kills`. */
  length: string;
  score: string;
  /** `93.4%`; null for tracking, whose score is its accuracy. */
  accuracy: string | null;
  handle: string;
  /** `#12` while this run holds the player's place on its board; else null. */
  rank: string | null;
  /** `Top 3%` beside that rank, where the board shows one; else null. */
  top: string | null;
}

/** `top 3%` as the card prints it, `Top 3%`; null stays null. */
function sentence(t: string | null): string | null {
  return t === null ? null : t.charAt(0).toUpperCase() + t.slice(1);
}

export function runOgModel(d: RunOgData): RunOgModel {
  return {
    drill: d.drill,
    length: runLabel(d.drill, d.durationMs, d.total),
    score: formatScore(d.drill, d.score),
    accuracy: d.drill === 'tracking' ? null : accCell(d.drill, d.accuracy),
    handle: d.handle,
    rank: d.rank === null ? null : `#${d.rank.rank}`,
    top: d.rank === null ? null : sentence(topLabel(d.rank.rank, d.rank.total)),
  };
}
