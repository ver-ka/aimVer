export const PERIODS = ['all', 'month', 'week', 'today'] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABEL: Record<Period, string> = { all: 'all time', month: 'this month', week: 'this week', today: 'today' };

export function parsePeriod(v: string | null): Period {
  return PERIODS.find((p) => p === v) ?? 'all';
}

const DAY_MS = 86_400_000;

/** ISO start of the period in UTC: month begins 00:00 on the 1st, week Monday 00:00, today 00:00; all has no start. */
export function periodStart(p: Period, now: Date): string | null {
  if (p === 'all') return null;
  if (p === 'month') return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const back = p === 'week' ? (now.getUTCDay() + 6) % 7 : 0;
  return new Date(day - back * DAY_MS).toISOString();
}

/** `yyyy-mm-dd` of an instant in UTC; takes epoch milliseconds or an ISO string. */
export function utcDay(msOrIso: number | string): string {
  return new Date(msOrIso).toISOString().slice(0, 10);
}

// Seasons: each UTC month from FIRST_SEASON is one, its boards' podiums kept once it ends. A season
// is named `yyyy-mm`.

export const FIRST_SEASON = '2026-12';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A season's ISO bounds: [00:00 UTC on its 1st, the next month's 1st). */
export function seasonWindow(month: string): { since: string; until: string } {
  const [y, m] = month.split('-').map(Number);
  return { since: new Date(Date.UTC(y, m - 1, 1)).toISOString(), until: new Date(Date.UTC(y, m, 1)).toISOString() };
}

/** The seasons from FIRST_SEASON whose month ended at or before `now`, newest first. */
export function finishedSeasons(now: Date): string[] {
  const done: string[] = [];
  let month = FIRST_SEASON;
  for (let end = seasonWindow(month).until; Date.parse(end) <= now.getTime(); end = seasonWindow(month).until) {
    done.unshift(month);
    // The next season is the month this one ends on.
    month = end.slice(0, 7);
  }
  return done;
}

/** `dec 2026` for `2026-12`. */
export function seasonLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Whether `month` is a season name: `yyyy-mm`, a real month, not before FIRST_SEASON. With `now`, one that has also ended by then (not the current or a future month). */
export function isSeason(month: unknown, now?: Date): month is string {
  const m = typeof month === 'string' ? /^(\d{4})-(\d{2})$/.exec(month) : null;
  if (m === null || Number(m[2]) < 1 || Number(m[2]) > 12 || (month as string) < FIRST_SEASON) return false;
  return now === undefined || Date.parse(seasonWindow(month as string).until) <= now.getTime();
}
