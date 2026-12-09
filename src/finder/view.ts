import { gameLabel } from '../app/copy';
import { dateLabel } from '../app/history/logic';
import { formatSens, getGame, isValidPositive, sensFromCm360, type GameDef } from '../sens';
import type { FinderSession } from '../store/finder';
import { activeMouse, type Settings } from '../store/settings';
import { FINDER_RULES } from './block';
import type { EdgeSide, FinderEstimate, FinderState, SensRow } from './estimate';
import { pooledSessions } from './flow';
import { poolKeyOf, poolMarks, samePool, type PoolKey } from './setup';

// What the finder's dashboard and result screens show, as text: short plain lowercase phrases
// (each starts with a capital), no sentences. The longer ones show as one-line hints (at most 64 characters).

/** Pooled sessions after which a flat result reads as no real difference; before it, as not enough data yet. */
export const ENOUGH_SESSIONS = 4;

/**
 * What a result offers to set. `keep`: the current cm/360. `nearest`: the nearer end of the range.
 * `peak`: the estimate, for a flat result whose range is closed on both sides. `edge`: the tested end an
 * edge result points past.
 */
export type PickKind = 'keep' | 'nearest' | 'peak' | 'edge';

/** The words that explain a result: one headline, the word before the value, why, and how far along. */
export interface ResultWords {
  headline: string;
  /** Before the value: `keep` or `try` (flat, and an edge that offers a value), `slower than` or `faster than` (an edge with none); none for found. */
  valueWord: 'keep' | 'try' | 'slower than' | 'faster than' | null;
  reason: string;
  /** How much more playing would sharpen it; null when nothing more is needed. */
  progress: string | null;
}

/** `1 session`, `3 sessions`. */
export function sessionsLabel(n: number): string {
  return `${n} session${n === 1 ? '' : 's'}`;
}

/**
 * The words of a result from its state, the edge side, what the result offers (`pick`) and how many
 * sessions are pooled into it. `canExtend` is false for an edge whose tested end is already at the slowest or fastest
 * sens the finder allows (the next session would repeat the set, so no progress is promised). One rule for the result, the dashboard and home's finder card.
 */
export function resultWords(state: FinderState, edge: EdgeSide | null, pick: PickKind | null, sessions: number, canExtend = true): ResultWords {
  if (state === 'found') {
    return { headline: 'best sens found', valueWord: null, reason: sessions === 1 ? 'your scores peak here in 1 session' : `your scores peak here across ${sessions} sessions`, progress: null };
  }
  if (state === 'edge') {
    const side = edge === 'faster' ? 'faster' : 'slower';
    return {
      headline: `your best is ${side}`,
      valueWord: pick === null ? (side === 'faster' ? 'faster than' : 'slower than') : pick === 'keep' ? 'keep' : 'try',
      reason: `the ${side === 'faster' ? 'fastest' : 'slowest'} sens tested scored best`,
      progress: canExtend ? `the next session tests ${side} sens` : null,
    };
  }
  const yet = sessions < ENOUGH_SESSIONS;
  const near = pick === 'nearest' || pick === 'peak';
  return {
    headline: yet ? 'no clear best yet' : 'no clear difference',
    valueWord: pick === null ? null : near ? 'try' : 'keep',
    reason: yet
      ? near ? 'your sens is outside the range that scored best so far' : 'the sens values tested scored about the same so far'
      : near ? 'your sens is just outside the range that scores best for you' : 'any sens in this range scores about the same for you',
    progress: yet ? `session ${sessions} of about ${ENOUGH_SESSIONS}` : null,
  };
}

/** A history row's result, and the public profile's (which does not know the side of an edge). */
export function historyWord(state: FinderState, edge: EdgeSide | null): string {
  if (state === 'found') return 'best found';
  if (state === 'flat') return 'no clear best';
  return edge === 'slower' ? 'slower' : edge === 'faster' ? 'faster' : 'best out of range';
}

/** The dashboard's three lines before the first session. */
export const HOW_IT_WORKS: readonly string[] = [
  'a 5 minute test at 5 hidden sens values',
  'the sens changes between rounds on purpose',
  'about 4 sessions to find your best sens',
];

