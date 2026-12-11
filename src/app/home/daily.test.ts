import { describe, expect, it } from 'vitest';
import type { DailyMe } from '../../account/backend';
import type { DailyToday } from '../../daily/def';
import { labelCaseOk } from '../copy';
import { DASH } from '../components/dash';
import { dailyCardView, type DailyCardView } from './daily';

const TODAY: DailyToday = { number: 12, date: '2026-12-12', drill: 'gridshot', durationMs: 30000, twist: 'shrinking', seed: 7 };
const row = (rank: number, score: number) => ({
  rank,
  userId: 'u',
  handle: 'me',
  avatarUrl: null,
  country: null,
  runId: 'r',
  score,
  accuracy: 1,
  cm360: 30,
  at: '2026-12-12T10:00:00.000Z',
  hasLog: false,
  badge: null,
  nameColour: null,
  badgeTier: null,
});
const ME: DailyMe = { own: { row: row(3, 8450), total: 41 }, streak: { best: 9, lastDay: 11, lastRun: 4 } };

/** Every text the card shows. */
function texts(v: DailyCardView): string[] {
  return [v.title, ...v.tags, v.best, v.bestLabel, v.rank ?? '', v.rankLabel ?? '', v.prompt ?? '', ...(v.streak ? [v.streak.current, v.streak.best, 'streak', 'best streak'] : [])].filter((t) => t !== '');
}

describe('dailyCardView', () => {
  it('signed in, with a rank and a streak: the number, drill, length and twist; the best and rank; the streak alive since yesterday', () => {
    const v = dailyCardView(TODAY, ME, 8000, true)!;
    expect(v.title).toBe('daily #12');
    expect(v.drill).toBe('gridshot');
    expect(v.tags).toEqual(['gridshot', '30 s', 'shrinking targets']);
    expect(v.best).toBe('8450');
    expect(v.rank).toBe('#3 of 41');
    expect(v.rankLabel).toBe('rank 3 of 41');
    expect(v.streak).toEqual({ current: '4', best: '9' });
    expect(v.prompt).toBeNull();
  });
  it('signed in and not on the board yet: the device best, no rank, the streak', () => {
    const v = dailyCardView(TODAY, { own: null, streak: { best: 2, lastDay: 5, lastRun: 2 } }, null, true)!;
    expect(v.best).toBe(DASH);
    expect(v.rank).toBeNull();
    // a streak whose last day is before yesterday is over
    expect(v.streak).toEqual({ current: '0', best: '2' });
  });
  it('signed in while the own read is out or failed: dashes, never the prompt', () => {
    const v = dailyCardView(TODAY, null, 7000, true)!;
    expect(v.best).toBe('7000');
    expect(v.streak).toEqual({ current: DASH, best: DASH });
    expect(v.prompt).toBeNull();
  });
  it('signed out: the prompt in place of the streak, and the device best', () => {
    const v = dailyCardView({ ...TODAY, drill: 'flicks', durationMs: 60000, twist: 'mirrored' }, null, 3.456, false)!;
    expect(v.tags).toEqual(['flicks', '60 s', 'mirrored aim']);
    expect(v.best).toBe('3.46');
    expect(v.rank).toBeNull();
    expect(v.streak).toBeNull();
    expect(v.prompt).toBe('sign in for the leaderboard and streak');
  });
  it('signed in without a handle: the prompt to claim one', () => {
    const v = dailyCardView(TODAY, null, null, false, true)!;
    expect(v.streak).toBeNull();
    expect(v.prompt).toBe('claim a handle for the leaderboard and streak');
    expect(labelCaseOk(v.prompt!)).toBe(true);
  });
  it('loading: the card in its place with dashes', () => {
    const v = dailyCardView('loading', null, null, true)!;
    expect(v.title).toBe('daily');
    expect(v.drill).toBeNull();
    expect(v.best).toBe(DASH);
  });
  it('no daily, or a failed read: no card', () => {
    expect(dailyCardView(null, null, null, true)).toBeNull();
    expect(dailyCardView('failed', ME, 1, true)).toBeNull();
  });
  it('every text passes labelCaseOk', () => {
    for (const v of [dailyCardView(TODAY, ME, 1, true)!, dailyCardView(TODAY, null, null, false)!, dailyCardView('loading', null, null, false)!])
      for (const t of texts(v)) expect(labelCaseOk(t), t).toBe(true);
  });
});
