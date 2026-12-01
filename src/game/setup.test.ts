import { describe, expect, it } from 'vitest';
import { DEFAULT_FOV, GAMES, verticalFovDeg } from '../sens';
import { RULES_VERSION, type RunResult } from '../sim';
import { DEFAULT_SETTINGS } from '../store';
import {
  ESC_AFTER_ABORT_MS,
  bestAfterSave,
  escapeLeaves,
  formatScore,
  formatScoreFigure,
  isDrill,
  runVerticalFov,
  scoreUnit,
  summaryOf,
} from './setup';

describe('isDrill', () => {
  it('accepts the four drills only', () => {
    expect(isDrill('gridshot')).toBe(true);
    expect(isDrill('flicks')).toBe(true);
    expect(isDrill('precision')).toBe(true);
    expect(isDrill('tracking')).toBe(true);
    expect(isDrill('nope')).toBe(false);
    expect(isDrill('toString')).toBe(false);
  });
});

describe('formatScore', () => {
  it('formats per drill: whole points, bits/s to two decimals, percent to one', () => {
    expect(formatScore('gridshot', 450)).toBe('450');
    expect(formatScore('precision', 1250)).toBe('1250');
    expect(formatScore('gridshot', 0)).toBe('0');
    expect(formatScore('flicks', 3.456)).toBe('3.46 bits/s');
    expect(formatScore('tracking', 72.25)).toBe('72.3%');
  });
});

describe('formatScoreFigure and scoreUnit', () => {
  it('give the number alone and its unit', () => {
    expect(formatScoreFigure('gridshot', 450)).toBe('450');
    expect(formatScoreFigure('precision', 1250)).toBe('1250');
    expect(formatScoreFigure('flicks', 3.456)).toBe('3.46');
    expect(formatScoreFigure('tracking', 72.25)).toBe('72.3');
    expect(scoreUnit('gridshot')).toBe('points');
    expect(scoreUnit('precision')).toBe('points');
    expect(scoreUnit('flicks')).toBe('bits/s');
    expect(scoreUnit('tracking')).toBe('% on target');
  });
});

describe('escapeLeaves', () => {
  const NEVER = -Infinity;
  it('leaves on a fresh press with no run live', () => {
    expect(escapeLeaves(false, false, 1000, NEVER)).toBe(true);
  });
  it('never leaves on key repeat or during a run', () => {
    expect(escapeLeaves(true, false, 1000, NEVER)).toBe(false);
    expect(escapeLeaves(false, true, 1000, NEVER)).toBe(false);
  });
  it('ignores a press within ESC_AFTER_ABORT_MS of an abort, and leaves on a later one', () => {
    expect(ESC_AFTER_ABORT_MS).toBe(300);
    expect(escapeLeaves(false, false, 1000, 1000)).toBe(false);
    expect(escapeLeaves(false, false, 1299, 1000)).toBe(false);
    expect(escapeLeaves(false, false, 1300, 1000)).toBe(true);
  });
});

describe('runVerticalFov', () => {
  const noGame = (fov: number) => runVerticalFov({ ...DEFAULT_SETTINGS, gameId: null, fov });
  const dflt = (fov: number) => verticalFovDeg(fov, DEFAULT_FOV.axis, DEFAULT_FOV.refAspect);
  const adjustable = GAMES.find((g) => g.fov.adjustable && g.fov.min !== undefined && g.fov.max !== undefined);
  const fixed = GAMES.find((g) => !g.fov.adjustable);

  it('with no game selected, uses the stored fov on DEFAULT_FOV axis and aspect', () => {
    expect(noGame(90)).toBeCloseTo(dflt(90));
    expect(noGame(90)).not.toBeCloseTo(dflt(DEFAULT_FOV.value));
  });
  it('with no game selected, falls back to DEFAULT_FOV.value outside 30..170 or when not finite', () => {
    expect(noGame(30)).toBeCloseTo(dflt(30));
    expect(noGame(170)).toBeCloseTo(dflt(170));
    for (const bad of [29, 171, NaN, Infinity, -Infinity]) expect(noGame(bad)).toBeCloseTo(dflt(DEFAULT_FOV.value));
  });
  it('treats an unknown game id as no game', () => {
    expect(runVerticalFov({ ...DEFAULT_SETTINGS, gameId: 'gone', fov: 90 })).toBeCloseTo(dflt(90));
  });
  it('for an adjustable game, uses the stored fov clamped to min..max', () => {
    if (!adjustable) throw new Error('no adjustable game');
    const { min, max, axis, refAspect } = adjustable.fov;
    const at = (fov: number) => runVerticalFov({ ...DEFAULT_SETTINGS, gameId: adjustable.id, fov });
    const mid = (min! + max!) / 2;
    expect(at(mid)).toBeCloseTo(verticalFovDeg(mid, axis, refAspect));
    expect(at(1)).toBeCloseTo(verticalFovDeg(min!, axis, refAspect));
    expect(at(999)).toBeCloseTo(verticalFovDeg(max!, axis, refAspect));
  });
  it('for an adjustable game, falls back to its default when the stored fov is not finite', () => {
    if (!adjustable) throw new Error('no adjustable game');
    const { axis, refAspect } = adjustable.fov;
    for (const bad of [NaN, Infinity]) {
      expect(runVerticalFov({ ...DEFAULT_SETTINGS, gameId: adjustable.id, fov: bad })).toBeCloseTo(
        verticalFovDeg(adjustable.fov.default, axis, refAspect),
      );
    }
  });
  it('for a fixed-fov game, always uses its default', () => {
    if (!fixed) throw new Error('no fixed-fov game');
    const { axis, refAspect } = fixed.fov;
    for (const fov of [60, 120, NaN]) {
      expect(runVerticalFov({ ...DEFAULT_SETTINGS, gameId: fixed.id, fov })).toBeCloseTo(
        verticalFovDeg(fixed.fov.default, axis, refAspect),
      );
    }
  });
});

describe('summaryOf', () => {
  it('records the run, the active mouse and raw', () => {
    const result: RunResult = { drill: 'gridshot', durationMs: 30000, score: 12, hits: 15, shots: 20, accuracy: 0.75, endedAtMs: 30000 };
    const s = summaryOf(result, 99, { ...DEFAULT_SETTINGS, gameId: 'valorant' }, false, 'id1', '2026-11-30T00:00:00.000Z');
    expect(s).toEqual({
      id: 'id1',
      at: '2026-11-30T00:00:00.000Z',
      drill: 'gridshot',
      durationMs: 30000,
      seed: 99,
      score: 12,
      hits: 15,
      shots: 20,
      accuracy: 0.75,
      mouseId: 'default',
      mouseName: 'mouse',
      dpi: 800,
      cm360: 34,
      gameId: 'valorant',
      raw: false,
      rules: RULES_VERSION,
    });
  });
});

describe('bestAfterSave', () => {
  it('is a new best only when the save succeeded and the score beats the previous best', () => {
    expect(bestAfterSave(10, 12, true)).toEqual({ best: 12, newBest: true });
    expect(bestAfterSave(10, 8, true)).toEqual({ best: 10, newBest: false });
    expect(bestAfterSave(10, 10, true)).toEqual({ best: 10, newBest: false });
  });
  it('treats a null previous best as no previous run only when the save succeeded', () => {
    expect(bestAfterSave(null, 5, true)).toEqual({ best: 5, newBest: true });
    expect(bestAfterSave(null, 5, false)).toEqual({ best: null, newBest: false });
  });
  it('never reports or shows an unsaved score as the best', () => {
    expect(bestAfterSave(10, 12, false)).toEqual({ best: 10, newBest: false });
  });
});
