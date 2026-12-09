// POST /api/tickets: signed tickets for a board, or for today's daily, for a signed-in player with a
// handle who is not banned, within the mint limits (mint_guard).

import type { Ticket } from '../account/backend';
import { isBoard, type Board } from '../account/boards';
import { TICKET_POOL, signTicket } from '../account/ticket';
import { dailyToday } from './daily';
import type { Reply, ServerDeps } from './store';

/** An integer count 1..TICKET_POOL. */
const countFits = (count: unknown): count is number => Number.isInteger(count) && (count as number) >= 1 && (count as number) <= TICKET_POOL;

/**
 * `{ drill, durationMs, count }` with a board, or `{ daily: true, count }` (today's daily, by the
 * server's clock), with an integer count 1..TICKET_POOL; else null. A body naming `daily` at all is a
 * daily request, and only the literal true is one.
 */
function ticketRequest(body: unknown): { board: Board; count: number } | { daily: true; count: number } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { drill, durationMs, count, daily } = body as Record<string, unknown>;
  if (daily !== undefined) return daily === true && countFits(count) ? { daily, count } : null;
  if (typeof drill !== 'string' || typeof durationMs !== 'number') return null;
  const board = { drill, durationMs };
  if (!isBoard(board) || !countFits(count)) return null;
  return { board, count };
}

export async function handleTickets(deps: ServerDeps, token: string | null, body: unknown): Promise<Reply<{ tickets: Ticket[] }>> {
  const user = token === null ? null : await deps.store.userOf(token);
  if (user === null) return { status: 401, body: { error: 'unauthorised' } };
  const profile = await deps.store.profileOf(user);
  if (profile === null) return { status: 403, body: { error: 'no_handle' } };
  if (profile.banned) return { status: 403, body: { error: 'banned' } };
  const req = ticketRequest(body);
  if (req === null) return { status: 400, body: { error: 'bad_request' } };
  if (!('daily' in req)) {
    const refused = await mint(deps, user, req.board, req.count);
    if (refused) return refused;
    const tickets: Ticket[] = [];
    for (let i = 0; i < req.count; i++) {
      const { drill, durationMs } = req.board;
      tickets.push(await signTicket(deps.key, { id: deps.uuid(), uid: user, drill, durationMs, seed: deps.seed(), iat: deps.now() }));
    }
    return { status: 200, body: { tickets } };
  }
  // Today's daily by the server's clock, read once: every ticket of the call is for the same day, and none for a day not yet begun.
  if (deps.daily === null) return { status: 503, body: { error: 'unconfigured' } };
  const iat = deps.now();
  const today = await dailyToday(deps.daily, iat);
  if (today === null) return { status: 404, body: { error: 'no_daily' } };
  const { drill, durationMs, seed, number } = today;
  const refused = await mint(deps, user, { drill, durationMs }, req.count);
  if (refused) return refused;
  const tickets: Ticket[] = [];
  for (let i = 0; i < req.count; i++) tickets.push(await signTicket(deps.key, { id: deps.uuid(), uid: user, drill, durationMs, seed, iat, daily: number }));
  return { status: 200, body: { tickets } };
}

/** The mint limits (mint_guard) for `count` tickets of `board`: null when granted (and recorded), else the refusal. */
async function mint(deps: ServerDeps, user: string, board: Board, count: number): Promise<Reply<never> | null> {
  const answer = await deps.store.mintAllowed(user, board, count);
  // A user deleted since the token was read: answered as no user at all.
  if (answer === 'no_user') return { status: 401, body: { error: 'unauthorised' } };
  if (answer !== 'ok') return { status: 429, body: { error: 'too_fast' } };
  return null;
}
