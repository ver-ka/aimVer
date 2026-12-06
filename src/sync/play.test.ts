import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, Ticket } from '../account/backend';
import type { Account } from '../app/components/useAccount';
import { TICKET_WAIT_MS } from './play';

const ME = '00000000-0000-4000-8000-000000000001';
const BOARD = { drill: 'gridshot', durationMs: 30000 } as const;
const USER = { id: ME, avatarUrl: null, provider: null };
/** The tickets' issue time: fresh on the device's clock. */
const IAT = Date.now();

let account: Account;
let backend: Pick<Backend, 'kind' | 'tickets'> | null;
let minted: number;

vi.mock('../app/components/useAccount', () => ({ getAccount: () => account }));
vi.mock('../account/client', () => ({ loadBackend: async () => backend }));

function ticket(n: number): Ticket {
  return { id: `8c1f2a3b-4d5e-4f60-8a7b-${String(n).padStart(12, '0')}`, uid: ME, drill: 'gridshot', durationMs: 30000, seed: 100 + n, iat: IAT, sig: 'x'.repeat(43) };
}

function backendOf(kind: Backend['kind']): Pick<Backend, 'kind' | 'tickets'> {
  return {
    kind,
    tickets: async (_board, count) => ({ ok: true, data: Array.from({ length: count }, () => ticket(++minted)) }),
  };
}

/** A fresh play module (its loaded backend is module state). */
async function fresh() {
  vi.resetModules();
  return import('./play');
}

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  minted = 0;
  account = { state: 'in', user: USER, profile: {} as never };
  backend = backendOf('fake');
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ticketFor', () => {
  it('a ticket with the fake, once the pool holds one; the pool tops up to three', async () => {
    const { ticketFor, topUpTickets } = await fresh();
    expect(ticketFor(BOARD, true)).toBeNull();
    topUpTickets(BOARD);
    await settle();
    expect(minted).toBe(3);
    expect(ticketFor(BOARD, true)).toEqual(ticket(1));
    expect(ticketFor(BOARD, false)).toEqual(ticket(2));
    topUpTickets(BOARD);
    await settle();
    expect(minted).toBe(5);
  });

  it('null signed out, or signed in without a handle', async () => {
    const { ticketFor, topUpTickets } = await fresh();
    topUpTickets(BOARD);
    await settle();
    account = { state: 'out' };
    expect(ticketFor(BOARD, false)).toBeNull();
    account = { state: 'claim', user: USER };
    expect(ticketFor(BOARD, false)).toBeNull();
  });

  it('null with e2e and a Supabase-kind backend', async () => {
    backend = backendOf('supabase');
    const { ticketFor, topUpTickets } = await fresh();
    topUpTickets(BOARD);
    await settle();
    expect(ticketFor(BOARD, true)).toBeNull();
    expect(ticketFor(BOARD, false)).toEqual(ticket(1));
  });

  it('null for a null board', async () => {
    const { ticketFor, topUpTickets } = await fresh();
    topUpTickets(BOARD);
    await settle();
    expect(ticketFor(null, true)).toBeNull();
    expect(ticketFor(null, false)).toBeNull();
  });

  it('a refused top-up is not asked again at once', async () => {
    let asked = 0;
    backend = { kind: 'fake', tickets: async () => (asked++, { ok: false, error: 'failed' }) };
    const { topUpTickets } = await fresh();
    topUpTickets(BOARD);
    await settle();
    topUpTickets(BOARD);
    await settle();
    expect(asked).toBe(1);
  });
});

