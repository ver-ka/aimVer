// The browser's pool of tickets, so a ranked run starts without waiting on the network.
//
// Each ticket is kept with the local time it arrived, and is fresh for TICKET_FRESH_MS of that clock:
// the server's iat is on another clock, and a device's clock may be hours off. A taken ticket leaves
// a tombstone (its id and the local time it was taken) for TICKET_TTL_MS, past which the server
// refuses it anyway, so no tab or late write can put it back. Daily tickets are kept apart: the
// board reads never see them, and the daily's see only its day's. Every read drops stale tickets, other
// players' tickets, tombstoned ones and entries that do not parse, and writes the rest back.

import type { Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { easternDay } from '../time/eastern';
import { TICKET_FRESH_MS, TICKET_POOL, TICKET_TTL_MS, parseTicket } from '../account/ticket';

/** localStorage key of the pool. */
export const TICKETS_KEY = 'aimver.tickets.v1';

interface Pooled { ticket: Ticket; receivedAt: number }
interface Taken { id: string; at: number }
interface Pool { tickets: Pooled[]; taken: Taken[] }

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function pooledOf(v: unknown): Pooled | null {
  if (typeof v !== 'object' || v === null) return null;
  const { ticket, receivedAt } = v as Record<string, unknown>;
  const t = parseTicket(ticket);
  return t && finite(receivedAt) ? { ticket: t, receivedAt } : null;
}

function takenOf(v: unknown): Taken | null {
  if (typeof v !== 'object' || v === null) return null;
  const { id, at } = v as Record<string, unknown>;
  return typeof id === 'string' && finite(at) ? { id, at } : null;
}

/** The pool at `now`: tombstones younger than TICKET_TTL_MS, and the tickets that parse and are not tombstoned. Unreadable is empty. */
function load(now: number): Pool {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(TICKETS_KEY) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return { tickets: [], taken: [] };
    const { tickets, taken } = raw as Record<string, unknown>;
    const tomb = (Array.isArray(taken) ? taken.map(takenOf) : []).filter((x) => x !== null).filter((x) => now <= x.at + TICKET_TTL_MS);
    const gone = new Set(tomb.map((x) => x.id));
    const held = (Array.isArray(tickets) ? tickets.map(pooledOf) : []).filter((x) => x !== null).filter((x) => !gone.has(x.ticket.id));
    return { tickets: held, taken: tomb };
  } catch {
    return { tickets: [], taken: [] };
  }
}

/** False when storage refuses. */
function save(pool: Pool): boolean {
  try {
    localStorage.setItem(TICKETS_KEY, JSON.stringify(pool));
    return true;
  } catch {
    return false;
  }
}

/** The pool kept for `userId` at `now`, written back; its tickets that `pick` keeps, oldest first. */
function read(userId: string, now: number, pick: (p: Pooled) => boolean): { pool: Pool; mine: Pooled[] } {
  const loaded = load(now);
  const pool = { ...loaded, tickets: loaded.tickets.filter((p) => p.ticket.uid === userId && now <= p.receivedAt + TICKET_FRESH_MS) };
  save(pool);
  const mine = pool.tickets.filter(pick).sort((a, b) => a.receivedAt - b.receivedAt || a.ticket.iat - b.ticket.iat);
  return { pool, mine };
}

/** Removes and returns the oldest of `mine`, leaving its tombstone, or null; null as well when storage refuses the removal. */
function take({ pool, mine }: { pool: Pool; mine: Pooled[] }, now: number): Ticket | null {
  const p = mine[0];
  if (p === undefined) return null;
  const saved = save({ tickets: pool.tickets.filter((x) => x !== p), taken: [...pool.taken, { id: p.ticket.id, at: now }] });
  return saved ? p.ticket : null;
}

/** A board ticket of `board` (never a daily's). */
const ofBoard = (board: Board) => (p: Pooled) =>
  p.ticket.daily === undefined && p.ticket.drill === board.drill && p.ticket.durationMs === board.durationMs;

/**
 * A daily ticket of `day`, still on its own eastern day by the server's clock at `now`: its iat plus the
 * time since it arrived (on the device's clock, so an offset device clock cancels). The server closes
 * a daily soon after its day ends, so a start after midnight never takes yesterday's ticket; tickets
 * of one mint share their iat and leave together.
 */
const ofDay = (day: number, now: number) => (p: Pooled) =>
  p.ticket.daily === day && easternDay(p.ticket.iat + (now - p.receivedAt)) === easternDay(p.ticket.iat);

/**
 * Removes and returns the oldest fresh board ticket of this player and board, leaving its tombstone,
 * or null. Null as well when storage refuses the removal, so a ticket is never handed out twice.
 */
export function takeTicket(userId: string, board: Board, now: number): Ticket | null {
  return take(read(userId, now, ofBoard(board)), now);
}

/** How many board tickets of this player and board the pool lacks: TICKET_POOL minus the fresh ones. */
export function poolNeeds(userId: string, board: Board, now: number): number {
  return Math.max(0, TICKET_POOL - read(userId, now, ofBoard(board)).mine.length);
}

/** As takeTicket, for daily `day`: only its tickets still on their own day (ofDay), never another day's or a board's. */
export function takeDailyTicket(userId: string, day: number, now: number): Ticket | null {
  return take(read(userId, now, ofDay(day, now)), now);
}

/** How many tickets of daily `day` the pool lacks: TICKET_POOL minus the fresh ones still on their day. */
export function dailyPoolNeeds(userId: string, day: number, now: number): number {
  return Math.max(0, TICKET_POOL - read(userId, now, ofDay(day, now)).mine.length);
}

/** Adds the tickets that parse and are neither held nor taken, as received at `now` (local time). */
export function addTickets(tickets: readonly Ticket[], now: number = Date.now()): void {
  const pool = load(now);
  const seen = new Set([...pool.tickets.map((p) => p.ticket.id), ...pool.taken.map((x) => x.id)]);
  for (const v of tickets) {
    const t = parseTicket(v);
    if (t === null || seen.has(t.id)) continue;
    seen.add(t.id);
    pool.tickets.push({ ticket: t, receivedAt: now });
  }
  save(pool);
}

/**
 * Drops every ticket (sign out), keeping the tombstones of taken ones, so a ticket already played
 * never comes back into the pool. An empty pool is removed.
 */
export function clearTickets(now: number = Date.now()): void {
  const { taken } = load(now);
  try {
    if (taken.length === 0) localStorage.removeItem(TICKETS_KEY);
    else save({ tickets: [], taken });
  } catch {
    // No storage: nothing is held.
  }
}
