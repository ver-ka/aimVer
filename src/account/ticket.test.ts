import { describe, expect, it } from 'vitest';
import type { Ticket } from './backend';
import { parseTicket, signTicket, ticketKey, ticketMessage, ticketTiming, verifyTicket } from './ticket';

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
    for (const change of [{ id: '8c1f2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4c' }, { seed: 1 }, { uid: '00000000-0000-4000-8000-000000000002' }, { iat: t.iat + 1 }, { drill: 'flicks' }, { durationMs: 15000 }]) {
      expect([change, await verifyTicket(key, { ...t, ...change })]).toEqual([change, null]);
    }
    expect(await verifyTicket(await ticketKey('other'), t)).toBeNull();
    expect(await verifyTicket(key, { ...t, sig: t.sig.slice(1) })).toBeNull();
    expect(await verifyTicket(key, { ...t, sig: '!!!' })).toBeNull();
  });

  it('only the canonical signature and numbers verify', async () => {
    const key = await ticketKey('secret');
    const t = await signTicket(key, UNSIGNED);
    // 43 base64url characters hold 258 bits: the last one's low 2 bits are padding. Another last
    // character with the same top 4 bits decodes to the same 32 bytes but is not what signTicket writes.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const last = alphabet.indexOf(t.sig[42]);
    const twin = t.sig.slice(0, 42) + alphabet[last ^ 1];
    expect(Buffer.from(twin, 'base64url')).toEqual(Buffer.from(t.sig, 'base64url'));
    expect(await verifyTicket(key, { ...t, sig: twin })).toBeNull();
    // -0 prints as 0, so it signs the same message as 0, but is not the number the server signed.
    const zero = await signTicket(key, { ...UNSIGNED, seed: 0, iat: 0 });
    expect(await verifyTicket(key, zero)).toEqual(zero);
    expect(await verifyTicket(key, { ...zero, seed: -0 })).toBeNull();
    expect(await verifyTicket(key, { ...zero, iat: -0 })).toBeNull();
    // Padded, or with more characters, the same bytes do not verify either.
    expect(await verifyTicket(key, { ...t, sig: `${t.sig}=` })).toBeNull();
    expect(await verifyTicket(key, { ...t, sig: `${t.sig}A` })).toBeNull();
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

  it('a v1 ticket signs as before (guard)', async () => {
    // Signed under key 'secret' before daily tickets existed: these bytes must keep verifying.
    const v1: Ticket = { ...UNSIGNED, sig: 'vr96aB__HQOYGiX-1aSQUm0rPzZYkOkEEMx_r2BhbpI' };
    const key = await ticketKey('secret');
    expect(await verifyTicket(key, v1)).toEqual(v1);
    expect(await signTicket(key, UNSIGNED)).toEqual(v1);
    expect('daily' in (await signTicket(key, UNSIGNED))).toBe(false);
    expect(ticketMessage(UNSIGNED)).not.toContain('v2');
  });

  it('a daily ticket signs the v2 message', () => {
    expect(ticketMessage({ ...UNSIGNED, daily: 9 })).toBe(
      'v2.8c1f2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b.00000000-0000-4000-8000-000000000001.gridshot.30000.4000000000.1780000000000.9',
    );
  });

  it('a daily ticket round-trips', async () => {
    const key = await ticketKey('secret');
    const t = await signTicket(key, { ...UNSIGNED, daily: 9 });
    expect(t).toEqual({ ...UNSIGNED, daily: 9, sig: t.sig });
    expect(await verifyTicket(key, t)).toEqual(t);
    expect(await verifyTicket(key, JSON.parse(JSON.stringify(t)))).toEqual(t);
    expect(parseTicket(t)).toEqual(t);
  });

  it('the day is signed: changing it, deleting it or adding one fails', async () => {
    const key = await ticketKey('secret');
    const t = await signTicket(key, { ...UNSIGNED, daily: 9 });
    expect(await verifyTicket(key, { ...t, daily: 10 })).toBeNull();
    expect(await verifyTicket(key, { ...t, daily: 8 })).toBeNull();
    const stripped: Partial<Ticket> = { ...t };
    delete stripped.daily;
    expect(await verifyTicket(key, stripped)).toBeNull();
    // A board ticket presented as a daily.
    const board = await signTicket(key, UNSIGNED);
    expect(await verifyTicket(key, { ...board, daily: 9 })).toBeNull();
    expect(await verifyTicket(key, { ...board, daily: 1 })).toBeNull();
    // Each other field of a daily ticket is signed too.
    for (const change of [{ seed: 1 }, { drill: 'flicks' }, { durationMs: 15000 }, { iat: t.iat + 1 }]) {
      expect([change, await verifyTicket(key, { ...t, ...change })]).toEqual([change, null]);
    }
  });

  it('signTicket refuses a bad daily: a ticket no server would verify is never minted', async () => {
    const key = await ticketKey('secret');
    for (const daily of [0, 1.5, -1, NaN, Infinity, 2 ** 53, '3', null]) {
      await expect(signTicket(key, { ...UNSIGNED, daily } as Omit<Ticket, 'sig'>)).rejects.toThrow(/daily/);
    }
    expect((await signTicket(key, { ...UNSIGNED, daily: 1 })).daily).toBe(1);
  });

  it('parseTicket refuses a bad daily', async () => {
    const t = { ...UNSIGNED, sig: 'vr96aB__HQOYGiX-1aSQUm0rPzZYkOkEEMx_r2BhbpI' };
    for (const daily of [0, 1.5, '3', -1, -0, NaN, Infinity, 2 ** 53, null, true, [3]]) {
      expect([daily, parseTicket({ ...t, daily })]).toEqual([daily, null]);
    }
    expect(parseTicket({ ...t, daily: 1 })).toEqual({ ...t, daily: 1 });
    expect(parseTicket({ ...t, daily: undefined })).toEqual(t);
    expect('daily' in parseTicket({ ...t, daily: undefined })!).toBe(false);
  });

  it('timing for a 15000 ms run: not before iat + run - 2 s, not after iat + 2 h', () => {
    const t = { ...UNSIGNED, durationMs: 15000, sig: '' };
    expect(ticketTiming(t, 15000, t.iat + 13000)).toBe('ok');
    expect(ticketTiming(t, 15000, t.iat + 12999)).toBe('too_soon');
    expect(ticketTiming(t, 15000, t.iat + 7_200_000)).toBe('ok');
    expect(ticketTiming(t, 15000, t.iat + 7_200_001)).toBe('expired');
  });
});
