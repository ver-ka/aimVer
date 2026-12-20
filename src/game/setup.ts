import type { TwistId } from '../daily/twists';
import { playlistTotal, presetHash, stepRating, stepTotal, type Preset } from '../preset';
import { DEFAULT_FOV, FREE_FOV_MAX, FREE_FOV_MIN, getGame, verticalFovDeg } from '../sens';
import { CLUSTERS_CAP_MS, DRILL_IDS, RULES_VERSION, SWITCH_RULES, isSwitchDrill, resolveParams, type ClustersParams, type DrillId, type RunConfig, type RunLog, type RunResult } from '../sim';
import { activeMouse, type PlaylistResult, type RunSummary, type Settings } from '../store';

export function isDrill(s: string): s is DrillId {
  return (DRILL_IDS as readonly string[]).includes(s);
}

/** Gridshot, precision and clusters score whole points; flicks scores throughput, tracking a percentage and the switching drills kills. */
export function scoresPoints(drill: DrillId): boolean {
  return drill === 'gridshot' || drill === 'precision' || drill === 'clusters';
}

/**
 * A run's planned length: the chosen length, except clusters, whose length is its time cap (it is a
 * race to a kill count, so the length setting does not apply). `override` is the e2e `ms`.
 */
export function runLengthMs(drill: DrillId, chosenMs: number, override: number | null = null): number {
  if (override !== null) return override;
  return drill === 'clusters' ? CLUSTERS_CAP_MS : chosenMs;
}

/** A clusters run's time to its end, in seconds to two decimals, cut (not rounded): 45468 ms is `45.46`. */
export function clustersTimeText(ms: number): string {
  return (Math.floor(ms / 10) / 100).toFixed(2);
}

/** The score's number alone: whole points or kills, flicks two decimals, tracking one. */
export function formatScoreFigure(drill: DrillId, score: number): string {
  if (drill === 'flicks') return score.toFixed(2);
  if (drill === 'tracking') return score.toFixed(1);
  return Math.round(score).toString();
}

/**
 * The drill a stored score is read as: a switch flicking score of before the new rules (no
 * SWITCH_RULES on its run or playlist) is points, as it was then; every other score reads as its own drill.
 */
export function readAs(drill: DrillId, switchRules: number | undefined): DrillId {
  return drill === 'switchflick' && switchRules !== SWITCH_RULES ? 'gridshot' : drill;
}

/** The unit shown under a bare figure (drill cards). */
export function scoreUnit(drill: DrillId): string {
  if (drill === 'flicks') return 'bits/s';
  if (drill === 'tracking') return '% on target';
  if (isSwitchDrill(drill)) return 'kills';
  return 'points';
}

/** Score as shown on the result view: points bare, flicks with bits/s, tracking with %, the switching drills with kills. */
export function formatScore(drill: DrillId, score: number): string {
  const n = formatScoreFigure(drill, score);
  if (drill === 'flicks') return `${n} bits/s`;
  if (drill === 'tracking') return `${n}%`;
  if (isSwitchDrill(drill)) return `${n} kills`;
  return n;
}

/** After a run aborts, Escape is ignored this long: the press that released the pointer lock must not also leave. */
export const ESC_AFTER_ABORT_MS = 300;

/**
 * Whether an Escape keydown leaves the play page: never on key repeat, never while a run is live,
 * and never within ESC_AFTER_ABORT_MS of the last abort (`lastAbortAt`, -Infinity if none), whatever
 * order the lock-lost event, the keydown and React's re-render arrive in.
 */
export function escapeLeaves(repeat: boolean, running: boolean, now: number, lastAbortAt: number): boolean {
  return !repeat && !running && now - lastAbortAt >= ESC_AFTER_ABORT_MS;
}

/**
 * escapeLeaves for a keydown, timed by the press itself (`timeStamp`, on performance.now's clock),
 * so a press handled late on a busy main thread is still the press that released the lock.
 */
export function escapeLeavesOn(ev: { repeat: boolean; timeStamp: number }, running: boolean, lastAbortAt: number): boolean {
  return escapeLeaves(ev.repeat, running, ev.timeStamp, lastAbortAt);
}

/**
 * Vertical FOV for a run. No game (or an unknown id): the stored fov on DEFAULT_FOV's axis and
 * aspect, or DEFAULT_FOV.value if it is not finite within 30..170. Adjustable game: the stored fov
 * clamped to the game's range, or its default if not finite. Fixed game: always its default.
 */
export function runVerticalFov(s: Settings): number {
  const game = s.gameId === null ? undefined : getGame(s.gameId);
  if (!game) {
    const ok = Number.isFinite(s.fov) && s.fov >= FREE_FOV_MIN && s.fov <= FREE_FOV_MAX;
    return verticalFovDeg(ok ? s.fov : DEFAULT_FOV.value, DEFAULT_FOV.axis, DEFAULT_FOV.refAspect);
  }
  const { axis, refAspect, adjustable, min, max } = game.fov;
  let fov = adjustable && Number.isFinite(s.fov) ? s.fov : game.fov.default;
  if (adjustable) {
    if (min !== undefined && fov < min) fov = min;
    if (max !== undefined && fov > max) fov = max;
  }
  return verticalFovDeg(fov, axis, refAspect);
}