/** What the score table's rows mean. */
export const SCORE_HELP: readonly { key: string; text: string }[] = [
  { key: 'throughput', text: 'speed and accuracy together · higher is better' },
  { key: 'corrections', text: 'extra adjustments before the click · lower is better' },
  { key: 'overshoot', text: 'flicks that went past the target · lower is better' },
  { key: 'click', text: 'crosshair speed at the click · lower is steadier' },
];

/** The turn check's instruction line, over the `turned` and `goal` readout: the distance is the player's cm/360. */
export function turnInstruction(cm360: number): string {
  return `move the mouse ${fmtCm(cm360)} cm · you should turn once`;
}

/** The turn check's why, a second small line under the instruction. */
export const TURN_WHY = 'this checks your dpi setting';

/** The dashboard's line beside the dash when sessions exist but none pooled at the current setup (dpi and game). */
export const NO_POOLED_SESSIONS = 'no sessions with this setup yet';

/** The turn check's two answers, on its keys line and its paused screen. */
export const TURN_ANSWERS = { matches: 'it matches', differs: 'it does not' } as const;

/** The turn check's paused screen heading (a lost lock). */
export const TURN_PAUSED_HEADING = 'turn check';

/**
 * The screen after `it does not`: the heading, the line, the extra line when raw input was not available
 * for the check, and the one settings link. The player moves their own cm/360, so only a wrong dpi (or
 * mouse acceleration, without raw input) can make the turn miss.
 */
export const FIX_SETUP = {
  heading: 'fix your setup',
  line: 'the turn did not match so your dpi setting is off',
  rawOff: 'raw input was off here so acceleration can also change the turn',
  dpi: 'dpi settings',
} as const;

/** The player's context: the game (for the in-game value), the mouse's dpi, and the current cm/360. */
export interface PlayerContext {
  gameId: string | null;
  dpi: number;
  cm360: number;
}

/** The player's context from the settings: their game, the active mouse's dpi and their cm/360. */
export function playerContext(s: Settings): PlayerContext {
  return { gameId: s.gameId, dpi: activeMouse(s).dpi, cm360: s.cm360 };
}

/** The finder's current estimate and what it is drawn from. */
export interface CurrentEstimate {
  /** The settings' setup: the active mouse's dpi and the game. */
  key: PoolKey;
  /** The sessions that pool now: pooledSessions of `key` (current rules, complete, the newest POOLED_SESSIONS), oldest first. */
  pool: FinderSession[];
  /** The newest pooled session's stored result: null with no such session, or when it has none. */
  result: FinderEstimate | null;
}

/**
 * The current estimate of the settings' setup: the newest pooled session's stored result, never a
 * refit. The one rule of the finder's dashboard, home's finder card and the public profile's finder
 * card, so the three show the same result. `sessions` oldest first, as the store lists them.
 */
export function currentEstimate(sessions: readonly FinderSession[], s: Settings): CurrentEstimate {
  const key = poolKeyOf({ dpi: activeMouse(s).dpi, gameId: s.gameId });
  const pool = pooledSessions(sessions, key);
  return { key, pool, result: pool.length > 0 ? pool[pool.length - 1].result : null };
}

/** A range as shown: an open end is the tested bound, marked (`<22.0` low, `>52.0` high). */
export interface RangeText {
  low: string;
  high: string;
  lowOpen: boolean;
  highOpen: boolean;
}

/** A range in words: a range open at an end says so (`up to 45.9`, `25.2 and up`, `wider than 18.7 – 62.0`), never signs. */
export function rangeText(r: RangeText): string {
  if (r.lowOpen && r.highOpen) return `wider than ${r.low} – ${r.high}`;
  if (r.lowOpen) return `up to ${r.high}`;
  if (r.highOpen) return `${r.low} and up`;
  return `${r.low} – ${r.high}`;
}

