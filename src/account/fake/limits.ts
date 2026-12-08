// What the database lets one player store (supabase/migrations/20261204000001_schema.sql), which the
// fake keeps too. Bytes are those of the jsonb's text, octet_length(data::text): see jsonbBytes.
// supabase/tests/schema.test.ts checks the database against these numbers.
//
// Storage budget (owner's ruling, 2026-12-04, sized for the free tier): 20000 runs and 16 MiB of
// summaries a player; 1000 docs, 256 KiB each, 4 MiB together. The client prunes its docs (Task
// 17: newest 10 finder sessions and 100 playlist plays kept, tombstones gone after 30 days). The
// quotas bind the player's own writes only, never a run the server verifies. Over a quota a push
// answers 'quota', which the sync engine holds for a day and then sends again. A new account starts
// with a smaller allowance that grows to these caps (clientAllowance, supabase/migrations/
// 20261204000017_allowance.sql).

/** Runs a player may hold, and the bytes of all their run summaries together (16 MiB). */
export const RUNS_MAX = 20_000;
export const RUNS_BYTES_MAX = 16_777_216;
/** One run summary. */
export const RUN_BYTES_MAX = 4_096;
/** Docs a player may hold (deleted ones count), one doc (256 KiB), and all of them together (4 MiB). */
export const DOCS_MAX = 1_000;
export const DOC_BYTES_MAX = 262_144;
export const DOCS_BYTES_MAX = 4_194_304;
/** What an account holds at most: a count and the bytes of the rows, for runs and for docs. */
export interface ClientAllowance { runs: number; runBytes: number; docs: number; docBytes: number }

const DAY_MS = 86_400_000;

/**
 * What an account counted from `quota_from` may hold `ageMs` later: each value is min(cap, start + per
 * day x whole days), and an age below zero is day 0. The database's client_allowance keeps the same table.
 */
export function clientAllowance(ageMs: number): ClientAllowance {
  const d = Math.max(0, Math.floor(ageMs / DAY_MS));
  return {
    runs: Math.min(RUNS_MAX, 5000 + 1000 * d),
    runBytes: Math.min(RUNS_BYTES_MAX, 3_145_728 + 1_048_576 * d),
    docs: Math.min(DOCS_MAX, 250 + 50 * d),
    docBytes: Math.min(DOCS_BYTES_MAX, 2_097_152 + 262_144 * d),
  };
}

/** A run's length, and so its played time, in ms. */
export const RUN_MS_MAX = 600_000;
/**
 * Tickets the server mints a player (supabase/migrations/20261204000019_mint_limits.sql, mint_guard): per
 * board in any rolling hour, and in all in any rolling day.
 */
export const MINTS_BOARD_HOUR_MAX = 1000;
export const MINTS_DAY_MAX = 5000;
/**
 * Submissions (supabase/migrations/20261204000002_functions.sql, submit_guard): one a player every
 * SUBMIT_GAP_MS, SUBMITS_DAY_MAX in a rolling day, refused ticket reuses counted with them; a pending
 * one's claim is a lease of SUBMIT_LEASE_MS, after which a retry may claim it again.
 */
export const SUBMIT_GAP_MS = 2000;
export const SUBMITS_DAY_MAX = 1000;
export const SUBMIT_LEASE_MS = 60_000;

/**
 * The UTF-8 length of `v` as Postgres prints it as jsonb text: ", " and ": " between items, and
 * numbers in plain notation (1e21 prints as 1000000000000000000000). Throws on what is not JSON.
 */
export function jsonbBytes(v: unknown): number {
  const json = JSON.stringify(v);
  if (json === undefined) throw new TypeError('not JSON');
  return new TextEncoder().encode(jsonbText(JSON.parse(json))).length;
}

function jsonbText(v: unknown): string {
  if (typeof v === 'number') return plain(v);
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(jsonbText).join(', ')}]`;
  return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${jsonbText(x)}`).join(', ')}}`;
}

/** A finite number without an exponent, as Postgres's numeric prints it. */
function plain(n: number): string {
  const s = String(n);
  const e = s.indexOf('e');
  if (e < 0) return s;
  const sign = s.startsWith('-') ? '-' : '';
  const [int, frac = ''] = s.slice(sign.length, e).split('.');
  const digits = int + frac;
  const point = int.length + Number(s.slice(e + 1));
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return sign + digits + '0'.repeat(point - digits.length);
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * Whether any string in `v` (object keys included) holds U+0000, which Postgres's text and jsonb
 * refuse (22P05, which the app reads as `invalid`). Deeper than 64 levels counts as holding one.
 */
export function hasNul(v: unknown, depth = 0): boolean {
  if (depth > 64) return true;
  if (typeof v === 'string') return v.includes('\0');
  if (Array.isArray(v)) return v.some((x) => hasNul(x, depth + 1));
  if (typeof v === 'object' && v !== null) return Object.entries(v).some(([k, x]) => k.includes('\0') || hasNul(x, depth + 1));
  return false;
}
