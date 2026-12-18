import { describe, expect, it } from 'vitest';
import type { BestRow, SeasonPodium } from '../../account/backend';
import { BOARDS, type Board } from '../../account/boards';
import { getGame, sensFromCm360, formatSens } from '../../sens';
import { CLUSTERS_CAP_MS } from '../../sim';
import type { RecentRow } from '../../account/backend';
import { BADGES } from '../../account/badges';
import { labelCaseOk } from '../copy';
import { badgeLines, badgeTip, bestPlacement, bestsGrid, firstBoard, heatmapCells, heatmapMonths, heatmapSince, playedLabel, profileSeasons, setupRows } from './logic';

// 2026-12-04 is a Friday.
const FRIDAY = new Date('2026-12-04T15:30:00.000Z');

function best(board: Board, over: Partial<BestRow> = {}): BestRow {
  return { board, rank: 12, total: 400, runId: `${board.drill}-${board.durationMs}`, score: 1000, accuracy: 0.9, cm360: 34, at: '2026-11-02T10:00:00.000Z', hasLog: true, ...over };
}

describe('heatmapCells', () => {
  it('has 53 columns of 7, Monday first, the last holding today and nothing after it', () => {
    const cells = heatmapCells([], FRIDAY);
    expect(cells).toHaveLength(369);
    const cols = new Set(cells.map((c) => c.col));
    expect(cols.size).toBe(53);
    const last = cells.filter((c) => c.col === 52);
    expect(last.map((c) => c.row)).toEqual([0, 1, 2, 3, 4]);
    expect(last[0].day).toBe('2026-11-30');
    expect(last[4].day).toBe('2026-12-04');
    expect(cells[0]).toMatchObject({ day: heatmapSince(FRIDAY), col: 0, row: 0 });
    expect(new Date(`${cells[0].day}T00:00:00Z`).getUTCDay()).toBe(1);
  });

  it('starts 52 weeks before the Monday of today', () => {
    expect(heatmapSince(FRIDAY)).toBe('2025-12-01');
    // A Monday's own column holds one cell; a Sunday's seven.
    expect(heatmapCells([], new Date('2026-11-30T12:00:00.000Z')).filter((c) => c.col === 52)).toHaveLength(1);
    expect(heatmapCells([], new Date('2026-12-06T23:59:59.000Z'))).toHaveLength(371);
  });

  it('at Eastern 10 pm Monday (03:00Z Tuesday) the last cell is the Eastern Monday', () => {
    const cells = heatmapCells([], new Date('2026-12-15T03:00:00.000Z'));
    expect(cells[cells.length - 1].day).toBe('2026-12-14');
    expect(heatmapSince(new Date('2026-12-15T03:00:00.000Z'))).toBe('2025-12-15');
  });

  it('371 consecutive cells hold 371 distinct dates across the 2027-03-14 spring-forward', () => {
    const cells = heatmapCells([], new Date('2027-03-21T20:00:00.000Z'));
    expect(cells).toHaveLength(371);
    expect(new Set(cells.map((c) => c.day)).size).toBe(371);
    for (let i = 1; i < cells.length; i++) expect(Date.parse(`${cells[i].day}T00:00:00Z`) - Date.parse(`${cells[i - 1].day}T00:00:00Z`)).toBe(86_400_000);
  });

  it('levels runs per day: 0, 1-2, 3-5, 6-10, 11 or more', () => {
    const counts = [0, 1, 2, 3, 5, 6, 10, 11];
    const days = counts.map((runs, i) => ({ day: `2026-11-${String(i + 10).padStart(2, '0')}`, runs }));
    const cells = heatmapCells(days, FRIDAY);
    const level = (day: string) => cells.find((c) => c.day === day)!.level;
    expect(days.map((d) => level(d.day))).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
    expect(cells.find((c) => c.day === '2026-11-13')!.runs).toBe(3);
  });

  it('ignores a day outside the window', () => {
    const cells = heatmapCells(
      [
        { day: '2025-11-30', runs: 4 },
        { day: '2026-12-05', runs: 4 },
      ],
      FRIDAY,
    );
    expect(cells.every((c) => c.runs === 0)).toBe(true);
    expect(cells).toHaveLength(369);
  });
});

