import { describe, expect, it } from 'vitest';
import { MINTS_BOARD_HOUR_MAX, MINTS_DAY_MAX } from '../account/fake/limits';
import { emptyState, type FakeState } from '../account/fake/state';
import { FakeServerStore } from '../account/fake/server';
import { ticketKey, verifyTicket } from '../account/ticket';
import { dailyFor, utcDate } from '../daily/def';
import { dailyKey, dailySeed } from '../daily/seed';
import type { Ticket } from '../account/backend';
import type { DailyDeps, ServerDeps } from './store';
import { handleTickets } from './tickets';

const ME = '00000000-0000-4000-8000-000000000001';
const NOW = 1_780_000_000_000;
/** A test epoch, passed explicitly: these tests never depend on DAILY_EPOCH. */
const EPOCH = '2026-01-01';

let state: FakeState;

async function setup(withProfile: boolean, banned = false, now = NOW, daily: DailyDeps | null | undefined = undefined): Promise<ServerDeps> {
  state = emptyState();
  state.users.push({ id: ME, avatarUrl: null });
  if (withProfile) {
    state.profiles.push({
      id: ME,
      handle: 'me',
      avatarUrl: null,
      bio: '',
      country: null,
      socials: {},
      setup: null,
      finder: null,
      bannerChoice: null,
      createdAt: new Date(NOW).toISOString(),
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned,
    });
  }
  let seed = 7;
  return {
    store: new FakeServerStore(
      () => state,
      (s) => void (state = s),
    ),
    key: await ticketKey('test'),
    daily: daily === undefined ? { key: await dailyKey('d'.repeat(32)), epoch: EPOCH } : daily,
    now: () => now,
    seed: () => seed++,
    uuid: () => crypto.randomUUID(),
  };
}

const BODY = { drill: 'gridshot', durationMs: 30000, count: 2 };

