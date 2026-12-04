// The browser's pool of tickets, so a ranked run starts without waiting on the network. Every read
// drops stale tickets, other players' tickets and entries that do not parse, and writes the rest back.

import type { Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { TICKET_FRESH_MS, TICKET_POOL, parseTicket } from '../account/ticket';

/** localStorage key of the pool. */
export const TICKETS_KEY = 'aimver.tickets.v1';

/** Every entry that parses; an unreadable pool is empty. */
function loadAll(): Ticket[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(TICKETS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.map(parseTicket).filter((t) => t !== null);
  } catch {
    return [];
  }
}

/** False when storage refuses. */
function save(tickets: readonly Ticket[]): boolean {
  try {
    localStorage.setItem(TICKETS_KEY, JSON.stringify(tickets));
    return true;
  } catch {
    return false;
  }
}

/** The pool kept for `userId` at `now`, written back; the tickets of `board` in it, oldest first. */
function read(userId: string, board: Board, now: number): { kept: Ticket[]; mine: Ticket[] } {
  const kept = loadAll().filter((t) => t.uid === userId && now <= t.iat + TICKET_FRESH_MS);
  save(kept);
  const mine = kept.filter((t) => t.drill === board.drill && t.durationMs === board.durationMs).sort((a, b) => a.iat - b.iat);
  return { kept, mine };
}

/**
 * Removes and returns the oldest fresh ticket of this player and board, or null. Null as well when
 * storage refuses the removal, so a ticket is never handed out twice.
 */
export function takeTicket(userId: string, board: Board, now: number): Ticket | null {
  const { kept, mine } = read(userId, board, now);
  const t = mine[0];
  if (t === undefined) return null;
  return save(kept.filter((x) => x !== t)) ? t : null;
}

/** How many tickets of this player and board the pool lacks: TICKET_POOL minus the fresh ones. */
export function poolNeeds(userId: string, board: Board, now: number): number {
  return Math.max(0, TICKET_POOL - read(userId, board, now).mine.length);
}

/** Adds the tickets that parse and are not held already. */
export function addTickets(tickets: readonly Ticket[]): void {
  const all = loadAll();
  const held = new Set(all.map((t) => t.id));
  for (const v of tickets) {
    const t = parseTicket(v);
    if (t === null || held.has(t.id)) continue;
    held.add(t.id);
    all.push(t);
  }
  save(all);
}

export function clearTickets(): void {
  try {
    localStorage.removeItem(TICKETS_KEY);
  } catch {
    // No storage: nothing is held.
  }
}
