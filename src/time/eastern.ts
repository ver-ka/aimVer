// One calendar for every day boundary a player sees: days turn at midnight America/New_York, the same
// instant for every viewer. Only Intl with a named zone is used, never the process's own timezone.

export const ZONE = 'America/New_York';

const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const WALL_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function parts(fmt: Intl.DateTimeFormat, ms: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(ms)) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return out;
}

/** Whether `s` is a real `yyyy-mm-dd` calendar date (no zone involved). */
export function isDate(s: unknown): s is string {
  const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
  if (m === null) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s;
}

/** `yyyy-mm-dd` of an instant in Eastern time; takes epoch milliseconds or an ISO string. */
export function easternDay(msOrIso: number | string): string {
  const p = parts(DAY_FMT, new Date(msOrIso).getTime());
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Eastern's offset from UTC at `ms`: its wall clock read as UTC, minus `ms`. */
function offset(ms: number): number {
  const p = parts(WALL_FMT, ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
}

/** Epoch ms of 00:00 Eastern starting `date` (`yyyy-mm-dd`); NaN for a bad date. */
export function easternMidnight(date: string): number {
  if (!isDate(date)) return NaN;
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Two passes: the offset at the guess may differ from the offset at midnight itself across a clock change.
  const t = guess - offset(guess);
  return guess - offset(t);
}

/** The first Eastern midnight strictly after `ms`. */
export function nextEasternMidnight(ms: number): number {
  const [y, m, d] = easternDay(ms).split('-').map(Number);
  return easternMidnight(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10));
}

/** Eastern weekday of an instant, Monday 0 to Sunday 6. */
export function easternWeekday(ms: number): number {
  const [y, m, d] = easternDay(ms).split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}
