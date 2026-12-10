import { afterEach, describe, expect, it, vi } from 'vitest';
import { HANDLE_COOLDOWN_MS } from '../handle';
import { FAKE_STATE_KEY, FAKE_TAB_SESSION_KEY } from '../client';
import { backendContract } from '../contract';
import { roomCreateResOf, roomStatePolls, roomSubmitResOf, submitResOf, type Backend, type Res, type Ticket } from '../backend';
import { gzip } from '../gzip';
import { encodesTo, humanRun, jpegOf, pngOf, runCfg, summaryFor, webpOf } from '../testing';
import { MAX_SUBMIT_BYTES, encodeLog } from '../wire';
import { ticketKey, verifyTicket } from '../ticket';
import { FakeBackend } from './backend';
import { FIXTURE_NOW, fixtureState } from './fixtures';
import { FakeServerStore, fakeDeps } from './server';
import { FAKE_STORAGE_ORIGIN, PROVIDER_USERS, emptyState, type FakeRun, type FakeState } from './state';
import { handleTickets } from '../../server/tickets';
import { isStorageAvatar } from '../avatarUpload';
import { DOCS_BYTES_MAX, DOCS_MAX, DOC_BYTES_MAX, MINTS_BOARD_HOUR_MAX, RUNS_BYTES_MAX, RUNS_MAX, RUN_BYTES_MAX, jsonbBytes } from './limits';
import { RULES_VERSION } from '../../sim';
import { DEFAULT_SETTINGS, type RunSummary } from '../../store';
import { K } from '../../../e2e/scripts';
import { summaryOf } from '../../game/setup';
import type { RoomBusHandlers } from '../../rooms/bus';
import type { RoomAction } from '../../rooms/state';
import { roundRunConfig, type RoomSettingsInput } from '../../rooms/settings';
import { FakeRoomBus } from './roomBus';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function mapStorage(): Store & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

const PLAYERS = { 1: 'discord', 2: 'google' } as const;

