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

/** Vertical FOV for a run: the selected game's definition with the player's fov, else DEFAULT_FOV. */
export function runVerticalFov(s: Settings): number {
  const game = s.gameId === null ? undefined : getGame(s.gameId);
  if (!game) return verticalFovDeg(DEFAULT_FOV.value, DEFAULT_FOV.axis, DEFAULT_FOV.refAspect);
  const { axis, refAspect, adjustable, min, max } = game.fov;
  let fov = adjustable ? s.fov : game.fov.default;
  if (min !== undefined && fov < min) fov = min;
  if (max !== undefined && fov > max) fov = max;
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
