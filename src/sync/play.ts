// The play page's side of ranked runs: a ticket taken from the pool at the start, and the pool refilled
// in the background. A start that finds its board's pool empty may wait, up to TICKET_WAIT_MS, for the
// board's top-up rather than play unranked without a word (the owner's report of 2026-12-06); on a
// cold load the same wait covers reading the account first. A start whose ticket is pooled waits on nothing.
// The daily has its own pool and top-up (startDailyTicket), under the same rules; its tickets never
// serve a board, nor a board's the daily.

import type { Backend, Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { loadBackend, sessionMaybeHeld } from '../account/client';
import { getAccount, onAccount } from '../app/components/useAccount';
import { runLengthMs } from '../game/setup';
import { DRILL_IDS, type DrillId } from '../sim';
import { loadSettings } from '../store';
import { isRunActive } from './hooks';
import { addTickets, dailyPoolNeeds, poolNeeds, takeDailyTicket, takeTicket } from './tickets';

/** After a refill fails (offline, or the server's mint limits: too fast), that board is not asked again for this long. */
export const TOP_UP_PAUSE_MS = 300_000;
/** The longest a start waits for its board's ticket when the pool has none, the cold-load account wait included (one budget for both). */
export const TICKET_WAIT_MS = 2000;
/** localStorage key of the drill last played ranked-eligible, for the pool filled at page load. */
export const LAST_DRILL_KEY = 'aimver.lastDrill.v1';

/** The backend once loaded (undefined until then), so ticketFor can answer synchronously (preflight N10). */
let backend: Backend | null | undefined;
/** Each board's (and each daily's, `daily:<day>`) top-up in flight. */
const refilling = new Map<string, Promise<void>>();
const pausedUntil = new Map<string, number>();
/** Dailies the server has shown are over: a mint answered with none of their tickets. Never asked again on this page. */
const closedDays = new Set<number>();

const keyOf = (b: Board) => `${b.drill}:${b.durationMs}`;

/** The signed-in player with a handle, or null. */
function playerId(): string | null {
  const a = getAccount();
  return a.state === 'in' ? a.user.id : null;
}

/** A cold load: the account still being read, with a session that may be held, so it may yet turn `in`. */
function maybeIn(): boolean {
  return getAccount().state === 'loading' && sessionMaybeHeld();
}

/**
 * Whether a run on `board` ranks once it has a ticket: a board, and signed in with a handle, or maybe
 * (maybeIn). A run that ends with no ticket while this holds went up unranked, and its result says so;
 * signed out, or without a handle, a run never ranks and says nothing.
 */
export function rankable(board: Board | null): boolean {
  return board !== null && canRank();
}

/** Signed in with a handle, or maybe (maybeIn). */
function canRank(): boolean {
  return playerId() !== null || maybeIn();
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
 * Null, synchronously, when the run cannot rank (rankable), or with `e2e` on a backend known not to be
 * the fake. Else a promise that settles, with no ticket, once the start may take its own (ticketFor):
 * when the board's top-up has answered, the one in flight or one asked for now; at once when the
 * account is read as anything but `in`; at TICKET_WAIT_MS at the latest. On a cold load (maybeIn) the
 * same TICKET_WAIT_MS covers reading the account first. The start takes its ticket only if it is still
 * live then, so a wait left behind (a restart, Escape, the page going) leaves it in the pool; so does
 * an answer after the time is up, for the next run.
 */
export function startTicket(board: Board | null, e2e: boolean): Ticket | null | Promise<void> {
  if (board === null || !rankable(board)) return null;
  const pooled = ticketFor(board, e2e);
  if (pooled !== null) return pooled;
  // No backend at all; or e2e on a known backend that is not the fake. Before the backend is known,
  // e2e waits: the top-up loads it, and ticketFor then asks it again.
  if (backend === null || (e2e && backend !== undefined && backend.kind !== 'fake')) return null;
  return readyWithin(() => topUp(board, true), TICKET_WAIT_MS);
}

/** Settles once `up` (a top-up) has answered, the account read first if it is still loading, or after `ms`, whichever is sooner. */
function readyWithin(up: () => Promise<void>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let off = () => {};
    let asked = false;
    const done = () => {
      clearTimeout(timer);
      off();
      resolve();
    };
    // Read as anything but `in`, the top-up settles at once (topUp), and the wait with it.
    const ask = () => {
      if (asked) return;
      asked = true;
      off();
      void up()
        .catch(() => undefined)
        .then(done);
    };
    const timer = setTimeout(done, ms);
    if (getAccount().state === 'loading') {
      off = onAccount((a) => {
        if (a.state !== 'loading') ask();
      });
      if (getAccount().state === 'loading') return;
    }
    ask();
  });
}

