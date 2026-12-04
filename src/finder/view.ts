import { formatSens, getGame, isValidPositive, sensFromCm360, type GameDef } from '../sens';
import type { EdgeSide, FinderEstimate, FinderState, SensRow } from './estimate';
import { DAYS_GOAL, daysText } from './setup';

// What the finder's start and result screens show, as text: labels and numbers only, no sentences.

/** The player's context: the game (for the in-game value), the mouse's dpi, and the current cm/360. */
export interface PlayerContext {
  gameId: string | null;
  dpi: number;
  cm360: number;
}

/** A range as shown: an open end is the tested bound, marked (`<22.0` low, `>52.0` high). */
export interface RangeText {
  low: string;
  high: string;
  lowOpen: boolean;
  highOpen: boolean;
}

export interface InGameView {
  /** The game's name, lowercase. */
  game: string;
  /** `%` for games that show their sens as a percent, else empty. */
  unit: string;
  /** The value to set (found only). */
  value: string | null;
  /** The range in in-game sens, ascending (more cm/360 is less sens, so the ends swap). */
  range: RangeText | null;
  /** An edge result: the sens past the tested end, `<0.250` or `>0.410`. */
  bound: RangeText | null;
}

export interface SensRowView {
  cm: string;
  throughput: string;
  corrections: string;
  overshoot: string;
  clickSpeed: string;
  best: boolean;
  /** One of its blocks in the latest session was flagged bad by the estimate (and kept at half weight in it). */
  flagged: boolean;
  /** Throughput against the row's neighbours, 0 (lowest) to 1 (highest): the size of its mark. */
  mark: number;
}

export interface FinderResultView {
  state: FinderState;
  edge: EdgeSide | null;
  /**
   * What a flat result offers: `keep` the current cm/360 (it lies in the flat range, where values
   * perform about the same), or the `nearest` end of that range. Null for found and edge.
   */
  pick: 'keep' | 'nearest' | null;
  /** Found: the estimate; flat: the kept or nearest value; cm/360. */
  value: string | null;
  /** Found and flat: the 80% range, cm/360. */
  range: RangeText | null;
  /** Edge: the tested end the best lies past, cm/360, marked open on that side. */
  bound: RangeText | null;
  inGame: InGameView | null;
  /** Sessions pooled into this estimate. */
  sessions: number;
  /** `days 1 / 3` while the pooled sessions span fewer than three local calendar days, else null. */
  days: string | null;
  /** Shown beside the state while `days` shows: the estimate is not yet spread over three days. */
  early: boolean;
  /** A pooled session was played without raw input. */
  rawOff: boolean;
  actions: { use: boolean; again: boolean; continue: boolean };
  /** What `use` sets cm/360 to: the estimate or nearest end to 0.1, as settings show it, or the kept value as it is. */
  useCm360: number | null;
  rows: SensRowView[];
}

export function fmtCm(v: number): string {
  return Number.isFinite(v) ? v.toFixed(1) : '-';
}

/** The settings' in-game sens format (formatSens), or `-`. */
export function fmtSens(v: number): string {
  return Number.isFinite(v) ? formatSens(v) : '-';
}

/** cm/360 rounded to the 0.1 the settings show. */
export function roundCm(v: number): number {
  return Math.round(v * 10) / 10;
}

function gameOf(ctx: PlayerContext): GameDef | null {
  if (ctx.gameId === null || !isValidPositive(ctx.dpi)) return null;
  return getGame(ctx.gameId) ?? null;
}

function sensAt(game: GameDef, cm: number, dpi: number): number {
  return isValidPositive(cm) ? sensFromCm360(game, cm, dpi) : NaN;
}

/** The in-game sens at `cm360` for the player's game and mouse, or null without a game. */
export function inGameSens(ctx: PlayerContext, cm360: number): string | null {
  const game = gameOf(ctx);
  return game ? fmtSens(sensAt(game, cm360, ctx.dpi)) : null;
}

/** The player's game name, lowercase, or `none`. */
export function gameName(gameId: string | null): string {
  const game = gameId === null ? undefined : getGame(gameId);
  return game ? game.name.toLowerCase() : 'none';
}

function fmtNum(v: number, digits: number): string {
  return Number.isFinite(v) ? v.toFixed(digits) : '-';
}

/**
 * The diagnostics row: one entry per tested cm/360, ascending, as sensRows gives them. `flaggedCm`, when
 * given, says which values carry a flag (else each row's own count does).
 */
export function rowViews(rows: readonly SensRow[], flaggedCm: ReadonlySet<number> | null = null): SensRowView[] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of rows) {
    if (!Number.isFinite(r.throughput)) continue;
    lo = Math.min(lo, r.throughput);
    hi = Math.max(hi, r.throughput);
  }
  return rows.map((r) => ({
    cm: fmtCm(r.cm360),
    throughput: fmtNum(r.throughput, 2),
    corrections: fmtNum(r.corrections, 2),
    overshoot: Number.isFinite(r.overshootShare) ? String(Math.round(100 * r.overshootShare)) : '-',
    clickSpeed: Number.isFinite(r.clickSpeed) ? String(Math.round(r.clickSpeed)) : '-',
    best: r.best,
    flagged: flaggedCm ? flaggedCm.has(r.cm360) : r.flagged > 0,
    mark: hi > lo && Number.isFinite(r.throughput) ? (r.throughput - lo) / (hi - lo) : 1,
  }));
}

