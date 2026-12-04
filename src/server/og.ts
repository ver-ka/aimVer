// What a profile's share card shows, read on the server through the public reads alone (the
// publishable key, no session): the same answers anyone signed out gets, so a banned player has no
// profile, held and hidden runs never count, and a hidden setup card has no cm/360. No secret key.

import { createClient } from '@supabase/supabase-js';
import type { Backend } from '../account/backend';
import type { Board } from '../account/boards';
import { HANDLE_RE } from '../account/handle';

export interface OgData {
  handle: string;
  country: string | null;
  /** The setup card's cm/360; null when the player has none or hides it. */
  cm360: number | null;
  /** The player's verified all-time best on each board they are ranked on, with its rank. */
  bests: { board: Board; score: number; rank: number }[];
}

/** A crawler waits a few seconds for an image: the reads are given up well before. */
const READ_TIMEOUT_MS = 4000;

/** The Supabase reads last made, with the URL and key they were made from. */
let live: { url: string; key: string; reads: Backend } | null = null;
/** The fake's public reads over its fixture, made once per process (development and tests only). */
let fake: Promise<Backend> | null = null;

/** The public reads: Supabase with the publishable key, or keyless outside production the fake's fixture; null otherwise. */
async function publicReads(): Promise<Backend | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (url && key) {
    if (live === null || live.url !== url || live.key !== key) {
      const { SupabaseBackend } = await import('../account/supabase/backend');
      const { reaching, timed } = await import('../account/supabase/map');
      const db = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: reaching(timed((input, init) => fetch(input, init), READ_TIMEOUT_MS)) },
      });
      // Public reads only: the app's own routes are never called from here.
      live = { url, key, reads: new SupabaseBackend(db, () => Promise.reject(new Error('no routes on the server'))) };
    }
    return live.reads;
  }
  // The literal NODE_ENV test, as client.ts, so a production build drops the fake's chunk (pre-flight N14).
  if (process.env.NODE_ENV !== 'production') {
    fake ??= (async () => {
      const { FakeBackend } = await import('../account/fake/backend');
      const { FIXTURE_NOW, fixtureState } = await import('../account/fake/fixtures');
      const stored = new Map<string, string>();
      const store = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) };
      const backend = new FakeBackend(store);
      backend.control.set(fixtureState(FIXTURE_NOW));
      return backend;
    })();
    return fake;
  }
  return null;
}

/**
 * Through `profile_page` and `profile_bests` with the publishable key (no session). With no keys
 * outside production: from fixtureState(FIXTURE_NOW). Null for a handle that is not a well-formed
 * lowercase handle, an unknown or banned player, or any failure.
 */
export async function loadOgData(handle: string): Promise<OgData | null> {
  if (!HANDLE_RE.test(handle)) return null;
  try {
    const reads = await publicReads();
    if (reads === null) return null;
    const page = await reads.profile(handle);
    if (!page.ok || page.data === null) return null;
    const p = page.data.profile;
    const bests = await reads.bests(p.id);
    if (!bests.ok) return null;
    return {
      handle: p.handle,
      country: p.country,
      cm360: p.setup?.cm360 ?? null,
      bests: bests.data.map((b) => ({ board: b.board, score: b.score, rank: b.rank })),
    };
  } catch {
    return null;
  }
}
