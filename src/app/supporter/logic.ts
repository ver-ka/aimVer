import { daysLeft, isActive, type PACKS } from '../../account/supporter';
import { easternDay } from '../../time/eastern';
import { monthName } from '../leaderboards/logic';

// The supporter status as the account page and /supporter say it, and the packs as shown.

/** Days left at which the status turns to its reminder, `supporter ends in 3 days`. */
export const ENDING_DAYS = 5;

export type StatusKind = 'none' | 'active' | 'ending' | 'lapsed';

/** An Eastern day as shown: `14 jan`, with the year (`14 jan 2027`) when it is not `now`'s year (Eastern). */
export function supporterDate(iso: string, now: Date): string {
  const [y, m, d] = easternDay(iso).split('-').map(Number);
  const day = `${d} ${monthName(m)}`;
  return y === Number(easternDay(now.getTime()).slice(0, 4)) ? day : `${day} ${y}`;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/**
 * A player's supporter status at `now`, from their `supporter_until` (null: never a supporter, or every
 * grant revoked) and months ever (not part of the line; the badge carries it): `none` (no text),
 * `active` `supporter until 14 jan (35 days)`, `ending` in the last 5 days `supporter ends in 3 days`,
 * or `lapsed` `your supporter time ended on 2 jan — your choices are kept`.
 */
export function statusLine(until: string | null, months: number, now: Date): { kind: StatusKind; text: string } {
  void months;
  if (until === null) return { kind: 'none', text: '' };
  if (!isActive(until, now)) return { kind: 'lapsed', text: `your supporter time ended on ${supporterDate(until, now)} — your choices are kept` };
  const left = daysLeft(until, now);
  if (left <= ENDING_DAYS) return { kind: 'ending', text: `supporter ends in ${days(left)}` };
  return { kind: 'active', text: `supporter until ${supporterDate(until, now)} (${days(left)})` };
}

type Pack = (typeof PACKS)[number];

/** A pack's name: `1 month`, `3 months`. */
export function packName(p: Pack): string {
  return `${p.months} ${p.months === 1 ? 'month' : 'months'}`;
}

/** A pack's price: `$2.99`. */
export function packPrice(p: Pack): string {
  return `$${p.usd.toFixed(2)}`;
}
