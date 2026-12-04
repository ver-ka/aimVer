import { afterEach, describe, expect, it, vi } from 'vitest';
import { HANDLE_COOLDOWN_MS } from '../handle';
import { FAKE_STATE_KEY } from '../client';
import { backendContract } from '../contract';
import type { Backend } from '../backend';
import { FakeBackend } from './backend';
import { emptyState } from './state';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function mapStorage(): Store & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

const PLAYERS = { 1: 'discord', 2: 'google' } as const;

backendContract('fake', async () => {
  const backend = new FakeBackend(mapStorage());
  return {
    backend,
    signInAs: (n) => backend.signIn(PLAYERS[n]),
    signOut: () => backend.signOut(),
    elapse: async (ms) => backend.control.advance(ms),
  };
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('fake backend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts from the empty state, and from it again when storage holds garbage', async () => {
    const s = mapStorage();
    const b = new FakeBackend(s);
    expect(b.control.get()).toEqual(emptyState());
    s.setItem(FAKE_STATE_KEY, '{nope');
    expect(await b.session()).toBeNull();
    expect(b.control.get()).toEqual(emptyState());
  });

  it('signs in as one fixed UUID per provider', async () => {
    const b = new FakeBackend(mapStorage());
    const ids: string[] = [];
    for (const p of ['discord', 'google', 'github', 'discord'] as const) {
      await b.signIn(p);
      ids.push((await b.session())!.id);
    }
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids).size).toBe(3);
    expect(ids[3]).toBe(ids[0]);
    expect(b.control.get().users).toHaveLength(3);
  });

  it('tells subscribers of sign in and sign out until they unsubscribe', async () => {
    const b = new FakeBackend(mapStorage());
    const seen: (string | null)[] = [];
    const off = b.onSession((u) => seen.push(u?.id ?? null));
    await b.signIn('github');
    await b.signOut();
    off();
    await b.signIn('github');
    expect(seen).toEqual([b.control.get().session, null]);
  });

  it('state survives a new FakeBackend on the same storage', async () => {
    const s = mapStorage();
    const a = new FakeBackend(s);
    await a.signIn('discord');
    const claimed = await a.claimHandle('survivor');
    expect(claimed.ok).toBe(true);
    const b = new FakeBackend(s);
    expect(await b.session()).toEqual(await a.session());
    expect(await b.ownProfile()).toEqual(claimed);
    // And a change through one is seen by the other at its next call.
    await b.updateProfile({ bio: 'from b' });
    const own = await a.ownProfile();
    expect(own.ok && own.data?.bio).toBe('from b');
  });

  it('offline answers offline from every method that returns a result; the session stays', async () => {
    const fake = new FakeBackend(mapStorage());
    const b: Backend = fake;
    await b.signIn('discord');
    const me = await b.session();
    fake.control.set({ offline: true });
    const board = { drill: 'gridshot', durationMs: 30000 } as const;
    const ticket = { id: '', uid: '', drill: 'gridshot', durationMs: 30000, seed: 1, iat: 0, sig: '' } as const;
    const calls: { [K in keyof Backend]?: () => Promise<unknown> } = {
      ownProfile: () => b.ownProfile(),
      claimHandle: () => b.claimHandle('someone'),
      updateProfile: () => b.updateProfile({ bio: 'x' }),
      profile: () => b.profile('someone'),
      bests: () => b.bests(me!.id),
      activity: () => b.activity(me!.id, '2026-01-01'),
      recent: () => b.recent(me!.id),
      series: () => b.series(me!.id, board),
      board: () => b.board(board, null, 1),
      boardRank: () => b.boardRank(board, null, me!.id),
      run: () => b.run(me!.id, crypto.randomUUID()),
      log: () => b.log('x'),
      pushRuns: () => b.pushRuns([]),
      pullRuns: () => b.pullRuns(null),
      pushDocs: () => b.pushDocs([]),
      pullDocs: () => b.pullDocs(null),
      tickets: () => b.tickets(board, 1),
      submit: () => b.submit({} as never, ticket, new Uint8Array()),
      exportAll: () => b.exportAll(),
      deleteAccount: () => b.deleteAccount(),
    };
    const resMethods = Object.keys(calls).sort();
    const all = Object.getOwnPropertyNames(FakeBackend.prototype).filter((k) => k !== 'constructor');
    const notRes = ['session', 'onSession', 'signIn', 'signOut'];
    expect(all.filter((k) => !notRes.includes(k)).sort()).toEqual(resMethods);
    for (const [name, call] of Object.entries(calls)) {
      expect([name, await call()]).toEqual([name, { ok: false, error: 'offline' }]);
    }
    expect(await b.session()).toEqual(me);
    expect(fake.control.get().profiles).toEqual([]);
  });

  it('answers failed from the reads later tasks fill in', async () => {
    const b: Backend = new FakeBackend(mapStorage());
    await b.signIn('discord');
    expect(await b.profile('someone')).toEqual({ ok: false, error: 'failed' });
    expect(await b.board({ drill: 'gridshot', durationMs: 30000 }, null, 1)).toEqual({ ok: false, error: 'failed' });
  });

  it('advance(ms) moves the fake clock', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    const before = Date.now();
    b.control.advance(5000);
    expect(b.control.get().skewMs).toBe(5000);
    const p = await b.claimHandle('clock');
    expect(p.ok && Date.parse(p.data.createdAt)).toBeGreaterThanOrEqual(before + 5000);

    expect((await b.updateProfile({ handle: 'clock_two' })).ok).toBe(true);
    expect(await b.updateProfile({ handle: 'clock_three' })).toEqual({ ok: false, error: 'cooldown' });
    b.control.advance(HANDLE_COOLDOWN_MS);
    expect((await b.updateProfile({ handle: 'clock_three' })).ok).toBe(true);
  });

  it('delayMs delays every answer', async () => {
    const b = new FakeBackend(mapStorage());
    b.control.set({ delayMs: 60 });
    const t = performance.now();
    await b.session();
    await b.pullRuns(null);
    expect(performance.now() - t).toBeGreaterThanOrEqual(110);
  });

  it('refuses a malformed batch whole', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    const ok = { kind: 'preset', id: 'p1', data: {}, changedAt: '2026-01-01T00:00:00.000Z', deleted: false } as const;
    expect(await b.pushDocs([ok, { ...ok, id: '' }])).toEqual({ ok: false, error: 'failed' });
    expect(await b.pushDocs([ok, ok])).toEqual({ ok: false, error: 'failed' });
    expect(await b.pushRuns([{ id: 'not-a-uuid' } as never])).toEqual({ ok: false, error: 'failed' });
    expect(await b.pullRuns('garbage')).toEqual({ ok: false, error: 'failed' });
    expect(b.control.get().docs).toEqual([]);
  });

  it('counts a doc id in code points', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    const doc = (id: string) => ({ kind: 'preset', id, data: {}, changedAt: '2026-01-01T00:00:00.000Z', deleted: false }) as const;
    expect(await b.pushDocs([doc('🎯'.repeat(64))])).toEqual({ ok: true, data: null });
    expect(await b.pushDocs([doc('🎯'.repeat(65))])).toEqual({ ok: false, error: 'failed' });
  });

  it('a call that throws answers failed and saves nothing', async () => {
    const s = mapStorage();
    const b = new FakeBackend(s);
    await b.signIn('discord');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const doc = { kind: 'preset', id: 'p1', data: cyclic, changedAt: '2026-01-01T00:00:00.000Z', deleted: false } as const;
    expect(await b.pushDocs([doc])).toEqual({ ok: false, error: 'failed' });
    expect(b.control.get().docs).toEqual([]);

    const before = s.map.get(FAKE_STATE_KEY);
    const full = { getItem: s.getItem, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
    expect(await new FakeBackend(full).claimHandle('no_room')).toEqual({ ok: false, error: 'failed' });
    expect(s.map.get(FAKE_STATE_KEY)).toBe(before);
    expect(b.control.get().profiles).toEqual([]);
  });

  it('an empty page keeps the cursor it was given', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    await b.pushDocs([{ kind: 'preset', id: 'p1', data: {}, changedAt: '2026-01-01T00:00:00.000Z', deleted: false }]);
    const first = await b.pullDocs(null);
    expect(first.ok && first.data.rows.length).toBe(1);
    const cursor = first.ok ? first.data.cursor : null;
    expect(cursor).toMatch(/\|preset:p1$/);
    expect(await b.pullDocs(cursor)).toEqual({ ok: true, data: { rows: [], cursor } });
  });

  it('exposes its control on window in a browser', () => {
    vi.stubGlobal('window', {});
    const b = new FakeBackend(mapStorage());
    expect((window as Window).__aimverFake).toBe(b.control);
  });
});