describe('handleTickets', () => {
  it('401 without a user for the token', async () => {
    const deps = await setup(true);
    expect(await handleTickets(deps, null, BODY)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await handleTickets(deps, '00000000-0000-4000-8000-000000000009', BODY)).toEqual({ status: 401, body: { error: 'unauthorised' } });
  });

  it('403 without a profile', async () => {
    expect(await handleTickets(await setup(false), ME, BODY)).toEqual({ status: 403, body: { error: 'no_handle' } });
  });

  it('403 for a banned player', async () => {
    expect(await handleTickets(await setup(true, true), ME, BODY)).toEqual({ status: 403, body: { error: 'banned' } });
  });

  it('400 for a body that is not a board and a count of 1 to 3', async () => {
    const deps = await setup(true);
    for (const body of [
      { ...BODY, count: 0 },
      { ...BODY, count: 4 },
      { ...BODY, count: 1.5 },
      { ...BODY, count: '1' },
      { drill: 'gridshot', durationMs: 10000 },
      { ...BODY, durationMs: 10000 },
      { ...BODY, drill: 'nope' },
      null,
      [BODY],
      'tickets',
    ]) {
      expect([body, await handleTickets(deps, ME, body)]).toEqual([body, { status: 400, body: { error: 'bad_request' } }]);
    }
  });

  it('200 with count tickets of distinct ids that verify under the same key', async () => {
    const deps = await setup(true);
    const reply = await handleTickets(deps, ME, { ...BODY, count: 3 });
    expect(reply.status).toBe(200);
    const { tickets } = reply.body as { tickets: unknown[] };
    expect(tickets).toHaveLength(3);
    const verified = await Promise.all(tickets.map((t) => verifyTicket(deps.key, t)));
    expect(verified).toEqual(tickets);
    expect(new Set(verified.map((t) => t!.id)).size).toBe(3);
    expect(verified.map((t) => [t!.uid, t!.drill, t!.durationMs, t!.iat])).toEqual(Array(3).fill([ME, 'gridshot', 30000, NOW]));
    expect(verified.map((t) => t!.seed)).toEqual([7, 8, 9]);
  });

  it('401 when the player is gone by the time the grant is recorded (mint_guard hits the user foreign key)', async () => {
    const deps = await setup(true);
    deps.store.mintAllowed = async () => 'no_user';
    expect(await handleTickets(deps, ME, BODY)).toEqual({ status: 401, body: { error: 'unauthorised' } });
  });

  it(`429 too_fast past ${MINTS_BOARD_HOUR_MAX} tickets a board in a rolling hour; a refusal records nothing`, async () => {
    const deps = await setup(true);
    // The hour's allowance, less one, already granted a minute ago; the board's last ticket is still given.
    state.mints = [{ userId: ME, drill: BODY.drill, durationMs: BODY.durationMs, count: MINTS_BOARD_HOUR_MAX - 1, at: Date.now() - 60_000 }];
    expect((await handleTickets(deps, ME, { ...BODY, count: 2 })).status).toBe(429);
    expect((await handleTickets(deps, ME, { ...BODY, count: 1 })).status).toBe(200);
    expect(await handleTickets(deps, ME, { ...BODY, count: 1 })).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(state.mints.reduce((t, m) => t + m.count, 0)).toBe(MINTS_BOARD_HOUR_MAX);
    // Another board is apart.
    expect((await handleTickets(deps, ME, { ...BODY, durationMs: 60000, count: 3 })).status).toBe(200);
    // An hour on, the board's first grants no longer count.
    state = { ...state, skewMs: 3_600_000 };
    expect((await handleTickets(deps, ME, { ...BODY, count: 3 })).status).toBe(200);
  });

  it(`429 too_fast past ${MINTS_DAY_MAX} tickets in a rolling day; grants past 24 hours are pruned`, async () => {
    const deps = await setup(true);
    const now = Date.now();
    const old = { userId: ME, drill: 'flicks', durationMs: 30000, count: 3, at: now - 86_400_001 };
    const other = { userId: '00000000-0000-4000-8000-000000000002', drill: 'gridshot', durationMs: 30000, count: 3, at: now - 86_400_001 };
    // The day's allowance within the day, in grants of 3 and one of the rest, each of another board so no board's hour is full.
    const grants = Math.floor(MINTS_DAY_MAX / 3);
    const day = Array.from({ length: grants }, (_, i) => ({ userId: ME, drill: `d${i}`, durationMs: 30000, count: 3, at: now - 1000 - i * 40_000 }));
    if (MINTS_DAY_MAX % 3 > 0) day.push({ userId: ME, drill: 'rest', durationMs: 30000, count: MINTS_DAY_MAX % 3, at: now - 1000 });
    state.mints = [old, other, ...day];
    expect(await handleTickets(deps, ME, { drill: 'clusters', durationMs: 120000, count: 1 })).toEqual({ status: 429, body: { error: 'too_fast' } });
    // The player's grant past the day is gone; another player's is left for their own call.
    expect(state.mints).toEqual([other, ...day]);
    state.mints = day.slice(1);
    expect((await handleTickets(deps, ME, { drill: 'clusters', durationMs: 120000, count: 3 })).status).toBe(200);
    expect(await handleTickets(deps, ME, { drill: 'clusters', durationMs: 120000, count: 1 })).toEqual({ status: 429, body: { error: 'too_fast' } });
  });

  describe('daily tickets', () => {
    const DAILY = { daily: true, count: 2 };

    it("daily tickets carry today's seed and day, and verify", async () => {
      const deps = await setup(true);
      const date = utcDate(NOW);
      const def = dailyFor(date, EPOCH)!;
      const reply = await handleTickets(deps, ME, DAILY);
      expect(reply.status).toBe(200);
      const { tickets } = reply.body as { tickets: unknown[] };
      const verified = await Promise.all(tickets.map((t) => verifyTicket(deps.key, t)));
      expect(verified).toEqual(tickets);
      const seed = await dailySeed(deps.daily!.key, date);
      expect(verified.map((t) => [t!.uid, t!.drill, t!.durationMs, t!.seed, t!.iat, t!.daily])).toEqual(Array(2).fill([ME, def.drill, def.durationMs, seed, NOW, def.number]));
      expect(new Set(verified.map((t) => t!.id)).size).toBe(2);
      // The mint counts on the daily's board.
      expect(state.mints).toMatchObject([{ userId: ME, drill: def.drill, durationMs: def.durationMs, count: 2 }]);
    });

    it('no future seed: at 23:59:59.999 the tickets are for that day', async () => {
      const last = Date.parse('2026-06-15T23:59:59.999Z');
      const deps = await setup(true, false, last);
      const { tickets } = (await handleTickets(deps, ME, DAILY)).body as { tickets: { daily: number; seed: number }[] };
      expect(tickets.map((t) => t.daily)).toEqual(Array(2).fill(dailyFor('2026-06-15', EPOCH)!.number));
      expect(tickets.map((t) => t.seed)).toEqual(Array(2).fill(await dailySeed(deps.daily!.key, '2026-06-15')));
    });

    it('503 unconfigured without the daily secret; 404 no_daily before day 1', async () => {
      expect(await handleTickets(await setup(true, false, NOW, null), ME, DAILY)).toEqual({ status: 503, body: { error: 'unconfigured' } });
      const future = { key: await dailyKey('d'.repeat(32)), epoch: '2099-01-01' };
      expect(await handleTickets(await setup(true, false, NOW, future), ME, DAILY)).toEqual({ status: 404, body: { error: 'no_daily' } });
      expect(state.mints).toEqual([]);
    });

    it('auth, handle, ban and the body come first', async () => {
      const off = await setup(true, false, NOW, null);
      expect((await handleTickets(off, null, DAILY)).status).toBe(401);
      expect(await handleTickets(off, ME, { daily: true, count: 9 })).toEqual({ status: 400, body: { error: 'bad_request' } });
      expect(await handleTickets(await setup(false, false, NOW, null), ME, DAILY)).toEqual({ status: 403, body: { error: 'no_handle' } });
      expect(await handleTickets(await setup(true, true, NOW, null), ME, DAILY)).toEqual({ status: 403, body: { error: 'banned' } });
    });

    it('400 for daily false, a count outside 1 to 3, or daily that is not the literal true', async () => {
      const deps = await setup(true);
      for (const body of [{ daily: false }, { daily: false, ...BODY }, { daily: true, count: 4 }, { daily: true, count: 0 }, { daily: true }, { daily: 'true', count: 1 }, { daily: 1, count: 1 }]) {
        expect([body, await handleTickets(deps, ME, body)]).toEqual([body, { status: 400, body: { error: 'bad_request' } }]);
      }
      expect(state.mints).toEqual([]);
    });

    it('a board body still mints board tickets, with no day', async () => {
      const deps = await setup(true);
      const { tickets } = (await handleTickets(deps, ME, BODY)).body as { tickets: Ticket[] };
      expect(tickets.every((t) => !('daily' in t))).toBe(true);
    });
  });
});
