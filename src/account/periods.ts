export const PERIODS = ['all', 'week', 'today'] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABEL: Record<Period, string> = { all: 'all time', week: 'this week', today: 'today' };

export function parsePeriod(v: string | null): Period {
  return PERIODS.find((p) => p === v) ?? 'all';
}

const DAY_MS = 86_400_000;

/** ISO start of the period in UTC: week begins Monday 00:00, today 00:00; all has no start. */
export function periodStart(p: Period, now: Date): string | null {
  if (p === 'all') return null;
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const back = p === 'week' ? (now.getUTCDay() + 6) % 7 : 0;
  return new Date(day - back * DAY_MS).toISOString();
}

/** `yyyy-mm-dd` of an instant in UTC; takes epoch milliseconds or an ISO string. */
export function utcDay(msOrIso: number | string): string {
  return new Date(msOrIso).toISOString().slice(0, 10);
}