function data<T>(r: Res<T, string>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.data;
}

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
    for (const p of ['discord', 'google', 'x', 'discord'] as const) {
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
    await b.signIn('x');
    await b.signOut();
    off();
    await b.signIn('x');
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
      seasons: () => b.seasons(),
      daily: () => b.daily(),
      dailyTickets: () => b.dailyTickets(1),
      dailyBoard: () => b.dailyBoard(1, 1),
      dailyMe: () => b.dailyMe(1, me!.id),
      dailyDays: () => b.dailyDays(1, 31, me!.id),
      run: () => b.run(me!.id, crypto.randomUUID()),
      log: () => b.log('x'),
      pushRuns: () => b.pushRuns([]),
      pullRuns: () => b.pullRuns(null),
      pushDocs: () => b.pushDocs([]),
      pullDocs: () => b.pullDocs(null),
      deleteDocs: () => b.deleteDocs([]),
      tickets: () => b.tickets(board, 1),
      submit: () => b.submit({} as never, ticket, new Uint8Array()),
      uploadBanner: () => b.uploadBanner(new Blob([new Uint8Array(pngOf(300, 100))])),
      removeBanner: () => b.removeBanner(),
      uploadAvatar: () => b.uploadAvatar(new Blob([new Uint8Array(webpOf(256, 256))])),
      removeAvatar: () => b.removeAvatar(),
      exportAll: () => b.exportAll(),
      deleteAccount: () => b.deleteAccount(),
      roomCreate: () => b.roomCreate({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' }),
      roomJoin: () => b.roomJoin('ABCD'),
      roomSettings: () => b.roomSettings('ABCD', { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' }),
      roomStart: () => b.roomStart('ABCD', false),
      roomSubmit: () => b.roomSubmit('ABCD', 1, 'forfeit'),
      roomState: () => b.roomState('ABCD'),
      roomPeek: () => b.roomPeek('ABCD'),
      roomsPublic: () => b.roomsPublic(),
      roomAct: () => b.roomAct('ABCD', { kind: 'seen' }),
    };
    const resMethods = Object.keys(calls).sort();
    const all = Object.getOwnPropertyNames(FakeBackend.prototype).filter((k) => k !== 'constructor');
    const notRes = ['session', 'onSession', 'signIn', 'signOut', 'bannerUrl', 'roomBus'];
    expect(all.filter((k) => !notRes.includes(k)).sort()).toEqual(resMethods);
    for (const [name, call] of Object.entries(calls)) {
      expect([name, await call()]).toEqual([name, { ok: false, error: 'offline' }]);
    }
    expect(await b.session()).toEqual(me);
    expect(fake.control.get().profiles).toEqual([]);
  });

  it('tickets: signed by the fake key for the player, failed while signed out, without a handle or for a bad request', async () => {
    const fake = new FakeBackend(mapStorage());
    const b: Backend = fake;
    const board = { drill: 'gridshot', durationMs: 30000 } as const;
    expect(await b.tickets(board, 1)).toEqual({ ok: false, error: 'failed' });
    await b.signIn('discord');
    expect(await b.tickets(board, 1)).toEqual({ ok: false, error: 'failed' });
    await b.claimHandle('ticketed');
    const me = await b.session();
    fake.control.advance(60_000);
    const before = Date.now() + 60_000;
    const res = await b.tickets(board, 2);
    if (!res.ok) throw new Error(res.error);
    expect(res.data).toHaveLength(2);
    const key = await ticketKey('fake');
    for (const t of res.data) {
      expect(await verifyTicket(key, t)).toEqual(t);
      expect([t.uid, t.drill, t.durationMs]).toEqual([me!.id, 'gridshot', 30000]);
      expect(t.iat).toBeGreaterThanOrEqual(before);
      expect(t.iat).toBeLessThanOrEqual(Date.now() + 60_000);
    }
    expect(res.data[0].id).not.toBe(res.data[1].id);
    expect(await b.tickets(board, 4)).toEqual({ ok: false, error: 'failed' });
    expect(await b.tickets({ drill: 'gridshot', durationMs: 10000 }, 1)).toEqual({ ok: false, error: 'failed' });
  });

  it('submit: answered by the server core; what sending again cannot change is rejected, the rate limits keep their names', async () => {
    const fake = new FakeBackend(mapStorage());
    const b: Backend = fake;
    const board = { drill: 'gridshot', durationMs: 15000 } as const;
    const run = humanRun(runCfg('gridshot', 15000, 1), 3);
    const logGz = await gzip(encodeLog(run.log)!);
    await b.signIn('discord');
    await b.claimHandle('submitter');
    const minted = await b.tickets(board, 2);
    if (!minted.ok) throw new Error(minted.error);
    const [t1, t2] = minted.data;
    const ticketed = (t: Ticket) => humanRun(runCfg('gridshot', 15000, t.seed), 3);
    const r1 = ticketed(t1);
    const s1 = summaryFor(r1);
    fake.control.advance(15000);
    const first = await b.submit(s1, t1, await gzip(encodeLog(r1.log)!));
    expect(first).toEqual({ ok: true, data: { status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true } });
    expect(await b.submit(s1, t1, await gzip(encodeLog(r1.log)!))).toEqual(first);
    // The same ticket for another run, the run under another ticket (409), a log past the limit (413),
    // a ticket for another board (403).
    fake.control.advance(3000);
    expect(await b.submit({ ...s1, id: crypto.randomUUID() }, t1, logGz)).toEqual({ ok: false, error: 'rejected' });
    fake.control.advance(3000);
    expect(await b.submit(s1, t2, logGz)).toEqual({ ok: false, error: 'rejected' });
    fake.control.advance(3000);
    expect(await b.submit(summaryFor(run), t2, new Uint8Array(MAX_SUBMIT_BYTES + 1))).toEqual({ ok: false, error: 'rejected' });
    expect(await b.submit(summaryFor(run, { durationMs: 30000 }), t2, logGz)).toEqual({ ok: false, error: 'rejected' });
    const r2 = ticketed(t2);
    expect(await b.submit(summaryFor(r2), t2, await gzip(encodeLog(r2.log)!))).toMatchObject({ ok: true, data: { status: 'verified' } });
    expect(fake.control.get().runs.map((r) => r.verified)).toEqual([true, true]);
    // A second one at once is too fast; signed out the server answers 401: failed, sent again later.
    const more = await b.tickets(board, 1);
    if (!more.ok) throw new Error(more.error);
    const [t3] = more.data;
    expect(await b.submit(summaryFor(run), t3, logGz)).toEqual({ ok: false, error: 'too_fast' });
    await b.signOut();
    expect(await b.submit(summaryFor(run), t3, logGz)).toEqual({ ok: false, error: 'failed' });
  });

  it('submitResOf maps the route\'s answers', () => {
    const result = { status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true };
    expect(submitResOf(200, result)).toEqual({ ok: true, data: result });
    expect(submitResOf(429, { error: 'too_fast' })).toEqual({ ok: false, error: 'too_fast' });
    expect(submitResOf(429, { error: 'daily_cap' })).toEqual({ ok: false, error: 'daily_cap' });
    for (const status of [400, 403, 409, 413]) expect(submitResOf(status, { error: 'x' })).toEqual({ ok: false, error: 'rejected' });
    for (const status of [401, 404, 408, 422, 500, 502, 503]) expect(submitResOf(status, { error: 'x' })).toEqual({ ok: false, error: 'failed' });
    expect(submitResOf(200, { error: 'x' })).toEqual({ ok: false, error: 'failed' });
    expect(submitResOf(200, null)).toEqual({ ok: false, error: 'failed' });
  });

  it('tickets: the mint limits hold across calls, kept in the stored state; a banned player gets none', async () => {
    const fake = new FakeBackend(mapStorage());
    const b: Backend = fake;
    const board = { drill: 'gridshot', durationMs: 30000 } as const;
    await b.signIn('discord');
    await b.claimHandle('minter');
    expect((await b.tickets(board, 3)).ok).toBe(true);
    // The board's hour is filled to leave room for 3 more after the grant above.
    const uid = fake.control.get().mints[0].userId;
    fake.control.set({ mints: [...fake.control.get().mints, { userId: uid, drill: board.drill, durationMs: board.durationMs, count: MINTS_BOARD_HOUR_MAX - 6, at: Date.now() }] });
    expect((await b.tickets(board, 2)).ok).toBe(true);
    expect(await b.tickets(board, 2)).toEqual({ ok: false, error: 'failed' });
    expect((await b.tickets(board, 1)).ok).toBe(true);
    expect(fake.control.get().mints.reduce((t, m) => t + m.count, 0)).toBe(MINTS_BOARD_HOUR_MAX);
    fake.control.advance(3_600_000);
    expect((await b.tickets(board, 3)).ok).toBe(true);
    fake.control.set({ profiles: fake.control.get().profiles.map((p) => ({ ...p, banned: true })) });
    expect(await b.tickets({ drill: 'flicks', durationMs: 30000 }, 1)).toEqual({ ok: false, error: 'failed' });
  });

  it('a claim with a kept identity starts banned', async () => {
    const fake = new FakeBackend(mapStorage());
    const b: Backend = fake;
    const board = { drill: 'gridshot', durationMs: 30000 } as const;
    const deps = () => fakeDeps(() => fake.control.get(), (s) => fake.control.set(s));
    // A banned Discord player deletes their account: their identity is kept.
    await b.signIn('discord');
    data(await b.claimHandle('returner'));
    fake.control.set({ profiles: fake.control.get().profiles.map((p) => ({ ...p, banned: true })) });
    expect(data(await b.deleteAccount())).toBeNull();
    expect(fake.control.get().bannedIdentities).toEqual([`discord:${PROVIDER_USERS.discord}`]);

    // The same Discord account signs in again and claims the handle the deletion freed.
    await b.signIn('discord');
    const me = data(await b.claimHandle('returner'));
    expect(fake.control.get().profiles).toMatchObject([{ id: me.id, handle: 'returner', banned: true }]);
    expect(data(await b.profile('returner'))).toBeNull();
    expect(await b.tickets(board, 1)).toEqual({ ok: false, error: 'failed' });
    expect(await handleTickets(await deps(), me.id, { ...board, count: 1 })).toEqual({ status: 403, body: { error: 'banned' } });

    // A user whose identity is set (`provider:providerId`) is matched by it; another provider's account starts unbanned.
    const kept = 'google:109876543210987654321';
    fake.control.set({ bannedIdentities: [...(fake.control.get().bannedIdentities ?? []), kept] });
    await b.signIn('google');
    fake.control.set({ users: fake.control.get().users.map((u) => (u.id === PROVIDER_USERS.google ? { ...u, identity: kept } : u)) });
    data(await b.claimHandle('same_google'));
    await b.signIn('x');
    data(await b.claimHandle('newcomer'));
    expect(fake.control.get().profiles.map((p) => [p.handle, p.banned])).toEqual([
      ['returner', true],
      ['same_google', true],
      ['newcomer', false],
    ]);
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

  it('ticketsHeld holds back a tickets answer until cleared, the mint recorded at once; other answers go', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    await b.claimHandle('ticketed');
    b.control.set({ ticketsHeld: true });
    let settled = false;
    const answer = b.tickets({ drill: 'gridshot', durationMs: 30000 }, 2).then((r) => ((settled = true), r));
    await vi.waitFor(() => expect(b.control.get().mints).toHaveLength(1));
    // Minted, not answered; meanwhile another call answers.
    expect(await b.session()).not.toBeNull();
    await new Promise((r) => setTimeout(r, 100));
    expect(settled).toBe(false);
    b.control.set({ ticketsHeld: false });
    expect(data(await answer)).toHaveLength(2);
  });

  it('stalled holds back the profile read while named; it answers once the name is taken out', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    await b.claimHandle('stalled');
    b.control.set({ stalled: ['ownProfile'] });
    let settled = false;
    const answer = b.ownProfile().then((r) => ((settled = true), r));
    // Meanwhile another call answers.
    expect(await b.session()).not.toBeNull();
    await new Promise((r) => setTimeout(r, 100));
    expect(settled).toBe(false);
    b.control.set({ stalled: [] });
    expect(data(await answer)).toMatchObject({ handle: 'stalled' });
  });

  it('refuses a malformed batch whole', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    await b.claimHandle('player_one');
    const ok = { kind: 'preset', id: 'p1', data: {}, changedAt: '2026-01-01T00:00:00.000Z', deleted: false } as const;
    expect(await b.pushDocs([ok, { ...ok, id: '' }])).toEqual({ ok: false, error: 'invalid' });
    expect(await b.pushDocs([ok, ok])).toEqual({ ok: false, error: 'invalid' });
    expect(await b.pushRuns([{ id: 'not-a-uuid' } as never])).toEqual({ ok: false, error: 'invalid' });
    expect(await b.pullRuns('garbage')).toEqual({ ok: false, error: 'failed' });
    expect(b.control.get().docs).toEqual([]);
  });

  it('counts a doc id in code points', async () => {
    const b = new FakeBackend(mapStorage());
    await b.signIn('discord');
    await b.claimHandle('player_one');
    const doc = (id: string) => ({ kind: 'preset', id, data: {}, changedAt: '2026-01-01T00:00:00.000Z', deleted: false }) as const;
    expect(await b.pushDocs([doc('🎯'.repeat(64))])).toEqual({ ok: true, data: null });
    expect(await b.pushDocs([doc('🎯'.repeat(65))])).toEqual({ ok: false, error: 'invalid' });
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
    await b.claimHandle('player_one');
    await b.pushDocs([{ kind: 'preset', id: 'p1', data: {}, changedAt: '2026-01-01T00:00:00.000Z', deleted: false }]);
    const first = await b.pullDocs(null);
    expect(first.ok && first.data.rows.length).toBe(1);
    const cursor = first.ok ? first.data.cursor : null;
    expect(cursor).toMatch(/\|preset:p1$/);
    expect(await b.pullDocs(cursor)).toEqual({ ok: true, data: { rows: [], cursor } });
  });

  describe('the database\'s limits', () => {
    const summary = (over: Partial<RunSummary> = {}): RunSummary => ({
      id: crypto.randomUUID(),
      at: '2026-01-01T00:00:00.000Z',
      drill: 'gridshot',
      durationMs: 30000,
      seed: 1,
      score: 100,
      hits: 10,
      shots: 12,
      accuracy: 10 / 12,
      mouseId: 'mouse-1',
      mouseName: 'mouse',
      dpi: 800,
      cm360: 30,
      gameId: null,
      raw: true,
      rules: RULES_VERSION,
      ...over,
    });
    /** A stored summary of exactly `bytes` bytes, padded in mouseName past what a push may send. */
    const sizedSummary = (bytes: number): RunSummary => {
      const base = summary({ mouseName: '' });
      const out = { ...base, mouseName: 'm'.repeat(bytes - jsonbBytes(base)) };
      expect(jsonbBytes(out)).toBe(bytes);
      return out;
    };
    const stored = (uid: string, s: RunSummary): FakeRun => ({
      userId: uid, summary: s, verified: false, held: false, hidden: false, logPath: null, updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const docOf = (id: string, data: unknown, changedAt = '2026-01-01T00:00:00.000Z') =>
      ({ kind: 'preset', id, data, changedAt, deleted: false }) as const;
    const sized = (bytes: number) => ({ s: 'a'.repeat(bytes - 9) });
    const signedIn = async () => {
      const b = new FakeBackend(mapStorage());
      await b.signIn('discord');
      await b.claimHandle('limits');
      const uid = (await b.session())!.id;
      return { b, uid };
    };
    /** The same, an account counted from 30 days back, so it holds the full caps. */
    const signedInAged = async () => {
      const { b, uid } = await signedIn();
      const from = new Date(Date.now() + b.control.get().skewMs - 30 * 86_400_000).toISOString();
      b.control.set({ profiles: b.control.get().profiles.map((p) => ({ ...p, quotaFrom: from })) });
      return { b, uid };
    };

    it('refuses a run that plays past its length', async () => {
      const { b } = await signedIn();
      expect(await b.pushRuns([summary({ endedAtMs: 30001 })])).toEqual({ ok: false, error: 'invalid' });
      expect(await b.pushRuns([summary({ durationMs: 600_001 })])).toEqual({ ok: false, error: 'invalid' });
      expect(await b.pushRuns([summary({ endedAtMs: 30000 }), summary({ drill: 'clusters', durationMs: 120000, endedAtMs: 90000 })])).toEqual({
        ok: true,
        data: null,
      });
      // parseRunSummary caps every field, so no summary a push sends reaches RUN_BYTES_MAX.
      expect(jsonbBytes(summary({ mouseId: 'i'.repeat(64), mouseName: 'n'.repeat(64), playlistId: 'p'.repeat(64), gameId: 'g'.repeat(32) }))).toBeLessThan(
        RUN_BYTES_MAX / 4,
      );
    });

    it('a day-0 account stops at its allowance and takes more a day later', async () => {
      const { b } = await signedIn();
      const batch = (from: number, n: number) => Array.from({ length: n }, (_, i) => summary({ seed: from + i }));
      for (let i = 0; i < 5; i++) expect(await b.pushRuns(batch(i * 1000, 1000))).toEqual({ ok: true, data: null });
      expect(await b.pushRuns([summary()])).toEqual({ ok: false, error: 'quota' });
      b.control.advance(86_400_000);
      expect(await b.pushRuns(batch(5000, 1000))).toEqual({ ok: true, data: null });
      expect(await b.pushRuns([summary()])).toEqual({ ok: false, error: 'quota' });
      expect(b.control.get().runs.length).toBe(6000);
    });

    it('holds RUNS_MAX runs, and a repeat push at the limit is fine', async () => {
      const { b, uid } = await signedInAged();
      const runs = Array.from({ length: RUNS_MAX - 1 }, () => stored(uid, summary()));
      b.control.set({ runs });
      expect(await b.pushRuns([summary(), summary()])).toEqual({ ok: false, error: 'quota' });
      expect(b.control.get().runs.length).toBe(RUNS_MAX - 1);
      expect(await b.pushRuns([summary()])).toEqual({ ok: true, data: null });
      expect(await b.pushRuns([runs[0].summary])).toEqual({ ok: true, data: null });
      expect(await b.pushRuns([summary()])).toEqual({ ok: false, error: 'quota' });
      expect(b.control.get().runs.length).toBe(RUNS_MAX);
    });

    it('holds RUNS_BYTES_MAX of run summaries', async () => {
      const { b, uid } = await signedInAged();
      // Stored runs that leave room for exactly one summary(), however the numbers fall.
      const room = jsonbBytes(summary());
      const k = Math.floor((RUNS_BYTES_MAX - room - 1000) / 4000);
      const filler = RUNS_BYTES_MAX - room - k * 4000;
      b.control.set({
        runs: [...Array.from({ length: k }, () => sizedSummary(4000)), sizedSummary(filler)].map((x) => stored(uid, { ...x, id: crypto.randomUUID() })),
      });
      expect(await b.pushRuns([summary({ mouseName: 'mouse!' })])).toEqual({ ok: false, error: 'quota' });
      expect(await b.pushRuns([summary()])).toEqual({ ok: true, data: null });
      expect(b.control.get().runs.reduce((t, r) => t + jsonbBytes(r.summary), 0)).toBe(RUNS_BYTES_MAX);
      expect(await b.pushRuns([summary()])).toEqual({ ok: false, error: 'quota' });
    });

    it('holds DOCS_MAX docs of DOC_BYTES_MAX each, DOCS_BYTES_MAX in all', async () => {
      const { b } = await signedInAged();
      expect(await b.pushDocs([docOf('big', sized(DOC_BYTES_MAX + 1))])).toEqual({ ok: false, error: 'invalid' });
      // A tombstone's data is not kept, so not sized.
      expect(await b.pushDocs([{ ...docOf('gone', sized(DOC_BYTES_MAX + 1)), deleted: true }])).toEqual({ ok: true, data: null });
      expect(b.control.get().docs.find((d) => d.id === 'gone')?.data).toBeNull();
      expect(await b.deleteDocs([{ kind: 'preset', id: 'gone' }])).toEqual({ ok: true, data: null });
      const n = DOCS_BYTES_MAX / DOC_BYTES_MAX;
      expect(await b.pushDocs(Array.from({ length: n }, (_, i) => docOf(`d${i}`, sized(DOC_BYTES_MAX))))).toEqual({ ok: true, data: null });
      expect(await b.pushDocs([docOf('one_more', {})])).toEqual({ ok: false, error: 'quota' });
      // A doc that grows past the budget on update.
      expect(await b.pushDocs([docOf('d0', {}, '2026-01-02T00:00:00.000Z'), docOf('small', {})])).toEqual({ ok: true, data: null });
      expect(await b.pushDocs([docOf('d0', sized(DOC_BYTES_MAX - 1), '2026-01-03T00:00:00.000Z')])).toEqual({ ok: false, error: 'quota' });
      expect(await b.pushDocs([docOf('d0', sized(DOC_BYTES_MAX - 2), '2026-01-03T00:00:00.000Z')])).toEqual({ ok: true, data: null });
      // An older copy writes nothing, so it is no breach.
      expect(await b.pushDocs([docOf('d1', sized(DOC_BYTES_MAX), '2025-01-01T00:00:00.000Z')])).toEqual({ ok: true, data: null });

      const fresh = await signedInAged();
      const many = Array.from({ length: DOCS_MAX }, (_, i) => docOf(`p${i}`, {}));
      expect(await fresh.b.pushDocs(many)).toEqual({ ok: true, data: null });
      expect(await fresh.b.pushDocs([docOf('one_more', {})])).toEqual({ ok: false, error: 'quota' });
      expect(await fresh.b.pushDocs([docOf('p0', { v: 1 }, '2026-01-02T00:00:00.000Z')])).toEqual({ ok: true, data: null });
      // Pruning makes room again.
      expect(await fresh.b.deleteDocs([{ kind: 'preset', id: 'p1' }])).toEqual({ ok: true, data: null });
      expect(await fresh.b.pushDocs([docOf('one_more', {})])).toEqual({ ok: true, data: null });
    });
  });

  describe('custom avatars', () => {
    const PROVIDER = 'https://cdn.discordapp.com/avatars/412345678901234567/ab12.png';
    const file = (rgb = 1) => new Blob([new Uint8Array(webpOf(256, 256, 30 + rgb))]);
    /** A Discord player whose session holds the provider's picture, with a handle. */
    async function player() {
      const storage = mapStorage();
      const b = new FakeBackend(storage);
      await b.signIn('discord');
      b.control.set({ users: b.control.get().users.map((u) => ({ ...u, avatarUrl: PROVIDER })) });
      const me = data(await b.claimHandle('avatared'));
      return { b, me };
    }
    const setProfile = (b: FakeBackend, over: Partial<FakeState['profiles'][number]>) =>
      b.control.set({ profiles: b.control.get().profiles.map((p) => ({ ...p, ...over })) });

    it('a claim stores no avatar', async () => {
      const { b, me } = await player();
      expect((await b.session())?.avatarUrl).toBe(PROVIDER);
      expect(me).toMatchObject({ avatarUrl: null, avatarCustom: false });
      expect(data(await b.ownProfile())?.avatarUrl).toBeNull();
      expect(b.control.get().profiles[0].avatarUrl).toBeNull();
    });

    it('public reads hide a provider URL a legacy profile holds', async () => {
      const { b, me } = await player();
      const summary = summaryFor(humanRun(runCfg('gridshot', 30000, 1)));
      data(await b.pushRuns([summary]));
      b.control.set({ runs: b.control.get().runs.map((r) => ({ ...r, verified: true })) });
      // A profile claimed before 000015 still holds the provider's picture.
      setProfile(b, { avatarUrl: PROVIDER });
      const board = { drill: 'gridshot', durationMs: 30000 } as const;
      expect(data(await b.profile('avatared'))?.profile.avatarUrl).toBeNull();
      expect(data(await b.board(board, null, 1)).rows[0].avatarUrl).toBeNull();
      expect(data(await b.boardRank(board, null, me.id))?.row.avatarUrl).toBeNull();
      expect(data(await b.run(me.id, summary.id))?.avatarUrl).toBeNull();
      // Its owner still reads it, for the browser to copy.
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: PROVIDER, avatarCustom: false });
    });

    it('the fake\'s server store nulls a provider URL as the trigger does', async () => {
      const { b, me } = await player();
      const store = new FakeServerStore(
        () => b.control.get(),
        (s) => b.control.set(s),
      );
      expect(await store.setAvatarUrl(me.id, PROVIDER)).toBe(true);
      expect(b.control.get().profiles[0].avatarUrl).toBeNull();
      for (const url of ['https://lh3.googleusercontent.com/a/x=s96-c', 'https://pbs.twimg.com/profile_images/1/a_400x400.jpg']) {
        const own = store.avatarPublicUrl(`${me.id}/avatar.webp`, 1);
        expect(await store.setAvatarUrl(me.id, own)).toBe(true);
        expect(b.control.get().profiles[0].avatarUrl).toBe(own);
        expect(await store.setAvatarUrl(me.id, url), url).toBe(true);
        expect(b.control.get().profiles[0].avatarUrl, url).toBeNull();
      }
    });

    it('the session knows its provider', async () => {
      const b = new FakeBackend(mapStorage());
      for (const p of ['discord', 'google', 'x'] as const) {
        await b.signIn(p);
        expect((await b.session())?.provider).toBe(p);
      }
    });

    it('stores a storage-shaped url under the fake origin; every read shows the stored file as a data: url', async () => {
      const { b, me } = await player();
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: null, avatarCustom: false });
      const { url } = data(await b.uploadAvatar(file()));
      expect(url).toBe(`data:image/webp;base64,${Buffer.from(webpOf(256, 256, 31)).toString('base64')}`);
      const stored = b.control.get().profiles[0].avatarUrl!;
      expect(isStorageAvatar(stored, FAKE_STORAGE_ORIGIN)).toBe(true);
      expect(stored).not.toBe(url);
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: url, avatarCustom: true });
      expect(data(await b.profile('avatared'))?.profile.avatarUrl).toBe(url);
      expect(Object.keys(b.control.get().avatars)).toEqual([`${me.id}/avatar.webp`]);
      // A file that is gone reads as no avatar, not a broken url.
      b.control.set({ avatars: {} });
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: null, avatarCustom: true });
    });

    it('the boards and a run show the data: url too', async () => {
      const { b, me } = await player();
      const summary = summaryFor(humanRun(runCfg('gridshot', 30000, 1)));
      data(await b.pushRuns([summary]));
      b.control.set({ runs: b.control.get().runs.map((r) => ({ ...r, verified: true })) });
      const { url } = data(await b.uploadAvatar(file()));
      const board = { drill: 'gridshot', durationMs: 30000 } as const;
      expect(data(await b.board(board, null, 1)).rows[0].avatarUrl).toBe(url);
      expect(data(await b.boardRank(board, null, me.id))?.row.avatarUrl).toBe(url);
      expect(data(await b.run(me.id, summary.id))?.avatarUrl).toBe(url);
    });

    it('removal clears the picture and drops the file', async () => {
      const { b } = await player();
      data(await b.uploadAvatar(file()));
      b.control.advance(31_000);
      expect(data(await b.removeAvatar())).toBeNull();
      expect(data(await b.ownProfile())).toMatchObject({ avatarUrl: null, avatarCustom: false });
      expect(b.control.get().avatars).toEqual({});
    });

    it('avatar_hidden shows on the own profile and takes no new upload; a banned player is refused', async () => {
      const { b } = await player();
      setProfile(b, { avatarHidden: true });
      expect(data(await b.ownProfile())).toMatchObject({ avatarHidden: true });
      expect(await b.uploadAvatar(file())).toEqual({ ok: false, error: 'failed' });
      setProfile(b, { avatarHidden: false, banned: true });
      expect(await b.uploadAvatar(file())).toEqual({ ok: false, error: 'failed' });
      expect(b.control.get().avatars).toEqual({});
    });

    it('the re-encoding is what goes up, and one that does not decode never reaches the core', async () => {
      const sent = webpOf(256, 256, 99);
      const b = new FakeBackend(mapStorage(), { encodeAvatar: encodesTo(sent) });
      await b.signIn('discord');
      const me = data(await b.claimHandle('reencoded'));
      data(await b.uploadAvatar(new Blob([new Uint8Array(pngOf(300, 200))])));
      expect(Buffer.from(b.control.get().avatars[`${me.id}/avatar.webp`].data, 'base64')).toEqual(Buffer.from(sent));
      const none = new FakeBackend(mapStorage(), { encodeAvatar: encodesTo(null) });
      await none.signIn('discord');
      data(await none.claimHandle('nodecode'));
      expect(await none.uploadAvatar(new Blob([new Uint8Array(pngOf(300, 200))]))).toEqual({ ok: false, error: 'invalid' });
      expect(none.control.get().avatars).toEqual({});
    });
  });

  describe('custom banners', () => {
    const png = () => new Blob([new Uint8Array(pngOf(1500, 500))]);
    async function player(handle = 'bannered') {
      const b = new FakeBackend(mapStorage());
      await b.signIn('discord');
      const me = data(await b.claimHandle(handle));
      data(await b.updateProfile({ bannerChoice: 'custom' }));
      return { b, me };
    }
    const setProfile = (b: FakeBackend, over: Partial<FakeState['profiles'][number]>) =>
      b.control.set({ profiles: b.control.get().profiles.map((p) => ({ ...p, ...over })) });

    it('the server core writes one file a player and the stamp; the url is a data: url of the bytes', async () => {
      const { b, me } = await player();
      const bytes = pngOf(1500, 500);
      const { url } = data(await b.uploadBanner(new Blob([new Uint8Array(bytes)], { type: 'image/svg+xml' })));
      expect(url).toBe(`data:image/png;base64,${Buffer.from(bytes).toString('base64')}`);
      expect(Object.keys(b.control.get().banners)).toEqual([`${me.id}/banner.png`]);
      expect(b.control.get().profiles[0].bannerStamp?.ext).toBe('png');
      // At once again: too fast; after the slot, replaced.
      expect(await b.uploadBanner(new Blob([new Uint8Array(jpegOf(800, 200))]))).toEqual({ ok: false, error: 'too_fast' });
      expect(await b.removeBanner()).toEqual({ ok: false, error: 'too_fast' });
      b.control.advance(30_000);
      data(await b.uploadBanner(new Blob([new Uint8Array(jpegOf(800, 200))])));
      expect(Object.keys(b.control.get().banners)).toEqual([`${me.id}/banner.jpg`]);
      expect(b.control.get().banners[`${me.id}/banner.jpg`].type).toBe('image/jpeg');
      // The URL of a name not stored is none.
      expect(b.bannerUrl(me.id, { ext: 'png', v: 1 })).toBeNull();
      expect(b.bannerUrl(me.id, { ext: '../x' as never, v: 1 })).toBeNull();
    });

    it('the re-encoding is what goes up: its bytes are stored, never the player\'s file', async () => {
      const sent = pngOf(300, 100, [9, 9, 9]);
      const b = new FakeBackend(mapStorage(), { encode: encodesTo(sent) });
      await b.signIn('discord');
      const me = data(await b.claimHandle('reencoded'));
      data(await b.uploadBanner(new Blob([new Uint8Array(jpegOf(3000, 1000))])));
      expect(Buffer.from(b.control.get().banners[`${me.id}/banner.png`].data, 'base64')).toEqual(Buffer.from(sent));
    });

    it('the client\'s check answers first: an image that does not decode never reaches the core', async () => {
      const b = new FakeBackend(mapStorage(), { encode: encodesTo(null) });
      await b.signIn('discord');
      data(await b.claimHandle('nodecode'));
      expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'invalid' });
      expect(b.control.get().banners).toEqual({});
    });

    it('a stamp is what shows: an upload alone (as the bucket might hold) shows nothing', async () => {
      const { b, me } = await player();
      b.control.set({ banners: { [`${me.id}/banner.png`]: { type: 'image/png', data: 'AA==', at: 1 } } });
      expect(data(await b.profile('bannered'))?.profile.banner).toBeNull();
      expect(data(await b.ownProfile())?.bannerUpload).toBeNull();
    });

    it('banner_hidden hides it at once from every reader, its owner sees it flagged, and no new upload is taken', async () => {
      const { b } = await player();
      data(await b.uploadBanner(png()));
      expect(data(await b.profile('bannered'))?.profile.banner).toBe('custom');
      setProfile(b, { bannerHidden: true });
      expect(data(await b.profile('bannered'))?.profile).toMatchObject({ banner: null, bannerFile: null });
      expect(data(await b.ownProfile())).toMatchObject({ bannerChoice: 'custom', bannerUpload: { ext: 'png' }, bannerHidden: true });
      expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'failed' });
      await b.signOut();
      expect(data(await b.profile('bannered'))?.profile.banner).toBeNull();
    });

    it('a banned player and one with no handle are refused; a banned player\'s page shows nothing', async () => {
      const b = new FakeBackend(mapStorage());
      await b.signIn('discord');
      expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'failed' });
      data(await b.claimHandle('bannedone'));
      setProfile(b, { banned: true });
      expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'failed' });
      expect(b.control.get().banners).toEqual({});
    });

    it('deleting the account removes the banner', async () => {
      const { b, me } = await player();
      data(await b.uploadBanner(png()));
      expect(Object.keys(b.control.get().banners)).toEqual([`${me.id}/banner.png`]);
      expect(data(await b.deleteAccount())).toBeNull();
      expect(b.control.get().banners).toEqual({});
    });

    it('a stored state with no banners (an older one) reads as none', async () => {
      const s = mapStorage();
      const old: Partial<FakeState> = emptyState();
      delete old.banners;
      s.setItem(FAKE_STATE_KEY, JSON.stringify(old));
      const b = new FakeBackend(s);
      await b.signIn('discord');
      expect(data(await b.claimHandle('older')).bannerUpload).toBeNull();
      expect(data(await b.uploadBanner(png())).url).toMatch(/^data:image\/png;base64,/);
    });
  });

  it('exposes its control on window in a browser', () => {
    vi.stubGlobal('window', {});
    const b = new FakeBackend(mapStorage());
    expect((window as Window).__aimverFake).toBe(b.control);
  });
});

