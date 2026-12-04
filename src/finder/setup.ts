// The finder's setup marks, outside the fit: whether a turn check is due, how many local calendar days
// the pooled sessions span, and whether any of them was played without raw input. Pure.

/** What a passed turn check was done at: the active mouse's dpi, the cm/360 and the game in settings. */
export interface SetupKey {
  dpi: number;
  cm360: number;
  gameId: string | null;
}

/** A result is `early` until its pooled sessions span this many local calendar days. */
export const DAYS_GOAL = 3;

/**
 * A turn check is due before the first session (nothing passed yet) and whenever the dpi, cm/360 or
 * game in settings differs from those of the last passed check.
 */
export function checkDue(passed: SetupKey | null, now: SetupKey): boolean {
  if (passed === null) return true;
  return passed.dpi !== now.dpi || passed.cm360 !== now.cm360 || passed.gameId !== now.gameId;
}

/** A stored passed check, or null when `v` is not one (a missing or hand-edited value). */
export function parseSetupKey(v: unknown): SetupKey | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
  if (!num(r.dpi) || !num(r.cm360)) return null;
  if (r.gameId !== null && typeof r.gameId !== 'string') return null;
  return { dpi: r.dpi, cm360: r.cm360, gameId: r.gameId };
}

/** The local calendar day of an ISO time, `y-m-d`, or null for a time that does not parse. */
export function localDay(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Distinct local calendar days among these sessions' times; a time that does not parse counts for none. */
export function distinctDays(sessions: readonly { at: string }[]): number {
  const days = new Set<string>();
  for (const s of sessions) {
    const d = localDay(s.at);
    if (d !== null) days.add(d);
  }
  return days.size;
}

/** The pooled sessions' setup marks: their distinct days, and whether any was played without raw input. */
export function poolSetup(pooled: readonly { at: string; raw: boolean }[]): { days: number; rawOff: boolean } {
  return { days: distinctDays(pooled), rawOff: pooled.some((s) => s.raw === false) };
}

/** `1 / 3` while sessions span fewer than DAYS_GOAL days (and at least one), else null: from then on it is not shown. */
export function daysText(days: number): string | null {
  return days >= 1 && days < DAYS_GOAL ? `${days} / ${DAYS_GOAL}` : null;
}
