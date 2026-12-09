// The route handlers' view of the server: its dependencies, built from the environment, and the
// request's session token. Server only: the browser and the fake never import this file.

import { ticketKey } from '../account/ticket';
import { DAILY_EPOCH } from '../daily/def';
import { DAILY_SECRET_MIN, dailyKey } from '../daily/seed';
import type { DailyDeps, ServerDeps } from './store';
import { supabaseServerStore } from './supabase';

/** The shortest secret that keys tickets: a shorter one would make the ticket key guessable. */
const SECRET_MIN = 32;

/** The service client and ticket key last made, with the URL and secret they were made from. */
let made: { url: string; secret: string; parts: Promise<Pick<ServerDeps, 'store' | 'key'>> } | null = null;

/** The daily's dependencies last made, with the secret they were made from. */
let madeDaily: { secret: string; daily: Promise<DailyDeps> } | null = null;

/**
 * The daily's key and epoch (DAILY_EPOCH), or null while the daily secret (AIMVER_DAILY_SECRET, the
 * only place it is read) is unset or shorter than DAILY_SECRET_MIN. One key per process and secret.
 */
export async function dailyDeps(): Promise<DailyDeps | null> {
  const secret = process.env.AIMVER_DAILY_SECRET;
  if (!secret || secret.length < DAILY_SECRET_MIN) return null;
  if (madeDaily === null || madeDaily.secret !== secret) {
    const daily = (async () => ({ key: await dailyKey(secret), epoch: DAILY_EPOCH }))();
    // A failure is not kept: the next request tries again.
    daily.catch(() => {
      if (madeDaily?.daily === daily) madeDaily = null;
    });
    madeDaily = { secret, daily };
  }
  return madeDaily.daily;
}

/**
 * The server's dependencies, or null while its keys are not set: the project URL, and a secret key
 * of at least SECRET_MIN characters, which is also what the ticket key is made from. Time is the
 * server's clock.
 */
export async function serverDeps(): Promise<ServerDeps | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret || secret.length < SECRET_MIN) return null;
  // One service client and one key per process (per URL and secret), not one per request.
  if (made === null || made.url !== url || made.secret !== secret) {
    const parts = (async () => ({ store: supabaseServerStore(url, secret), key: await ticketKey(secret) }))();
    // A failure is not kept: the next request tries again.
    parts.catch(() => {
      if (made?.parts === parts) made = null;
    });
    made = { url, secret, parts };
  }
  const { store, key } = await made.parts;
  return {
    store,
    key,
    daily: await dailyDeps(),
    now: () => Date.now(),
    seed: () => crypto.getRandomValues(new Uint32Array(1))[0],
    uuid: () => crypto.randomUUID(),
  };
}

/** The token of an `Authorization: Bearer <token>` header, or null. */
export function bearer(request: Request): string | null {
  const m = /^Bearer +(\S+) *$/i.exec(request.headers.get('authorization') ?? '');
  return m ? m[1] : null;
}
