import { DEFAULT_FOV, getGame, verticalFovDeg } from '../sens';
import { DRILL_IDS, RULES_VERSION, type DrillId, type RunResult } from '../sim';
import { activeMouse, type RunSummary, type Settings } from '../store';

export function isDrill(s: string): s is DrillId {
  return (DRILL_IDS as readonly string[]).includes(s);
}

/** The score's number alone: gridshot and precision whole points, flicks two decimals, tracking one. */
export function formatScoreFigure(drill: DrillId, score: number): string {
  if (drill === 'flicks') return score.toFixed(2);
  if (drill === 'tracking') return score.toFixed(1);
  return Math.round(score).toString();
}

/** The unit shown under a bare figure (drill cards). */
export function scoreUnit(drill: DrillId): string {
  if (drill === 'flicks') return 'bits/s';
  if (drill === 'tracking') return '% on target';
  return 'points';
}

/** Score as shown on the result view: points bare, flicks with bits/s, tracking with %. */
export function formatScore(drill: DrillId, score: number): string {
  const n = formatScoreFigure(drill, score);
  if (drill === 'flicks') return `${n} bits/s`;
  if (drill === 'tracking') return `${n}%`;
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

const NO_GAME_FOV_MIN = 30;
const NO_GAME_FOV_MAX = 170;

/**
 * Vertical FOV for a run. No game (or an unknown id): the stored fov on DEFAULT_FOV's axis and
 * aspect, or DEFAULT_FOV.value if it is not finite within 30..170. Adjustable game: the stored fov
 * clamped to the game's range, or its default if not finite. Fixed game: always its default.
 */
export function runVerticalFov(s: Settings): number {
  const game = s.gameId === null ? undefined : getGame(s.gameId);
  if (!game) {
    const ok = Number.isFinite(s.fov) && s.fov >= NO_GAME_FOV_MIN && s.fov <= NO_GAME_FOV_MAX;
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

export function summaryOf(result: RunResult, seed: number, s: Settings, raw: boolean, id: string, at: string): RunSummary {
  const mouse = activeMouse(s);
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
