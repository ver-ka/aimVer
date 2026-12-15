import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../account/backend';
import { TICKET_FRESH_MS, TICKET_TTL_MS } from '../account/ticket';
import { addTickets, clearTickets, dailyPoolNeeds, poolNeeds, takeDailyTicket, takeTicket } from './tickets';

const KEY = 'aimver.tickets.v1';
const ME = '00000000-0000-4000-8000-000000000001';
const YOU = '00000000-0000-4000-8000-000000000002';
const BOARD = { drill: 'gridshot', durationMs: 30000 } as const;
/** The device's clock; the tickets' iat is the server's. */
const NOW = 1_780_000_000_000;
const HOUR = 3_600_000;

let n = 0;
function ticket(over: Partial<Ticket> = {}): Ticket {
  n++;
  return { id: `8c1f2a3b-4d5e-4f60-8a7b-${String(n).padStart(12, '0')}`, uid: ME, drill: 'gridshot', durationMs: 30000, seed: n, iat: NOW, sig: 'sig', ...over };
}

let map: Map<string, string>;
const stored = () => JSON.parse(map.get(KEY)!) as { tickets: { ticket: Ticket; receivedAt: number }[]; taken: { id: string; at: number }[] };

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
    const newer = ticket();
    const older = ticket();
    const other = ticket({ durationMs: 15000 });
    addTickets([older], NOW - 2000);
    addTickets([newer, other], NOW - 1000);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(older);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(newer);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
    expect(takeTicket(ME, { drill: 'gridshot', durationMs: 15000 }, NOW)).toEqual(other);
  });

  it('a ticket received 90 minutes and 1 ms ago is dropped; 90 minutes ago is fresh', () => {
    const stale = ticket();
    const fresh = ticket();
    addTickets([stale], NOW - TICKET_FRESH_MS - 1);
    addTickets([fresh], NOW - TICKET_FRESH_MS);
    expect(TICKET_FRESH_MS).toBe(90 * 60_000);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(2);
    expect(stored().tickets).toEqual([{ ticket: fresh, receivedAt: NOW - TICKET_FRESH_MS }]);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(fresh);
  });

  it('freshness runs on the device clock: a clock hours fast keeps a new ticket, one hours slow still drops an old one', () => {
    // Fast: the device reads 3 hours past the server, so iat looks 3 hours old the moment it arrives.
    const fast = ticket({ iat: NOW - 3 * HOUR });
    addTickets([fast], NOW);
    expect(poolNeeds(ME, BOARD, NOW + 10 * 60_000)).toBe(2);
    expect(takeTicket(ME, BOARD, NOW + 10 * 60_000)).toEqual(fast);
    // Slow: the device reads 3 hours before the server, so iat stays in its future for hours.
    const slow = ticket({ iat: NOW + 3 * HOUR });
    addTickets([slow], NOW);
    expect(poolNeeds(ME, BOARD, NOW + TICKET_FRESH_MS)).toBe(2);
    expect(poolNeeds(ME, BOARD, NOW + TICKET_FRESH_MS + 1)).toBe(3);
    expect(takeTicket(ME, BOARD, NOW + TICKET_FRESH_MS + 1)).toBeNull();
  });

  it("another user's ticket is dropped", () => {
    addTickets([ticket({ uid: YOU })], NOW);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
    expect(stored().tickets).toEqual([]);
  });

  it('poolNeeds is 3, then 1 after adding 2', () => {
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
    addTickets([ticket(), ticket()], NOW);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(1);
    expect(poolNeeds(ME, { drill: 'flicks', durationMs: 30000 }, NOW)).toBe(3);
  });

  it('corrupt storage reads as empty; entries that do not parse are dropped', () => {
    for (const bad of ['{not json', '[]', 'null', '{"tickets":1,"taken":"x"}']) {
      map.set(KEY, bad);
      expect([bad, poolNeeds(ME, BOARD, NOW)]).toEqual([bad, 3]);
      expect(takeTicket(ME, BOARD, NOW)).toBeNull();
    }
    const good = { ticket: ticket(), receivedAt: NOW };
    map.set(
      KEY,
      JSON.stringify({
        tickets: [{ ticket: { ...ticket(), seed: -1 }, receivedAt: NOW }, { ticket: ticket(), receivedAt: 'now' }, { ...ticket(), receivedAt: NOW }, 'x', null, good],
        taken: [{ id: 'a', at: 'b' }, null],
      }),
    );
    expect(poolNeeds(ME, BOARD, NOW)).toBe(2);
    expect(stored()).toEqual({ tickets: [good], taken: [] });
  });

  it('take on an empty pool is null', () => {
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
  });

  it('a taken ticket leaves a tombstone, so no tab can add it back, until the ticket has expired', () => {
    const t = ticket();
    addTickets([t], NOW);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(t);
    expect(stored()).toEqual({ tickets: [], taken: [{ id: t.id, at: NOW }] });
    // A late refill answer, or another tab's write, holding the same ticket.
    addTickets([t], NOW + 1000);
    expect(takeTicket(ME, BOARD, NOW + 1000)).toBeNull();
    map.set(KEY, JSON.stringify({ tickets: [{ ticket: t, receivedAt: NOW }], taken: [{ id: t.id, at: NOW }] }));
    expect(takeTicket(ME, BOARD, NOW + 1000)).toBeNull();
    // The tombstone is pruned once the server would refuse the ticket anyway.
    expect(poolNeeds(ME, BOARD, NOW + TICKET_TTL_MS)).toBe(3);
    expect(stored().taken).toEqual([{ id: t.id, at: NOW }]);
    expect(poolNeeds(ME, BOARD, NOW + TICKET_TTL_MS + 1)).toBe(3);
    expect(stored().taken).toEqual([]);
  });

  it('adding a ticket already held keeps one; clear empties the pool', () => {
    const t = ticket();
    addTickets([t], NOW);
    addTickets([t], NOW);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(2);
    clearTickets(NOW);
    expect(map.has(KEY)).toBe(false);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
  });

  it('clear keeps the tombstones of taken tickets, so none comes back', () => {
    const [a, b] = [ticket(), ticket()];
    addTickets([a, b], NOW);
    expect(takeTicket(ME, BOARD, NOW)).toEqual(a);
    clearTickets(NOW);
    expect(stored()).toEqual({ tickets: [], taken: [{ id: a.id, at: NOW }] });
    addTickets([a], NOW);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
  });

  it('received time defaults to the device clock', () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const t = ticket();
      addTickets([t]);
      expect(stored().tickets).toEqual([{ ticket: t, receivedAt: NOW }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('works without storage', () => {
    vi.stubGlobal('localStorage', undefined);
    addTickets([ticket()], NOW);
    clearTickets();
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
  });
});

describe('the daily pool, apart from the boards\'', () => {
  /** Daily 9's tickets, issued on 2026-12-09 (eastern) by the server's clock (a fixture: ofDay never maps a number to a date, only compares iat with itself). */
  const DAY = 9;
  const MIDNIGHT = Date.UTC(2026, 11, 10, 5); // 00:00 eastern
  const ON_DAY = MIDNIGHT - 12 * HOUR;
  const daily = (over: Partial<Ticket> = {}) => ticket({ daily: DAY, iat: ON_DAY, ...over });

  it('a daily ticket never serves a board run', () => {
    addTickets([daily()], NOW);
    expect(takeTicket(ME, BOARD, NOW)).toBeNull();
    expect(poolNeeds(ME, BOARD, NOW)).toBe(3);
    expect(stored().tickets).toHaveLength(1);
  });

  it('a board ticket never serves the daily', () => {
    addTickets([ticket({ iat: ON_DAY })], NOW);
    expect(takeDailyTicket(ME, DAY, NOW)).toBeNull();
    expect(dailyPoolNeeds(ME, DAY, NOW)).toBe(3);
    expect(stored().tickets).toHaveLength(1);
  });

  it('takes the oldest of that day, leaving a tombstone', () => {
    const [older, newer] = [daily(), daily({ drill: 'flicks' })];
    addTickets([older], NOW - 2000);
    addTickets([newer], NOW - 1000);
    expect(takeDailyTicket(ME, DAY, NOW)).toEqual(older);
    expect(stored().taken).toEqual([{ id: older.id, at: NOW }]);
    addTickets([older], NOW);
    expect(takeDailyTicket(ME, DAY, NOW)).toEqual(newer);
    expect(takeDailyTicket(ME, DAY, NOW)).toBeNull();
  });

  it("yesterday's daily tickets are not taken today", () => {
    const yesterday = daily({ daily: DAY - 1, iat: ON_DAY - 24 * HOUR });
    addTickets([yesterday], NOW);
    expect(takeDailyTicket(ME, DAY, NOW)).toBeNull();
    expect(dailyPoolNeeds(ME, DAY, NOW)).toBe(3);
    // It still serves its own day, while that day lasts.
    expect(takeDailyTicket(ME, DAY - 1, NOW)).toEqual(yesterday);
  });

  it('dailyPoolNeeds counts that day only', () => {
    addTickets([daily(), daily(), daily({ daily: DAY + 1, iat: ON_DAY + 24 * HOUR }), ticket()], NOW);
    expect(dailyPoolNeeds(ME, DAY, NOW)).toBe(1);
    expect(dailyPoolNeeds(ME, DAY + 1, NOW)).toBe(2);
    expect(poolNeeds(ME, BOARD, NOW)).toBe(2);
    addTickets([daily({ uid: YOU })], NOW);
    expect(dailyPoolNeeds(ME, DAY, NOW)).toBe(1);
  });

  it('daily tickets age out with the same freshness rule', () => {
    const t = daily({ iat: MIDNIGHT - 2 * TICKET_FRESH_MS });
    addTickets([t], NOW);
    expect(dailyPoolNeeds(ME, DAY, NOW + TICKET_FRESH_MS)).toBe(2);
    expect(dailyPoolNeeds(ME, DAY, NOW + TICKET_FRESH_MS + 1)).toBe(3);
    expect(stored().tickets).toEqual([]);
  });

  it("a pooled daily ticket is taken only on its own day by the server's clock: 23:59:50 yes, 00:00:05 no, whatever the device's clock", () => {
    // Issued at 23:59:30 server time; the device reads 5 hours off the server, either way.
    for (const skew of [0, 5 * HOUR, -5 * HOUR]) {
      const t = daily({ iat: MIDNIGHT - 30_000 });
      const arrived = MIDNIGHT - 30_000 + skew;
      addTickets([t], arrived);
      expect(dailyPoolNeeds(ME, DAY, arrived + 20_000)).toBe(2);
      expect(dailyPoolNeeds(ME, DAY, arrived + 35_000)).toBe(3);
      expect(takeDailyTicket(ME, DAY, arrived + 35_000)).toBeNull();
      expect(takeDailyTicket(ME, DAY, arrived + 20_000)).toEqual(t);
    }
  });

  it("a daily ticket lives to the eastern midnight, not the UTC one", () => {
    const evening = daily({ iat: Date.parse('2026-12-14T23:30:00Z') }); // 6:30 pm eastern; tickets stay fresh 90 min
    addTickets([evening], Date.parse('2026-12-14T23:30:00Z'));
    expect(dailyPoolNeeds(ME, DAY, Date.parse('2026-12-15T00:30:00Z'))).toBe(2);
    const early = daily({ iat: Date.parse('2026-12-15T04:30:00Z') }); // 11:30 pm eastern
    clearTickets();
    addTickets([early], Date.parse('2026-12-15T04:30:00Z'));
    expect(dailyPoolNeeds(ME, DAY, Date.parse('2026-12-15T05:00:01Z'))).toBe(3);
  });

  it('every ticket of one mint shares its issue time, and leaves the day together', () => {
    const mint = [daily({ iat: MIDNIGHT - 10_000 }), daily({ iat: MIDNIGHT - 10_000 }), daily({ iat: MIDNIGHT - 10_000 })];
    addTickets(mint, NOW);
    expect(dailyPoolNeeds(ME, DAY, NOW + 9_999)).toBe(0);
    expect(dailyPoolNeeds(ME, DAY, NOW + 10_000)).toBe(3);
  });
});
