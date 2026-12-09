import { describe, expect, it } from 'vitest';
import { STREAK_CASES, currentStreak, streakOf } from './streak';

describe('streak', () => {
  it('streakOf', () => {
    expect(streakOf([])).toEqual({ best: 0, lastDay: null, lastRun: 0 });
    expect(streakOf([5, 5, 6])).toEqual({ best: 2, lastDay: 6, lastRun: 2 });
    expect(streakOf([1, 2, 3, 7, 8])).toEqual({ best: 3, lastDay: 8, lastRun: 2 });
    expect(streakOf([8, 7, 3, 1, 2])).toEqual({ best: 3, lastDay: 8, lastRun: 2 });
  });

  it('currentStreak', () => {
    const s = streakOf([1, 2, 3, 7, 8]);
    expect(currentStreak(s, 8)).toBe(2);
    expect(currentStreak(s, 9)).toBe(2);
    expect(currentStreak(s, 10)).toBe(0);
    expect(currentStreak(streakOf([]), 1)).toBe(0);
  });

  it('STREAK_CASES on the TS rule', () => {
    const names = STREAK_CASES.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    // the cases the SQL and fake tests rely on
    expect(STREAK_CASES.some((c) => c.banned)).toBe(true);
    expect(STREAK_CASES.some((c) => c.runs.some((r) => r.hidden))).toBe(true);
    expect(STREAK_CASES.some((c) => c.runs.some((r) => r.held) && c.runs.every((r) => r.held))).toBe(true);
    expect(STREAK_CASES.some((c) => new Set(c.runs.map((r) => r.day)).size < c.runs.length)).toBe(true);
    for (const c of STREAK_CASES) {
      const days = c.banned ? [] : c.runs.filter((r) => !r.hidden).map((r) => r.day);
      expect(streakOf(days), c.name).toEqual(c.want);
    }
  });
});
