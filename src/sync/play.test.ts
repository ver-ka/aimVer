import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, Ticket } from '../account/backend';
import type { Account } from '../app/components/useAccount';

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
