import { clustersTimeText, formatScore, formatScoreFigure } from '../../../game/setup';
import { DEFAULT_PARAMS, isSwitchDrill, type DrillId } from '../../../sim';
import type { RunAnalysis } from '../../../stats';
import { topLabel } from '../../../account/boards';
import type { RunStatus } from '../../../sync/hooks';
import { DASH } from '../../components/dash';

// What the result view prints: the per-drill secondary numbers, the difference to the best, the
// run's length. Pure; labels and numbers only.

export interface StatCell {
  /** Stable name for the test id `result-stat-<key>`. */
  key: string;
  label: string;
  /** The number, or `-` when there is none. */
  value: string;
  /** Unit printed after the number; empty with `-`. */
  unit: string;
}

const NONE = DASH;

function cell(key: string, label: string, v: number | null, digits: number, unit = ''): StatCell {
  if (v === null || !Number.isFinite(v)) return { key, label, value: NONE, unit: '' };
  return { key, label, value: v.toFixed(digits), unit };
}

/**
 * The secondary row for a run:
 * clusters: time to the end (s to the hundredth, cut: the last kill, or the cap),
 *   hits, misses, kill time (ms), consistency;
 * gridshot, precision: hits, misses, kills/s, kill time (ms), consistency;
 * flicks: hits, misses, throughput (bits/s), flick time (ms), error (deg), consistency;
 * tracking: best second (%), streak (s), consistency;
 * switchtrack, switchflick (no misses: their hits are their kills): accuracy (%, held on a target / held), kills/s,
 *   kill time (ms), consistency.
 */
export function secondaryStats(a: RunAnalysis): StatCell[] {
  const r = a.result;
  const consistency = cell('consistency', 'consistency', a.consistency, 0, '%');
  if (a.drill === 'tracking') {
    return [cell('best-second', 'best second', a.bestSecond, 0, '%'), cell('streak', 'streak', a.longestStreakS, 1, 's'), consistency];
  }
  if (isSwitchDrill(a.drill)) {
    return [cell('accuracy', 'accuracy', r.accuracy * 100, 1, '%'), cell('kps', 'kills/s', a.killsPerSec, 1), cell('kill', 'kill time', a.meanKillMs, 0, 'ms'), consistency];
  }
  const hits = cell('hits', 'hits', r.hits, 0);
  const misses = cell('misses', 'misses', r.shots - r.hits, 0);
  if (a.drill === 'flicks') {
    return [
      hits,
      misses,
      cell('throughput', 'throughput', r.throughput ?? null, 2, 'bits/s'),
      cell('flick', 'flick time', a.meanKillMs, 0, 'ms'),
      cell('error', 'error', a.meanErrDeg, 2, '°'),
      consistency,
    ];
  }
  const kill = cell('kill', 'kill time', a.meanKillMs, 0, 'ms');
  if (a.drill === 'clusters') {
    const time: StatCell = Number.isFinite(a.endedAtMs) ? { key: 'time', label: 'time', value: clustersTimeText(a.endedAtMs), unit: 's' } : cell('time', 'time', null, 0);
    return [time, hits, misses, kill, consistency];
  }
  return [hits, misses, cell('kps', 'kills/s', a.killsPerSec, 1), kill, consistency];
}

/** This run's score less the previous best; null without a previous best. */
export function bestDiff(previous: number | null, score: number): number | null {
  if (previous === null || !Number.isFinite(previous) || !Number.isFinite(score)) return null;
  return score - previous;
}

/**
 * A difference to the best at the score's own precision, signed: `+40`, `-0.12`. A difference that
 * rounds to zero has no sign and sign 0.
 */
export function formatDiff(drill: DrillId, diff: number): { text: string; sign: 1 | -1 | 0 } {
  return formatSignedDiff(diff, (v) => formatScoreFigure(drill, v));
}

/** A signed difference printed with `format` (applied to its size). Rounding to zero: no sign, sign 0. */
export function formatSignedDiff(diff: number, format: (v: number) => string): { text: string; sign: 1 | -1 | 0 } {
  const figure = format(Math.abs(diff));
  if (Number(figure) === 0) return { text: figure, sign: 0 };
  return diff > 0 ? { text: `+${figure}`, sign: 1 } : { text: `-${figure}`, sign: -1 };
}

/** The score split into its number and the unit after it; together exactly `formatScore`. */
export function scoreParts(drill: DrillId, score: number): { figure: string; unit: string } {
  const figure = formatScoreFigure(drill, score);
  return { figure, unit: formatScore(drill, score).slice(figure.length) };
}

/** A playlist's planned length as m:ss: `1:30`, `0:09`. */
export function clockLabel(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** A run length as shown next to the drill name: `30 s`, `1.5 s`. */
export function lengthLabel(ms: number): string {
  const s = ms / 1000;
  return `${Number.isInteger(s) ? s : Number(s.toFixed(1))} s`;
}

/**
 * A single-drill run's length as shown: its seconds, or for clusters (a race to a count) the count,
 * `150 kills`: the run's own `total` where known, else the default's.
 */
export function runLabel(drill: DrillId, ms: number, total: number = DEFAULT_PARAMS.clusters.total): string {
  return drill === 'clusters' ? `${total} kills` : lengthLabel(ms);
}

/**
 * A ranked run's `board` line: `#12 · top 3%` (the share only with a total, and only up to
 * TOP_SHOWN_MAX, as the profile and the boards show it), `ranked` when verified but its rank could
 * not be read (the board page has the number), `-` for a counted run that is not the player's
 * best on its board (`placed` false: it holds no place there), `held`, `unranked` once it went up unranked (judged
 * unverified, or played without the ticket it waited for; `daily closed` when a daily run reached the server
 * after its day closed), `checking` while queued, and `waiting`
 * while queued but not sent (a run was live, or the device is offline).
 */
export function boardText(s: RunStatus): string {
  switch (s.state) {
    case 'held':
      return 'held';
    case 'unverified':
      return s.closed ? 'daily closed' : 'unranked';
    case 'queued':
      return 'checking';
    case 'waiting':
      return 'waiting';
  }
  if (s.rank === null) return s.placed === false ? DASH : 'ranked';
  const top = s.total === null ? null : topLabel(s.rank, s.total);
  return top === null ? `#${s.rank}` : `#${s.rank} · ${top}`;
}
