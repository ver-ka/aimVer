import type { BoardRow } from '../../account/backend';
import { BOARDS, PAGE_SIZE, boardSegments, topLabel, type Board } from '../../account/boards';
import type { Period } from '../../account/periods';
import { isSwitchDrill, type DrillId } from '../../sim';
import { DASH } from '../components/dash';
import { drillName } from '../copy';
import { runLabel } from '../play/result/stats';
import type { RunSummary } from '../../store';

// The leaderboards page's URLs and cells. Pure; no DOM. The URL is the page's whole state:
// `/leaderboards/<drill>/<length>?period=week&page=2`, all time and page 1 left out.

/** Each period as its switch reads. */
export const PERIOD_NAME: Readonly<Record<Period, string>> = { all: 'all time', month: 'this month', week: 'this week', today: 'today' };

/** A failed read's word, where it stands alone beside its retry. */
export const ERROR_TEXT: Readonly<Record<'offline' | 'failed', string>> = { offline: 'offline', failed: 'failed' };

/** A board as shown: `gridshot 30 s`, `clusters 150 kills`. */
export function boardName(b: Board): string {
  return `${drillName(b.drill)} ${runLabel(b.drill, b.durationMs)}`;
}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A short month's name, `jan`, for its number from 1. */
export function monthName(m: number): string {
  return MONTH_NAMES[m - 1];
}

/** A season as shown: `dec 2026` for `2026-12`. */
export function seasonName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${monthName(m)} ${y}`;
}

/** A run's page: `/run/<user id>/<run id>`, each part encoded. */
export function runHref(userId: string, runId: string): string {
  return `/run/${encodeURIComponent(userId)}/${encodeURIComponent(runId)}`;
}

/** A board's URL at a period and page. */
export function boardHref(b: Board, p: Period, page = 1): string {
  const q = new URLSearchParams();
  if (p !== 'all') q.set('period', p);
  if (page > 1) q.set('page', String(page));
  const query = q.toString();
  return `/leaderboards/${boardSegments(b).join('/')}${query === '' ? '' : `?${query}`}`;
}

/**
 * The leaderboards' paths prerendered as static files: the bare one and each drill alone (both at the
 * stored length, known in the browser), and each board.
 */
export function prerenderedBoards(): { board: string[] }[] {
  const drills = [...new Set(BOARDS.map((b) => b.drill))];
  return [{ board: [] }, ...drills.map((d) => ({ board: [d] })), ...BOARDS.map((b) => ({ board: boardSegments(b) }))];
}

/** A page number from the URL: a whole number from 1 as written (no sign, no leading zero), else 1. */
export function pageOf(v: string | null): number {
  if (v === null || !/^[1-9]\d*$/.test(v)) return 1;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : 1;
}

/** Pages a board of `total` players fills: at least 1. */
export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** The signed-in player's row to pin under the table: theirs when it is not among the page's rows. */
export function pinned(rows: readonly BoardRow[], own: { row: BoardRow; total: number } | null): { row: BoardRow; total: number } | null {
  if (own === null || rows.some((r) => r.userId === own.row.userId)) return null;
  return own;
}

/**
 * The unit a table prints beside a drill's bare scores (compactScore): flicks' `bits/s`, the switching drills'
 * `kills`; none for points, nor for tracking (its % is in the figure).
 */
export function tableUnit(drill: DrillId): string {
  return drill === 'flicks' ? 'bits/s' : isSwitchDrill(drill) ? 'kills' : '';
}

/** The accuracy cell: tracking has none (`-`); else `93.4%` (switchtrack's: held on a target / held). */
export function accCell(drill: DrillId, accuracy: number): string {
  return drill === 'tracking' ? DASH : `${(accuracy * 100).toFixed(1)}%`;
}

/** `top n%` beside a rank on the all-time board only (a shorter period has none), else null. */
export function ownTop(period: Period, rank: number, total: number): string | null {
  return period === 'all' ? topLabel(rank, total) : null;
}

/**
 * Whether a verified run of this device is on `board`, so the board shown reads again: its drill and
 * length (any length for clusters, a race to a count), and not a daily run (on the daily's board) or a
 * funbox run (on none).
 */
export function boardRunMatches(board: Board, run: Pick<RunSummary, 'drill' | 'durationMs' | 'daily' | 'twist'>): boolean {
  if (run.daily !== undefined || run.twist !== undefined) return false;
  return run.drill === board.drill && (board.drill === 'clusters' || run.durationMs === board.durationMs);
}
