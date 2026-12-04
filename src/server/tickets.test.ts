import { describe, expect, it } from 'vitest';
import { emptyState, type FakeState } from '../account/fake/state';
import { FakeServerStore } from '../account/fake/server';
import { ticketKey, verifyTicket } from '../account/ticket';
import type { ServerDeps } from './store';
import { handleTickets } from './tickets';

const ME = '00000000-0000-4000-8000-000000000001';
const NOW = 1_780_000_000_000;

async function setup(withProfile: boolean): Promise<ServerDeps> {
  let state: FakeState = emptyState();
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
      createdAt: new Date(NOW).toISOString(),
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned: false,
    });
  }
  let seed = 7;
  return {
    store: new FakeServerStore(
      () => state,
      (s) => void (state = s),
    ),
    key: await ticketKey('test'),
    now: () => NOW,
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
});
