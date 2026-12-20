import { describe, expect, it } from 'vitest';
import type { BoardRow } from '../../account/backend';
import { BOARDS, parseBoard } from '../../account/boards';
import { CLUSTERS_CAP_MS } from '../../sim';
import { labelCaseOk } from '../copy';
import { ERROR_TEXT, PERIOD_NAME, accCell, boardHref, boardName, boardRunMatches, pageCount, ownTop, pageOf, pinned, prerenderedBoards, seasonName, tableUnit } from './logic';

describe('boardRunMatches', () => {
  it('a run of the board\'s drill and length; any clusters run for clusters; never a daily or funbox run', () => {
    expect(boardRunMatches(grid30, { drill: 'gridshot', durationMs: 30000 })).toBe(true);
    expect(boardRunMatches(grid30, { drill: 'gridshot', durationMs: 60000 })).toBe(false);
    expect(boardRunMatches(grid30, { drill: 'tracking', durationMs: 30000 })).toBe(false);
    expect(boardRunMatches({ drill: 'clusters', durationMs: 1 }, { drill: 'clusters', durationMs: 2 })).toBe(true);
    // a daily run of the same drill and length goes on the daily's board, a funbox run on none
    expect(boardRunMatches(grid30, { drill: 'gridshot', durationMs: 30000, daily: 3 })).toBe(false);
    expect(boardRunMatches(grid30, { drill: 'gridshot', durationMs: 30000, twist: 'mirror' } as never)).toBe(false);
  });
});

const grid30 = { drill: 'gridshot', durationMs: 30000 } as const;

function row(rank: number, userId = `u${rank}`): BoardRow {
  return { rank, userId, handle: `p${rank}`, avatarUrl: null, country: null, runId: `r${rank}`, score: 1000 - rank, accuracy: 0.9, cm360: 34, at: '2026-12-01T10:00:00.000Z', hasLog: false, badge: null, nameColour: null, badgeTier: null };
}

describe('boardHref', () => {
  it('leaves out all time and page 1', () => {
    expect(boardHref(grid30, 'all')).toBe('/leaderboards/gridshot/30');
    expect(boardHref(grid30, 'all', 1)).toBe('/leaderboards/gridshot/30');
  });

  it('names the period, then the page', () => {
    expect(boardHref({ drill: 'flicks', durationMs: 60000 }, 'week')).toBe('/leaderboards/flicks/60?period=week');
    expect(boardHref({ drill: 'precision', durationMs: 15000 }, 'today', 2)).toBe('/leaderboards/precision/15?period=today&page=2');
    expect(boardHref(grid30, 'all', 3)).toBe('/leaderboards/gridshot/30?page=3');
  });

  it('gives clusters its kill count', () => {
    expect(boardHref({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS }, 'all')).toBe('/leaderboards/clusters/150');
  });
});

describe('pageOf', () => {
  it('reads a whole number from 1, else 1', () => {
    expect(pageOf('2')).toBe(2);
    expect(pageOf('17')).toBe(17);
    for (const v of ['0', 'x', '', '-1', '1.5', '02', '2e3', ' 2', '99999999999999999999', null]) expect(pageOf(v)).toBe(1);
  });
});

describe('pageCount', () => {
  it('is at least 1, then one per 100 players', () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(1)).toBe(1);
    expect(pageCount(100)).toBe(1);
    expect(pageCount(101)).toBe(2);
    expect(pageCount(200)).toBe(2);
    expect(pageCount(201)).toBe(3);
  });
});

describe('pinned', () => {
  const rows = [row(1), row(2), row(3)];

  it('is the own row when it is not among the rows', () => {
    const own = { row: row(105), total: 118 };
    expect(pinned(rows, own)).toBe(own);
    expect(pinned([], own)).toBe(own);
  });

  it('is null when the own row is among the rows, or there is none', () => {
    expect(pinned(rows, { row: row(2), total: 118 })).toBeNull();
    expect(pinned(rows, null)).toBeNull();
  });
});

