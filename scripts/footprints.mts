// The owner's list of the largest client footprints, run on the owner's machine with the service role
// from .env.local (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY):
//
//   npm run footprints [-- <n>]    the top n players (default 20) by the bytes of their runs and docs:
//                                  handle, age in days, runs (unverified), run MiB, docs, doc MiB, banned
//
// The owner's lever on an account that holds too much is profiles.quota_from (set it forward to shrink
// its allowance; supabase/migrations/20261204000017_allowance.sql).
//
// Node runs this file as it is (type stripping), so it imports no module of the app.

import { existsSync } from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface Footprint {
  userId: string;
  handle: string;
  createdAt: string;
  quotaFrom: string;
  banned: boolean;
  runs: number;
  unverified: number;
  runBytes: number;
  docs: number;
  docBytes: number;
}

const DAY_MS = 86_400_000;
const MIB = 1_048_576;

/** The `limit` largest footprints, biggest first (the database's client_footprints). */
export async function footprints(db: SupabaseClient, limit: number): Promise<Footprint[]> {
  const { data, error } = await db.rpc('client_footprints', { p_limit: limit });
  if (error) throw new Error(`client_footprints: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('client_footprints: not a list');
  return data.map((r: Record<string, unknown>) => ({
    userId: String(r.user_id),
    handle: String(r.handle),
    createdAt: String(r.created_at),
    quotaFrom: String(r.quota_from),
    banned: r.banned === true,
    runs: Number(r.runs),
    unverified: Number(r.unverified),
    runBytes: Number(r.run_bytes),
    docs: Number(r.docs),
    docBytes: Number(r.doc_bytes),
  }));
}

/** One line a player: handle, age in days, runs (unverified), run MiB, docs, doc MiB, banned. */
export function footprintTable(rows: readonly Footprint[]): string {
  const now = Date.now();
  return rows
    .map((r) => {
      const age = Math.max(0, Math.floor((now - Date.parse(r.createdAt)) / DAY_MS));
      return [
        r.handle,
        `${age}d`,
        `${r.runs} (${r.unverified})`,
        (r.runBytes / MIB).toFixed(1),
        String(r.docs),
        (r.docBytes / MIB).toFixed(1),
        r.banned ? 'banned' : '',
      ].join('\t');
    })
    .join('\n');
}

async function main(argv: readonly string[]): Promise<number> {
  const n = argv[0] === undefined ? 20 : Number(argv[0]);
  if (!Number.isInteger(n) || n < 1) {
    console.error('usage: npm run footprints [-- <n>]');
    return 2;
  }
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) {
    console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set (.env.local)');
    return 2;
  }
  const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  try {
    console.log(footprintTable(await footprints(db, n)));
    return 0;
  } catch (e) {
    console.error(String(e));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = await main(process.argv.slice(2));
}
