import { describe, expect, it } from 'vitest';
import type { SeasonPodium } from '../../account/backend';
import { BOARDS, type Board } from '../../account/boards';
import { seasonsView } from './seasons';

const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };
const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };
const FLICKS15: Board = { drill: 'flicks', durationMs: 15000 };

function row(month: string, board: Board, rank: 1 | 2 | 3, handle = `p${rank}`): SeasonPodium {
  return { month, board, rank, userId: `00000000-0000-4000-8000-00000000000${rank}`, handle, avatarUrl: null, score: 100 - rank };
}

describe('seasonsView', () => {
  it('newest month first, labelled', () => {
    const view = seasonsView([row('2026-12', GRID30, 1), row('2027-01', GRID30, 1), row('2026-12', GRID30, 2)]);
    expect(view.map((s) => [s.month, s.label])).toEqual([
      ['2027-01', 'Jan 2027'],
      ['2026-12', 'Dec 2026'],
    ]);
  });

  it('boards in BOARDS order, a board with two places keeps two, a board with none is left out', () => {
    // Given out of order: the later board and the later place first.
    const view = seasonsView([row('2026-12', FLICKS15, 1), row('2026-12', GRID30, 2, 'second'), row('2026-12', GRID30, 1, 'first')]);
    expect(view).toHaveLength(1);
    const labels = view[0].boards.map((b) => b.label);
    expect(labels).toEqual(['Gridshot 30 s', 'Flicks 15 s']);
    expect(BOARDS.findIndex((b) => b.drill === 'gridshot' && b.durationMs === 30000)).toBeLessThan(BOARDS.findIndex((b) => b.drill === 'flicks' && b.durationMs === 15000));
    expect(view[0].boards[0].places.map((p) => [p.rank, p.handle])).toEqual([
      [1, 'first'],
      [2, 'second'],
    ]);
    expect(view[0].boards.some((b) => b.board.durationMs === GRID60.durationMs)).toBe(false);
  });

  it('no rows, no seasons', () => {
    expect(seasonsView([])).toEqual([]);
  });

  it('a row whose month is no season is left out, never thrown on', () => {
    expect(seasonsView([row('2026-13', GRID30, 1), row('nope', GRID30, 1), row('2026-11', GRID30, 1)])).toEqual([]);
  });
});
