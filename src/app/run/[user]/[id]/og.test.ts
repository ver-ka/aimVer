import { describe, expect, it } from 'vitest';
import { formatScore } from '../../../../game/setup';
import { CLUSTERS_CAP_MS } from '../../../../sim';
import type { RunOgData } from '../../../../server/og';
import { runOgModel } from './og';

function data(over: Partial<RunOgData> = {}): RunOgData {
  return { handle: 'demo', avatarUrl: null, drill: 'gridshot', durationMs: 30000, score: 41250, accuracy: 0.934, rank: { rank: 12, total: 400 }, ...over };
}

describe('runOgModel', () => {
  it('a gridshot 30 best ranked 12 of 400: its length, score, accuracy, rank and Top n%', () => {
    expect(runOgModel(data())).toEqual({
      drill: 'gridshot',
      length: '30 s',
      score: formatScore('gridshot', 41250),
      accuracy: '93.4%',
      handle: 'demo',
      rank: '#12',
      top: 'top 3%',
    });
  });

  it('no rank: neither rank nor Top n%', () => {
    expect(runOgModel(data({ rank: null }))).toMatchObject({ rank: null, top: null });
  });

  it('a board under 20 players: the rank alone', () => {
    expect(runOgModel(data({ rank: { rank: 3, total: 19 } }))).toMatchObject({ rank: '#3', top: null });
  });

  it('tracking has no accuracy', () => {
    const m = runOgModel(data({ drill: 'tracking', score: 71.26, accuracy: 1 }));
    expect(m).toMatchObject({ drill: 'tracking', score: '71.3%', accuracy: null });
  });

  it('switch tracking: its kills with their unit, and its accuracy (held on a target / held)', () => {
    expect(runOgModel(data({ drill: 'switchtrack', score: 41, accuracy: 0.734 }))).toMatchObject({ drill: 'switchtrack', length: '30 s', score: '41 kills', accuracy: '73.4%' });
  });

  it('switch flicking: its kills, as switch tracking', () => {
    expect(runOgModel(data({ drill: 'switchflick', durationMs: 60000, score: 52, accuracy: 0.31 }))).toMatchObject({ drill: 'switchflick', length: '60 s', score: '52 kills', accuracy: '31.0%' });
  });

  it('clusters is as long as its kills', () => {
    expect(runOgModel(data({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, total: 150 })).length).toBe('150 kills');
  });
});
