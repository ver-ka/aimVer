// The server's store over Supabase, as the service role (the secret key): the service_role functions
// of the migrations through rpc, the submissions table for an outcome, and the private logs bucket.
// Server only: it holds a client with the secret key, so nothing the browser loads may import it
// (secret.test.ts checks).

import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import type { RunRow, SubmitResult } from '../account/backend';
import type { Board } from '../account/boards';
import { rowOfRun } from '../account/supabase/map';
import type { ServerStore } from './store';

const GUARD_ANSWERS = ['ok', 'done', 'pending', 'ticket_used', 'too_fast', 'daily_cap'] as const;
/** The auth server's statuses that refuse a token itself. */
const TOKEN_REFUSED: readonly number[] = [400, 401, 403, 404];
/** foreign_key_violation: a row naming a user that is gone. */
const FK_VIOLATION = '23503';

/** A database error as an Error, its code kept. */
class DbError extends Error {
  constructor(
    readonly call: string,
    readonly code: string,
    message: string,
  ) {
    super(`${call}: ${code} ${message}`);
    this.name = 'DbError';
  }
}

/** The data of a PostgREST answer, or a DbError for its error. */
async function data(call: string, q: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<unknown> {
  const { data, error } = await q;
  if (error) throw new DbError(call, error.code ?? '', error.message ?? '');
  return data;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class SupabaseServerStore implements ServerStore {
  constructor(private readonly db: SupabaseClient) {}

  /** The auth server checks the token (signature, expiry, a session not signed out); it is never decoded here. */
  async userOf(token: string): Promise<string | null> {
    const { data, error } = await this.db.auth.getUser(token);
    if (error) {
      // A token the auth server refuses is no user: malformed (400), forged or expired (401), of a
      // session signed out or revoked (session_not_found, which auth-js reports as
      // AuthSessionMissingError, 400; or 403), or of a user deleted (404). Anything else, a rate
      // limit (429) or the auth server failing or out of reach (AuthRetryableFetchError, 5xx), is an
      // error, not an answer about the token.
      if (!isAuthRetryableFetchError(error) && TOKEN_REFUSED.includes(error.status ?? 0)) return null;
      throw error;
    }
    return data.user?.id ?? null;
  }

  async profileOf(userId: string): Promise<{ handle: string; banned: boolean } | null> {
    const row = (await data('profileOf', this.db.from('profiles').select('handle, banned').eq('id', userId).maybeSingle())) as { handle?: unknown; banned?: unknown } | null;
    return row && typeof row.handle === 'string' && typeof row.banned === 'boolean' ? { handle: row.handle, banned: row.banned } : null;
  }

  async mintAllowed(userId: string, board: Board, count: number): Promise<'ok' | 'too_fast' | 'no_user'> {
    const { data, error } = await this.db.rpc('mint_guard', { p_user: userId, p_drill: board.drill, p_duration_ms: board.durationMs, p_count: count });
    if (error?.code === FK_VIOLATION) return 'no_user';
    if (error) throw new DbError('mint_guard', error.code ?? '', error.message ?? '');
    if (data === 'ok' || data === 'too_fast') return data;
    throw new DbError('mint_guard', '', `unexpected answer ${JSON.stringify(data)}`);
  }

  async guard(userId: string, ticketId: string, runId: string): Promise<(typeof GUARD_ANSWERS)[number]> {
    const answer = await data('submit_guard', this.db.rpc('submit_guard', { p_user: userId, p_ticket: ticketId, p_run: runId }));
    if (GUARD_ANSWERS.includes(answer as (typeof GUARD_ANSWERS)[number])) return answer as (typeof GUARD_ANSWERS)[number];
    throw new DbError('submit_guard', '', `unexpected answer ${JSON.stringify(answer)}`);
  }

  async outcome(ticketId: string): Promise<SubmitResult | null> {
    const row = (await data('outcome', this.db.from('submissions').select('outcome').eq('ticket_id', ticketId).maybeSingle())) as { outcome?: unknown } | null;
    const o = row?.outcome;
    return typeof o === 'object' && o !== null && !Array.isArray(o) ? (o as SubmitResult) : null;
  }

  async finish(ticketId: string, result: SubmitResult, detail: unknown): Promise<void> {
    await data('submit_finish', this.db.rpc('submit_finish', { p_ticket: ticketId, p_outcome: result, p_detail: detail ?? null }));
  }

  async topScore(board: Board): Promise<number | null> {
    return num(await data('top_score', this.db.rpc('top_score', { p_drill: board.drill, p_duration_ms: board.durationMs })));
  }

  async bestOf(userId: string, board: Board, since: string | null): Promise<number | null> {
    const args = { p_user: userId, p_drill: board.drill, p_duration_ms: board.durationMs, p_since: since };
    return num(await data('best_score', this.db.rpc('best_score', args)));
  }

  async writeRun(userId: string, row: RunRow): Promise<boolean> {
    return (await data('server_write_run', this.db.rpc('server_write_run', { p_user: userId, p_run: rowOfRun(userId, row) }))) === true;
  }

  async putLog(path: string, gz: Uint8Array): Promise<boolean> {
    const { error } = await this.db.storage.from('logs').upload(path, gz, { upsert: true, contentType: 'application/gzip' });
    return error === null;
  }

  async clearLog(userId: string, runId: string): Promise<void> {
    await data('clear_log_paths', this.db.rpc('clear_log_paths', { p_refs: [{ user_id: userId, run_id: runId }] }));
  }

  async rankOf(userId: string, board: Board): Promise<{ rank: number; total: number } | null> {
    const args = { p_drill: board.drill, p_duration_ms: board.durationMs, p_since: null, p_user: userId };
    const rows = await data('board_rank', this.db.rpc('board_rank', args));
    const r: unknown = Array.isArray(rows) ? rows[0] : null;
    if (typeof r !== 'object' || r === null) return null;
    const { rank, total } = r as { rank: unknown; total: unknown };
    return typeof rank === 'number' && typeof total === 'number' ? { rank, total } : null;
  }
}

/** The service-role client: no session of its own to keep or refresh. */
export function serviceClient(url: string, secretKey: string, fetchImpl?: typeof fetch): SupabaseClient {
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(fetchImpl ? { global: { fetch: fetchImpl } } : {}),
  });
}

export function supabaseServerStore(url: string, secretKey: string): ServerStore {
  return new SupabaseServerStore(serviceClient(url, secretKey));
}