describe('fake seasons', () => {
  const NOW = Date.parse('2027-02-10T12:00:00Z');
  const run = (userId: string, n: number, score: number, at: string): FakeRun => ({
    userId,
    summary: { id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, at, drill: 'gridshot', durationMs: 30000, seed: n, score, hits: 10, shots: 12, accuracy: 10 / 12, mouseId: 'm', mouseName: 'm', dpi: 800, cm360: 30, gameId: null, raw: true, rules: RULES_VERSION },
    verified: true,
    held: false,
    hidden: false,
    logPath: null,
    updatedAt: at,
  });

  function seasonBackend(over: Partial<FakeState> = {}): { b: FakeBackend; state: FakeState } {
    const base = fixtureState(FIXTURE_NOW);
    const [a, c] = base.profiles.filter((p) => !p.banned);
    const state: FakeState = {
      ...base,
      skewMs: NOW - Date.now(),
      runs: [run(a.id, 1, 500, '2026-12-10T00:00:00.000Z'), run(c.id, 2, 400, '2026-12-11T00:00:00.000Z'), run(a.id, 3, 900, '2027-01-05T00:00:00.000Z'), run(a.id, 4, 5000, '2027-02-01T00:00:00.000Z')],
      ...over,
    };
    const store = mapStorage();
    store.setItem(FAKE_STATE_KEY, JSON.stringify(state));
    return { b: new FakeBackend(store), state };
  }

  it('seasons: finished months of the fake’s state, with handles and avatars; failing answers failed', async () => {
    const { b, state } = seasonBackend();
    const [a, c] = state.profiles.filter((p) => !p.banned);
    const rows = data(await b.seasons());
    const grid = { drill: 'gridshot', durationMs: 30000 };
    expect(rows).toEqual([
      { month: '2027-01', board: grid, rank: 1, userId: a.id, handle: a.handle, avatarUrl: a.avatarUrl, score: 900 },
      { month: '2026-12', board: grid, rank: 1, userId: a.id, handle: a.handle, avatarUrl: a.avatarUrl, score: 500 },
      { month: '2026-12', board: grid, rank: 2, userId: c.id, handle: c.handle, avatarUrl: c.avatarUrl, score: 400 },
    ]);
    // Signed out or in, the same; February is not over.
    expect(rows.some((r) => r.month === '2027-02')).toBe(false);
    const failing = seasonBackend({ failing: ['seasons'] });
    expect(await failing.b.seasons()).toEqual({ ok: false, error: 'failed' });
    expect((await seasonBackend({ offline: true }).b.seasons())).toEqual({ ok: false, error: 'offline' });
  });

  it('seasons: a banned player is on no podium', async () => {
    const base = seasonBackend();
    const [a] = base.state.profiles.filter((p) => !p.banned);
    const { b } = seasonBackend({ profiles: base.state.profiles.map((p) => (p.id === a.id ? { ...p, banned: true } : p)) });
    expect(data(await b.seasons()).map((r) => r.userId)).not.toContain(a.id);
  });
});

