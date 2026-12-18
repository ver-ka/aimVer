import { describe, expect, it } from 'vitest';
import type { Preset } from '../../../../preset';
import type { PlaylistResult } from '../../../../store';
import { andRaw, lastStep, levelHintText, nextNote, pausedHeading, stepRows } from './paused';


type Last = Pick<PlaylistResult, 'steps' | 'preset'>;

/** A stored result's steps and preset, enough for the last-time lookups. */
function last(steps: { drill: 'gridshot' | 'flicks' | 'tracking'; score: number; acc: number; warmup?: boolean }[]): Last {
  return {
    preset: { id: 'p', name: 'p', createdAt: '', updatedAt: '', steps: steps.map((s) => ({ drill: s.drill, ...(s.warmup ? { warmup: true } : {}) })) } as unknown as Preset,
    steps: steps.map((s, i) => ({ runId: `r${i}`, drill: s.drill, plannedMs: 30000, endedAtMs: 30000, score: s.score, hits: 1, shots: 1, accuracy: s.acc })),
  };
}

describe('pausedHeading', () => {
  it('names the step to resume, 1-based, of the whole playlist', () => {
    expect(pausedHeading(3, 7)).toBe('paused · step 4 of 7');
    expect(pausedHeading(0, 1)).toBe('paused · step 1 of 1');
  });
});

describe('andRaw', () => {
  it('is raw only when every lock was raw', () => {
    expect(andRaw(true, true)).toBe(true);
    expect(andRaw(true, false)).toBe(false);
    expect(andRaw(false, true)).toBe(false);
    expect(andRaw(false, false)).toBe(false);
  });
});

describe('lastStep', () => {
  const prev = last([
    { drill: 'gridshot', score: 50, acc: 0.8, warmup: true },
    { drill: 'flicks', score: 3.98, acc: 0.88 },
  ]);

  it('is the same step of the last result', () => {
    expect(lastStep(prev, 1, 'flicks')).toEqual({ score: 3.98, accuracy: 0.88 });
  });

  it('is null without a last result, past its end, for a warm-up, or for another drill', () => {
    expect(lastStep(null, 1, 'flicks')).toBeNull();
    expect(lastStep(prev, 2, 'flicks')).toBeNull();
    expect(lastStep(prev, 0, 'gridshot')).toBeNull();
    expect(lastStep(prev, 1, 'gridshot')).toBeNull();
  });
});

describe('stepRows', () => {
  const played = [
    { drill: 'gridshot' as const, score: 60, accuracy: 0.9, warmup: true, rating: 40 },
    { drill: 'flicks' as const, score: 4.21, accuracy: 0.91, warmup: false, rating: 55 },
    { drill: 'tracking' as const, score: 52.3, accuracy: 0, warmup: false, rating: 61 },
  ];

  it('builds a row per step with its warm-up flag and last time', () => {
    const prev = last([
      { drill: 'gridshot', score: 50, acc: 0.8, warmup: true },
      { drill: 'flicks', score: 3.98, acc: 0.88 },
      { drill: 'tracking', score: 48.1, acc: 0 },
    ]);
    const rows = stepRows(played, prev);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.warmup)).toEqual([true, false, false]);
    expect(rows[1]).toEqual({
      drill: 'flicks',
      score: 4.21,
      scoreText: '4.21 bits/s',
      accuracy: 0.91,
      rating: 55,
      analysis: null,
      warmup: false,
      last: { score: 3.98, scoreText: '3.98', accuracy: 0.88 },
    });
    expect(rows[2].last).toEqual({ score: 48.1, scoreText: '48.1', accuracy: 0 });
    expect(rows[0].scoreText).toBe('60 points');
  });

  it('gives a warm-up row no last', () => {
    const prev = last([
      { drill: 'gridshot', score: 50, acc: 0.8 },
      { drill: 'flicks', score: 3.98, acc: 0.88 },
    ]);
    expect(stepRows(played, prev)[0].last).toBeNull();
  });

  it('gives no last past the end of a shorter last result', () => {
    const prev = last([
      { drill: 'gridshot', score: 50, acc: 0.8, warmup: true },
      { drill: 'flicks', score: 3.98, acc: 0.88 },
    ]);
    const rows = stepRows(played, prev);
    expect(rows[1].last).not.toBeNull();
    expect(rows[2].last).toBeNull();
  });

  it('gives every row no last without a last result', () => {
    expect(stepRows(played, null).map((r) => r.last)).toEqual([null, null, null]);
  });
});

describe('nextNote', () => {
  it('is the finished step line, then the next drill', () => {
    expect(nextNote('flicks 4.21 · 91%', 'tracking')).toBe('flicks 4.21 · 91% · next tracking');
  });

  it('is the next drill alone with no line', () => {
    expect(nextNote('', 'tracking')).toBe('next tracking');
  });
});

describe('levelHintText', () => {
  it('reads ready for level N up, try level N down', () => {
    expect(levelHintText({ kind: 'up', to: 3 })).toBe('ready for level 3');
    expect(levelHintText({ kind: 'down', to: 1 })).toBe('try level 1');
  });
});
