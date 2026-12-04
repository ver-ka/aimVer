// The route handlers' view of the server: its dependencies, built from the environment, and the
// request's session token. Server only: the browser and the fake never import this file.

import { ticketKey } from '../account/ticket';
import type { ServerDeps } from './store';
import { supabaseServerStore } from './supabase';

/** The shortest secret that keys tickets: a shorter one would make the ticket key guessable. */
const SECRET_MIN = 32;

/**
 * The server's dependencies, or null while its keys are not set: the project URL, and a secret key
 * of at least SECRET_MIN characters, which is also what the ticket key is made from. Time is the
 * server's clock.
 */
export async function serverDeps(): Promise<ServerDeps | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret || secret.length < SECRET_MIN) return null;
  return {
    store: supabaseServerStore(url, secret),
    key: await ticketKey(secret),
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
