import { getGame, isValidPositive, sensFromCm360, type GameDef } from '../sens';
import type { EdgeSide, FinderEstimate, FinderState, SensRow } from './estimate';

// What the finder's start and result screens show, as text: labels and numbers only, no sentences.

/** The player's context: the game (for the in-game value) and the mouse's dpi. */
export interface PlayerContext {
  gameId: string | null;
  dpi: number;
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
  /** Any of its blocks flagged as bad (kept at half weight). */
  flagged: boolean;
  /** Throughput against the row's neighbours, 0 (lowest) to 1 (highest): the size of its mark. */
  mark: number;
}

export interface FinderResultView {
  state: FinderState;
  edge: EdgeSide | null;
  /** Found: the estimate, cm/360. */
  value: string | null;
  /** Found and flat: the 80% range, cm/360. */
  range: RangeText | null;
  /** Edge: the tested end the best lies past, cm/360, marked open on that side. */
  bound: RangeText | null;
  inGame: InGameView | null;
  /** Sessions pooled into this estimate. */
  sessions: number;
  actions: { use: boolean; again: boolean; continue: boolean };
  /** What `use` sets cm/360 to: the estimate to 0.1, as settings show it. */
  useCm360: number | null;
  rows: SensRowView[];
}

export function fmtCm(v: number): string {
  return Number.isFinite(v) ? v.toFixed(1) : '-';
}

/** The settings' in-game sens format: three decimals, trailing zeros trimmed. */
export function fmtSens(v: number): string {
  return Number.isFinite(v) ? String(Number(v.toFixed(3))) : '-';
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

/** The diagnostics row: one entry per tested cm/360, ascending, as sensRows gives them. */
export function rowViews(rows: readonly SensRow[]): SensRowView[] {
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
    flagged: r.flagged > 0,
    mark: hi > lo && Number.isFinite(r.throughput) ? (r.throughput - lo) / (hi - lo) : 1,
  }));
}

/**
 * The result screen. Actions: `use` only for a found result (flat and edge have no value to trust);
 * `again` for found, and for an edge that cannot move further (the next session repeats the set at the
 * bound); `continue` for flat (refine) and for an edge that can still move.
 */
export function resultView(est: FinderEstimate, rows: readonly SensRow[], ctx: PlayerContext, sessions: number): FinderResultView {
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
  const useCm360 = found ? roundCm(est.cm360) : null;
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
    value: useCm360 === null ? null : fmtCm(useCm360),
    range,
    bound,
    inGame,
    sessions,
    actions: { use: found, again: found || (edge && !est.canContinue), continue: est.state === 'flat' || (edge && est.canContinue) },
    useCm360,
    rows: rowViews(rows),
  };
}

export interface FinderStartView {
  cm360: string;
  game: string;
  /** The current in-game sens, or null without a game. */
  inGame: string | null;
  sessions: number;
  /** The latest pooled session's result: its state and, when found, its value. */
  estimate: { state: FinderState; edge: EdgeSide | null; value: string | null } | null;
}

/** The start screen: current cm/360 and game, sessions played, and the current estimate if any. */
export function startView(cm360: number, ctx: PlayerContext, sessions: number, latest: FinderEstimate | null): FinderStartView {
  return {
    cm360: fmtCm(cm360),
    game: gameName(ctx.gameId),
    inGame: inGameSens(ctx, cm360),
    sessions,
    estimate: latest ? { state: latest.state, edge: latest.edge, value: latest.state === 'found' ? fmtCm(roundCm(latest.cm360)) : null } : null,
  };
}