/** In the background; asks for poolNeeds tickets of this board. One request per board at a time. Remembers its drill for a signed-in player. */
export function topUpTickets(board: Board): void {
  void topUp(board, true).catch(() => undefined);
}

/**
 * The play page's board, in the background: topped up now, and again whenever the account turns `in`
 * (a cold load reads it after the page is up), unless a run is live: its end tops it up. Returns the
 * unsubscribe.
 */
export function keepTopped(board: Board): () => void {
  topUpTickets(board);
  return onAccount((a) => {
    if (a.state === 'in' && !isRunActive()) topUpTickets(board);
  });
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
  return refill(keyOf(board), (key) => fill(board, key, remember));
}

/** The top-up under `key`: the one in flight, else `run`'s; settled at once while `key` is paused or nobody is signed in with a handle. */
function refill(key: string, run: (key: string) => Promise<void>): Promise<void> {
  const inFlight = refilling.get(key);
  if (inFlight) return inFlight;
  if (Date.now() < (pausedUntil.get(key) ?? 0)) return Promise.resolve();
  // Signed out (or no handle): nothing to ask for, and the backend is not loaded for it.
  if (playerId() === null) return Promise.resolve();
  const p = run(key).finally(() => refilling.delete(key));
  refilling.set(key, p);
  return p;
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

// The daily's side: the same rules as a board's, over the pool's tickets of daily `day` (takeDailyTicket).

/** As ticketFor, for daily `day`: a pooled ticket of that day still on its own day, or null. */
export function dailyTicketFor(day: number, e2e: boolean): Ticket | null {
  const uid = playerId();
  if (uid === null) return null;
  if (e2e && backendNow()?.kind !== 'fake') return null;
  return takeDailyTicket(uid, day, Date.now());
}

/**
 * As startTicket, for daily `day`: a pooled ticket synchronously; null synchronously when the run
 * cannot rank, or with `e2e` on a backend known not to be the fake; else a promise that settles once
 * the daily's top-up has answered, or at TICKET_WAIT_MS at the latest, after which the start takes
 * its own (dailyTicketFor). None by then: the run plays unranked. Null synchronously, with nothing
 * asked, for a day the server has shown is over (closedDays): the page catches the day change.
 */
export function startDailyTicket(day: number, e2e: boolean): Ticket | null | Promise<void> {
  if (!canRank() || closedDays.has(day)) return null;
  const pooled = dailyTicketFor(day, e2e);
  if (pooled !== null) return pooled;
  if (backend === null || (e2e && backend !== undefined && backend.kind !== 'fake')) return null;
  return readyWithin(() => dailyUp(day), TICKET_WAIT_MS);
}

/** Whether a daily run ranks once it has a ticket: signed in with a handle, or maybe (a cold load). Without, it plays unranked by design. */
export function dailyRankable(): boolean {
  return canRank();
}

/** Whether the server has shown daily `day` is over (a mint answered with none of its tickets): the page offers the new daily. */
export function dailyClosed(day: number): boolean {
  return closedDays.has(day);
}

/** In the background; asks for dailyPoolNeeds tickets of daily `day`. One request at a time; paused under `daily:<day>` after a refusal. */
export function topUpDaily(day: number): void {
  void dailyUp(day).catch(() => undefined);
}

/** As keepTopped, for daily `day`. Returns the unsubscribe. */
export function keepDailyTopped(day: number): () => void {
  topUpDaily(day);
  return onAccount((a) => {
    if (a.state === 'in' && !isRunActive()) topUpDaily(day);
  });
}

function dailyUp(day: number): Promise<void> {
  if (closedDays.has(day)) return Promise.resolve();
  return refill(`daily:${day}`, (key) => dailyFill(day, key));
}

async function dailyFill(day: number, key: string): Promise<void> {
  backend = await loadBackend();
  const uid = playerId();
  if (backend === null || uid === null) return;
  const count = dailyPoolNeeds(uid, day, Date.now());
  if (count === 0) return;
  // The server mints today's tickets; any whose daily is not `day` (midnight passed) are pooled for
  // their own day, up to TICKET_POOL of it, and a mint with none of `day`'s closes `day` (no device clock).
  const res = await backend.dailyTickets(count);
  if (!res.ok) {
    pausedUntil.set(key, Date.now() + TOP_UP_PAUSE_MS);
    return;
  }
  const mine = res.data.filter((t) => t.uid === uid);
  if (mine.length > 0 && !mine.some((t) => t.daily === day)) closedDays.add(day);
  const now = Date.now();
  const room = new Map<number | undefined, number>();
  addTickets(
    mine.filter((t) => {
      if (t.daily === day) return true;
      const left = room.get(t.daily) ?? (t.daily === undefined ? 0 : dailyPoolNeeds(uid, t.daily, now));
      room.set(t.daily, left - 1);
      return left > 0;
    }),
    now,
  );
}
