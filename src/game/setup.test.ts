import { describe, expect, it } from 'vitest';
import { DEFAULT_FOV, GAMES, getGame, verticalFovDeg } from '../sens';
import type { RunResult } from '../sim';
import { DEFAULT_SETTINGS } from '../store';
import { formatScore, isDrill, runVerticalFov, summaryOf } from './setup';

describe('isDrill', () => {
  it('accepts the three drills only', () => {
    expect(isDrill('gridshot')).toBe(true);
    expect(isDrill('flicks')).toBe(true);
    expect(isDrill('tracking')).toBe(true);
    expect(isDrill('nope')).toBe(false);
    expect(isDrill('toString')).toBe(false);
  });
});

describe('formatScore', () => {
  it('formats per drill', () => {
    expect(formatScore('gridshot', 41.234)).toBe('41.2');
    expect(formatScore('flicks', 3.456)).toBe('3.46 bits/s');
    expect(formatScore('tracking', 72.25)).toBe('72.3%');
  });
});

describe('runVerticalFov', () => {
  it('uses DEFAULT_FOV with no game selected', () => {
    expect(runVerticalFov({ ...DEFAULT_SETTINGS, gameId: null })).toBeCloseTo(
      verticalFovDeg(DEFAULT_FOV.value, DEFAULT_FOV.axis, DEFAULT_FOV.refAspect),
    );
  });
  it('uses the game definition and the settings fov for a selected game', () => {
    const game = getGame('valorant');
    if (!game) throw new Error('valorant missing');
    const fov = game.fov.adjustable ? 90 : game.fov.default;
    expect(runVerticalFov({ ...DEFAULT_SETTINGS, gameId: 'valorant', fov: 90 })).toBeCloseTo(
      verticalFovDeg(fov, game.fov.axis, game.fov.refAspect),
    );
  });
  it('keeps an adjustable game fov inside its range', () => {
    const game = GAMES.find((g) => g.fov.adjustable && g.fov.min !== undefined && g.fov.max !== undefined);
    if (!game) throw new Error('no adjustable game');
    const s = { ...DEFAULT_SETTINGS, gameId: game.id };
    expect(runVerticalFov({ ...s, fov: 1 })).toBeCloseTo(verticalFovDeg(game.fov.min!, game.fov.axis, game.fov.refAspect));
    expect(runVerticalFov({ ...s, fov: 999 })).toBeCloseTo(verticalFovDeg(game.fov.max!, game.fov.axis, game.fov.refAspect));
  });
  it('falls back to DEFAULT_FOV for an unknown game', () => {
    expect(runVerticalFov({ ...DEFAULT_SETTINGS, gameId: 'gone' })).toBeCloseTo(
      verticalFovDeg(DEFAULT_FOV.value, DEFAULT_FOV.axis, DEFAULT_FOV.refAspect),
    );
  });
});

describe('summaryOf', () => {
  it('records the run, the active mouse and raw', () => {
    const result: RunResult = { drill: 'gridshot', durationMs: 30000, score: 12, hits: 15, shots: 20, accuracy: 0.75 };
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
    });
  });
});