describe('startTicket', () => {
  /** The answer of a start's wait as it settles: undefined until then. */
  function watch(got: Ticket | null | Promise<Ticket | null>): { answer: Ticket | null | undefined } {
    expect(got).toBeInstanceOf(Promise);
    const w: { answer: Ticket | null | undefined } = { answer: undefined };
    void (got as Promise<Ticket | null>).then((t) => (w.answer = t));
    return w;
  }

  /** Tickets answered after `ms` (never, for null), counting the asks. */
  function slowBackend(ms: number | null): { asked: number } {
    const n = { asked: 0 };
    backend = {
      kind: 'fake',
      tickets: (_board, count) => {
        n.asked++;
        if (ms === null) return new Promise(() => {});
        return new Promise((r) => setTimeout(() => r({ ok: true, data: Array.from({ length: count }, () => ticket(++minted)) }), ms));
      },
    };
    return n;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('waits for an in-flight ticket at the start, up to 2 s', () => {
    it('the pool is empty and the top-up in flight answers at 300 ms: the run gets that ticket', async () => {
      expect(TICKET_WAIT_MS).toBe(2000);
      vi.useFakeTimers();
      const n = slowBackend(300);
      const play = await fresh();
      // The page's top-up: the start waits for that one, asking for none of its own.
      play.topUpTickets(BOARD);
      const w = watch(play.startTicket(BOARD, false));
      await vi.advanceTimersByTimeAsync(299);
      expect(w.answer).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(w.answer).toEqual(ticket(1));
      expect(n.asked).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('the top-up never answers: after 2000 ms, no ticket, and the run plays unranked', async () => {
      vi.useFakeTimers();
      const n = slowBackend(null);
      const play = await fresh();
      // None in flight: the start asks for one.
      const w = watch(play.startTicket(BOARD, false));
      await vi.advanceTimersByTimeAsync(1999);
      expect(w.answer).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(w.answer).toBeNull();
      expect(n.asked).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('the pool already holds a ticket: taken at once, no top-up awaited', async () => {
      const n = slowBackend(0);
      const play = await fresh();
      play.topUpTickets(BOARD);
      await settle();
      await settle();
      expect(n.asked).toBe(1);
      vi.useFakeTimers();
      // A ticket, not a promise: nothing to await, and no timer set.
      expect(play.startTicket(BOARD, false)).toEqual(ticket(1));
      expect(vi.getTimerCount()).toBe(0);
      expect(n.asked).toBe(1);
    });
  });

  it('a top-up that brings none ends the wait when it answers, and a paused board waits for nothing', async () => {
    vi.useFakeTimers();
    let asked = 0;
    backend = { kind: 'fake', tickets: () => (asked++, new Promise((r) => setTimeout(() => r({ ok: false, error: 'failed' }), 100))) };
    const play = await fresh();
    const w = watch(play.startTicket(BOARD, false));
    await vi.advanceTimersByTimeAsync(100);
    expect(w.answer).toBeNull();
    // Refused: the board is paused, so the next start's wait ends at once, asking nothing.
    const again = watch(play.startTicket(BOARD, false));
    await vi.advanceTimersByTimeAsync(0);
    expect(again.answer).toBeNull();
    expect(asked).toBe(1);
  });

  it('null at once when the run cannot rank: signed out, no handle, no board, or e2e on a Supabase-kind backend', async () => {
    const n = slowBackend(null);
    let play = await fresh();
    expect(play.startTicket(null, false)).toBeNull();
    account = { state: 'out' };
    expect(play.startTicket(BOARD, false)).toBeNull();
    account = { state: 'claim', user: USER };
    expect(play.startTicket(BOARD, false)).toBeNull();
    expect(n.asked).toBe(0);

    account = { state: 'in', user: USER, profile: {} as never };
    backend = backendOf('supabase');
    play = await fresh();
    play.topUpTickets(BOARD);
    await settle();
    play.ticketFor(BOARD, false);
    play.ticketFor(BOARD, false);
    play.ticketFor(BOARD, false);
    // The pool is empty, but e2e input never reaches a real board: no wait.
    expect(play.startTicket(BOARD, true)).toBeNull();
  });

  it('e2e before the backend is known: waits for the top-up, which loads it, and ranks on the fake', async () => {
    const play = await fresh();
    const w = watch(play.startTicket(BOARD, true));
    await settle();
    expect(w.answer).toEqual(ticket(1));
  });
});
