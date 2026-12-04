// What the server's cores (tickets.ts, and Tasks 10 and 12's) are given: the store they read and write,
// the ticket key and their sources of time, seeds and ids. The route handlers build it from the
// Supabase keys (env.ts); the fake backend builds it over its own state (src/account/fake/server.ts),
// so one core answers both. Nothing here holds a secret, so the fake may import it.

import type { Board } from '../account/boards';

export interface ServerStore {
  /** The user a session token belongs to, or null. */
  userOf(token: string): Promise<string | null>;
  /** The player's profile, or null when the player has not claimed a handle. */
  profileOf(userId: string): Promise<{ handle: string; banned: boolean } | null>;
  /**
   * Whether the player may be given `count` more tickets of `board` (mint_guard): 'too_fast' past 30
   * a board in a rolling hour or 300 in all in a rolling day, recording nothing; else the grant is
   * recorded and 'ok'.
   */
  mintAllowed(userId: string, board: Board, count: number): Promise<'ok' | 'too_fast'>;
}

export interface ServerDeps {
  store: ServerStore;
  /** The ticket key (ticketKey). */
  key: CryptoKey;
  now(): number;
  /** A uint32. */
  seed(): number;
  uuid(): string;
}

/** A core's answer: the HTTP status and its JSON body. */
export interface Reply<T> {
  status: number;
  body: T | { error: string };
}