export interface InGameView {
  /** The game's name, as it writes it (`Valorant`). */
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
  /** What a flat or edge result offers (`PickKind`, see estimateValue). Null for found. */
  pick: PickKind | null;
  /** Found: the estimate; flat and edge: the offered value; cm/360. */
  value: string | null;
  /** Found and flat: the 80% range, cm/360. */
  range: RangeText | null;
  /** Edge: the tested end the best lies past, cm/360, marked open on that side. */
  bound: RangeText | null;
  inGame: InGameView | null;
  /** Sessions pooled into this estimate. */
  sessions: number;
  /** The headline, value word, reason and progress line (resultWords). */
  words: ResultWords;
  /** A pooled session was played without raw input. */
  rawOff: boolean;
  /** `use this sens` (found and flat), and `next session`: always, its plan centred where this result points. */
  actions: { use: boolean; next: boolean };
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

/**
 * How the player's game labels an in-game value: its name and its sens unit (`%` for a game that shows
 * its sens as a percent, else empty); null without a game. The result, the dashboard and home's finder card.
 */
export function inGameLabel(ctx: PlayerContext): { game: string; unit: string } | null {
  const game = gameOf(ctx);
  return game ? { game: game.name, unit: game.sensIsPercent ? '%' : '' } : null;
}

/** The in-game sens at `cm360` for the player's game and mouse, or null without a game. */
export function inGameSens(ctx: PlayerContext, cm360: number): string | null {
  const game = gameOf(ctx);
  return game ? fmtSens(sensAt(game, cm360, ctx.dpi)) : null;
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
 * the tested bound). Outside it, the estimate when the range is closed on both sides (`peak`: the fit
 * peaks inside it, so the peak is bracketed), else the nearer end (only the direction is known), to 0.1.
 * `bracket` false never offers the estimate (an edge at the bound: its estimate is the bound itself).
 */
function flatPick(est: FinderEstimate, current: number, bracket = true): { pick: 'keep' | 'nearest' | 'peak'; cm360: number } {
  const above = !est.highOpen && current > est.high;
  const below = !est.lowOpen && current < est.low;
  if (!above && !below) return { pick: 'keep', cm360: current };
  if (bracket && !est.lowOpen && !est.highOpen) return { pick: 'peak', cm360: roundCm(est.cm360) };
  return { pick: 'nearest', cm360: roundCm(above ? est.high : est.low) };
}

/**
 * What an edge result offers: the tested end the best lies past (the closest tested value to it), so the
 * player moves that way before the next session. A player already at or past that end keeps theirs. At
 * the slowest or fastest sens the finder allows there is nothing further to test, and the result reads
 * like a flat one: keep inside the range, else its nearer end.
 */
function edgePick(est: FinderEstimate, current: number): { pick: 'keep' | 'nearest' | 'edge'; cm360: number } {
  if (!est.canContinue) return flatPick(est, current, false) as { pick: 'keep' | 'nearest'; cm360: number };
  const past = est.edge === 'slower' ? current >= est.cm360 : current <= est.cm360;
  return past ? { pick: 'keep', cm360: current } : { pick: 'edge', cm360: roundCm(est.cm360) };
}

/** What a result offers to set: the one value rule of the result, the dashboard and home's finder card. */
export interface EstimateValue {
  /** Flat and edge: what the result offers (`PickKind`); null for found, and without a valid current cm/360. */
  pick: PickKind | null;
  /** What `use` sets cm/360 to: the estimate, range end or tested end to 0.1, as settings show it, or the kept value as it is. */
  useCm360: number | null;
  /** That value as shown, cm/360. */
  value: string | null;
  /** Its in-game sens for the player's game, or null without a game (or a value). */
  inGame: string | null;
}

/**
 * Whether the settings' cm/360 already holds `useCm360`, to the 0.1 they show: `use` would change nothing,
 * so it reads `in use` (the dashboard, and a result, a flat `keep` from the start).
 */
export function holdsCm360(cm360: number, useCm360: number | null): boolean {
  return useCm360 !== null && isValidPositive(cm360) && roundCm(cm360) === roundCm(useCm360);
}

/** Found: the estimate; flat: the kept value, the estimate or the nearer end (flatPick); edge: the tested end, or as flat at the bound (edgePick). */
export function estimateValue(est: FinderEstimate, ctx: PlayerContext): EstimateValue {
  const offer = est.state === 'found' || !isValidPositive(ctx.cm360) ? null : est.state === 'flat' ? flatPick(est, ctx.cm360) : edgePick(est, ctx.cm360);
  const useCm360 = est.state === 'found' ? roundCm(est.cm360) : offer ? offer.cm360 : null;
  return {
    pick: offer ? offer.pick : null,
    useCm360,
    value: useCm360 === null ? null : fmtCm(useCm360),
    inGame: useCm360 === null ? null : inGameSens(ctx, useCm360),
  };
}

/**
 * A history row's value: the session's own estimate to 0.1 for a found result only. A flat or edge
 * session's stored number is just where the next session centres, so it is not shown.
 */
function rowValue(est: FinderEstimate): string | null {
  return est.state === 'found' ? fmtCm(roundCm(est.cm360)) : null;
}

/** Found and flat: the 80% range, cm/360. */
function rangeOf(est: FinderEstimate): RangeText | null {
  return est.state === 'edge' ? null : { low: fmtCm(est.low), high: fmtCm(est.high), lowOpen: est.lowOpen, highOpen: est.highOpen };
}

/** Edge: the tested end the best lies past, cm/360, marked open on that side. */
function boundOf(est: FinderEstimate): RangeText | null {
  if (est.state !== 'edge') return null;
  return est.edge === 'slower'
    ? { low: '', high: fmtCm(est.testedMax), lowOpen: false, highOpen: true }
    : { low: fmtCm(est.testedMin), high: '', lowOpen: true, highOpen: false };
}

/** The result in the player's game: its value, range or bound in in-game sens. */
function inGameOf(est: FinderEstimate, ctx: PlayerContext, value: EstimateValue): InGameView | null {
  const game = gameOf(ctx);
  const label = inGameLabel(ctx);
  if (!game || !label) return null;
  const s = (cm: number) => fmtSens(sensAt(game, cm, ctx.dpi));
  const edge = est.state === 'edge';
  return {
    ...label,
    value: value.inGame,
    // More cm/360 is less in-game sens: the cm range's high end is the sens range's low end.
    range: edge ? null : { low: s(est.high), high: s(est.low), lowOpen: est.highOpen, highOpen: est.lowOpen },
    bound: edge
      ? est.edge === 'slower'
        ? { low: s(est.testedMax), high: '', lowOpen: true, highOpen: false }
        : { low: '', high: s(est.testedMin), lowOpen: false, highOpen: true }
      : null,
  };
}

/** The pooled sessions' setup marks (see poolMarks). */
export interface PoolMarks {
  rawOff: boolean;
}

/**
 * The result screen. Actions: `use this sens` for found (the estimate), flat (keep the current value, the
 * estimate, or the nearer end of the flat range) and edge (the tested end). `next session` always: its plan is the result's next
 * (centred on the estimate, or shifted past an edge, or the set at the bound repeated).
 */
export function resultView(
  est: FinderEstimate, rows: readonly SensRow[], ctx: PlayerContext, sessions: number, marks: PoolMarks | null = null,
): FinderResultView {
  const v = estimateValue(est, ctx);
  return {
    state: est.state,
    edge: est.edge,
    pick: v.pick,
    value: v.value,
    range: rangeOf(est),
    bound: boundOf(est),
    inGame: inGameOf(est, ctx, v),
    sessions,
    words: resultWords(est.state, est.edge, v.pick, sessions, est.canContinue),
    // Unknown marks (null) show no raw off.
    rawOff: marks?.rawOff ?? false,
    actions: { use: v.useCm360 !== null, next: true },
    useCm360: v.useCm360,
    rows: rowViews(rows, latestFlags(est)),
  };
}

/** One session's stored result on the dashboard's graph, raw cm/360 (the graph scales them). */
export interface EstimatePoint {
  /** Its number in the history (SessionRowView.n), so the graph and the list agree; 1 for the first played. */
  n: number;
  cm360: number;
  low: number;
  high: number;
  lowOpen: boolean;
  highOpen: boolean;
  state: FinderState;
  edge: EdgeSide | null;
  testedMin: number;
  testedMax: number;
}

/** A row of the dashboard's history. */
export interface SessionRowView {
  id: string;
  /** Its number in play order among the current finder's sessions, from 1. */
  n: number;
  /** When it was played (dateLabel). */
  at: string;
  /** `Valorant · 800 dpi`, `no game · 800 dpi` without a game. */
  setup: string;
  /** Its stored result's state, or null when it has none. */
  state: FinderState | null;
  edge: EdgeSide | null;
  /** That result in words (historyWord), or null with none. */
  text: string | null;
  /**
   * Its own stored result's cm/360 to the 0.1 shown (found only: where its graph point sits), or
   * null for a flat, an edge or no result. Never re-read at the current settings, so a `use` leaves the history as it was.
   */
  value: string | null;
  rawOff: boolean;
  /**
   * Played at the same setup as the current settings (dpi and game): it plots, and it pools while among
   * the newest POOLED_SESSIONS of that setup. Other setups list dimmed.
   */
  pooled: boolean;
}

export interface FinderDashboardView {
  /** The settings: cm/360, game, in-game sens, and the last lock's raw mark (null before one); the game's id and the mouse's dpi for a link into the converter. */
  yours: { cm360: string; game: string; inGame: string | null; raw: 'raw on' | 'raw off' | null; gameId: string | null; dpi: number };
  /**
   * The current estimate: the newest pooled session's stored result. `range` is the 80% range for found
   * and flat, and for an edge the tested end it lies past (open on that side). Null with none.
   */
  estimate: {
    state: FinderState;
    edge: EdgeSide | null;
    value: string | null;
    range: RangeText | null;
    inGame: InGameView | null;
    /** A pooled session was played without raw input. */
    rawOff: boolean;
    useCm360: number | null;
    /** The settings already hold `useCm360` (to the 0.1 they show). */
    inUse: boolean;
    /** The headline, value word, reason and progress line (resultWords), counted over the pooled sessions. */
    words: ResultWords;
  } | null;
  /** The current key's current-rules sessions with a result, oldest first, numbered as in the history (from 1). */
  points: EstimatePoint[];
  /** Every current-rules session, newest first; `pooled` false for other keys. */
  rows: SessionRowView[];
  /** Sessions that pool now: the current key's, current rules, the newest POOLED_SESSIONS. */
  sessions: number;
}

/**
 * The finder's dashboard from the stored sessions (oldest first, as the store lists them) and the
 * settings: the current estimate (currentEstimate) and the graph of the settings' setup, every session
 * of the current finder in the history, and the settings beside them. `now` picks the date format (dateLabel).
 */
export function dashboardView(settings: Settings, sessions: readonly FinderSession[], raw: boolean | null, now: Date): FinderDashboardView {
  const ctx = playerContext(settings);
  const { key, pool, result: latest } = currentEstimate(sessions, settings);
  let estimate: FinderDashboardView['estimate'] = null;
  if (latest) {
    const v = estimateValue(latest, ctx);
    estimate = {
      state: latest.state,
      edge: latest.edge,
      value: v.value,
      range: rangeOf(latest) ?? boundOf(latest),
      inGame: inGameOf(latest, ctx, v),
      rawOff: poolMarks(pool).rawOff,
      useCm360: v.useCm360,
      inUse: holdsCm360(ctx.cm360, v.useCm360),
      words: resultWords(latest.state, latest.edge, v.pick, pool.length, latest.canContinue),
    };
  }
  const current = sessions.filter((s) => s.rules === FINDER_RULES);
  const points: EstimatePoint[] = [];
  const rows: SessionRowView[] = [];
  current.forEach((s, i) => {
    const pooled = samePool(poolKeyOf(s), key);
    const r = s.result;
    if (pooled && r) {
      points.push({ n: i + 1, cm360: r.cm360, low: r.low, high: r.high, lowOpen: r.lowOpen, highOpen: r.highOpen, state: r.state, edge: r.edge, testedMin: r.testedMin, testedMax: r.testedMax });
    }
    rows.push({
      id: s.id,
      n: i + 1,
      at: dateLabel(s.at, now),
      setup: `${gameLabel(s.gameId)} · ${s.dpi} dpi`,
      state: r ? r.state : null,
      edge: r ? r.edge : null,
      text: r ? historyWord(r.state, r.edge) : null,
      value: r ? rowValue(r) : null,
      rawOff: s.raw === false,
      pooled,
    });
  });
  return {
    yours: { cm360: fmtCm(ctx.cm360), game: gameLabel(ctx.gameId), inGame: inGameSens(ctx, ctx.cm360), raw: raw === null ? null : raw ? 'raw on' : 'raw off', gameId: ctx.gameId, dpi: ctx.dpi },
    estimate,
    points,
    rows: rows.reverse(),
    sessions: pool.length,
  };
}
