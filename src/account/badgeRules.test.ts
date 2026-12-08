import { describe, expect, it } from 'vitest';
import type { RunSummary } from '../store/history';
import { BADGE_CASES } from './badgeCases';
import { badgesDue, longestStreak, rankAwards, ruleRunOf, type RuleRun } from './badgeRules';
import { BADGES, RUN_BOUND } from './badges';
import { BOARDS, isBoard, type Board } from './boards';
import type { FakeRun } from './fake/state';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const board = (drill: Board['drill'], durationMs: number): Board => BOARDS.find((b) => b.drill === drill && b.durationMs === durationMs)!;

describe('longestStreak', () => {
  it('counts consecutive UTC days, duplicates once', () => {
    expect(longestStreak([])).toBe(0);
    expect(longestStreak(['2026-12-01'])).toBe(1);
    expect(longestStreak(['2026-12-01', '2026-12-01', '2026-12-02'])).toBe(2);
    expect(longestStreak(['2026-12-01', '2026-12-03'])).toBe(1);
    expect(longestStreak(['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'])).toBe(7);
    expect(longestStreak(['2026-12-03', '2026-12-01', '2026-12-02', '2026-12-10'])).toBe(3);
  });
});

describe('BADGE_CASES', () => {
  it('every shared case', () => {
    for (const c of BADGE_CASES) expect(badgesDue(c.createdAt, c.runs).map((a) => a.badge), c.name).toEqual(c.want);
  });

  it('fit the runs table checks, so the SQL test can insert them', () => {
    expect(new Set(BADGE_CASES.map((c) => c.name)).size).toBe(BADGE_CASES.length);
    for (const c of BADGE_CASES) {
      expect(new Date(c.createdAt).toISOString(), c.name).toBe(c.createdAt);
      expect(new Set(c.runs.map((r) => r.id)).size, c.name).toBe(c.runs.length);
      for (const r of c.runs) {
        expect(r.id, c.name).toMatch(UUID);
        expect(new Date(r.at).toISOString(), c.name).toBe(r.at);
        expect(isBoard(r), `${c.name}: ${r.drill} ${r.durationMs}`).toBe(true);
        expect(Number.isInteger(r.playedMs) && r.playedMs >= 0 && r.playedMs <= r.durationMs && r.durationMs <= 600000, c.name).toBe(true);
        expect(Number.isFinite(r.accuracy), c.name).toBe(true);
      }
    }
  });

  it('between them earn every badge the rules can give', () => {
    const due = new Set(BADGE_CASES.flatMap((c) => c.want));
    for (const id of ['beta', 'time-1h', 'runs-100', 'streak-7', 'streak-30', 'all-rounder', 'perfect']) expect(due.has(id as never), id).toBe(true);
  });
});

describe('badgesDue', () => {
  const run = (over: Partial<RuleRun>): RuleRun => ({
    id: '00000000-0000-4000-8000-000000000001', at: '2027-03-01T10:00:00.000Z', drill: 'gridshot', durationMs: 60000,
    playedMs: 60000, accuracy: 1, verified: true, held: false, hidden: false, ...over,
  });

  it('perfect lists every perfect run with its board; other badges carry no runs', () => {
    const a = run({ id: '00000000-0000-4000-8000-000000000001' });
    const b = run({ id: '00000000-0000-4000-8000-000000000002', drill: 'precision' });
    const c = run({ id: '00000000-0000-4000-8000-000000000003', accuracy: 0.5 });
    const due = badgesDue('2026-06-01T00:00:00.000Z', [a, b, c]);
    expect(due).toEqual([
      { badge: 'perfect', runs: [{ runId: a.id, board: board('gridshot', 60000) }, { runId: b.id, board: board('precision', 60000) }] },
      { badge: 'beta', runs: [] },
    ]);
  });

  it('reads createdAt as a time, not as text', () => {
    expect(badgesDue('2026-12-31T23:59:59Z', []).map((a) => a.badge)).toEqual(['beta']);
    expect(badgesDue('2027-01-01T00:00:00Z', [])).toEqual([]);
  });

  it('never gives dev, supporter or a rank badge', () => {
    const all = BADGE_CASES.flatMap((c) => badgesDue(c.createdAt, c.runs).map((a) => a.badge));
    for (const id of ['dev', 'supporter', 'first', 'top10', 'podium']) expect(all).not.toContain(id);
  });
});

describe('rankAwards', () => {
  const b = board('flicks', 30000);
  const id = '00000000-0000-4000-8000-0000000000aa';

  it('first and top10 at 1, top10 to 10, none after', () => {
    expect(rankAwards(1, b, id)).toEqual([
      { badge: 'first', runs: [{ runId: id, board: b }] },
      { badge: 'top10', runs: [{ runId: id, board: b }] },
    ]);
    expect(rankAwards(2, b, id)).toEqual([{ badge: 'top10', runs: [{ runId: id, board: b }] }]);
    expect(rankAwards(10, b, id)).toEqual([{ badge: 'top10', runs: [{ runId: id, board: b }] }]);
    expect(rankAwards(11, b, id)).toEqual([]);
    expect(rankAwards(0, b, id)).toEqual([]);
  });

  it('only run-bound badges carry runs', () => {
    expect(RUN_BOUND).toEqual(['first', 'top10', 'podium', 'perfect']);
    for (const id of RUN_BOUND) expect(BADGES.some((x) => x.id === id)).toBe(true);
  });
});

describe('ruleRunOf', () => {
  const summary: RunSummary = {
    id: '00000000-0000-4000-8000-0000000000bb', at: '2026-12-02T08:00:00.000Z', drill: 'clusters', durationMs: 120000,
    seed: 1, score: 10, hits: 10, shots: 12, accuracy: 0.83, mouseId: 'm', mouseName: 'm', dpi: 800, cm360: 30,
    gameId: null, raw: true, rules: 1,
  };
  const fake = (over: Partial<RunSummary>, flags: Partial<FakeRun> = {}): FakeRun => ({
    summary: { ...summary, ...over }, verified: true, held: false, hidden: false, logPath: null,
    userId: '00000000-0000-4000-8000-0000000000cc', updatedAt: summary.at, ...flags,
  });

  it('reads played time as the database does: when it ended, else its length', () => {
    expect(ruleRunOf(fake({ endedAtMs: 90000 }))).toEqual({
      id: summary.id, at: summary.at, drill: 'clusters', durationMs: 120000, playedMs: 90000, accuracy: 0.83,
      verified: true, held: false, hidden: false,
    });
    expect(ruleRunOf(fake({})).playedMs).toBe(120000);
    expect(ruleRunOf(fake({}, { verified: false, held: true, hidden: true }))).toMatchObject({ verified: false, held: true, hidden: true });
  });
});
