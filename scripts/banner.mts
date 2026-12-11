// The owner's moderation of a supporter's custom banner, run on the owner's machine with the service
// role from .env.local (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY):
//
//   npm run banner:hide -- <handle>     sets banner_hidden, clears the banner stamp (banner_at and
//                                       banner_ext) and deletes banners/<uid>/banner.webp and
//                                       banners/<uid>/banner.jpg in one step: the banner
//                                       shows nowhere at once, and its file is gone (a CDN may serve a
//                                       copy it already holds for up to 5 minutes, the file's cache
//                                       time). The player may not upload while hidden.
//   npm run banner:unhide -- <handle>   clears banner_hidden; the player may upload again.
//
// Node runs this file as it is (type stripping), so it imports no module of the app: the two names a
// banner may have are written out here, as src/account/bannerUpload.ts has them (BANNER_EXTS).

import { existsSync } from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const HANDLE = /^[a-z0-9_]{3,16}$/;

export type Outcome = { ok: true; userId: string; removed: string[] } | { ok: false; error: 'bad_handle' | 'no_player' | 'failed'; detail?: string };

async function playerOf(db: SupabaseClient, handle: string): Promise<string | null> {
  const { data, error } = await db.from('profiles').select('id').eq('handle', handle).maybeSingle();
  if (error) throw new Error(`profiles: ${error.message}`);
  return typeof data?.id === 'string' ? data.id : null;
}

/** Hides the player's banner: the flag set and the stamp cleared in one update, then both files deleted. */
export async function hideBanner(db: SupabaseClient, handle: string): Promise<Outcome> {
  const h = handle.toLowerCase();
  if (!HANDLE.test(h)) return { ok: false, error: 'bad_handle' };
  try {
    const id = await playerOf(db, h);
    if (id === null) return { ok: false, error: 'no_player' };
    const { error } = await db.from('profiles').update({ banner_hidden: true, banner_at: null, banner_ext: null }).eq('id', id);
    if (error) return { ok: false, error: 'failed', detail: `profiles: ${error.message}` };
    const paths = [`${id}/banner.webp`, `${id}/banner.jpg`];
    const removed = await db.storage.from('banners').remove(paths);
    if (removed.error) return { ok: false, error: 'failed', detail: `storage: ${removed.error.message} (hidden; run again to delete the file)` };
    return { ok: true, userId: id, removed: paths };
  } catch (e) {
    return { ok: false, error: 'failed', detail: String(e) };
  }
}

/** Clears the player's banner_hidden flag. Their image is gone: they upload again. */
export async function unhideBanner(db: SupabaseClient, handle: string): Promise<Outcome> {
  const h = handle.toLowerCase();
  if (!HANDLE.test(h)) return { ok: false, error: 'bad_handle' };
  try {
    const id = await playerOf(db, h);
    if (id === null) return { ok: false, error: 'no_player' };
    const { error } = await db.from('profiles').update({ banner_hidden: false }).eq('id', id);
    if (error) return { ok: false, error: 'failed', detail: `profiles: ${error.message}` };
    return { ok: true, userId: id, removed: [] };
  } catch (e) {
    return { ok: false, error: 'failed', detail: String(e) };
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, handle] = argv;
  if ((command !== 'hide' && command !== 'unhide') || !handle) {
    console.error('usage: npm run banner:hide -- <handle> | npm run banner:unhide -- <handle>');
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
  const out = command === 'hide' ? await hideBanner(db, handle) : await unhideBanner(db, handle);
  console.log(JSON.stringify(out));
  return out.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = await main(process.argv.slice(2));
}
