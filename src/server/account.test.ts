import { beforeEach, describe, expect, it } from 'vitest';
import { FakeBackend } from '../account/fake/backend';
import { fakeDeps } from '../account/fake/server';
import { emptyState, type FakeState } from '../account/fake/state';
import { RULES_VERSION } from '../sim';
import { handleDelete } from './account';
import { logPath } from './runs';
import type { ServerDeps } from './store';

const ME = '00000000-0000-4000-8000-000000000001';
const THEM = '00000000-0000-4000-8000-000000000002';
const AT = '2026-12-01T00:00:00.000Z';

let state: FakeState;
let deps: ServerDeps;

/** A player with a profile, a run with its log, a stray log, both avatar files, every kind of doc, a submission, a ticket mint and a reuse. */
function player(id: string, handle: string): void {
  state.users.push({ id, avatarUrl: null });
  state.profiles.push({
    id,
    handle,
    avatarUrl: null,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    bannerChoice: null,
    createdAt: AT,
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: false,
  });
  const runId = crypto.randomUUID();
  const path = logPath(id, runId);
  state.runs.push({
    userId: id,
    summary: {
      id: runId,
      at: AT,
      drill: 'gridshot',
      durationMs: 15000,
      total: 1,
      seed: 1,
      score: 1,
      hits: 1,
      shots: 1,
      accuracy: 1,
      mouseId: 'm',
      mouseName: 'm',
      dpi: 800,
      cm360: 30,
      gameId: null,
      raw: true,
      rules: RULES_VERSION,
    },
    verified: true,
    held: false,
    hidden: false,
    logPath: path,
    updatedAt: AT,
  });
  state.logs[path] = 'AA==';
  state.logs[logPath(id, crypto.randomUUID())] = 'AA==';
  for (const ext of ['webp', 'jpg']) state.avatars[`${id}/avatar.${ext}`] = { type: 'image/webp', data: 'AA==', at: 0 };
  for (const kind of ['settings', 'finder', 'preset', 'playlist'] as const) {
    state.docs.push({ userId: id, kind, id: `${kind}-1`, data: {}, changedAt: AT, deleted: false, updatedAt: AT });
  }
  state.submissions.push({ ticketId: crypto.randomUUID(), userId: id, runId, at: 0, claimedAt: 0, outcome: null, detail: null });
  state.mints.push({ userId: id, drill: 'gridshot', durationMs: 15000, count: 1, at: 0 });
  state.reuses.push({ userId: id, at: 0 });
}

/** Everything the state holds of a user. */
function of(s: FakeState, id: string) {
  const mine = <T extends { userId: string }>(rows: T[]) => rows.filter((x) => x.userId === id);
  return {
    users: s.users.filter((u) => u.id === id),
    profiles: s.profiles.filter((p) => p.id === id),
    runs: mine(s.runs),
    docs: mine(s.docs),
    submissions: mine(s.submissions),
    mints: mine(s.mints),
    reuses: mine(s.reuses),
    logs: Object.keys(s.logs).filter((p) => p.startsWith(`${id}/`)),
    avatars: Object.keys(s.avatars).filter((p) => p.startsWith(`${id}/`)),
  };
}

beforeEach(async () => {
  state = emptyState();
  player(ME, 'me');
  player(THEM, 'them');
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
});

describe('handleDelete', () => {
  it('401 without a token, or with one of no user', async () => {
    const before = structuredClone(state);
    expect(await handleDelete(deps, null)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await handleDelete(deps, 'nobody')).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(state).toEqual(before);
  });

  it("deletes the player's profile, runs, docs, submissions, mints, logs and avatar files; the other player's all stay", async () => {
    const theirs = structuredClone(of(state, THEM));
    expect(of(state, ME).logs).toHaveLength(2);
    expect(of(state, ME).avatars).toHaveLength(2);
    expect(await handleDelete(deps, ME)).toEqual({ status: 200, body: { deleted: true } });
    expect(of(state, ME)).toEqual({ users: [], profiles: [], runs: [], docs: [], submissions: [], mints: [], reuses: [], logs: [], avatars: [] });
    expect(of(state, THEM)).toEqual(theirs);
    // The user is gone, so the token is no user's now.
    expect(await handleDelete(deps, ME)).toEqual({ status: 401, body: { error: 'unauthorised' } });
  });

  it('401 when the user is gone by the time it is deleted', async () => {
    deps.store.deleteUser = async () => false;
    expect(await handleDelete(deps, ME)).toEqual({ status: 401, body: { error: 'unauthorised' } });
  });

  it('deleting a banned player keeps their identity, and a new account with it starts banned', async () => {
    const identity = 'discord:412345678901234567';
    state.users = state.users.map((u) => (u.id === ME ? { ...u, identity } : u));
    state.profiles = state.profiles.map((p) => (p.id === ME ? { ...p, handle: 'returner', banned: true } : p));
    expect(await handleDelete(deps, ME)).toEqual({ status: 200, body: { deleted: true } });
    expect(of(state, ME).users).toEqual([]);
    expect(state.bannedIdentities).toEqual([identity]);

    // The same Discord account signs up again, a new user, and claims the handle the deletion freed.
    const again = '00000000-0000-4000-8000-000000000009';
    const map = new Map<string, string>();
    const b = new FakeBackend({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) });
    b.control.set({ ...state, users: [...state.users, { id: again, avatarUrl: null, identity }], session: again });
    expect(await b.claimHandle('returner')).toMatchObject({ ok: true, data: { id: again, handle: 'returner' } });
    expect(b.control.get().profiles.find((p) => p.id === again)?.banned).toBe(true);
    expect(await b.profile('returner')).toEqual({ ok: true, data: null });
  });

  it('a keepBan that throws answers 500 and deletes nothing', async () => {
    state.profiles = state.profiles.map((p) => (p.id === ME ? { ...p, banned: true } : p));
    const before = structuredClone(state);
    const deleted: string[] = [];
    deps.store.keepBan = async () => {
      throw new Error('database down');
    };
    deps.store.deleteUser = async (id) => {
      deleted.push(id);
      return true;
    };
    expect(await handleDelete(deps, ME)).toEqual({ status: 500, body: { error: 'failed' } });
    expect(deleted).toEqual([]);
    expect(state).toEqual(before);
    expect(of(state, ME).users).toHaveLength(1);
  });

  it('deleting a player not banned keeps nothing', async () => {
    expect(await handleDelete(deps, ME)).toEqual({ status: 200, body: { deleted: true } });
    expect(of(state, ME).users).toEqual([]);
    expect(state.bannedIdentities ?? []).toEqual([]);
  });
});

describe("the fake backend's deleteAccount", () => {
  it('deletes through the server core, then signs out', async () => {
    const map = new Map<string, string>();
    const b = new FakeBackend({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) });
    b.control.set(state);
    await b.signIn('discord');
    expect((await b.session())?.id).toBe(ME);
    const seen: unknown[] = [];
    b.onSession((u) => seen.push(u));

    expect(await b.deleteAccount()).toEqual({ ok: true, data: null });
    expect(await b.session()).toBeNull();
    expect(seen).toEqual([null]);
    const s = b.control.get();
    expect(of(s, ME)).toEqual({ users: [], profiles: [], runs: [], docs: [], submissions: [], mints: [], reuses: [], logs: [], avatars: [] });
    expect(of(s, THEM)).toEqual(of(state, THEM));

    // Signed out, there is nothing to delete.
    expect(await b.deleteAccount()).toEqual({ ok: false, error: 'failed' });
  });
});
