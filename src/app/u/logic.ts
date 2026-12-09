import type { BestRow, RecentRow, SeasonPodium } from '../../account/backend';
import { badgeDef, type EarnedBadge } from '../../account/badges';
import { BOARD_LENGTHS, BOARDS, type Board } from '../../account/boards';
import { isSeason, utcDay } from '../../account/periods';
import type { FinderCard, SetupCard } from '../../account/profile';
import { historyWord } from '../../finder/view';
import { formatSens, getGame, sensFromCm360 } from '../../sens';
import type { DrillId } from '../../sim';
import { formatCm360, mouseLabel } from '../settings/logic';
import { boardName, monthName, seasonName } from '../leaderboards/logic';

// The profile page's numbers, from the account's public reads alone. Pure; no DOM. Dates are UTC
// days through utcDay (pre-flight S15: one helper for every `yyyy-mm-dd`).

/** A section's read on the page: loading, failed, or its data. */
export type Part<T> = { state: 'loading' } | { state: 'failed' } | { state: 'ok'; data: T };

const DAY_MS = 86_400_000;
const WEEKS = 53;

export type Level = 0 | 1 | 2 | 3 | 4;
export interface HeatCell {
  day: string;
  runs: number;
  level: Level;
  col: number;
  row: number;
}

function levelOf(runs: number): Level {
  if (runs <= 0) return 0;
  if (runs <= 2) return 1;
  if (runs <= 5) return 2;
  if (runs <= 10) return 3;
  return 4;
}

/** Midnight UTC of the Monday 52 weeks before today's Monday. */
function firstMs(today: Date): number {
  const day = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const sinceMonday = (today.getUTCDay() + 6) % 7;
  return day - (sinceMonday + (WEEKS - 1) * 7) * DAY_MS;
}

/** The first cell's day: the Monday 52 weeks before the Monday of `today` (UTC). */
export function heatmapSince(today: Date): string {
  return utcDay(firstMs(today));
}

/**
 * 53 columns of 7 (Monday first, UTC), the last column holding `today`; days after today are left
 * out. level: 0 for 0 runs, 1 for 1-2, 2 for 3-5, 3 for 6-10, 4 for 11 or more.
 */
export function heatmapCells(days: readonly { day: string; runs: number }[], today: Date): HeatCell[] {
  const runs = new Map(days.map((d) => [d.day, d.runs]));
  const start = firstMs(today);
  const last = utcDay(today.getTime());
  const out: HeatCell[] = [];
  for (let i = 0; i < WEEKS * 7; i++) {
    const day = utcDay(start + i * DAY_MS);
    if (day > last) break;
    const n = runs.get(day) ?? 0;
    out.push({ day, runs: n, level: levelOf(n), col: Math.floor(i / 7), row: i % 7 });
  }
  return out;
}

/** A month label needs this many columns before the next one. */
const MONTH_COLS = 3;

/** A label for each column whose Monday falls in a new month; the first is dropped when the next is too close. */
export function heatmapMonths(cells: readonly HeatCell[]): { col: number; label: string }[] {
  const out: { col: number; label: string }[] = [];
  let prev = -1;
  for (const c of cells) {
    if (c.row !== 0) continue;
    const m = Number(c.day.slice(5, 7)) - 1;
    if (m !== prev) out.push({ col: c.col, label: monthName(m + 1) });
    prev = m;
  }
  if (out.length > 1 && out[1].col - out[0].col < MONTH_COLS) out.shift();
  return out;
}

const TIMED: readonly DrillId[] = ['gridshot', 'flicks', 'precision', 'tracking'];

/** The bests by board: the four timed drills by 15, 30 and 60 s (null where none), and clusters' one. */
export function bestsGrid(rows: readonly BestRow[]): { rows: { drill: DrillId; cells: (BestRow | null)[] }[]; clusters: BestRow | null } {
  const at = (drill: DrillId, ms: number | null) => rows.find((r) => r.board.drill === drill && (ms === null || r.board.durationMs === ms)) ?? null;
  return {
    rows: TIMED.map((drill) => ({ drill, cells: BOARD_LENGTHS.map((ms) => at(drill, ms)) })),
    clusters: at('clusters', null),
  };
}

/** The finder's latest result on the card: a number only for a found best (a flat or edge result's stored number is not an answer). */
function finderWords(f: FinderCard): string {
  // after the number the history word reads on in lowercase: `34.0 best found`
  if (f.state === 'found') return `${formatCm360(f.cm360)} ${historyWord('found', null).toLowerCase()}`;
  return f.state === 'flat' ? historyWord('flat', null) : 'best outside the tested range';
}

