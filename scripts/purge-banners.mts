// The one-time removal of the banners bucket, run on the owner's machine with the service role from
// .env.local (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY):
//
//   npm run banners:purge -- --yes                   removes every object of the `banners` bucket (100 at a
//                                                    time) and keeps the bucket. Without --yes it does nothing.
//   npm run banners:purge -- --yes --delete-bucket   the same, then deletes the bucket.
//
// The order of the go-live (supabase/migrations/20261204000023_banners_out.sql comes third):
//   1. Run this with --yes only, while the old code is still live: once the new code is live nothing
//      deletes a banner file any more, so the files must be gone first. The bucket stays: the old
//      code's account deletion removes a player's banner files, and that fails on a bucket that is gone.
//   2. Merge and deploy.
//   3. Run migration 000023. It runs no storage statement (Supabase refuses direct SQL deletes on the
//      storage tables) and does not need the bucket.
//   4. Run this with --yes --delete-bucket, then verify. (A file that arrived meanwhile is removed
//      first; if one arrives between that and the bucket's deletion, the deletion is refused: run again.)
//
// Run again once the bucket is gone, it finds no bucket and does nothing: that is not an error.
//
// Node runs this file as it is (type stripping), so it imports no module of the app.

import { existsSync } from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const BUCKET = 'banners';
const BATCH = 100;

export type Counts = { bucket: 'kept' | 'deleted' | 'absent'; listed: number; removed: number };

/** True for storage's "no such bucket" answer, whichever field of the error carries it. */
function missing(e: { message?: string; status?: unknown; statusCode?: unknown }): boolean {
  return e.status === 404 || e.statusCode === '404' || e.statusCode === 404 || /not found/i.test(e.message ?? '');
}

/** Every object path under `prefix` (a folder is an entry with no id), paged 100 at a time. */
async function listAll(db: SupabaseClient, prefix: string): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += BATCH) {
    const { data, error } = await db.storage.from(BUCKET).list(prefix, { limit: BATCH, offset });
    if (error) throw new Error(`list ${prefix || '/'}: ${error.message}`);
    for (const entry of data) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.id === null) paths.push(...(await listAll(db, path)));
      else paths.push(path);
    }
    if (data.length < BATCH) return paths;
  }
}

/** Removes every object of the bucket and, with `deleteBucket`, then the bucket. A bucket that is not there is a no-op. */
export async function purgeBanners(db: SupabaseClient, deleteBucket = false): Promise<Counts> {
  const found = await db.storage.getBucket(BUCKET);
  if (found.error) {
    if (missing(found.error)) return { bucket: 'absent', listed: 0, removed: 0 };
    throw new Error(`bucket: ${found.error.message}`);
  }
  const paths = await listAll(db, '');
  let removed = 0;
  for (let i = 0; i < paths.length; i += BATCH) {
    const { data, error } = await db.storage.from(BUCKET).remove(paths.slice(i, i + BATCH));
    if (error) throw new Error(`remove: ${error.message}`);
    removed += data.length;
  }
  if (!deleteBucket) return { bucket: 'kept', listed: paths.length, removed };
  const gone = await db.storage.deleteBucket(BUCKET);
  if (gone.error) {
    if (missing(gone.error)) return { bucket: 'absent', listed: paths.length, removed };
    throw new Error(`delete bucket: ${gone.error.message} (a file may have arrived meanwhile: run again)`);
  }
  return { bucket: 'deleted', listed: paths.length, removed };
}

async function main(argv: readonly string[]): Promise<number> {
  if (!argv.includes('--yes')) {
    console.error('this deletes every file of the banners bucket: run `npm run banners:purge -- --yes` (add --delete-bucket to delete the bucket too)');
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
    const counts = await purgeBanners(db, argv.includes('--delete-bucket'));
    console.log(JSON.stringify(counts));
    return counts.removed === counts.listed ? 0 : 1;
  } catch (e) {
    console.error(String(e));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = await main(process.argv.slice(2));
}
