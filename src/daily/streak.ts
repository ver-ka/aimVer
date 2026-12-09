// The daily streak rule. Mirrors: the SQL in supabase/migrations/20261204000021_daily.sql and the fake
// (src/account/fake/daily.ts), which test against STREAK_CASES. A day counts when the player has a
// counted daily run on it, held ones included; hidden runs do not count, and a banned player has none.

export interface DailyStreak {
  best: number;
  lastDay: number | null;
  lastRun: number;
}

/** The longest run of consecutive days, the last day and the run ending on it. Duplicates count once. */
export function streakOf(days: readonly number[]): DailyStreak {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && sorted[i] === sorted[i - 1] + 1 ? run + 1 : 1;
    if (run > best) best = run;
  }
  return { best, lastDay: sorted.length ? sorted[sorted.length - 1] : null, lastRun: run };
}

/** The streak still alive on `today`: its last run if the player played today or yesterday, else 0. */
export function currentStreak(s: DailyStreak, today: number): number {
  return s.lastDay !== null && (s.lastDay === today || s.lastDay === today - 1) ? s.lastRun : 0;
}

type Run = { day: number; held: boolean; hidden: boolean };
const r = (day: number, held = false, hidden = false): Run => ({ day, held, hidden });

/** Shared by the TS, fake and SQL tests: held runs count, hidden runs do not, a banned player has no streak. */
export const STREAK_CASES: readonly { name: string; runs: Run[]; banned?: boolean; want: DailyStreak }[] = [
  { name: 'no runs', runs: [], want: { best: 0, lastDay: null, lastRun: 0 } },
  { name: 'one day', runs: [r(4)], want: { best: 1, lastDay: 4, lastRun: 1 } },
  { name: 'three days in a row', runs: [r(1), r(2), r(3)], want: { best: 3, lastDay: 3, lastRun: 3 } },
  { name: 'held runs only', runs: [r(5, true), r(6, true), r(7, true)], want: { best: 3, lastDay: 7, lastRun: 3 } },
  { name: 'held and counted mixed', runs: [r(1), r(2, true), r(3)], want: { best: 3, lastDay: 3, lastRun: 3 } },
  { name: 'two runs on one day', runs: [r(10), r(10, true), r(11)], want: { best: 2, lastDay: 11, lastRun: 2 } },
  {
    name: 'hidden run on the bridging day',
    runs: [r(1), r(2), r(3, false, true), r(4)],
    want: { best: 2, lastDay: 4, lastRun: 1 },
  },
  {
    name: 'hidden and counted on the same day',
    runs: [r(1), r(2, false, true), r(2), r(3)],
    want: { best: 3, lastDay: 3, lastRun: 3 },
  },
  { name: 'hidden last day', runs: [r(1), r(2), r(3, false, true)], want: { best: 2, lastDay: 2, lastRun: 2 } },
  { name: 'gap then shorter run', runs: [r(1), r(2), r(3), r(7), r(8)], want: { best: 3, lastDay: 8, lastRun: 2 } },
  { name: 'banned player', runs: [r(1), r(2), r(3)], banned: true, want: { best: 0, lastDay: null, lastRun: 0 } },
];
