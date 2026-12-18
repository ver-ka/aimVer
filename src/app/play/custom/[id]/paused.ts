import { formatScore, formatScoreFigure, scoresPoints } from '../../../../game/setup';
import { repairName, routineOf, type Preset } from '../../../../preset';
import type { DrillId } from '../../../../sim';
import type { PlaylistResult } from '../../../../store';
import { stepAccuracy, type LevelHint } from '../../../routines/logic';
import type { StepRow } from '../../result/PlaylistResult';

// The playlist page's pure helpers: the paused overlay, the result rows with last time, and a routine's copy. No DOM.

/** The paused overlay's heading: `index` is the 0-based step to resume at, of `n`. */
export function pausedHeading(index: number, n: number): string {
  return `paused · step ${index + 1} of ${n}`;
}

/** The record's raw flag across the locks of one run: raw only if every lock was. */
export function andRaw(a: boolean, b: boolean): boolean {
  return a && b;
}

/** A routine level copied to custom is named `core level 2` (`pre-game` alone); null for any other preset. */
export function copyName(presetId: string): string | null {
  const r = routineOf(presetId);
  if (!r) return null;
  return r.routine.levels.length > 1 ? `${r.routine.name} level ${r.level}` : r.routine.name;
}

/** A routine level as the player's own preset: a new id and dates, its copy name, the steps cloned (warm-ups kept), no builtin mark. */
export function routineCopy(p: Preset, id: string, now: string): Preset {
  return {
    id,
    name: repairName(copyName(p.id) ?? p.name),
    steps: p.steps.map((s) => structuredClone(s)),
    createdAt: now,
    updatedAt: now,
  };
}

/** Score with its unit as the playlist table prints it: points, bits/s, percent or kills. */
export function scoreWithUnit(drill: DrillId, score: number): string {
  const s = formatScore(drill, score);
  return scoresPoints(drill) ? `${s} points` : s;
}

const playedWarmup = (r: Pick<PlaylistResult, 'preset'>, i: number): boolean => {
  const steps: unknown = r.preset?.steps;
  return Array.isArray(steps) && (steps[i] as { warmup?: unknown } | null | undefined)?.warmup === true;
};

/** Step `index` of the last result, if it was played as the same drill and not as a warm-up; else null. */
export function lastStep(last: Pick<PlaylistResult, 'steps' | 'preset'> | null, index: number, drill: DrillId): { score: number; accuracy: number } | null {
  if (!last || !Array.isArray(last.steps)) return null;
  const s = last.steps[index];
  if (!s || s.drill !== drill || playedWarmup(last, index)) return null;
  if (!Number.isFinite(s.score) || !Number.isFinite(s.accuracy)) return null;
  return { score: s.score, accuracy: s.accuracy };
}

/** A step as played, rated: what a result row is built from. */
export interface PlayedStep {
  drill: DrillId;
  score: number;
  accuracy: number;
  warmup: boolean;
  rating: number;
}

/** The result table's rows, each with last time's step from `last` (none for a warm-up). Analyses land later. */
export function stepRows(steps: readonly PlayedStep[], last: Pick<PlaylistResult, 'steps' | 'preset'> | null): StepRow[] {
  return steps.map((s, i) => {
    const before = s.warmup ? null : lastStep(last, i, s.drill);
    return {
      drill: s.drill,
      score: s.score,
      scoreText: scoreWithUnit(s.drill, s.score),
      accuracy: s.accuracy,
      rating: s.rating,
      analysis: null,
      warmup: s.warmup,
      last: before && { score: before.score, scoreText: formatScoreFigure(s.drill, before.score), accuracy: before.accuracy },
    };
  });
}

/** The `last` cell: `3.98 · 88%`; tracking, whose score is its on-target %, `48.1%`. */
export function lastCellText(drill: DrillId, last: NonNullable<StepRow['last']>): string {
  if (drill === 'tracking') return `${last.scoreText}%`;
  return `${last.scoreText} · ${Math.round(stepAccuracy(drill, last.score, last.accuracy) * 100)}%`;
}

/** Under `countdown`, the next step's note: the finished step's line, then the next drill. */
export function nextNote(line: string, drill: DrillId): string {
  return line ? `${line} · next ${drill}` : `next ${drill}`;
}

/** The level suggestion as its button reads. */
export function levelHintText(hint: LevelHint): string {
  return hint.kind === 'up' ? `ready for level ${hint.to}` : `try level ${hint.to}`;
}
