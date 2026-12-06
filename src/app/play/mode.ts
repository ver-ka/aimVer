export interface Mode {
  e2e: boolean;
  seed: number;
  /** Run (or every step's) length override, e2e only. */
  ms: number | null;
  /** Countdown length override, e2e only: between playlist steps and before a run's clock (the countdown start). */
  cd: number | null;
  /** e2e only: the fake input reports no raw support (`&raw=0`). */
  noRaw: boolean;
}

/**
 * Whether this build honours test mode: any build but production, or a production build made for the
 * framerate probe (`NEXT_PUBLIC_AIMVER_PROBE` exactly `1`, inlined at build time). next.config.mjs
 * refuses that build when a Supabase URL is set, so its simulated runs never reach an account.
 */
export function honoursTestMode(nodeEnv: string | undefined, probe: string | undefined): boolean {
  return nodeEnv !== 'production' || probe === '1';
}

/**
 * The play pages' test mode from a query string. Simulated input is a dev and test tool: never
 * honoured in a production build, where it would save simulated runs into a real player's history.
 * `ms`, `cd` and `raw` count only with `e2e=1`.
 */
export function parseMode(search: string, production: boolean): Mode {
  const q = new URLSearchParams(search);
  const e2e = !production && q.get('e2e') === '1';
  const seed = q.get('seed') === null ? NaN : Number(q.get('seed'));
  const positive = (key: string): number | null => {
    const v = Number(q.get(key));
    return e2e && q.get(key) !== null && Number.isFinite(v) && v > 0 ? v : null;
  };
  return {
    e2e,
    seed: Number.isInteger(seed) ? seed >>> 0 : 1,
    ms: positive('ms'),
    cd: positive('cd'),
    noRaw: e2e && q.get('raw') === '0',
  };
}
