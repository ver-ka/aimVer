// The owner's supporter tools, run on the owner's machine with the service role from .env.local
// (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY):
//
//   npm run supporter -- <handle>                              shows supporter_until, months and the
//                                                              player's grants, newest first.
//   npm run supporter:grant -- <handle> <days> [months] [note…] grants free time (pack comp). months
//                                                              defaults to round(days / 30).
//   npm run supporter:revoke -- <grant id>                     revokes one grant (reason owner); later
//                                                              grants are stacked again. Safe to repeat.
//
// Node runs this file as it is (type stripping), so it imports no module of the app.

import { existsSync } from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const HANDLE = /^[a-z0-9_]{3,16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GrantRow = {
  id: string;
  pack: string;
  days: number;
  months: number;
  anonymous: boolean;
  note: string | null;
  created_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
};

export type Outcome<T> = ({ ok: true } & T) | { ok: false; error: 'bad_handle' | 'no_player' | 'bad_args' | 'failed'; detail?: string };

type Profile = { id: string; supporter_until: string | null; supporter_months: number };

async function playerOf(db: SupabaseClient, handle: string): Promise<Profile | null> {
  const { data, error } = await db.from('profiles').select('id, supporter_until, supporter_months').eq('handle', handle).maybeSingle();
  if (error) throw new Error(`profiles: ${error.message}`);
  return typeof data?.id === 'string' ? (data as Profile) : null;
}

/** The player's supporter time and their grants, newest first. */
export async function showSupporter(db: SupabaseClient, handle: string): Promise<Outcome<{ until: string | null; months: number; grants: GrantRow[] }>> {
  const h = handle.toLowerCase();
  if (!HANDLE.test(h)) return { ok: false, error: 'bad_handle' };
  try {
    const p = await playerOf(db, h);
    if (p === null) return { ok: false, error: 'no_player' };
    const { data, error } = await db
      .from('supporter_grants')
      .select('id, pack, days, months, anonymous, note, created_at, revoked_at, revoked_reason')
      .eq('recipient_id', p.id)
      .order('created_at', { ascending: false });
    if (error) return { ok: false, error: 'failed', detail: `supporter_grants: ${error.message}` };
    return { ok: true, until: p.supporter_until, months: p.supporter_months, grants: (data ?? []) as GrantRow[] };
  } catch (e) {
    return { ok: false, error: 'failed', detail: String(e) };
  }
}

/** Grants free time (pack comp). */
export async function grantSupporter(
  db: SupabaseClient,
  handle: string,
  days: number,
  months: number,
  note?: string,
): Promise<Outcome<{ until: string; months: number }>> {
  const h = handle.toLowerCase();
  if (!HANDLE.test(h)) return { ok: false, error: 'bad_handle' };
  if (!Number.isInteger(days) || days < 1 || days > 3650) return { ok: false, error: 'bad_args', detail: 'days must be an integer 1 to 3650' };
  if (!Number.isInteger(months) || months < 0 || months > 120) return { ok: false, error: 'bad_args', detail: 'months must be an integer 0 to 120' };
  if (note !== undefined && note.length > 200) return { ok: false, error: 'bad_args', detail: 'note is at most 200 characters' };
  try {
    const p = await playerOf(db, h);
    if (p === null) return { ok: false, error: 'no_player' };
    const { data, error } = await db.rpc('supporter_add', { p_user: p.id, p_pack: 'comp', p_days: days, p_months: months, p_note: note ?? null });
    if (error) return { ok: false, error: 'failed', detail: `supporter_add: ${error.message}` };
    return { ok: true, until: data.supporter_until, months: data.supporter_months };
  } catch (e) {
    return { ok: false, error: 'failed', detail: String(e) };
  }
}

/** Revokes one grant (reason owner). Revoking twice changes nothing. */
export async function revokeSupporter(db: SupabaseClient, grantId: string): Promise<Outcome<{ until: string | null; months: number }>> {
  if (!UUID.test(grantId)) return { ok: false, error: 'bad_args', detail: 'grant id must be a uuid' };
  try {
    const { data, error } = await db.rpc('supporter_revoke', { p_grant: grantId, p_reason: 'owner' });
    if (error) return { ok: false, error: 'failed', detail: `supporter_revoke: ${error.message}` };
    return { ok: true, until: data.supporter_until, months: data.supporter_months };
  } catch (e) {
    return { ok: false, error: 'failed', detail: String(e) };
  }
}

function table(until: string | null, months: number, grants: GrantRow[]): string {
  const lines = [`supporter until: ${until ?? 'never'}  months: ${months}`];
  if (grants.length === 0) lines.push('no grants');
  for (const g of grants) {
    const state = g.revoked_at ? `revoked (${g.revoked_reason ?? '?'})` : 'active';
    lines.push([g.id, g.created_at.slice(0, 10), g.pack.padEnd(4), `${g.days}d`.padStart(5), `${g.months}m`.padStart(4), state, g.note ?? ''].join('  ').trimEnd());
  }
  return lines.join('\n');
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  const usage = 'usage: npm run supporter -- <handle> | npm run supporter:grant -- <handle> <days> [months] [note…] | npm run supporter:revoke -- <grant id>';
  if (!['show', 'grant', 'revoke'].includes(command ?? '') || !rest[0]) {
    console.error(usage);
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
  if (command === 'show') {
    const out = await showSupporter(db, rest[0]);
    console.log(out.ok ? table(out.until, out.months, out.grants) : JSON.stringify(out));
    return out.ok ? 0 : 1;
  }
  let out;
  if (command === 'grant') {
    if (!rest[1]) {
      console.error(usage);
      return 2;
    }
    const days = Number(rest[1]);
    let i = 2;
    let months = Math.round(days / 30);
    // The third word is months when it is a bare number; otherwise it starts the note.
    if (rest[2] !== undefined && /^\d+$/.test(rest[2])) {
      months = Number(rest[2]);
      i = 3;
    }
    const note = rest.slice(i).join(' ') || undefined;
    out = await grantSupporter(db, rest[0], days, months, note);
  } else {
    out = await revokeSupporter(db, rest[0]);
  }
  console.log(JSON.stringify(out));
  return out.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = await main(process.argv.slice(2));
}