/**
 * What history stores for a run. `params` are the run's own (its config's): clusters records its
 * kill count from them. `label` marks a funbox run (its twist) or a daily run (its twist and day number).
 */
export function summaryOf(
  result: RunResult,
  seed: number,
  s: Settings,
  raw: boolean,
  id: string,
  at: string,
  params?: RunConfig['params'],
  label?: { twist?: TwistId; daily?: number; room?: { id: string; round: number } },
): RunSummary {
  const mouse = activeMouse(s);
  const early = result.endedAtMs < result.durationMs ? { endedAtMs: result.endedAtMs } : {};
  // Clusters keeps its own count, so its label never follows a later change of the default.
  const total = result.drill === 'clusters' ? { total: resolveParams('clusters', params as Partial<ClustersParams> | undefined).total } : {};
  return {
    id,
    at,
    drill: result.drill,
    durationMs: result.durationMs,
    seed,
    score: result.score,
    hits: result.hits,
    shots: result.shots,
    accuracy: result.accuracy,
    mouseId: mouse.id,
    mouseName: mouse.name,
    dpi: mouse.dpi,
    cm360: s.cm360,
    gameId: s.gameId,
    raw,
    rules: RULES_VERSION,
    ...(isSwitchDrill(result.drill) && { switchRules: SWITCH_RULES }),
    ...early,
    ...total,
    ...(result.standing !== undefined && { standing: result.standing }),
    ...(label?.twist !== undefined && { twist: label.twist }),
    ...(label?.daily !== undefined && { daily: label.daily }),
    ...(label?.room !== undefined && { room: label.room }),
  };
}

/**
 * Best to show after a run. `previous` is read before saving; null means no previous run or a failed
 * read, which the store does not tell apart, so it counts as "no previous best" only when this run's
 * save then succeeded. An unsaved score is never shown as the best.
 */
export function bestAfterSave(previous: number | null, score: number, saved: boolean): { best: number | null; newBest: boolean } {
  if (saved && (previous === null || score > previous)) return { best: score, newBest: true };
  return { best: previous, newBest: false };
}

/** A rating or playlist total as shown: one decimal. */
export function formatRating(n: number): string {
  return n.toFixed(1);
}

/** A playlist step as rated: `total` is a clusters step's kill count (stepTotal), the default if absent. */
export interface RatedStep {
  drill: DrillId;
  score: number;
  plannedMs: number;
  total?: number;
  warmup?: boolean;
}

/** Step ratings and the duration-weighted total, computed at display time from raw scores. */
export function ratePlaylist(steps: readonly RatedStep[]): { ratings: number[]; total: number } {
  const ratings = steps.map((s) => stepRating(s.drill, s.score, s.plannedMs, s.total));
  return { ratings, total: playlistTotal(steps.map((s, i) => ({ rating: ratings[i], plannedMs: s.plannedMs, warmup: s.warmup }))) };
}

/** A stored playlist result's steps as rated, each clusters step's count from the preset as played. */
export function ratedSteps(p: PlaylistResult): RatedStep[] {
  const steps = Array.isArray(p.steps) ? p.steps : [];
  const played = Array.isArray(p.preset?.steps) ? p.preset.steps : [];
  return steps.map((s, i) => ({ drill: s.drill, score: s.score, plannedMs: s.plannedMs, total: stepTotal(s.drill, played[i]?.params), warmup: played[i]?.warmup === true }));
}

/**
 * What `savePlaylist` stores for a finished playlist: each step's run summarised as `summaryOf`
 * does for a single drill (marked with the playlist id), and the result with the preset's hash and a
 * copy of the preset as played. `ids.runs` holds one id per step.
 */
export function playlistRecord(
  steps: readonly { result: RunResult; log: RunLog; cfg: RunConfig }[],
  preset: Preset,
  seed: number,
  s: Settings,
  raw: boolean,
  ids: { playlist: string; runs: readonly string[] },
  at: string,
): { result: PlaylistResult; runs: { summary: RunSummary; log: RunLog }[] } {
  const runs = steps.map((step, i) => ({
    summary: { ...summaryOf(step.result, step.cfg.seed, s, raw, ids.runs[i], at, step.cfg.params), playlistId: ids.playlist },
    log: step.log,
  }));
  const mouse = activeMouse(s);
  const result: PlaylistResult = {
    id: ids.playlist,
    at,
    rules: RULES_VERSION,
    ...(steps.some((step) => isSwitchDrill(step.result.drill)) && { switchRules: SWITCH_RULES }),
    presetId: preset.id,
    presetHash: presetHash(preset),
    presetName: preset.name,
    preset: structuredClone(preset),
    seed,
    steps: steps.map((step, i) => ({
      runId: ids.runs[i],
      drill: step.result.drill,
      plannedMs: step.cfg.durationMs,
      endedAtMs: step.result.endedAtMs,
      score: step.result.score,
      hits: step.result.hits,
      shots: step.result.shots,
      accuracy: step.result.accuracy,
    })),
    mouseId: mouse.id,
    mouseName: mouse.name,
    dpi: mouse.dpi,
    cm360: s.cm360,
    gameId: s.gameId,
    raw,
  };
  return { result, runs };
}
