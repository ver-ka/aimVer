// The play page's side of ranked runs: a ticket taken from the pool at the start, and the pool refilled
// in the background. A start that finds its board's pool empty may wait, up to TICKET_WAIT_MS, for the
// board's top-up rather than play unranked without a word (the owner's report of 2026-12-06); a start
// whose ticket is pooled waits on nothing.

import type { Backend, Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { loadBackend } from '../account/client';
import { getAccount } from '../app/components/useAccount';
import { runLengthMs } from '../game/setup';
import { DRILL_IDS, type DrillId } from '../sim';
import { loadSettings } from '../store';
import { addTickets, poolNeeds, takeTicket } from './tickets';

/** After a refill fails (offline, or the server's mint limits: too fast), that board is not asked again for this long. */
export const TOP_UP_PAUSE_MS = 300_000;
/** The longest a start waits for its board's ticket when the pool has none. */
export const TICKET_WAIT_MS = 2000;
/** localStorage key of the drill last played ranked-eligible, for the pool filled at page load. */
export const LAST_DRILL_KEY = 'aimver.lastDrill.v1';

/** The backend once loaded (undefined until then), so ticketFor can answer synchronously (preflight N10). */
let backend: Backend | null | undefined;
/** Each board's top-up in flight. */
const refilling = new Map<string, Promise<void>>();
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

/**
 * A run's ticket at its start. From the pool when it holds one, synchronously: nothing is awaited.
 * Null, synchronously, when the run cannot rank: not signed in with a handle, `board` null, or `e2e`
 * with a backend known not to be the fake. Else (the pool is empty) a promise of the ticket that the
 * board's top-up brings, the one in flight or one asked for now, within TICKET_WAIT_MS; of null once
 * that top-up has brought none, or when the time is up. A late answer fills the pool for the next run.
 */
export function startTicket(board: Board | null, e2e: boolean): Ticket | null | Promise<Ticket | null> {
  const pooled = ticketFor(board, e2e);
  if (pooled !== null || board === null || playerId() === null) return pooled;
  // e2e before the backend is known: the top-up loads it, and ticketFor then asks it again.
  if (e2e && backend !== undefined && backend?.kind !== 'fake') return null;
  return ticketWithin(board, e2e, TICKET_WAIT_MS);
}

async function ticketWithin(board: Board, e2e: boolean, ms: number): Promise<Ticket | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([topUp(board, true).catch(() => undefined), late]);
  } finally {
    clearTimeout(timer);
  }
  return ticketFor(board, e2e);
}

/** In the background; asks for poolNeeds tickets of this board. One request per board at a time. Remembers its drill for a signed-in player. */
export function topUpTickets(board: Board): void {
  void topUp(board, true).catch(() => undefined);
}

/**
 * In the background, at page load: tops up the player's current board, the drill last played (gridshot
 * before any) at the length set on home (clusters at its own).
 */
export function topUpCurrent(): void {
  let drill: DrillId = 'gridshot';
  try {
    const stored = localStorage.getItem(LAST_DRILL_KEY);
    if (DRILL_IDS.includes(stored as DrillId)) drill = stored as DrillId;
  } catch {
    // No storage: gridshot.
  }
  void topUp({ drill, durationMs: runLengthMs(drill, loadSettings().durationMs) }, false).catch(() => undefined);
}

/** The board's top-up: the one in flight, else a new one; settled at once while the board is paused or nobody is signed in with a handle. */
function topUp(board: Board, remember: boolean): Promise<void> {
  const key = keyOf(board);
  const inFlight = refilling.get(key);
  if (inFlight) return inFlight;
  if (Date.now() < (pausedUntil.get(key) ?? 0)) return Promise.resolve();
  // Signed out (or no handle): nothing to ask for, and the backend is not loaded for it.
  if (playerId() === null) return Promise.resolve();
  const refill = fill(board, key, remember).finally(() => refilling.delete(key));
  refilling.set(key, refill);
  return refill;
}

async function fill(board: Board, key: string, remember: boolean): Promise<void> {
  backend = await loadBackend();
  const uid = playerId();
  if (backend === null || uid === null) return;
  if (remember) {
    try {
      localStorage.setItem(LAST_DRILL_KEY, board.drill);
    } catch {
      // No storage: page loads fill gridshot's pool.
    }
  }
  const count = poolNeeds(uid, board, Date.now());
  if (count === 0) return;
  const res = await backend.tickets(board, count);
  // Signed out, or another player, while it was asked: the pool keeps only the player's own anyway.
  if (res.ok) addTickets(res.data.filter((t) => t.uid === uid));
  else pausedUntil.set(key, Date.now() + TOP_UP_PAUSE_MS);
}
