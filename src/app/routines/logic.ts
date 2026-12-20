import { ROUTINES, routineOf, type RoutineId } from '../../preset';
import { formatScoreFigure } from '../../game/setup';
import { SWITCH_RULES, isSwitchDrill, type DrillId } from '../../sim';
import { countsForRoutine, isCurrentPlaylist, type PlaylistResult, type RunSummary } from '../../store';
import { easternDay } from '../../time/eastern';
import { SKILLS } from '../home/skills';
import { nextWeekStart, playedMs, weekStartMs } from '../home/week';

// Routine levels, the level suggestion, today's suggested routine and the last-time line. Pure; no DOM.

/** Per drill, the accuracy (0..1) at or above which a step is strong, and below which it is weak. */
export const ACCURACY_THRESHOLDS: Readonly<Record<Exclude<DrillId, 'switchflick'>, { up: number; down: number }>> = {
  gridshot: { up: 0.85, down: 0.7 },
  flicks: { up: 0.85, down: 0.7 },
  precision: { up: 0.85, down: 0.7 },
  clusters: { up: 0.85, down: 0.7 },
  tracking: { up: 0.65, down: 0.4 },
  switchtrack: { up: 0.8, down: 0.6 },
};

/**
 * Switch flicking is judged by kills per second, not accuracy: leaving a target resets its hold, so accuracy follows how
 * the button is used (pressing per target reads near 100%), not skill. Up from 1 kill/s, down below 0.5. Provisional,
 * set before any playtest of the hold rules (the old accuracy thresholds 0.2 / 0.1 were these over the 0.2 s hold).
 */
export const SWITCHFLICK_KILLS_PER_SEC: Readonly<{ up: number; down: number }> = { up: 1, down: 0.5 };

/** The level-step bounds of a drill, over `stepValue`; undefined for a drill with none. */
function boundsOf(drill: DrillId): { up: number; down: number } | undefined {
  if (drill === 'switchflick') return SWITCHFLICK_KILLS_PER_SEC;
  return Object.hasOwn(ACCURACY_THRESHOLDS, drill) ? ACCURACY_THRESHOLDS[drill as keyof typeof ACCURACY_THRESHOLDS] : undefined;
}

/** A step's accuracy, 0..1. Tracking stores its on-target % as the score (its accuracy is 0); the rest store accuracy. */
export function stepAccuracy(drill: DrillId, score: number, accuracy: number): number {
  if (drill === 'tracking') return Math.min(1, Math.max(0, score / 100));
  return accuracy;
}

const isWarmup = (r: PlaylistResult, i: number): boolean => {
  const steps: unknown = r?.preset?.steps;
  return Array.isArray(steps) && (steps[i] as { warmup?: unknown } | null | undefined)?.warmup === true;
};

/** Run ids of the playlist steps that were warm-ups. Corrupt entries are skipped, never thrown on. */
export function warmupRunIds(playlists: readonly PlaylistResult[]): Set<string> {
  const out = new Set<string>();
  for (const r of playlists) {
    try {
      if (!Array.isArray(r.steps)) continue;
      r.steps.forEach((s, i) => {
        if (isWarmup(r, i) && typeof s?.runId === 'string') out.add(s.runId);
      });
    } catch {
      // a corrupt entry has no warm-ups
    }
  }
  return out;
}

const newestFirst = (a: PlaylistResult, b: PlaylistResult): number =>
  a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0;

/**
 * Results of any level of one routine, of any rules, newest first (as the store orders them): the level, done today and
 * the last time follow every saved run; what compares scores (the level suggestion, totals, last results) keeps to the
 * current rules itself.
 */
export function routineResults(playlists: readonly PlaylistResult[], routineId: RoutineId): PlaylistResult[] {
  // a stored result with no time that parses is skipped: it has no day and no order
  return playlists
    .filter((r) => r != null && typeof r.at === 'string' && Number.isFinite(Date.parse(r.at)) && routineOf(r.presetId)?.routine.id === routineId)
    .sort(newestFirst);
}

/** The level a result was played at, 1 when its preset is not a routine level. */
export function levelOf(r: PlaylistResult): number {
  return routineOf(r.presetId)?.level ?? 1;
}

const MOST_LEVELS = Math.max(...ROUTINES.map((r) => r.levels.length));

/**
 * The level to show for a routine: the newest of the player's last pick and their newest result.
 * `results` are that routine's, newest first. Clamped to the routine's level count.
 */
export function currentLevel(results: readonly PlaylistResult[], pick: { level: number; at: string } | null): number {
  const newest = results[0];
  const count = newest ? (routineOf(newest.presetId)?.routine.levels.length ?? MOST_LEVELS) : MOST_LEVELS;
  let level: number;
  if (!newest) level = pick?.level ?? 1;
  else if (!pick) level = levelOf(newest);
  else {
    const r = Date.parse(newest.at);
    const p = Date.parse(pick.at);
    level = Number.isFinite(r) && (!Number.isFinite(p) || r > p) ? levelOf(newest) : pick.level;
  }
  return Math.min(count, Math.max(1, level));
}

/**
 * When a level pick is stamped: now, or just past the newest of `results` (that routine's) if a fast clock stamped it
 * ahead, so the pick is newer than every run and shows.
 */
