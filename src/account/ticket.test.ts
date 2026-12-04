import { describe, expect, it } from 'vitest';
import type { Ticket } from './backend';
import { signTicket, ticketKey, ticketMessage, ticketTiming, verifyTicket } from './ticket';

const UNSIGNED: Omit<Ticket, 'sig'> = {
  id: '8c1f2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  uid: '00000000-0000-4000-8000-000000000001',
  drill: 'gridshot',
  durationMs: 30000,
  seed: 4_000_000_000,
  iat: 1_780_000_000_000,
};

describe('tickets', () => {
  it('signs the v1 message', () => {
    expect(ticketMessage(UNSIGNED)).toBe(
      'v1.8c1f2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b.00000000-0000-4000-8000-000000000001.gridshot.30000.4000000000.1780000000000',
    );
  });

  it('sign then verify round-trips, with a base64url signature', async () => {
    const key = await ticketKey('secret');
    const t = await signTicket(key, UNSIGNED);
    expect(t).toEqual({ ...UNSIGNED, sig: t.sig });
    expect(t.sig).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await verifyTicket(key, t)).toEqual(t);
    // Through JSON, as it travels, and with a field the server does not know left out of the answer.
    expect(await verifyTicket(key, { ...JSON.parse(JSON.stringify(t)), extra: 1 })).toEqual(t);
  });

  it('a changed field or another key does not verify', async () => {
    const key = await ticketKey('secret');
    const t = await signTicket(key, UNSIGNED);
    for (const change of [{ seed: 1 }, { uid: '00000000-0000-4000-8000-000000000002' }, { iat: t.iat + 1 }, { drill: 'flicks' }, { durationMs: 15000 }]) {
      expect([change, await verifyTicket(key, { ...t, ...change })]).toEqual([change, null]);
    }
    expect(await verifyTicket(await ticketKey('other'), t)).toBeNull();
    expect(await verifyTicket(key, { ...t, sig: t.sig.slice(1) })).toBeNull();
    expect(await verifyTicket(key, { ...t, sig: '!!!' })).toBeNull();
  });

  it('a bad shape does not verify', async () => {
    const key = await ticketKey('secret');
    const t = await signTicket(key, UNSIGNED);
    const noSeed: Partial<Ticket> = { ...t };
    delete noSeed.seed;
    for (const bad of [
      noSeed,
      { ...t, seed: 2 ** 32 },
      { ...t, seed: -1 },
      { ...t, seed: 1.5 },
      { ...t, id: 'not-a-uuid' },
      { ...t, id: t.id.toUpperCase() },
      { ...t, durationMs: '30000' },
      { ...t, durationMs: 10000 },
      { ...t, drill: 'nope' },
      { ...t, iat: 1.5 },
      { ...t, sig: 1 },
    ]) {
      expect([bad, await verifyTicket(key, bad)]).toEqual([bad, null]);
    }
    for (const bad of [null, 1, 'ticket', [t]]) expect(await verifyTicket(key, bad)).toBeNull();
  });

  it('timing for a 15000 ms run: not before iat + run - 2 s, not after iat + 2 h', () => {
    const t = { ...UNSIGNED, durationMs: 15000, sig: '' };
    expect(ticketTiming(t, 15000, t.iat + 13000)).toBe('ok');
    expect(ticketTiming(t, 15000, t.iat + 12999)).toBe('too_soon');
    expect(ticketTiming(t, 15000, t.iat + 7_200_000)).toBe('ok');
    expect(ticketTiming(t, 15000, t.iat + 7_200_001)).toBe('expired');
  });
});
