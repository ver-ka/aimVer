import { DEFAULT_FOV, getGame, verticalFovDeg } from '../sens';
import type { DrillId, RunResult } from '../sim';
import { activeMouse, type RunSummary, type Settings } from '../store';

const DRILLS: readonly DrillId[] = ['gridshot', 'flicks', 'tracking'];

export function isDrill(s: string): s is DrillId {
  return (DRILLS as readonly string[]).includes(s);
}

/** Score as shown on the result view: gridshot score, flicks throughput, tracking on-target percent. */
export function formatScore(drill: DrillId, score: number): string {
  if (drill === 'flicks') return `${score.toFixed(2)} bits/s`;
  if (drill === 'tracking') return `${score.toFixed(1)}%`;
  return score.toFixed(1);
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