export type SetupKey = 'mouse' | 'dpi' | 'cm/360' | 'game' | 'sens' | 'finder';
export interface SetupRow { key: SetupKey; label: string; value: string }

const SETUP_LABEL: Readonly<Record<SetupKey, string>> = { mouse: 'mouse', dpi: 'dpi', 'cm/360': 'cm/360', game: 'game', sens: 'sens', finder: 'finder' };
const row = (key: SetupKey, value: string): SetupRow => ({ key, label: SETUP_LABEL[key], value });

/**
 * The setup card's rows: mouse (the player's own name, the sentence-case default `Mouse` as `mouse`), dpi,
 * cm/360, then game and in-game sens with a known game, then the finder's latest result
 * (`34.0 best found`, `no clear best`, `best outside the tested range`). Empty when the player shows neither.
 */
export function setupRows(setup: SetupCard | null, finder: FinderCard | null): SetupRow[] {
  const out: SetupRow[] = [];
  if (setup) {
    out.push(row('mouse', mouseLabel(setup.mouse)), row('dpi', String(setup.dpi)), row('cm/360', formatCm360(setup.cm360)));
    const game = setup.gameId === null ? undefined : getGame(setup.gameId);
    if (game) {
      const sens = sensFromCm360(game, setup.cm360, setup.dpi);
      out.push(row('game', game.name), row('sens', `${formatSens(sens)}${game.sensIsPercent ? '%' : ''}`));
    }
  }
  if (finder) out.push(row('finder', finderWords(finder)));
  return out;
}

/** Time played, always `h:mm:ss`: `0:18:27`, `12:04:09`. */
export function playedLabel(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}



/** The player's best all-time placement: the lowest rank, then the most players on the board, then the first listed; null unranked. */
export function bestPlacement(rows: readonly BestRow[]): BestRow | null {
  let best: BestRow | null = null;
  for (const r of rows) if (best === null || r.rank < best.rank || (r.rank === best.rank && r.total > best.total)) best = r;
  return best;
}

/** The graph opens on the board last played (a held run aside), else the best-placed one, else gridshot 30 s. */
export function firstBoard(bests: readonly BestRow[], recent: readonly RecentRow[]): Board {
  const played = recent.find((r) => !r.held);
  if (played) return played.board;
  return bestPlacement(bests)?.board ?? { drill: 'gridshot', durationMs: 30000 };
}

/** One of a player's season finishes as a line of the profile's seasons section. */
export interface SeasonLine { key: string; text: string; rank: 1 | 2 | 3 }

/** The player's podium places, newest season first, then in BOARDS order: `dec 2026 · gridshot 60 s · #1`. Rows whose month is no season are left out. */
export function profileSeasons(rows: readonly SeasonPodium[], userId: string): SeasonLine[] {
  const order = (r: SeasonPodium) => BOARDS.findIndex((b) => b.drill === r.board.drill && b.durationMs === r.board.durationMs);
  return rows
    .filter((r) => r.userId === userId && isSeason(r.month))
    .sort((a, b) => (a.month === b.month ? order(a) - order(b) : a.month < b.month ? 1 : -1))
    .map((r) => ({ key: `${r.month}|${r.board.drill}|${r.board.durationMs}`, text: `${seasonName(r.month)} · ${boardName(r.board)} · #${r.rank}`, rank: r.rank }));
}

/**
 * A badge's tooltip in three lines: its name, what it is for, when it was earned (`7-day streak`,
 * `ranked runs 7 days in a row`, `earned 2026-12-09`); a #1 names its boards (`on gridshot 30 s,
 * flicks 60 s`), the name above it saying the rest. One the launch backfill gave was stamped at launch, not when it was earned: `earned by
 * <launch day>`.
 */
export function badgeLines(b: EarnedBadge): [name: string, about: string, when: string] {
  const about = b.id === 'first' && b.boards.length > 0 ? `on ${b.boards.map(boardName).join(', ')}` : badgeDef(b.id).about;
  return [badgeDef(b.id).name, about, `earned ${b.backfill ? 'by ' : ''}${utcDay(b.at)}`];
}

/** The tooltip on one line (`7-day streak · ranked runs 7 days in a row · earned 2026-12-09`). */
export function badgeTip(b: EarnedBadge): string {
  return badgeLines(b).join(' · ');
}
