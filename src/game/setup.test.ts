import { describe, expect, it } from 'vitest';
import { RETIRED_PRESETS, playlistTotal, presetHash, stepConfig, stepRating } from '../preset';
import { DEFAULT_FOV, GAMES, verticalFovDeg } from '../sens';
import { DEFAULT_PARAMS, LogWriter, NO_MODIFIERS, RULES_VERSION, SWITCH_RULES, type RunResult } from '../sim';
import { DEFAULT_SETTINGS, type PlaylistResult } from '../store';
import {
  ESC_AFTER_ABORT_MS,
  readAs,
  bestAfterSave,
  escapeLeaves,
  escapeLeavesOn,
  formatRating,
  formatScore,
  formatScoreFigure,
  isDrill,
  playlistRecord,
  ratePlaylist,
  ratedSteps,
  runLengthMs,
  runVerticalFov,
  scoreUnit,
  scoresPoints,
  summaryOf,
} from './setup';

describe('isDrill', () => {
  it('accepts the five drills only', () => {
    expect(isDrill('clusters')).toBe(true);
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

describe('the switching drills', () => {
  it('switchtrack scores kills, shown with their unit', () => {
    expect(formatScore('switchtrack', 12)).toBe('12 kills');
    expect(formatScoreFigure('switchtrack', 12)).toBe('12');
    expect(scoreUnit('switchtrack')).toBe('kills');
    expect(scoresPoints('switchtrack')).toBe(false);
  });

  it('an old-rules switch flicking score reads as points; a current one, and the other drills, as themselves', () => {
    expect(readAs('switchflick', undefined)).toBe('gridshot');
    expect(readAs('switchflick', SWITCH_RULES - 1)).toBe('gridshot');
    expect(formatScore(readAs('switchflick', undefined), 7500)).toBe('7500');
    expect(readAs('switchflick', SWITCH_RULES)).toBe('switchflick');
    expect(readAs('switchtrack', undefined)).toBe('switchtrack');
    expect(readAs('flicks', undefined)).toBe('flicks');
  });

  it('switchflick scores kills, like switchtrack', () => {
    expect(formatScore('switchflick', 12)).toBe('12 kills');
    expect(formatScoreFigure('switchflick', 12)).toBe('12');
    expect(scoreUnit('switchflick')).toBe('kills');
    expect(scoresPoints('switchflick')).toBe(false);
  });

});

describe('clusters', () => {
  it('scores whole points', () => {
    expect(scoresPoints('clusters')).toBe(true);
    expect(formatScore('clusters', 187.4)).toBe('187');
    expect(formatScoreFigure('clusters', 187.6)).toBe('188');
    expect(scoreUnit('clusters')).toBe('points');
  });

  it('plays to its 120 s cap whatever the chosen length; the test override still applies', () => {
    for (const ms of [15000, 30000, 60000]) {
      expect(runLengthMs('clusters', ms)).toBe(120000);
      expect(runLengthMs('gridshot', ms)).toBe(ms);
    }
    expect(runLengthMs('clusters', 30000, 4000)).toBe(4000);
    expect(runLengthMs('flicks', 30000, 4000)).toBe(4000);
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
  it("times a keydown by the press's own timeStamp, not by when it is handled", () => {
    // Pressed 100 ms after the abort, handled long after on a busy main thread: still the same press.
    const late = { repeat: false, timeStamp: 1100 };
    expect(escapeLeavesOn(late, false, 1000)).toBe(false);
    expect(escapeLeavesOn({ repeat: false, timeStamp: 1300 }, false, 1000)).toBe(true);
    expect(escapeLeavesOn({ repeat: true, timeStamp: 5000 }, false, 1000)).toBe(false);
    expect(escapeLeavesOn({ repeat: false, timeStamp: 5000 }, true, 1000)).toBe(false);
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
    expect('endedAtMs' in s).toBe(false);
  });
  it('records when a run ended only when that was before its planned length (clusters cleared)', () => {
    const result: RunResult = { drill: 'clusters', durationMs: 120000, score: 180, hits: 150, shots: 155, accuracy: 150 / 155, endedAtMs: 48120 };
    const s = summaryOf(result, 1, DEFAULT_SETTINGS, true, 'id2', '2026-12-03T00:00:00.000Z');
    expect(s).toMatchObject({ drill: 'clusters', durationMs: 120000, endedAtMs: 48120, score: 180 });
    expect('endedAtMs' in summaryOf({ ...result, endedAtMs: 120000 }, 1, DEFAULT_SETTINGS, true, 'id3', '2026-12-03T00:00:00.000Z')).toBe(false);
  });
  it('records the kill count of a clusters run from its own params, and none for other drills', () => {
    const result: RunResult = { drill: 'clusters', durationMs: 120000, score: 90, hits: 60, shots: 64, accuracy: 60 / 64, endedAtMs: 30000 };
    const at = '2026-12-03T00:00:00.000Z';
    expect(summaryOf(result, 1, DEFAULT_SETTINGS, true, 'c1', at, { total: 60 }).total).toBe(60);
    // No params (or invalid ones): the default count, as the run played.
    expect(summaryOf(result, 1, DEFAULT_SETTINGS, true, 'c2', at).total).toBe(150);
    expect(summaryOf(result, 1, DEFAULT_SETTINGS, true, 'c3', at, { total: 10 }).total).toBe(150);
    const gridshot: RunResult = { drill: 'gridshot', durationMs: 30000, score: 12, hits: 15, shots: 20, accuracy: 0.75, endedAtMs: 30000 };
    expect('total' in summaryOf(gridshot, 1, DEFAULT_SETTINGS, true, 'g1', at, { radius: 0.4 })).toBe(false);
  });
});

describe('summaryOf switching rules', () => {
  const at = '2026-12-19T00:00:00.000Z';
  it('stamps the switching rules number on a switching run only', () => {
    expect(SWITCH_RULES).toBe(2);
    for (const drill of ['switchtrack', 'switchflick'] as const) {
      const r: RunResult = { drill, durationMs: 30000, score: 12, hits: 15, shots: 20, accuracy: 0.75, endedAtMs: 30000 };
      expect(summaryOf(r, 1, DEFAULT_SETTINGS, true, 'sw', at).switchRules).toBe(SWITCH_RULES);
    }
    const g: RunResult = { drill: 'gridshot', durationMs: 30000, score: 12, hits: 15, shots: 20, accuracy: 0.75, endedAtMs: 30000 };
    expect('switchRules' in summaryOf(g, 1, DEFAULT_SETTINGS, true, 'g', at)).toBe(false);
  });
});

describe('summaryOf labels', () => {
  const result: RunResult = { drill: 'gridshot', durationMs: 30000, score: 12, hits: 15, shots: 20, accuracy: 0.75, endedAtMs: 30000 };
  const at = '2026-12-09T00:00:00.000Z';
  it('carries a twist and a daily number', () => {
    expect(summaryOf(result, 1, DEFAULT_SETTINGS, true, 't1', at, undefined, { twist: 'tiny' }).twist).toBe('tiny');
    const d = summaryOf(result, 1, DEFAULT_SETTINGS, true, 't2', at, undefined, { twist: 'mirrored', daily: 12 });
    expect(d).toMatchObject({ twist: 'mirrored', daily: 12 });
  });
  it('carries a room label', () => {
    const room = { id: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', round: 2 };
    expect(summaryOf(result, 1, DEFAULT_SETTINGS, true, 'r1', at, undefined, { room }).room).toEqual(room);
    expect(summaryOf(result, 1, DEFAULT_SETTINGS, true, 'r2', at, undefined, { twist: 'tiny', room })).toMatchObject({ twist: 'tiny', room });
  });
  it('with no label the summary keys are exactly today\'s (guard)', () => {
    const keys = ['id', 'at', 'drill', 'durationMs', 'seed', 'score', 'hits', 'shots', 'accuracy', 'mouseId', 'mouseName', 'dpi', 'cm360', 'gameId', 'raw', 'rules'];
    expect(Object.keys(summaryOf(result, 1, DEFAULT_SETTINGS, true, 't3', at))).toEqual(keys);
    expect(Object.keys(summaryOf(result, 1, DEFAULT_SETTINGS, true, 't4', at, undefined, {}))).toEqual(keys);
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

describe('ratePlaylist and formatRating', () => {
  it('rates each step on its planned duration and weights the total by it', () => {
    const steps = [
      { drill: 'gridshot' as const, score: 3000, plannedMs: 30000 },
      { drill: 'flicks' as const, score: 4, plannedMs: 30000 },
      { drill: 'tracking' as const, score: 72.25, plannedMs: 60000 },
    ];
    const r = ratePlaylist(steps);
    expect(r.ratings).toEqual(steps.map((s) => stepRating(s.drill, s.score, s.plannedMs)));
    expect(r.ratings[1]).toBe(50);
    expect(r.total).toBe(playlistTotal(steps.map((s, i) => ({ rating: r.ratings[i], plannedMs: s.plannedMs }))));
  });
  it('rates a clusters step on its own kill count, the default without one', () => {
    const r = ratePlaylist([
      { drill: 'clusters', score: 240, plannedMs: 120000, total: 30 },
      { drill: 'clusters', score: 240, plannedMs: 120000 },
    ]);
    expect(r.ratings[0]).toBeCloseTo(80, 12);
    expect(r.ratings[1]).toBeCloseTo(16, 12);
  });
  it('a stored result\'s steps take each clusters count from the preset as played', () => {
    const preset = { ...RETIRED_PRESETS[0], steps: [RETIRED_PRESETS[0].steps[0], { drill: 'clusters' as const, durationMs: 120000, params: { ...DEFAULT_PARAMS.clusters, total: 30 }, modifiers: NO_MODIFIERS }] };
    const step = { runId: 'a', plannedMs: 30000, endedAtMs: 30000, hits: 1, shots: 1, accuracy: 1 };
    const result = { preset, steps: [{ ...step, drill: preset.steps[0].drill, score: 10 }, { ...step, drill: 'clusters' as const, plannedMs: 120000, score: 240 }] } as unknown as PlaylistResult;
    expect(ratedSteps(result)).toEqual([
      { drill: preset.steps[0].drill, score: 10, plannedMs: 30000, total: undefined, warmup: false },
      { drill: 'clusters', score: 240, plannedMs: 120000, total: 30, warmup: false },
    ]);
    // A copy without its steps: the default count.
    expect(ratedSteps({ ...result, preset: {} } as unknown as PlaylistResult)[1].total).toBe(150);
  });
  it('marks warm-up steps from the preset as played and totals without them', () => {
    const preset = { ...RETIRED_PRESETS[0], steps: [{ ...RETIRED_PRESETS[0].steps[0], warmup: true as const }, RETIRED_PRESETS[0].steps[1]] };
    const step = { runId: 'a', plannedMs: 30000, endedAtMs: 30000, hits: 1, shots: 1, accuracy: 1 };
    const result = { preset, steps: [{ ...step, drill: preset.steps[0].drill, score: 3000 }, { ...step, drill: preset.steps[1].drill, score: 10 }] } as unknown as PlaylistResult;
    const rated = ratedSteps(result);
    expect(rated.map((s) => s.warmup)).toEqual([true, false]);
    const r = ratePlaylist(rated);
    expect(r.ratings).toHaveLength(2);
    expect(r.total).toBe(r.ratings[1]);
  });
  it('ratedSteps is safe on a missing or short preset', () => {
    const step = { runId: 'a', plannedMs: 30000, endedAtMs: 30000, hits: 1, shots: 1, accuracy: 1, drill: 'gridshot' as const, score: 1 };
    const steps = [step, step, step];
    const short = { preset: { steps: [{ warmup: true }] }, steps } as unknown as PlaylistResult;
    expect(ratedSteps({ preset: {}, steps } as unknown as PlaylistResult).map((s) => s.warmup)).toEqual([false, false, false]);
    expect(ratedSteps({ steps } as unknown as PlaylistResult).map((s) => s.warmup)).toEqual([false, false, false]);
    expect(ratedSteps(short).map((s) => s.warmup)).toEqual([true, false, false]);
  });
  it('formats to one decimal', () => {
    expect(formatRating(50)).toBe('50.0');
    expect(formatRating(12.345)).toBe('12.3');
  });
});

describe('playlistRecord', () => {
  const preset = RETIRED_PRESETS[0];
  const steps = preset.steps.map((_, i) => {
    const cfg = stepConfig(preset, i, 77, 0.01);
    const endedAtMs = i === 0 ? 12000 : cfg.durationMs;
    const result: RunResult = { drill: cfg.drill, durationMs: cfg.durationMs, score: 10 * (i + 1), hits: i, shots: 2 * i, accuracy: 0.5, endedAtMs };
    return { result, log: new LogWriter(cfg).finish(), cfg };
  });
  const settings = { ...DEFAULT_SETTINGS, gameId: 'valorant' };
  const rec = playlistRecord(steps, preset, 77, settings, true, { playlist: 'pl', runs: ['a', 'b', 'c'] }, '2026-12-01T00:00:00.000Z');

  it('builds one summary per step, as for a single drill, marked with the playlist id', () => {
    expect(rec.runs).toHaveLength(3);
    rec.runs.forEach((r, i) => {
      expect(r.summary).toEqual({
        ...summaryOf(steps[i].result, steps[i].cfg.seed, settings, true, ['a', 'b', 'c'][i], '2026-12-01T00:00:00.000Z', steps[i].cfg.params),
        playlistId: 'pl',
      });
      expect(r.log).toBe(steps[i].log);
    });
  });

  it('has no switching rules number when no step is a switching drill', () => {
    expect('switchRules' in rec.result).toBe(false);
  });

  it('stamps the switching rules number when any step is a switching drill', () => {
    const sw = { ...preset, steps: [...preset.steps, { ...preset.steps[0], drill: 'switchtrack' as const, params: { ...DEFAULT_PARAMS.switchtrack } }] };
    const swSteps = sw.steps.map((_, i) => {
      const cfg = stepConfig(sw, i, 77, 0.01);
      return { result: { drill: cfg.drill, durationMs: cfg.durationMs, score: 1, hits: 0, shots: 0, accuracy: 0, endedAtMs: cfg.durationMs } as RunResult, log: new LogWriter(cfg).finish(), cfg };
    });
    const r = playlistRecord(swSteps, sw, 77, settings, true, { playlist: 'pl2', runs: swSteps.map((_, i) => `s${i}`) }, '2026-12-01T00:00:00.000Z');
    expect(r.result.switchRules).toBe(SWITCH_RULES);
  });

  it('records the preset hash, a copy of the preset, the seed and each step as played', () => {
    const r = rec.result;
    expect(r).toMatchObject({
      id: 'pl',
      at: '2026-12-01T00:00:00.000Z',
      rules: RULES_VERSION,
      presetId: preset.id,
      presetHash: presetHash(preset),
      presetName: preset.name,
      seed: 77,
      mouseId: 'default',
      mouseName: 'mouse',
      dpi: 800,
      cm360: 34,
      gameId: 'valorant',
      raw: true,
    });
    expect(r.preset).toEqual(preset);
    expect(r.preset).not.toBe(preset);
    expect(r.steps[0]).toEqual({ runId: 'a', drill: 'gridshot', plannedMs: 30000, endedAtMs: 12000, score: 10, hits: 0, shots: 0, accuracy: 0.5 });
    expect(r.steps.map((s) => s.drill)).toEqual(['gridshot', 'flicks', 'tracking']);
  });
});