export function pickAt(results: readonly PlaylistResult[], now: number): string {
  let at = now;
  for (const r of results) {
    const t = Date.parse(r?.at);
    if (Number.isFinite(t) && t + 1 > at) at = t + 1;
  }
  return new Date(at).toISOString();
}

export type LevelHint = { kind: 'up' | 'down'; to: number };

/** A result's judged steps: not warm-ups, and of a drill with thresholds (a corrupt step or an unknown drill is not judged). */
function judged(r: PlaylistResult): { acc: number; drill: DrillId }[] {
  if (!Array.isArray(r.steps)) return [];
  // a switching step of before the rework carries click-era numbers: it is not judged against today's thresholds
  const old = r.switchRules !== SWITCH_RULES;
  return r.steps.flatMap((s, i): { acc: number; drill: DrillId }[] => {
    if (!s || isWarmup(r, i) || (old && isSwitchDrill(s.drill)) || !boundsOf(s.drill)) return [];
    if (s.drill !== 'switchflick') return [{ drill: s.drill, acc: stepAccuracy(s.drill, s.score, s.accuracy) }];
    const ms = s.endedAtMs > 0 ? s.endedAtMs : s.plannedMs;
    return [{ drill: s.drill, acc: ms > 0 ? s.score / (ms / 1000) : 0 }];
  });
}

/** Up after 3 strong current-rules results at this level, down after 3 weak ones; null otherwise. `results` are newest first. */
export function levelSuggestion(results: readonly PlaylistResult[], level: number, levels: number): LevelHint | null {
  const three = results.filter((r) => countsForRoutine(r) && levelOf(r) === level).slice(0, 3);
  if (three.length < 3) return null;
  const steps = three.map(judged);
  if (steps.some((s) => s.length === 0)) return null;
  const strong = steps.every((s) => s.every((x) => x.acc >= boundsOf(x.drill)!.up));
  if (strong && level < levels) return { kind: 'up', to: level + 1 };
  const weak = steps.every((s) => s.filter((x) => x.acc < boundsOf(x.drill)!.down).length * 2 >= s.length);
  if (weak && level > 1) return { kind: 'down', to: level - 1 };
  return null;
}

/** Whether any result was played on today's Eastern day; one whose time does not parse was not. */
export function doneToday(results: readonly PlaylistResult[], now: number): boolean {
  const today = easternDay(now);
  return results.some((r) => Number.isFinite(Date.parse(r?.at)) && easternDay(r.at) === today);
}

export type Suggestion = { id: RoutineId; reason: 'not done today' | 'least played this week' };

const FOCUS: readonly ('tracking' | 'clicking' | 'switching')[] = ['tracking', 'clicking', 'switching'];

/** Core until it is done today, then the focus routine of the skill played least this week (unless that is done too). */
export function suggestedRoutine(playlists: readonly PlaylistResult[], runs: readonly RunSummary[], now: number): Suggestion | null {
  if (!doneToday(routineResults(playlists, 'core'), now)) return { id: 'core', reason: 'not done today' };
  const start = weekStartMs(now);
  const end = nextWeekStart(now);
  const warm = warmupRunIds(playlists);
  const total = (label: (typeof FOCUS)[number]): number => {
    const drills = SKILLS.find((s) => s.label === label)?.drills ?? [];
    return runs.reduce((sum, r) => {
      const t = Date.parse(r.at);
      return drills.includes(r.drill) && t >= start && t < end && !warm.has(r.id) ? sum + playedMs(r) : sum;
    }, 0);
  };
  let pick = FOCUS[0];
  let least = total(pick);
  for (const label of FOCUS.slice(1)) {
    const t = total(label);
    if (t < least) {
      pick = label;
      least = t;
    }
  }
  if (doneToday(routineResults(playlists, pick), now)) return null;
  return { id: pick, reason: 'least played this week' };
}

/** The newest current-rules result with this preset hash, other than `excludeId`. `results` are newest first. */
export function lastResult(results: readonly PlaylistResult[], presetHash: string, excludeId?: string): PlaylistResult | null {
  return results.find((r) => r.presetHash === presetHash && r.id !== excludeId && isCurrentPlaylist(r)) ?? null;
}

/** `flicks 4.21 · 91% · last 3.98 · 88%`, or without the last part when there is no last. */
export function stepLine(drill: DrillId, score: number, accuracy: number, last: { score: number; accuracy: number } | null): string {
  const pct = (s: number, a: number): string => `${Math.round(stepAccuracy(drill, s, a) * 100)}%`;
  const now = `${drill} ${formatScoreFigure(drill, score)} · ${pct(score, accuracy)}`;
  return last ? `${now} · last ${formatScoreFigure(drill, last.score)} · ${pct(last.score, last.accuracy)}` : now;
}

/** The `last` cell: `3.98 · 88%`; tracking, whose score is its on-target %, `48.1%`. */
export function lastCellText(drill: DrillId, last: { score: number; scoreText: string; accuracy: number }): string {
  if (drill === 'tracking') return `${last.scoreText}%`;
  return `${last.scoreText} · ${Math.round(stepAccuracy(drill, last.score, last.accuracy) * 100)}%`;
}