/**
 * The values whose blocks in the latest pooled session the estimate flagged: the dots then match the
 * weights the fit used (the latest session's blocks are the last of `est.blocks`).
 */
function latestFlags(est: FinderEstimate): Set<number> {
  let last = -1;
  for (const b of est.blocks) last = Math.max(last, b.session);
  const out = new Set<number>();
  for (const b of est.blocks) if (b.session === last && b.flagged) out.add(b.cm360);
  return out;
}

/**
 * What a flat result offers: the current cm/360 when it lies in the range (an open end reaches past
 * the tested bound), else the nearer end, to 0.1.
 */
function flatPick(est: FinderEstimate, current: number): { pick: 'keep' | 'nearest'; cm360: number } {
  const above = !est.highOpen && current > est.high;
  const below = !est.lowOpen && current < est.low;
  if (!above && !below) return { pick: 'keep', cm360: current };
  return { pick: 'nearest', cm360: roundCm(above ? est.high : est.low) };
}

/**
 * The result screen. Actions: `use` for found (the estimate) and flat (keep the current value, or the
 * nearer end of the flat range); never for edge. `again` for found, and for an edge that cannot move
 * further (the next session repeats the set at the bound); `continue` for flat (refine) and for an
 * edge that can still move.
 */
/** The pooled sessions' setup marks (see poolSetup); without them the result shows neither mark. */
export interface PoolMarks {
  days: number;
  rawOff: boolean;
}

const NO_MARKS: PoolMarks = { days: DAYS_GOAL, rawOff: false };

export function resultView(
  est: FinderEstimate, rows: readonly SensRow[], ctx: PlayerContext, sessions: number, marks: PoolMarks = NO_MARKS,
): FinderResultView {
  const game = gameOf(ctx);
  const found = est.state === 'found';
  const edge = est.state === 'edge';
  const range: RangeText | null = edge ? null : { low: fmtCm(est.low), high: fmtCm(est.high), lowOpen: est.lowOpen, highOpen: est.highOpen };
  const slower = est.edge === 'slower';
  const bound: RangeText | null = edge
    ? slower
      ? { low: '', high: fmtCm(est.testedMax), lowOpen: false, highOpen: true }
      : { low: fmtCm(est.testedMin), high: '', lowOpen: true, highOpen: false }
    : null;
  const flat = est.state === 'flat' && isValidPositive(ctx.cm360) ? flatPick(est, ctx.cm360) : null;
  const useCm360 = found ? roundCm(est.cm360) : flat ? flat.cm360 : null;
  let inGame: InGameView | null = null;
  if (game) {
    const s = (cm: number) => fmtSens(sensAt(game, cm, ctx.dpi));
    inGame = {
      game: game.name.toLowerCase(),
      unit: game.sensIsPercent ? '%' : '',
      value: useCm360 === null ? null : s(useCm360),
      // More cm/360 is less in-game sens: the cm range's high end is the sens range's low end.
      range: range === null ? null : { low: s(est.high), high: s(est.low), lowOpen: est.highOpen, highOpen: est.lowOpen },
      bound: edge
        ? slower
          ? { low: s(est.testedMax), high: '', lowOpen: true, highOpen: false }
          : { low: '', high: s(est.testedMin), lowOpen: false, highOpen: true }
        : null,
    };
  }
  return {
    state: est.state,
    edge: est.edge,
    pick: flat ? flat.pick : null,
    value: useCm360 === null ? null : fmtCm(useCm360),
    range,
    bound,
    inGame,
    sessions,
    days: daysOf(marks.days),
    early: daysText(marks.days) !== null,
    rawOff: marks.rawOff,
    actions: { use: useCm360 !== null, again: found || (edge && !est.canContinue), continue: est.state === 'flat' || (edge && est.canContinue) },
    useCm360,
    rows: rowViews(rows, latestFlags(est)),
  };
}

function daysOf(days: number): string | null {
  const t = daysText(days);
  return t === null ? null : `days ${t}`;
}

export interface FinderStartView {
  cm360: string;
  game: string;
  /** The current in-game sens, or null without a game. */
  inGame: string | null;
  sessions: number;
  /** The latest pooled session's result: its state and, when found, its value. */
  estimate: { state: FinderState; edge: EdgeSide | null; value: string | null } | null;
  /** `1 / 3` while the pooled sessions span fewer than three local calendar days (and at least one), else null. */
  days: string | null;
  /** The input's raw support (`raw on` / `raw off`), or null before it is known. */
  raw: 'raw on' | 'raw off' | null;
}

/**
 * The start screen: current cm/360 and game, sessions played, the current estimate if any, the pooled
 * sessions' days (`pooledDays`), and whether raw input is on (`raw`, null before the input exists).
 */
export function startView(
  cm360: number, ctx: PlayerContext, sessions: number, latest: FinderEstimate | null, pooledDays = 0, raw: boolean | null = null,
): FinderStartView {
  return {
    cm360: fmtCm(cm360),
    game: gameName(ctx.gameId),
    inGame: inGameSens(ctx, cm360),
    sessions,
    estimate: latest ? { state: latest.state, edge: latest.edge, value: latest.state === 'found' ? fmtCm(roundCm(latest.cm360)) : null } : null,
    days: daysText(pooledDays),
    raw: raw === null ? null : raw ? 'raw on' : 'raw off',
  };
}
