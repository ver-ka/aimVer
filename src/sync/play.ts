// The play page's side of ranked runs: a ticket taken from the pool at the start, without waiting, and
// the pool refilled in the background. Nothing here waits on the network before a run starts.

import type { Backend, Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { loadBackend } from '../account/client';
import { getAccount } from '../app/components/useAccount';
import { addTickets, poolNeeds, takeTicket } from './tickets';

/** After a refill fails (offline, or the server's mint limits), that board is not asked again for this long. */
export const TOP_UP_PAUSE_MS = 60_000;

/** The backend once loaded (undefined until then), so ticketFor can answer synchronously (preflight N10). */
let backend: Backend | null | undefined;
const refilling = new Set<string>();
const pausedUntil = new Map<string, number>();

const keyOf = (b: Board) => `${b.drill}:${b.durationMs}`;

/** The signed-in player with a handle, or null. */
function playerId(): string | null {
  const a = getAccount();
  return a.state === 'in' ? a.user.id : null;
}

/** Starts loading the backend if nobody has; its kind is known on a later call. */
function backendNow(): Backend | null | undefined {
  if (backend === undefined) {
    loadBackend().then(
      (b) => void (backend = b),
      () => undefined,
    );
  }
  return backend;
}

/**
 * Synchronous. Null when not signed in with a handle, `board` is null, the pool is empty, or `e2e`
 * with a backend that is not the fake (simulated input never reaches a real board).
 */
export function ticketFor(board: Board | null, e2e: boolean): Ticket | null {
  if (board === null) return null;
  const uid = playerId();
  if (uid === null) return null;
  if (e2e && backendNow()?.kind !== 'fake') return null;
  return takeTicket(uid, board, Date.now());
}

/** In the background; asks for poolNeeds tickets of this board. One request per board at a time. */
export function topUpTickets(board: Board): void {
  void topUp(board).catch(() => undefined);
}

async function topUp(board: Board): Promise<void> {
  const key = keyOf(board);
  if (refilling.has(key) || Date.now() < (pausedUntil.get(key) ?? 0)) return;
  refilling.add(key);
  try {
    backend = await loadBackend();
    const uid = playerId();
    if (backend === null || uid === null) return;
    const count = poolNeeds(uid, board, Date.now());
    if (count === 0) return;
    const res = await backend.tickets(board, count);
    // Signed out, or another player, while it was asked: the pool keeps only the player's own anyway.
    if (res.ok) addTickets(res.data.filter((t) => t.uid === uid));
    else pausedUntil.set(key, Date.now() + TOP_UP_PAUSE_MS);
  } finally {
    refilling.delete(key);
  }
}
