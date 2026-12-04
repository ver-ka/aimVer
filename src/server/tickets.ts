// POST /api/tickets: signed tickets for a board, for a signed-in player with a handle who is not
// banned, within the mint limits (mint_guard).

import type { Ticket } from '../account/backend';
import { isBoard, type Board } from '../account/boards';
import { TICKET_POOL, signTicket } from '../account/ticket';
import type { Reply, ServerDeps } from './store';

/** `{ drill, durationMs, count }` with a board and an integer count 1..TICKET_POOL, or null. */
function ticketRequest(body: unknown): { board: Board; count: number } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { drill, durationMs, count } = body as Record<string, unknown>;
  if (typeof drill !== 'string' || typeof durationMs !== 'number') return null;
  const board = { drill, durationMs };
  if (!isBoard(board) || !Number.isInteger(count) || (count as number) < 1 || (count as number) > TICKET_POOL) return null;
  return { board, count: count as number };
}

export async function handleTickets(deps: ServerDeps, token: string | null, body: unknown): Promise<Reply<{ tickets: Ticket[] }>> {
  const user = token === null ? null : await deps.store.userOf(token);
  if (user === null) return { status: 401, body: { error: 'unauthorised' } };
  const profile = await deps.store.profileOf(user);
  if (profile === null) return { status: 403, body: { error: 'no_handle' } };
  if (profile.banned) return { status: 403, body: { error: 'banned' } };
  const req = ticketRequest(body);
  if (req === null) return { status: 400, body: { error: 'bad_request' } };
  const mint = await deps.store.mintAllowed(user, req.board, req.count);
  // A user deleted since the token was read: answered as no user at all.
  if (mint === 'no_user') return { status: 401, body: { error: 'unauthorised' } };
  if (mint !== 'ok') return { status: 429, body: { error: 'too_fast' } };
  const tickets: Ticket[] = [];
  for (let i = 0; i < req.count; i++) {
    const { drill, durationMs } = req.board;
    tickets.push(await signTicket(deps.key, { id: deps.uuid(), uid: user, drill, durationMs, seed: deps.seed(), iat: deps.now() }));
  }
  return { status: 200, body: { tickets } };
}
