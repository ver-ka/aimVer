// The daily's definition: a pure function of the UTC date. The drill, length and twist come from the
// absolute day index alone, so DAILY_EPOCH (day 1) only numbers the dailies and never changes a pick.
// The seed is not here: it is the server's (src/daily/seed.ts under the server's secret).

import { CLUSTERS_CAP_MS, DRILL_IDS, mulberry32, resolveParams, type DrillId, type RunConfig } from '../sim';
import { BOARD_LENGTHS } from '../account/boards';
import { twistRules, twistsFor, type TwistId } from './twists';

/** Day 1. Provisional: the go-live commit sets it to the go-live UTC date. */
export const DAILY_EPOCH = '2026-12-01';

const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The UTC date of `ms`, `yyyy-mm-dd`. */
export function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Whole days since 1970-01-01, or NaN for a malformed or impossible date. */
export function dayIndex(date: string): number {
  const m = DATE.exec(date);
  if (!m) return NaN;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return utcDate(ms) === date ? ms / DAY_MS : NaN;
}

export function addDays(date: string, n: number): string {
  return utcDate((dayIndex(date) + n) * DAY_MS);
}

export function dailyNumber(date: string, epoch = DAILY_EPOCH): number {
  return dayIndex(date) - dayIndex(epoch) + 1;
}

export function dailyDate(n: number, epoch = DAILY_EPOCH): string {
  return addDays(epoch, n - 1);
}

export interface DailyDef {
  number: number;
  date: string;
  drill: DrillId;
  durationMs: number;
  twist: TwistId;
}

export interface DailyToday extends DailyDef {
  seed: number;
}

/** Block `b`'s raw order: a seeded Fisher–Yates shuffle of DRILL_IDS. */
function shuffle(b: number): DrillId[] {
  const r = mulberry32(Math.imul(b, 0x85ebca6b) ^ 0x2545f491);
  const p = [...DRILL_IDS];
  for (let i = p.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  return p;
}

/** Drills run in 5-day blocks; a block never starts with the drill the last one ended on. */
function blockOrder(b: number): DrillId[] {
  const p = shuffle(b);
  // swapping 0 and 1 only keeps a block's last drill its raw shuffle's
  if (p[0] === shuffle(b - 1)[4]) [p[0], p[1]] = [p[1], p[0]];
  return p;
}

// Consecutive days have opposite parity, so a twist never repeats. Each group holds one twist every drill takes.
const EVEN_TWISTS: readonly TwistId[] = ['shrinking', 'short', 'tiny'];
const ODD_TWISTS: readonly TwistId[] = ['moving', 'sudden', 'mirrored'];

/** The daily of `date`, or null for a malformed date or one before the epoch. */
export function dailyFor(date: string, epoch = DAILY_EPOCH): DailyDef | null {
  const number = dailyNumber(date, epoch);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const k = dayIndex(date);
  const drill = blockOrder(Math.floor(k / 5))[k % 5];
  const takes = twistsFor(drill);
  const group = (k % 2 === 0 ? EVEN_TWISTS : ODD_TWISTS).filter((t) => takes.includes(t));
  const r = mulberry32(Math.imul(k, 0x9e3779b1) ^ 0x68e31da4);
  // draws in order: length (not for clusters, which has one), then twist
  const durationMs = drill === 'clusters' ? CLUSTERS_CAP_MS : BOARD_LENGTHS[Math.floor(r() * BOARD_LENGTHS.length)];
  const twist = group[Math.floor(r() * group.length)];
  return { number, date, drill, durationMs, twist };
}

/** The epoch a daily implies: the browser reads past days through the epoch the backend's answer gives. */
export function epochOf(today: DailyDef): string {
  return addDays(today.date, 1 - today.number);
}

/** The run config of a daily: default params, plus the twist's modifiers or variant only when it has them. */
export function dailyConfig(d: DailyToday, degPerCount: number): RunConfig {
  const { modifiers, variant } = twistRules(d.twist);
  return {
    drill: d.drill,
    seed: d.seed,
    durationMs: d.durationMs,
    degPerCount,
    params: resolveParams(d.drill),
    ...(modifiers && { modifiers }),
    ...(variant && { variant }),
  };
}
