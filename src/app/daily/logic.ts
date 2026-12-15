import type { DailyDay } from '../../account/backend';
import { easternMidnight } from '../../time/eastern';
import { addDays, dailyDate, dailyNumber } from '../../daily/def';
import { monthName, seasonName } from '../leaderboards/logic';

// The daily page's URLs and its calendar. Pure; no DOM. The URL is the page's whole state:
// `/daily?day=12&page=2`, today and page 1 left out.

/** The day `?day` names: today when absent, a whole number from 1 to today as written (no sign, no leading zero), else null (not found). */
export function dayOf(q: string | null, today: number): number | null {
  if (q === null) return today;
  if (!/^[1-9]\d*$/.test(q)) return null;
  const n = Number(q);
  return Number.isSafeInteger(n) && n <= today ? n : null;
}

/** The ms from `now` to the eastern midnight that ends `date` (zero or less once past), or null for a bad date. */
export function msToDayEnd(date: string, now: number): number | null {
  const next = addDays(date, 1);
  return next === null ? null : easternMidnight(next) - now;
}

/** A daily's page: `/daily` for today, `/daily?day=12`, `/daily?day=12&page=2`. */
export function dailyHref(day: number, today: number, page = 1): string {
  const q = new URLSearchParams();
  if (day !== today || page > 1) q.set('day', String(day));
  if (page > 1) q.set('page', String(page));
  const query = q.toString();
  return query === '' ? '/daily' : `/daily?${query}`;
}

/** A day of the calendar: its date, its day of the month, and its daily's number (null before day 1 or after today). */
export interface CalendarCell {
  date: string;
  dom: number;
  day: number | null;
}

/** A month (`yyyy-mm`) in weeks from monday; null cells pad the first and last week. */
export function calendarMonth(month: string, epoch: string, today: number): { month: string; weeks: (CalendarCell | null)[][] } {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  // monday 0 … sunday 6
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const cells: (CalendarCell | null)[] = Array.from({ length: lead }, () => null);
  for (let dom = 1; dom <= days; dom++) {
    const date = `${month}-${String(dom).padStart(2, '0')}`;
    const n = dailyNumber(date, epoch);
    cells.push({ date, dom, day: Number.isSafeInteger(n) && n >= 1 && n <= today ? n : null });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (CalendarCell | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return { month, weeks };
}

/** The month (`yyyy-mm`) of daily `day`; the epoch's month for a day that has no date. */
export function monthOfDay(day: number, epoch: string): string {
  return (dailyDate(day, epoch) ?? epoch).slice(0, 7);
}

/** The month `by` months from `month`, or null past the epoch's month or today's. */
export function shiftMonth(month: string, by: number, epoch: string, today: number): string | null {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const last = monthOfDay(today, epoch);
  return next < epoch.slice(0, 7) || next > last ? null : next;
}

/** `dec 9` for `2026-12-09`. */
export function dateLabel(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${monthName(m)} ${d}`;
}

/** `dec 2026`. */
export function monthLabel(month: string): string {
  return seasonName(month);
}

/** The first and last daily of a month's grid that have a number, or null for none. */
export function monthDays(month: string, epoch: string, today: number): { from: number; to: number } | null {
  const days = calendarMonth(month, epoch, today)
    .weeks.flat()
    .flatMap((c) => (c !== null && c.day !== null ? [c.day] : []));
  return days.length === 0 ? null : { from: days[0], to: days[days.length - 1] };
}

/** A played day's mark: its rank (`#2`, read `rank 2 of 40`), or a dot when the run is off the board (held). */
export interface CalendarMark {
  text: string | null;
  label: string;
  podium: number | null;
}

export function calendarMarks(days: readonly DailyDay[]): Map<number, CalendarMark> {
  const out = new Map<number, CalendarMark>();
  for (const d of days)
    out.set(
      d.day,
      d.rank === null
        ? { text: null, label: 'played', podium: null }
        : { text: `#${d.rank}`, label: `rank ${d.rank} of ${d.total}`, podium: d.rank <= 3 ? d.rank : null },
    );
  return out;
}
