import { formatRating } from '../../game/setup';
import { ROUTINES, type RoutineId } from '../../preset';
import { isCurrentPlaylist, type PlaylistResult, type RunSummary } from '../../store';
import { totalOf } from '../history/logic';
import { currentLevel, doneToday, levelOf, levelSuggestion, routineResults, suggestedRoutine, type LevelHint } from '../routines/logic';

// The routines page's cards (and home's one line): one card per routine, at its current level. Pure; no DOM.

export interface RoutineCardView {
  id: RoutineId;
  name: string;
  /** The shown level's length, to the nearest half minute. */
  minutes: number;
  level: number;
  levels: number;
  href: string;
  /** The newest result at the shown level: its total (null when of older rules) and how long ago (`5m`, `3h`, `2d`). */
  last: { total: string | null; ago: string } | null;
  mark: 'suggested' | 'done today' | null;
  reason: string | null;
  hint: LevelHint | null;
}

/** How long ago, as one figure and a unit: `<1m`, `5m`, `3h`, `2d`. */
export function agoLabel(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.floor((now - t) / 60000));
  if (min < 1) return '<1m';
  if (min < 60) return `${min}m`;
  if (min < 1440) return `${Math.floor(min / 60)}h`;
  return `${Math.floor(min / 1440)}d`;
}

export function routinesView(
  playlists: readonly PlaylistResult[],
  runs: readonly RunSummary[],
  picks: Partial<Record<RoutineId, { level: number; at: string }>>,
  now: number,
): RoutineCardView[] {
  const suggested = suggestedRoutine(playlists, runs, now);
  return ROUTINES.map((routine) => {
    const results = routineResults(playlists, routine.id);
    // the level store does not repair per routine: never past this routine's own count
    const level = Math.min(routine.levels.length, Math.max(1, currentLevel(results, picks[routine.id] ?? null)));
    const preset = routine.levels[level - 1];
    const newest = results.find((r) => levelOf(r) === level);
    // a total is rated by the current rules: an older result has none
    const total = newest && isCurrentPlaylist(newest) ? totalOf(newest) : null;
    const isSuggested = suggested?.id === routine.id;
    return {
      id: routine.id,
      name: routine.name,
      minutes: Math.round((preset.steps.reduce((s, x) => s + x.durationMs, 0) / 60000) * 2) / 2,
      level,
      levels: routine.levels.length,
      href: `/play/custom/${preset.id}`,
      last: newest ? { total: total === null ? null : formatRating(total), ago: agoLabel(newest.at, now) } : null,
      mark: isSuggested ? 'suggested' : doneToday(results, now) ? 'done today' : null,
      reason: isSuggested ? suggested.reason : null,
      hint: levelSuggestion(results, level, routine.levels.length),
    };
  });
}

export type RoutinesLineView = { kind: 'suggested'; name: string; level: number; levels: number; href: string } | { kind: 'done' };

/** Home's one routines line: the suggested routine at its level, or done today when nothing is suggested. */
export function routinesLineView(
  playlists: readonly PlaylistResult[],
  runs: readonly RunSummary[],
  picks: Partial<Record<RoutineId, { level: number; at: string }>>,
  now: number,
): RoutinesLineView {
  const card = routinesView(playlists, runs, picks, now).find((c) => c.mark === 'suggested');
  return card ? { kind: 'suggested', name: card.name, level: card.level, levels: card.levels, href: card.href } : { kind: 'done' };
}