describe('room answers', () => {
  it('maps the routes\' statuses: have_room carries its code, 503 busy is busy, a 409 done is the stored status, anything unnamed is failed', () => {
    expect(roomCreateResOf(200, { code: 'ABCD', id: 'x' })).toEqual({ ok: true, data: { code: 'ABCD' } });
    expect(roomCreateResOf(409, { error: 'have_room', code: 'WXYZ' })).toEqual({ ok: false, error: 'have_room', code: 'WXYZ' });
    expect(roomCreateResOf(503, { error: 'busy' })).toEqual({ ok: false, error: 'busy' });
    expect(roomCreateResOf(403, { error: 'banned' })).toEqual({ ok: false, error: 'banned' });
    expect(roomCreateResOf(403, { error: 'no_handle' })).toEqual({ ok: false, error: 'failed' });
    expect(roomCreateResOf(400, { error: 'bad_request' })).toEqual({ ok: false, error: 'failed' });
    expect(roomSubmitResOf(200, { status: 'ok' })).toEqual({ ok: true, data: { status: 'ok' } });
    expect(roomSubmitResOf(409, { error: 'done', status: 'dnf' })).toEqual({ ok: true, data: { status: 'dnf' } });
    expect(roomSubmitResOf(409, { error: 'done', status: 'won' })).toEqual({ ok: false, error: 'failed' });
    expect(roomSubmitResOf(409, { error: 'closed' })).toEqual({ ok: false, error: 'closed' });
    expect(roomSubmitResOf(404, { error: 'no_round' })).toEqual({ ok: false, error: 'no_round' });
    expect(roomSubmitResOf(500, { error: 'failed' })).toEqual({ ok: false, error: 'failed' });
    // another call of this run is being judged (asked again), and past the replay limits (final)
    expect(roomSubmitResOf(503, { error: 'pending' })).toEqual({ ok: false, error: 'pending' });
    expect(roomSubmitResOf(429, { error: 'too_fast' })).toEqual({ ok: false, error: 'too_fast' });
  });

  it('roomStatePolls: only a member is read again; a stranger\'s peek stops it; offline keeps the last decision', () => {
    const peek = { code: 'ABCD', settings: {} as never, players: 1, phase: 'lobby' as const, public: false, locked: false };
    expect(roomStatePolls({ ok: true, data: { kind: 'in', state: {} as never } }, false)).toBe(true);
    expect(roomStatePolls({ ok: true, data: { kind: 'outside', kicked: false, peek } }, true)).toBe(false);
    expect(roomStatePolls({ ok: true, data: { kind: 'none' } }, true)).toBe(false);
    expect(roomStatePolls({ ok: false, error: 'too_fast' }, true)).toBe(false);
    expect(roomStatePolls({ ok: false, error: 'banned' }, true)).toBe(false);
    expect(roomStatePolls({ ok: false, error: 'offline' }, true)).toBe(true);
    expect(roomStatePolls({ ok: false, error: 'failed' }, false)).toBe(false);
  });
});