describe('heatmapCells at the year edges', () => {
  it('ends on 2026-12-31, a Thursday', () => {
    const cells = heatmapCells([{ day: '2026-12-31', runs: 2 }], new Date('2026-12-31T23:59:59.999Z'));
    expect(cells).toHaveLength(52 * 7 + 4);
    expect(cells.at(-1)).toMatchObject({ day: '2026-12-31', col: 52, row: 3, runs: 2, level: 1 });
    expect(cells[0].day).toBe('2025-12-29');
  });

  it('ends on 2027-01-01, a Friday, across the new year', () => {
    const cells = heatmapCells([{ day: '2026-12-28', runs: 7 }], new Date('2027-01-01T12:00:00.000Z'));
    expect(cells).toHaveLength(369);
    expect(cells[0].day).toBe(heatmapSince(new Date('2027-01-01T12:00:00.000Z')));
    expect(cells[0].day).toBe('2025-12-29');
    const last = cells.filter((c) => c.col === 52);
    expect(last.map((c) => c.day)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']);
    expect(last[0].level).toBe(3);
  });

  it('ends on 2028-02-29, a leap day and a Tuesday', () => {
    const cells = heatmapCells([{ day: '2028-02-29', runs: 11 }], new Date('2028-02-29T12:00:00.000Z'));
    expect(cells).toHaveLength(52 * 7 + 2);
    expect(cells.at(-1)).toMatchObject({ day: '2028-02-29', col: 52, row: 1, level: 4 });
    expect(cells[0].day).toBe('2027-03-01');
    // Every day appears once, in order.
    expect(new Set(cells.map((c) => c.day)).size).toBe(cells.length);
    expect(cells.map((c) => c.day)).toEqual([...cells.map((c) => c.day)].sort());
  });
});

describe('heatmapMonths', () => {
  it('labels a column whose Monday opens a new month, not one too close to the next', () => {
    const months = heatmapMonths(heatmapCells([], FRIDAY));
    // 2025-12-01 is a Monday: december opens the first column; the last column's Monday is 2026-11-30.
    expect(months[0]).toEqual({ col: 0, label: 'dec' });
    expect(months.map((m) => m.label)).toEqual(['dec', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov']);
    // The first Monday of january 2026 is the 5th: column 5.
    expect(months[1]).toEqual({ col: 5, label: 'jan' });
    // Starting mid-month, the first label is left out when the next comes within 3 columns.
    const late = heatmapMonths(heatmapCells([], new Date('2026-12-24T00:00:00.000Z')));
    // Its first Monday is 2025-12-22 and january's first is the 5th, two columns on: december goes.
    expect(late[0]).toEqual({ col: 2, label: 'jan' });
  });
});

describe('bestsGrid', () => {
  it('places every board: the six timed drills by 15, 30 and 60, and clusters', () => {
    const timed = ['gridshot', 'flicks', 'precision', 'tracking', 'switchtrack', 'switchflick'] as const;
    const boards: Board[] = [...timed.flatMap((drill) => [15000, 30000, 60000].map((durationMs) => ({ drill, durationMs }))), { drill: 'clusters', durationMs: CLUSTERS_CAP_MS }];
    const rows = boards.map((b) => best(b));
    const g = bestsGrid([...rows].reverse());
    expect(g.rows.map((r) => r.drill)).toEqual([...timed]);
    for (const r of g.rows) {
      expect(r.cells.map((c) => c?.board)).toEqual([15000, 30000, 60000].map((durationMs) => ({ drill: r.drill, durationMs })));
    }
    expect(g.clusters?.board).toEqual({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS });
  });

  it('the boards have every board the grid places', () => {
    for (const b of BOARDS) expect(bestsGrid([best(b)]).rows.some((r) => r.cells.some((c) => c !== null)) || bestsGrid([best(b)]).clusters !== null).toBe(true);
  });

  it('leaves gaps null', () => {
    const g = bestsGrid([best({ drill: 'flicks', durationMs: 60000 })]);
    expect(g.rows[1].cells.map((c) => c !== null)).toEqual([false, false, true]);
    expect(g.rows[0].cells).toEqual([null, null, null]);
    expect(g.clusters).toBeNull();
  });
});

describe('setupRows', () => {
  it('lists mouse, dpi and cm/360 without a game, each row keyed, its label lowercase', () => {
    expect(setupRows({ mouse: 'viper', dpi: 1600, cm360: 34, gameId: null })).toEqual([
      { key: 'mouse', label: 'mouse', value: 'viper' },
      { key: 'dpi', label: 'dpi', value: '1600' },
      { key: 'cm/360', label: 'cm/360', value: '34.0' },
    ]);
  });

  it('shows the player’s mouse name as typed, and the sentence-case default Mouse as mouse', () => {
    expect(setupRows({ mouse: 'Logitech G Pro X', dpi: 800, cm360: 34, gameId: null })[0].value).toBe('Logitech G Pro X');
    expect(setupRows({ mouse: 'Mouse', dpi: 800, cm360: 34, gameId: null })[0].value).toBe('mouse');
    expect(setupRows({ mouse: 'mouse', dpi: 800, cm360: 34, gameId: null })[0].value).toBe('mouse');
  });

  it('adds game and sens with a known game', () => {
    const valorant = getGame('valorant')!;
    expect(setupRows({ mouse: 'viper', dpi: 800, cm360: 34, gameId: 'valorant' })).toEqual([
      { key: 'mouse', label: 'mouse', value: 'viper' },
      { key: 'dpi', label: 'dpi', value: '800' },
      { key: 'cm/360', label: 'cm/360', value: '34.0' },
      { key: 'game', label: 'game', value: 'Valorant' },
      { key: 'sens', label: 'sens', value: formatSens(sensFromCm360(valorant, 34, 800)) },
    ]);
    expect(setupRows({ mouse: 'viper', dpi: 800, cm360: 34, gameId: 'nope' }).map((r) => r.key)).toEqual(['mouse', 'dpi', 'cm/360']);
  });

  it('marks a percent sens; nothing without a setup', () => {
    const fortnite = getGame('fortnite')!;
    const rows = setupRows({ mouse: 'm', dpi: 800, cm360: 30, gameId: 'fortnite' });
    expect(rows.find((r) => r.key === 'sens')!.value).toBe(`${formatSens(sensFromCm360(fortnite, 30, 800))}%`);
    expect(setupRows(null)).toEqual([]);
  });
});

describe('header and readout labels', () => {
  it('prints time played as h:mm:ss always', () => {
    expect(playedLabel(0)).toBe('0:00:00');
    expect(playedLabel(1_107_400)).toBe('0:18:27');
    expect(playedLabel(43_449_000)).toBe('12:04:09');
    expect(playedLabel(Number.NaN)).toBe('0:00:00');
  });

  it('picks the best placement: lowest rank, then the bigger board', () => {
    const [a, b, c] = BOARDS;
    expect(bestPlacement([])).toBeNull();
    expect(bestPlacement([best(a, { rank: 9 }), best(b, { rank: 3, total: 50 }), best(c, { rank: 3, total: 90 })])?.board).toEqual(c);
  });
});

describe('firstBoard', () => {
  const recent = (board: Board, held: boolean): RecentRow => ({ runId: 'r', board, score: 1, accuracy: 1, cm360: 30, at: '2026-12-01T00:00:00.000Z', hasLog: false, held });
  it('opens on the newest run that is not held, else the best placement, else gridshot 30 s', () => {
    const [a, b, c] = BOARDS;
    expect(firstBoard([], [recent(a, true), recent(b, false)])).toEqual(b);
    expect(firstBoard([best(c, { rank: 2 }), best(a, { rank: 5 })], [recent(a, true)])).toEqual(c);
    expect(firstBoard([], [])).toEqual({ drill: 'gridshot', durationMs: 30000 });
  });
});

describe('profileSeasons', () => {
  const ME = '00000000-0000-4000-8000-000000000001';
  const OTHER = '00000000-0000-4000-8000-000000000002';
  const pod = (month: string, board: Board, rank: 1 | 2 | 3, userId = ME): SeasonPodium => ({ month, board, rank, userId, handle: 'me', avatarUrl: null, score: 10 });
  const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };
  const FLICKS15: Board = { drill: 'flicks', durationMs: 15000 };
  const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };

  it('the player’s places newest season first, then in BOARDS order, as season, board and place', () => {
    const rows = [pod('2026-12', GRID60, 1), pod('2027-01', FLICKS15, 3), pod('2026-12', GRID30, 2, OTHER), pod('2026-12', GRID30, 2)];
    expect(profileSeasons(rows, ME).map((l) => l.text)).toEqual(['jan 2027 · flicks 15 s · #3', 'dec 2026 · gridshot 30 s · #2', 'dec 2026 · gridshot 60 s · #1']);
    expect(profileSeasons(rows, ME).map((l) => l.rank)).toEqual([3, 2, 1]);
    expect(new Set(profileSeasons(rows, ME).map((l) => l.key)).size).toBe(3);
  });

  it('a player with #1 on gridshot 60 in Dec 2026 and #3 on flicks 15 in Jan 2027', () => {
    const rows = [pod('2026-12', GRID60, 1), pod('2027-01', FLICKS15, 3)];
    expect(profileSeasons(rows, ME).map((l) => l.text)).toEqual(['jan 2027 · flicks 15 s · #3', 'dec 2026 · gridshot 60 s · #1']);
  });

  it('other players’ rows are left out; none is []', () => {
    expect(profileSeasons([pod('2026-12', GRID60, 1, OTHER)], ME)).toEqual([]);
    expect(profileSeasons([], ME)).toEqual([]);
  });

  it('a row whose month is no season is left out', () => {
    expect(profileSeasons([pod('2026-13', GRID60, 1), pod('x', GRID60, 1), pod('2026-11', GRID60, 1)], ME)).toEqual([]);
  });
});

describe('badgeTip', () => {
  const AT = '2026-12-09T18:30:00.000Z';
  const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };
  const FLICKS60: Board = { drill: 'flicks', durationMs: 60000 };

  it('the tip is three lines: the name, what it is for, the day it was earned', () => {
    expect(badgeLines({ id: 'beta', at: AT, boards: [], backfill: false })).toEqual(['beta tester', 'joined before 2027', 'earned 2026-12-09']);
    expect(badgeTip({ id: 'beta', at: AT, boards: [], backfill: false })).toBe('beta tester · joined before 2027 · earned 2026-12-09');
  });

  it('#1 names its boards', () => {
    expect(badgeLines({ id: 'first', at: AT, boards: [GRID30, FLICKS60], backfill: false })).toEqual(['#1', 'on gridshot 30 s, flicks 60 s', 'earned 2026-12-09']);
  });

  it('a badge the launch backfill gave says earned by that day, not a false exact one', () => {
    expect(badgeLines({ id: 'beta', at: AT, boards: [], backfill: true })[2]).toBe('earned by 2026-12-09');
    expect(badgeTip({ id: 'first', at: AT, boards: [GRID30], backfill: true })).toBe('#1 · on gridshot 30 s · earned by 2026-12-09');
  });

  it('the supporter badge names its tier: 1+, 6+ or 24+ months; without one (or 0), the first', () => {
    const s = { id: 'supporter' as const, at: AT, boards: [], backfill: false };
    expect(badgeLines({ ...s, tier: 1 })).toEqual(['supporter · 1+ months', 'helped keep aimVer running', 'earned 2026-12-09']);
    expect(badgeTip({ ...s, tier: 2 })).toBe('supporter · 6+ months · helped keep aimVer running · earned 2026-12-09');
    expect(badgeLines({ ...s, tier: 3 })[0]).toBe('supporter · 24+ months');
    expect(badgeLines(s)[0]).toBe('supporter · 1+ months');
    expect(badgeLines({ ...s, tier: 0 })[0]).toBe('supporter · 1+ months');
  });

  it('a #1 with no board read says what it is for', () => {
    expect(badgeLines({ id: 'first', at: AT, boards: [], backfill: false })[1]).toBe('on an all-time board');
  });

  it("every badge's tip is a lowercase label with no full stop outside a number", () => {
    for (const b of BADGES) {
      for (const backfill of [false, true]) {
        const tip = badgeTip({ id: b.id, at: AT, boards: b.id === 'first' ? [GRID30, FLICKS60] : [], backfill });
        expect(labelCaseOk(tip), tip).toBe(true);
        expect(tip, tip).not.toMatch(/\.(?!\d)|!|\?|;/);
        expect(tip, tip).toMatch(new RegExp(`^${b.name.replace('#', '\\#')} · .+ · earned (by )?\\d{4}-\\d{2}-\\d{2}$`));
      }
    }
  });
});
