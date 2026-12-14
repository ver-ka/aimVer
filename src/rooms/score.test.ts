import { describe, expect, it } from 'vitest';
import { MATCH_CASES, PLACE_CASES, PLACE_STANDING_CASES, matchOver, matchWinners, placeRound, standingsOf } from './score';

describe('room scoring', () => {
  it('PLACE_CASES on the TS rule', () => {
    for (const c of PLACE_CASES) expect(placeRound(c.rows, c.rosterSize), c.name).toEqual(c.want);
  });

  it('PLACE_STANDING_CASES on the TS rule: standing first, then score', () => {
    for (const c of PLACE_STANDING_CASES) expect(placeRound(c.rows, c.rosterSize), c.name).toEqual(c.want);
  });

  it('MATCH_CASES on the TS rule', () => {
    for (const c of MATCH_CASES) {
      const results = c.rounds.flatMap((r) => placeRound(r.rows, r.rosterSize));
      const standings = standingsOf(results, c.members);
      expect(standings, c.name).toEqual(c.want.standings);
      expect(matchOver(c.match, c.rounds.length, standings), c.name).toBe(c.want.over);
      expect(matchWinners(c.match, c.rounds.length, standings), c.name).toEqual(c.want.winners);
    }
  });

  it('standings order: wins, then points, then best', () => {
    const r = (userId: string, place: number, points: number, score: number) => ({ userId, status: 'ok' as const, score, place, points });
    const s = standingsOf([r('a', 2, 5, 900), r('b', 1, 1, 100), r('c', 2, 5, 950), r('d', 2, 5, 950), r('e', 3, 6, 10)], ['e', 'd', 'c', 'b', 'a']);
    expect(s.map((x) => x.userId)).toEqual(['b', 'e', 'c', 'd', 'a']);
    expect(standingsOf([], ['z', 'y'])).toEqual([
      { userId: 'y', wins: 0, points: 0, best: 0 },
      { userId: 'z', wins: 0, points: 0, best: 0 },
    ]);
  });

  it('a match not over has no winners', () => {
    expect(matchWinners('one', 0, [{ userId: 'a', wins: 0, points: 0, best: 0 }])).toEqual([]);
    expect(matchWinners('ft3', 2, [{ userId: 'a', wins: 2, points: 2, best: 9 }])).toEqual([]);
  });
});
