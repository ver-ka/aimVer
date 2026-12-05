import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeBackend } from '../account/fake/backend';
import { PROVIDER_USERS } from '../account/fake/state';
import type { Account } from '../app/components/useAccount';
import { liveSlot } from '../app/play/live';
import { RULES_VERSION } from '../sim';
import { putSummaries, type RunSummary } from '../store';
import { getMeta } from './db';
import { startSync } from './engine';
import { emitLocal } from './hooks';

// The page's engine as SyncMount starts it: the play engine's `running` slot holds the sync engine's
// work through setRunActive, and it carries on when the run ends.

const state = vi.hoisted(() => ({ fake: null as unknown, account: { state: 'loading' } as unknown, listeners: [] as ((a: unknown) => void)[] }));

vi.mock('../account/client', async (importOriginal) => ({ ...(await importOriginal<object>()), loadBackend: async () => state.fake }));
vi.mock('../app/components/useAccount', () => ({
  getAccount: () => state.account,
  onAccount: (cb: (a: unknown) => void) => {
    state.listeners.push(cb);
    return () => undefined;
  },
}));

const ME = PROVIDER_USERS.discord;

function run(): RunSummary {
  return { id: crypto.randomUUID(), at: '2026-11-01T00:00:00.000Z', drill: 'gridshot', durationMs: 30000, seed: 1, score: 1000, hits: 90, shots: 100, accuracy: 0.9, mouseId: 'm', mouseName: 'mouse', dpi: 800, cm360: 34, gameId: null, raw: true, rules: RULES_VERSION };
}

beforeEach(() => {
  const local = new Map<string, string>();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) });
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('document', { addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the mounted engine and a live run', () => {
  it('a run that is live holds the upload of a change; it goes up when the run ends', async () => {
    const map = new Map<string, string>();
    const fake = new FakeBackend({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) });
    await fake.signIn('discord');
    const profile = await fake.claimHandle('player');
    if (!profile.ok) throw new Error(profile.error);
    state.fake = fake;
    state.account = { state: 'in', user: { id: ME, avatarUrl: null, provider: null }, profile: profile.data } satisfies Account;
    const stop = startSync();
    try {
      await vi.waitFor(async () => expect(await getMeta(`merged:${ME}`)).toBe(true));

      const slot = liveSlot<object>();
      slot.set({});
      const summary = run();
      expect(await putSummaries([summary])).toBe(true);
      emitLocal({ kind: 'run', summary, ticket: null });
      await new Promise((r) => setTimeout(r, 100));
      expect(fake.control.get().runs).toHaveLength(0);

      slot.set(null);
      await vi.waitFor(() => expect(fake.control.get().runs.map((r) => r.summary.id)).toEqual([summary.id]));
    } finally {
      stop();
    }
  });

  it('a restart in place (clear, then the next run in the same task) never lets the engine run between', async () => {
    const { isRunActive, onRunActive } = await import('./hooks');
    const seen: boolean[] = [];
    const off = onRunActive((a) => seen.push(a));
    const slot = liveSlot<object>();
    slot.set({});
    slot.set(null);
    slot.set({});
    await Promise.resolve();
    expect(isRunActive()).toBe(true);
    slot.set(null);
    await Promise.resolve();
    expect(isRunActive()).toBe(false);
    off();
    expect(seen).toEqual([true, false]);
  });
});