describe('ownTop', () => {
  it('is top n% on the all-time board of 20 or more', () => {
    expect(ownTop('all', 2, 20)).toBe('top 10%');
  });

  it('is null on another period, under 20 players or past half', () => {
    expect(ownTop('week', 2, 20)).toBeNull();
    expect(ownTop('month', 2, 20)).toBeNull();
    expect(ownTop('today', 2, 20)).toBeNull();
    expect(ownTop('all', 2, 19)).toBeNull();
    expect(ownTop('all', 15, 20)).toBeNull();
  });
});

describe('accCell', () => {
  it('is `-` for tracking, else a percentage to one place', () => {
    expect(accCell('tracking', 0)).toBe('-');
    expect(accCell('tracking', 0.9)).toBe('-');
    expect(accCell('gridshot', 0.934)).toBe('93.4%');
    expect(accCell('flicks', 1)).toBe('100.0%');
    expect(accCell('clusters', 0)).toBe('0.0%');
    // switch tracking's accuracy is held on a target over held
    expect(accCell('switchtrack', 0.734)).toBe('73.4%');
    expect(accCell('switchflick', 0.9)).toBe('90.0%');
  });
});

describe('tableUnit', () => {
  it('bits/s for flicks, kills for switch tracking, none for points or tracking', () => {
    expect(tableUnit('flicks')).toBe('bits/s');
    expect(tableUnit('switchtrack')).toBe('kills');
    expect(tableUnit('switchflick')).toBe('kills');
    for (const d of ['gridshot', 'precision', 'tracking', 'clusters'] as const) expect(tableUnit(d)).toBe('');
  });
});

describe('the switching boards', () => {
  it('named in words with their length', () => {
    expect(boardName({ drill: 'switchtrack', durationMs: 30000 })).toBe('switch tracking 30 s');
    expect(boardName({ drill: 'switchflick', durationMs: 15000 })).toBe('switch flicking 15 s');
    expect(labelCaseOk(boardName({ drill: 'switchflick', durationMs: 60000 }))).toBe(true);
  });

  it('a run matches its drill and length', () => {
    const st30 = { drill: 'switchtrack', durationMs: 30000 } as const;
    expect(boardRunMatches(st30, { drill: 'switchtrack', durationMs: 30000 })).toBe(true);
    expect(boardRunMatches(st30, { drill: 'switchtrack', durationMs: 60000 })).toBe(false);
    expect(boardRunMatches(st30, { drill: 'switchflick', durationMs: 30000 })).toBe(false);
  });
});

describe('prerenderedBoards', () => {
  it('is the bare path, each drill alone and each board, every one a board the page shows', () => {
    const paths = prerenderedBoards().map((p) => `/leaderboards/${p.board.join('/')}`.replace(/\/$/, ''));
    expect(paths.slice(0, 8)).toEqual(['/leaderboards', '/leaderboards/gridshot', '/leaderboards/flicks', '/leaderboards/precision', '/leaderboards/tracking', '/leaderboards/clusters', '/leaderboards/switchtrack', '/leaderboards/switchflick']);
    for (const b of BOARDS) expect(paths).toContain(boardHref(b, 'all'));
    expect(paths).toHaveLength(8 + BOARDS.length);
    for (const p of prerenderedBoards()) expect(parseBoard(p.board, 30000)).not.toBeNull();
  });
});

describe('labels', () => {
  it('names a board by its drill name and length', () => {
    expect(boardName({ drill: 'gridshot', durationMs: 30000 })).toBe('gridshot 30 s');
    expect(boardName({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS })).toBe('clusters 150 kills');
  });

  it('names each period, a season and an error in lowercase', () => {
    expect(PERIOD_NAME).toEqual({ all: 'all time', month: 'this month', week: 'this week', today: 'today' });
    expect(seasonName('2026-12')).toBe('dec 2026');
    expect(seasonName('2027-01')).toBe('jan 2027');
    expect(ERROR_TEXT).toEqual({ offline: 'offline', failed: 'failed' });
    for (const t of [...Object.values(PERIOD_NAME), ...Object.values(ERROR_TEXT), seasonName('2027-05'), ...BOARDS.map(boardName)]) {
      expect(labelCaseOk(t), t).toBe(true);
    }
  });
});
