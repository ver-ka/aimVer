import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../account/backend';
import { TICKET_FRESH_MS } from '../account/ticket';
import { addTickets, clearTickets, poolNeeds, takeTicket } from './tickets';

const KEY = 'aimver.tickets.v1';
const ME = '00000000-0000-4000-8000-000000000001';
const YOU = '00000000-0000-4000-8000-000000000002';
const BOARD = { drill: 'gridshot', durationMs: 30000 } as const;
const NOW = 1_780_000_000_000;

let n = 0;
function ticket(over: Partial<Ticket> = {}): Ticket {
  n++;
  return { id: `8c1f2a3b-4d5e-4f60-8a7b-${String(n).padStart(12, '0')}`, uid: ME, drill: 'gridshot', durationMs: 30000, seed: n, iat: NOW, sig: 'sig', ...over };
}

let map: Map<string, string>;

beforeEach(() => {
  map = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ticket pool', () => {
  it('take returns the oldest of this user and board and removes it, never to come back', () => {
    const newer = ticket({ iat: NOW - 1000 });
    const older = ticket({ iat: NOW - 2000 });
    const other = ticket({ durationMs: 15000, iat: NOW - 3000 });
    addTickets([newer, older, other]);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(older);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(newer);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
    expect(takeTicket(ME, { drill: 'gridshot', durationMs: 15000 }, NOW)).toEqual(other);
  });

  it('a ticket 90 minutes and 1 ms old is dropped; 90 minutes old is fresh', () => {
    const stale = ticket({ iat: NOW - TICKET_FRESH_MS - 1 });
    const fresh = ticket({ iat: NOW - TICKET_FRESH_MS });
    addTickets([stale, fresh]);
    expect(TICKET_FRESH_MS).toBe(90 * 60_000);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(2);
    expect(JSON.parse(map.get(KEY)!)).toEqual([fresh]);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(fresh);
  });

  it("another user's ticket is dropped", () => {
    addTickets([ticket({ uid: YOU })]);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
    expect(JSON.parse(map.get(KEY)!)).toEqual([]);
  });

  it('poolNeeds is 3, then 1 after adding 2', () => {
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
    addTickets([ticket(), ticket()]);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(1);
    expect(poolNeeds(ME, { drill: 'flicks', durationMs: 30000 }, NOW)).toBe(3);
  });

  it('corrupt storage reads as empty; entries that do not parse are dropped', () => {
    map.set(KEY, '{not json');
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
    const good = ticket();
    map.set(KEY, JSON.stringify([{ ...ticket(), seed: -1 }, 'x', null, good]));
    expect(poolNeeds(ME, BOARD, NOW)).toBe(2);
    expect(JSON.parse(map.get(KEY)!)).toEqual([good]);
  });

  it('take on an empty pool is null', () => {
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
  });

  it('adding a ticket already held keeps one; clear empties the pool', () => {
    const t = ticket();
    addTickets([t]);
    addTickets([t]);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(2);
    clearTickets();
    expect(map.has(KEY)).toBe(false);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
  });

  it('works without storage', () => {
    vi.stubGlobal('localStorage', undefined);
    addTickets([ticket()]);
    clearTickets();
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
  });
});
