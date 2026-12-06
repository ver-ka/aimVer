import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, Ticket } from '../account/backend';
import type { Account } from '../app/components/useAccount';
import { TICKET_WAIT_MS } from './play';

const ME = '00000000-0000-4000-8000-000000000001';
const BOARD = { drill: 'gridshot', durationMs: 30000 } as const;
const USER = { id: ME, avatarUrl: null, provider: null };
/** The tickets' issue time: fresh on the device's clock. */
const IAT = Date.now();

const IN: Account = { state: 'in', user: USER, profile: {} as never };

let account: Account;
let backend: Pick<Backend, 'kind' | 'tickets'> | null;
let minted: number;
/** sessionMaybeHeld's answer. */
let held: boolean;
const accountListeners = new Set<(a: Account) => void>();

vi.mock('../app/components/useAccount', () => ({
  getAccount: () => account,
  onAccount: (cb: (a: Account) => void) => {
    accountListeners.add(cb);
    return () => void accountListeners.delete(cb);
  },
}));
vi.mock('../account/client', () => ({ loadBackend: async () => backend, sessionMaybeHeld: () => held }));

/** The account read as `a`, and every listener told. */
function turn(a: Account): void {
  account = a;
  for (const l of [...accountListeners]) l(a);
}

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
  account = IN;
  held = true;
  accountListeners.clear();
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
  type Play = Awaited<ReturnType<typeof fresh>>;
  interface Start {
    /** The run's ticket once its wait is over (undefined until then, and for a start left behind). */
    answer: Ticket | null | undefined;
    settled: boolean;
    /** The start left behind (Escape, R, the page going): it takes no ticket when its wait ends. */
    leave(): void;
  }

  /** A start that waits, as the play page makes one: when the wait is over, it takes its ticket (ticketFor) if it is still live. */
  function start(play: Play, e2e = false): Start {
    const got = play.startTicket(BOARD, e2e);
    expect(got).toBeInstanceOf(Promise);
    let live = true;
    const s: Start = { answer: undefined, settled: false, leave: () => void (live = false) };
    void (got as Promise<void>).then(() => {
      s.settled = true;
      if (live) s.answer = play.ticketFor(BOARD, e2e);
    });
    return s;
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
      const w = start(play);
      await vi.advanceTimersByTimeAsync(299);
      expect(w.settled).toBe(false);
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
      const w = start(play);
      await vi.advanceTimersByTimeAsync(1999);
      expect(w.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(w.answer).toBeNull();
      expect(play.rankable(BOARD)).toBe(true);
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

  describe('a start left behind during its wait takes no ticket', () => {
    it('one left (Escape, R, the page going), then a live one: the live start gets the first ticket, and the pool keeps two', async () => {
      vi.useFakeTimers();
      slowBackend(300);
      const play = await fresh();
      const left = start(play);
      left.leave();
      const live = start(play);
      await vi.advanceTimersByTimeAsync(300);
      expect(left.settled).toBe(true);
      expect(left.answer).toBeUndefined();
      expect(live.answer).toEqual(ticket(1));
      expect(minted).toBe(3);
      expect(play.ticketFor(BOARD, false)).toEqual(ticket(2));
      expect(play.ticketFor(BOARD, false)).toEqual(ticket(3));
    });

    it('three restarts during the wait: the live start still gets a ticket from the three that came within the 2 s', async () => {
      vi.useFakeTimers();
      slowBackend(300);
      const play = await fresh();
      const left = [0, 1, 2].map(() => {
        const s = start(play);
        s.leave();
        return s;
      });
      const live = start(play);
      await vi.advanceTimersByTimeAsync(300);
      expect(left.map((s) => [s.settled, s.answer])).toEqual([
        [true, undefined],
        [true, undefined],
        [true, undefined],
      ]);
      expect(live.answer).toEqual(ticket(1));
      expect(minted).toBe(3);
      expect(play.ticketFor(BOARD, false)).toEqual(ticket(2));
    });
  });

  describe('a cold load: the account still being read, with a session held', () => {
    it('read as `in` within the 2 s: the start waits for the account, then for its ticket', async () => {
      vi.useFakeTimers();
      account = { state: 'loading' };
      const n = slowBackend(300);
      const play = await fresh();
      expect(play.rankable(BOARD)).toBe(true);
      const w = start(play);
      await vi.advanceTimersByTimeAsync(500);
      // Nobody to ask for until the account is read.
      expect(n.asked).toBe(0);
      turn(IN);
      await vi.advanceTimersByTimeAsync(299);
      expect(w.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(w.answer).toEqual(ticket(1));
      expect(n.asked).toBe(1);
      expect(accountListeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('one 2 s for both: read at 1500 ms, a top-up of 1000 ms still ends the wait at 2000 ms; its late ticket stays pooled', async () => {
      vi.useFakeTimers();
      account = { state: 'loading' };
      slowBackend(1000);
      const play = await fresh();
      const w = start(play);
      await vi.advanceTimersByTimeAsync(1500);
      turn(IN);
      await vi.advanceTimersByTimeAsync(499);
      expect(w.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(w.answer).toBeNull();
      await vi.advanceTimersByTimeAsync(500);
      expect(play.ticketFor(BOARD, false)).toEqual(ticket(1));
    });

    it('a held session never read: after 2000 ms, no ticket and nothing asked; the run plays, and its result says unranked', async () => {
      vi.useFakeTimers();
      account = { state: 'loading' };
      const n = slowBackend(0);
      const play = await fresh();
      const w = start(play);
      await vi.advanceTimersByTimeAsync(1999);
      expect(w.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(w.answer).toBeNull();
      expect(n.asked).toBe(0);
      expect(accountListeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      // Still being read when the run ends: it could have ranked, so its result says unranked.
      expect(play.rankable(BOARD)).toBe(true);
    });

    it('read as signed out during the wait: the wait ends then, and the run says nothing', async () => {
      vi.useFakeTimers();
      account = { state: 'loading' };
      const n = slowBackend(0);
      const play = await fresh();
      const w = start(play);
      await vi.advanceTimersByTimeAsync(100);
      turn({ state: 'out' });
      await vi.advanceTimersByTimeAsync(0);
      expect(w.answer).toBeNull();
      expect(n.asked).toBe(0);
      expect(play.rankable(BOARD)).toBe(false);
    });
  });

  it('a top-up that brings none ends the wait when it answers, and a paused board waits for nothing', async () => {
    vi.useFakeTimers();
    let asked = 0;
    backend = { kind: 'fake', tickets: () => (asked++, new Promise((r) => setTimeout(() => r({ ok: false, error: 'failed' }), 100))) };
    const play = await fresh();
    const w = start(play);
    await vi.advanceTimersByTimeAsync(100);
    expect(w.answer).toBeNull();
    // Refused: the board is paused, so the next start's wait ends at once, asking nothing.
    const again = start(play);
    await vi.advanceTimersByTimeAsync(0);
    expect(again.answer).toBeNull();
    expect(asked).toBe(1);
  });

  it('null at once when the run cannot rank: signed out (no session held), no handle, no board, or e2e on a Supabase-kind backend', async () => {
    const n = slowBackend(null);
    let play = await fresh();
    expect(play.startTicket(null, false)).toBeNull();
    expect(play.rankable(null)).toBe(false);
    account = { state: 'out' };
    expect(play.startTicket(BOARD, false)).toBeNull();
    expect(play.rankable(BOARD)).toBe(false);
    account = { state: 'claim', user: USER };
    expect(play.startTicket(BOARD, false)).toBeNull();
    expect(play.rankable(BOARD)).toBe(false);
    // Still being read, but no session stored: signed out, as before, with no wait and no label.
    account = { state: 'loading' };
    held = false;
    expect(play.startTicket(BOARD, false)).toBeNull();
    expect(play.rankable(BOARD)).toBe(false);
    expect(n.asked).toBe(0);
    expect(accountListeners.size).toBe(0);

    held = true;
    account = IN;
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
    const w = start(play, true);
    await settle();
    expect(w.answer).toEqual(ticket(1));
  });
});

describe('keepTopped', () => {
  it("tops up the page's board now, and again when the account turns `in`; not while a run is live, and not once unsubscribed", async () => {
    vi.useFakeTimers();
    try {
      account = { state: 'loading' };
      let asked = 0;
      backend = { kind: 'fake', tickets: async (_board, count) => (asked++, { ok: true, data: Array.from({ length: count }, () => ticket(++minted)) }) };
      const play = await fresh();
      const hooks = await import('./hooks');
      const off = play.keepTopped(BOARD);
      await vi.advanceTimersByTimeAsync(0);
      // Not read yet: nobody to ask for.
      expect(asked).toBe(0);
      turn(IN);
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toBe(1);
      expect(play.ticketFor(BOARD, false)).toEqual(ticket(1));
      // Read again during a run: its end tops up, not this.
      hooks.setRunActive(true);
      turn(IN);
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toBe(1);
      hooks.setRunActive(false);
      turn(IN);
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toBe(2);
      off();
      expect(accountListeners.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
