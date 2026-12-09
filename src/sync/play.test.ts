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
let backend: Pick<Backend, 'kind' | 'tickets' | 'dailyTickets'> | null;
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

/** Daily 9's noon, 2026-12-09 12:00 UTC: its tickets' issue time, and the clock of the daily's tests. */
const NOON = Date.UTC(2026, 11, 9, 12);
const DAY = 9;

function dailyTicket(n: number, day = DAY): Ticket {
  return { ...ticket(n), iat: NOON + (day - DAY) * 86_400_000, daily: day };
}

let dailyAsked: number;

function backendOf(kind: Backend['kind']): Pick<Backend, 'kind' | 'tickets' | 'dailyTickets'> {
  return {
    kind,
    tickets: async (_board, count) => ({ ok: true, data: Array.from({ length: count }, () => ticket(++minted)) }),
    dailyTickets: async (count) => (dailyAsked++, { ok: true, data: Array.from({ length: count }, () => dailyTicket(++minted)) }),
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
  dailyAsked = 0;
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
    backend = { kind: 'fake', dailyTickets: () => new Promise(() => {}), tickets: async () => (asked++, { ok: false, error: 'failed' }) };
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
      dailyTickets: () => new Promise(() => {}),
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
    backend = { kind: 'fake', dailyTickets: () => new Promise(() => {}), tickets: () => (asked++, new Promise((r) => setTimeout(() => r({ ok: false, error: 'failed' }), 100))) };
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
      backend = { kind: 'fake', dailyTickets: () => new Promise(() => {}), tickets: async (_board, count) => (asked++, { ok: true, data: Array.from({ length: count }, () => ticket(++minted)) }) };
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

describe('startDailyTicket', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOON });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('startDailyTicket takes a pooled ticket synchronously', async () => {
    const play = await fresh();
    play.topUpDaily(DAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(dailyAsked).toBe(1);
    expect(minted).toBe(3);
    expect(play.startDailyTicket(DAY, false)).toEqual(dailyTicket(1));
    expect(vi.getTimerCount()).toBe(0);
    expect(play.dailyTicketFor(DAY, true)).toEqual(dailyTicket(2));
    // The daily's tickets never serve a board, nor a board's the daily.
    expect(play.ticketFor(BOARD, false)).toBeNull();
    play.topUpTickets(BOARD);
    await vi.advanceTimersByTimeAsync(0);
    expect(play.dailyTicketFor(DAY, false)).toEqual(dailyTicket(3));
    expect(play.dailyTicketFor(DAY, false)).toBeNull();
    expect(play.ticketFor(BOARD, false)).toEqual(ticket(4));
  });

  it('it waits for the top-up when the pool is empty, at most TICKET_WAIT_MS', async () => {
    let answer: ((n: number) => void) | null = null;
    backend = {
      kind: 'fake',
      tickets: () => new Promise(() => {}),
      dailyTickets: (count) => (dailyAsked++, new Promise((r) => (answer = () => r({ ok: true, data: Array.from({ length: count }, () => dailyTicket(++minted)) })))),
    };
    let play = await fresh();
    let got = play.startDailyTicket(DAY, false);
    expect(got).toBeInstanceOf(Promise);
    let settled = false;
    void (got as Promise<void>).then(() => void (settled = true));
    await vi.advanceTimersByTimeAsync(300);
    expect(settled).toBe(false);
    answer!(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    expect(play.dailyTicketFor(DAY, false)).toEqual(dailyTicket(1));

    // Never answered: the wait ends at TICKET_WAIT_MS, and the run plays unranked.
    backend = { kind: 'fake', tickets: () => new Promise(() => {}), dailyTickets: () => (dailyAsked++, new Promise(() => {})) };
    localStorage.removeItem('aimver.tickets.v1');
    play = await fresh();
    got = play.startDailyTicket(DAY, false);
    settled = false;
    void (got as Promise<void>).then(() => void (settled = true));
    await vi.advanceTimersByTimeAsync(TICKET_WAIT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect(play.dailyTicketFor(DAY, false)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('signed out answers null synchronously', async () => {
    const play = await fresh();
    account = { state: 'out' };
    expect(play.startDailyTicket(DAY, false)).toBeNull();
    account = { state: 'claim', user: USER };
    expect(play.startDailyTicket(DAY, false)).toBeNull();
    account = { state: 'loading' };
    held = false;
    expect(play.startDailyTicket(DAY, false)).toBeNull();
    expect(dailyAsked).toBe(0);
  });

  it("minted tickets of another day are pooled for their own day; at 00:00:05 yesterday's pooled ticket is not taken", async () => {
    backend = { ...backendOf('fake'), dailyTickets: async (count) => (dailyAsked++, { ok: true, data: Array.from({ length: count }, () => dailyTicket(++minted, DAY + 1)) }) };
    const play = await fresh();
    play.topUpDaily(DAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(play.dailyTicketFor(DAY, false)).toBeNull();
    expect(play.dailyTicketFor(DAY + 1, false)).toEqual(dailyTicket(1, DAY + 1));

    // Yesterday's pooled tickets: past midnight, the start waits for today's and takes none of them.
    localStorage.removeItem('aimver.tickets.v1');
    // Minted by a server on the device's clock, at 23:59:50 of daily 9.
    backend = { ...backendOf('fake'), dailyTickets: async (count) => (dailyAsked++, { ok: true, data: Array.from({ length: count }, () => ({ ...dailyTicket(++minted), iat: Date.now() })) }) };
    const again = await fresh();
    vi.setSystemTime(Date.UTC(2026, 11, 9, 23, 59, 50));
    again.topUpDaily(DAY);
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.UTC(2026, 11, 9, 23, 59, 55));
    expect(again.dailyTicketFor(DAY, false)).toMatchObject({ daily: DAY });
    vi.setSystemTime(Date.UTC(2026, 11, 10, 0, 0, 5));
    expect(again.dailyTicketFor(DAY, false)).toBeNull();
    expect(again.dailyTicketFor(DAY + 1, false)).toBeNull();
  });

  it('a refused top-up pauses the daily under its own key, not the boards', async () => {
    backend = { ...backendOf('fake'), dailyTickets: async () => (dailyAsked++, { ok: false, error: 'failed' }) };
    const play = await fresh();
    play.topUpDaily(DAY);
    await vi.advanceTimersByTimeAsync(0);
    play.topUpDaily(DAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(dailyAsked).toBe(1);
    play.topUpTickets(BOARD);
    await vi.advanceTimersByTimeAsync(0);
    expect(minted).toBe(3);
  });

  it('null with e2e and a Supabase-kind backend', async () => {
    backend = backendOf('supabase');
    const play = await fresh();
    play.topUpDaily(DAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(play.dailyTicketFor(DAY, true)).toBeNull();
    expect(play.startDailyTicket(DAY, true)).toBeNull();
    expect(play.startDailyTicket(DAY, false)).toEqual(dailyTicket(1));
  });

  it('dailyRankable: signed out, or loading with no session held, a daily never ranks; loading with one held, it may', async () => {
    account = { state: 'out' } as Account;
    held = false;
    const play = await fresh();
    expect(play.dailyRankable()).toBe(false);
    turn({ state: 'loading' } as Account);
    expect(play.dailyRankable()).toBe(false);
    held = true;
    expect(play.dailyRankable()).toBe(true);
    held = false;
    turn(IN);
    expect(play.dailyRankable()).toBe(true);
  });

  it('keepDailyTopped tops up now and when the account turns `in`, not during a run', async () => {
    account = { state: 'loading' };
    const play = await fresh();
    const hooks = await import('./hooks');
    const off = play.keepDailyTopped(DAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(dailyAsked).toBe(0);
    turn(IN);
    await vi.advanceTimersByTimeAsync(0);
    expect(dailyAsked).toBe(1);
    play.dailyTicketFor(DAY, false);
    hooks.setRunActive(true);
    turn(IN);
    await vi.advanceTimersByTimeAsync(0);
    expect(dailyAsked).toBe(1);
    hooks.setRunActive(false);
    turn(IN);
    await vi.advanceTimersByTimeAsync(0);
    expect(dailyAsked).toBe(2);
    off();
    expect(accountListeners.size).toBe(0);
  });

  it("a closed day: three starts for yesterday past midnight make one mint, and its tickets stay pooled for today, at most TICKET_POOL", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 10, 0, 5));
    const today = DAY + 1;
    backend = { ...backendOf('fake'), dailyTickets: async (count) => (dailyAsked++, { ok: true, data: Array.from({ length: count }, () => ({ ...dailyTicket(++minted, today), iat: Date.now() })) }) };
    const play = await fresh();
    expect(play.dailyClosed(DAY)).toBe(false);
    // Today's pool already holds two.
    play.topUpDaily(today);
    await vi.advanceTimersByTimeAsync(0);
    expect(play.dailyTicketFor(today, false)).toEqual(expect.objectContaining({ daily: today }));
    expect(dailyAsked).toBe(1);

    const first = play.startDailyTicket(DAY, false);
    expect(first).toBeInstanceOf(Promise);
    let settled = false;
    void (first as Promise<void>).then(() => void (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    expect(dailyAsked).toBe(2);
    expect(play.dailyTicketFor(DAY, false)).toBeNull();
    // The page reads it so: a new daily is up.
    expect(play.dailyClosed(DAY)).toBe(true);
    expect(play.dailyClosed(today)).toBe(false);
    // The server has shown the day is over: no wait, no mint.
    expect(play.startDailyTicket(DAY, false)).toBeNull();
    expect(play.startDailyTicket(DAY, false)).toBeNull();
    play.topUpDaily(DAY);
    const off = play.keepDailyTopped(DAY);
    turn(IN);
    expect(play.dailyRankable()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    off();
    expect(dailyAsked).toBe(2);
    expect(vi.getTimerCount()).toBe(0);

    // The mint brought three of today's; the pool keeps one of them, back to TICKET_POOL.
    const kept = [0, 1, 2, 3].map(() => play.dailyTicketFor(today, false));
    expect(kept.slice(0, 3).every((t) => t?.daily === today)).toBe(true);
    expect(kept[3]).toBeNull();
    // Today itself is not closed.
    expect(play.startDailyTicket(today, false)).toBeInstanceOf(Promise);
  });
});
