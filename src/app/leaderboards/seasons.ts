import type { SeasonPodium } from '../../account/backend';
import { BOARDS } from '../../account/boards';
import { isSeason, seasonLabel } from '../../account/periods';
import { boardLabel } from '../u/logic';

// The past seasons page's view of the podium rows. Pure; no DOM.

export interface SeasonBoardView { board: SeasonPodium['board']; label: string; places: { rank: 1 | 2 | 3; handle: string; userId: string }[] }
export interface SeasonView { month: string; label: string; boards: SeasonBoardView[] }

/**
 * The podium rows grouped by season, newest first: each season's boards in BOARDS order (a board
 * with no place is left out), each board's places by rank. A row whose month is no season is left out.
 */
export function seasonsView(rows: readonly SeasonPodium[]): SeasonView[] {
  const months = [...new Set(rows.map((r) => r.month).filter((m) => isSeason(m)))].sort().reverse();
  return months.map((month) => ({
    month,
    label: seasonLabel(month),
    boards: BOARDS.flatMap((board) => {
      const places = rows
        .filter((r) => r.month === month && r.board.drill === board.drill && r.board.durationMs === board.durationMs)
        .sort((a, b) => a.rank - b.rank)
        .map((r) => ({ rank: r.rank, handle: r.handle, userId: r.userId }));
      return places.length === 0 ? [] : [{ board, label: boardLabel(board), places }];
    }),
  }));
}