describe('fake backend: rooms', () => {
  const GRID15: RoomSettingsInput = { drill: 'gridshot', durationMs: 15000, twist: null, match: 'one' };
  const tabOf = (uid: string | null) => ({ getItem: (k: string) => (k === FAKE_TAB_SESSION_KEY ? uid : null) });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Players with handles on one storage (discord, google, x), signed in as the last; one backend each, its tab session that player. */
  async function players(storage = mapStorage()) {
    const base = new FakeBackend(storage);
    const ids: string[] = [];
    for (const p of ['discord', 'google', 'x'] as const) {
      await base.signIn(p);
      data(await base.claimHandle(`room_${p}`));
      ids.push(PROVIDER_USERS[p]);
    }
    const as = ids.map((id) => new FakeBackend(storage, { tab: tabOf(id) }));
    return { storage, base, ids, as };
  }

  it('roomAct passes the member calls\' answers through: not_found for a stranger (a real code or a made-up one), not_member for a former member', async () => {
    const { as } = await players();
    const { code } = data(await as[0].roomCreate(GRID15));
    data(await as[1].roomJoin(code));
    const actions: RoomAction[] = [
      { kind: 'seen' },
      { kind: 'ready', on: true },
      { kind: 'watch', on: true },
      { kind: 'kick', userId: PROVIDER_USERS.discord },
      { kind: 'host', userId: PROVIDER_USERS.discord },
      { kind: 'public', on: true },
      { kind: 'lock', on: true },
      { kind: 'leave' },
      { kind: 'new_match' },
    ];
    for (const a of actions) {
      expect(await as[2].roomAct(code, a)).toEqual({ ok: false, error: 'not_found' });
      expect(await as[2].roomAct('ZZZZ', a)).toEqual({ ok: false, error: 'not_found' });
    }
    data(await as[1].roomAct(code, { kind: 'leave' }));
    for (const a of actions) expect(await as[1].roomAct(code, a)).toEqual({ ok: false, error: 'not_member' });
  });

  /** Player 0 makes a GRID15 room, player 1 joins, both ready, player 0 starts: the code, the round and its state. */
  async function started(as: FakeBackend[]) {
    const { code } = data(await as[0].roomCreate(GRID15));
    data(await as[1].roomJoin(code));
    data(await as[0].roomAct(code, { kind: 'ready', on: true }));
    data(await as[1].roomAct(code, { kind: 'ready', on: true }));
    const { round } = data(await as[0].roomStart(code, false));
    const read = data(await as[0].roomState(code));
    if (read.kind !== 'in') throw new Error('not in');
    return { code, round, state: read.state };
  }

  it('a tab session overrides the stored one', async () => {
    const { base, ids, as, storage } = await players();
    expect((await base.session())!.id).toBe(ids[2]);
    expect((await as[0].session())!.id).toBe(ids[0]);
    expect(data(await as[0].ownProfile())!.handle).toBe('room_discord');
    // The served cores take the tab's player as the token.
    const { code } = data(await as[0].roomCreate(GRID15));
    const read = data(await as[0].roomState(code));
    expect(read.kind === 'in' && read.state.host).toBe(ids[0]);
    // The stored session is untouched by the tab's calls.
    expect(JSON.parse(storage.getItem(FAKE_STATE_KEY)!).session).toBe(ids[2]);
    expect((await base.session())!.id).toBe(ids[2]);
    // No tab session: the stored one.
    expect((await new FakeBackend(storage, { tab: tabOf(null) }).session())!.id).toBe(ids[2]);
  });

  it('two backends on one storage under the lock never lose a write', async () => {
    let held = 0;
    let outside = 0;
    let chain: Promise<unknown> = Promise.resolve();
    const request = vi.fn((name: string, cb: () => Promise<unknown>) => {
      const run = chain.then(async () => {
        held++;
        try {
          return await cb();
        } finally {
          held--;
        }
      });
      chain = run.catch(() => undefined);
      return run;
    });
    const inner = mapStorage();
    const storage = { ...inner, setItem: (k: string, v: string) => ((held === 0 && k === FAKE_STATE_KEY && outside++), inner.setItem(k, v)) };
    const { as } = await players(storage as typeof inner);
    const { code } = data(await as[0].roomCreate(GRID15));
    vi.stubGlobal('navigator', { locks: { request } });
    outside = 0;
    const [a, b] = await Promise.all([as[1].roomJoin(code), as[2].roomJoin(code)]);
    expect(a.ok && b.ok).toBe(true);
    expect(outside).toBe(0);
    expect(request).toHaveBeenCalled();
    expect(request.mock.calls.every(([name]) => name === 'aimver-fake-state')).toBe(true);
    const read = data(await as[0].roomState(code));
    expect(read.kind === 'in' && read.state.members.length).toBe(3);
  });

  it('deleting an account takes its room rows with it; signing back in with the same provider finds none', async () => {
    const { as, ids, base } = await players();
    const { code } = await started(as);
    data(await as[1].roomSubmit(code, 1, 'forfeit'));
    const before = base.control.get().rooms![0];
    expect(before.members.map((m) => m.userId)).toContain(ids[1]);
    expect(before.results.map((x) => x.userId)).toContain(ids[1]);

    // The host deletes their account: no host, no member row, no result, no limits.
    await base.signIn('discord');
    data(await base.deleteAccount());
    const after = base.control.get();
    expect(after.rooms![0].host).toBeNull();
    expect(after.rooms![0].members.map((m) => m.userId)).not.toContain(ids[0]);
    expect(after.rooms![0].results.map((x) => x.userId)).not.toContain(ids[0]);
    expect((after.roomLimits ?? []).some((l) => l.userId === ids[0])).toBe(false);

    // Back with the same provider (the fake's fixed id): a new account, in no room.
    await base.signIn('discord');
    data(await base.claimHandle('room_again'));
    expect(data(await base.roomState(code))).toMatchObject({ kind: 'outside', kicked: false });
    expect(data(await base.roomCreate(GRID15)).code).toMatch(/^[A-Z2-9]{4}$/);
  });

  it('after the deadline a submit answers the dnf the close stored', async () => {
    const { as } = await players();
    const { code, round, state } = await started(as);
    as[0].control.advance(state.round!.deadline - state.now + 1000);
    expect(data(await as[0].roomSubmit(code, round, 'forfeit'))).toEqual({ status: 'dnf' });
  });

  it('roomSubmitsHeld holds a submission until cleared', async () => {
    const { as } = await players();
    const { code, round } = await started(as);
    as[0].control.set({ roomSubmitsHeld: true });
    let settled = false;
    const answer = as[1].roomSubmit(code, round, 'forfeit').then((r) => ((settled = true), r));
    // Other calls answer meanwhile.
    data(await as[0].roomAct(code, { kind: 'seen' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(settled).toBe(false);
    expect(as[0].control.get().rooms![0].results).toEqual([]);
    as[0].control.set({ roomSubmitsHeld: false });
    expect(data(await answer)).toEqual({ status: 'dnf' });
  });

  it('roomForge raises the named player\'s next run by 100, which the server voids; the honest run is ok', async () => {
    const { as, ids } = await players();
    const { code, round, state } = await started(as);
    const rr = state.round!;
    const run = humanRun(roundRunConfig(rr.config, rr.seed!, K));
    const summary = () => summaryOf(run.result, run.log.cfg.seed, DEFAULT_SETTINGS, true, crypto.randomUUID(), new Date().toISOString(), run.log.cfg.params, { room: { id: state.id, round } });
    const logGz = await gzip(encodeLog(run.log)!);
    as[0].control.advance(rr.goAt - state.now + run.result.endedAtMs + 500);
    as[0].control.set({ roomForge: [ids[0]] });
    expect(data(await as[0].roomSubmit(code, round, { summary: summary(), logGz }))).toEqual({ status: 'void' });
    expect(as[0].control.get().roomForge).toEqual([]);
    expect(data(await as[1].roomSubmit(code, round, { summary: summary(), logGz }))).toEqual({ status: 'ok' });
  }, 30_000);

  it('roomBus lets only a current member subscribe: a stranger and a kicked player are down', async () => {
    const { as, ids } = await players();
    const { code } = data(await as[0].roomCreate(GRID15));
    const read = data(await as[0].roomState(code));
    const id = read.kind === 'in' ? read.state.id : '';
    const statusOf = async (b: FakeBackend, uid: string) => {
      const st: boolean[] = [];
      const bus = b.roomBus();
      bus.subscribe(id, uid, { nudge: () => {}, live: () => {}, react: () => {}, presence: () => {}, status: (up) => void st.push(up) });
      await vi.waitFor(() => expect(st.length).toBe(1));
      bus.close();
      return st[0];
    };
    expect(await statusOf(as[0], ids[0])).toBe(true);
    // Before the join answers, the second player is a stranger.
    expect(await statusOf(as[1], ids[1])).toBe(false);
    data(await as[1].roomJoin(code));
    expect(await statusOf(as[1], ids[1])).toBe(true);
    data(await as[0].roomAct(code, { kind: 'kick', userId: ids[1] }));
    expect(await statusOf(as[1], ids[1])).toBe(false);
    // A uid that is not the tab's player is checked as itself.
    expect(await statusOf(as[2], ids[2])).toBe(false);
  });

  it('a room submit replays its run outside the lock: another tab\'s call answers meanwhile', async () => {
    const { as } = await players();
    const { code, round, state } = await started(as);
    const rr = state.round!;
    const run = humanRun(roundRunConfig(rr.config, rr.seed!, K));
    const summary = summaryOf(run.result, run.log.cfg.seed, DEFAULT_SETTINGS, true, crypto.randomUUID(), new Date().toISOString(), run.log.cfg.params, { room: { id: state.id, round } });
    const logGz = await gzip(encodeLog(run.log)!);
    as[0].control.advance(rr.goAt - state.now + run.result.endedAtMs + 500);
    // The submit's unzip (the start of its judging, after its read of the round) is held on a gate the
    // test opens, so the order is fixed by promises, not by timing.
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const Real = globalThis.DecompressionStream;
    vi.stubGlobal('DecompressionStream', class {
      readonly writable: WritableStream<BufferSource>;
      readonly readable: ReadableStream<Uint8Array>;
      constructor(format: CompressionFormat) {
        const real = new Real(format);
        this.writable = real.writable;
        this.readable = real.readable.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ start: () => gate }));
        entered();
      }
    });
    const order: string[] = [];
    const submitted = as[0].roomSubmit(code, round, { summary, logGz }).then((r) => (order.push('submit'), r));
    try {
      await inside;
      // Judging, and no lock is held: another tab's call goes and answers before the submit does.
      expect((await navigator.locks.query()).held ?? []).toEqual([]);
      data(await as[1].roomAct(code, { kind: 'seen' }));
      order.push('seen');
    } finally {
      open();
    }
    expect(data(await submitted)).toEqual({ status: 'ok' });
    expect(order).toEqual(['seen', 'submit']);
    // A retry answers the stored result.
    expect(data(await as[0].roomSubmit(code, round, { summary, logGz }))).toEqual({ status: 'ok' });
  }, 30_000);

  it('failing names roomState, roomPeek and roomsPublic', async () => {
    const { as, base } = await players();
    const { code } = data(await as[0].roomCreate(GRID15));
    base.control.set({ failing: ['roomState', 'roomPeek', 'roomsPublic'] });
    expect(await as[0].roomState(code)).toEqual({ ok: false, error: 'failed' });
    expect(await as[1].roomPeek(code)).toEqual({ ok: false, error: 'failed' });
    expect(await as[1].roomsPublic()).toEqual({ ok: false, error: 'failed' });
    base.control.set({ failing: [] });
    expect(data(await as[1].roomPeek(code))).toMatchObject({ code });
  });

  it('a room call nudges the room\'s bus; roomBus follows roomBusDown', async () => {
    const { as, base } = await players();
    const { code } = data(await as[0].roomCreate(GRID15));
    const read = data(await as[0].roomState(code));
    const id = read.kind === 'in' ? read.state.id : '';
    const seen = { nudges: 0, status: [] as boolean[] };
    const h: RoomBusHandlers = { nudge: () => void seen.nudges++, live: () => {}, react: () => {}, presence: () => {}, status: (up) => void seen.status.push(up) };
    const bus = as[0].roomBus();
    expect(bus).toBeInstanceOf(FakeRoomBus);
    try {
      bus.subscribe(id, as[0].control.get().session!, h);
      await vi.waitFor(() => expect(seen.status).toEqual([true]));
      data(await as[1].roomJoin(code));
      await vi.waitFor(() => expect(seen.nudges).toBe(1));
      data(await as[0].roomAct(code, { kind: 'public', on: true }));
      await vi.waitFor(() => expect(seen.nudges).toBe(2));
    } finally {
      bus.close();
    }
    base.control.set({ roomBusDown: true });
    const down = as[0].roomBus();
    const st: boolean[] = [];
    try {
      down.subscribe(id, 'u', { ...h, status: (up) => void st.push(up) });
      await vi.waitFor(() => expect(st).toEqual([false]));
    } finally {
      down.close();
    }
  });
});
