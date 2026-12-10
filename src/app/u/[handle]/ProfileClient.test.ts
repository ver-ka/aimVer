// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BestRow, ProfileInitial, RecentRow } from '../../../account/backend';
import type { Board } from '../../../account/boards';

// The account store: the account (its profile a network read) and the session (read from storage,
// sooner), each pushed to the page as it changes, as useAccount.ts does; and whether a session may be
// stored at all (false: signed out for sure). Signed out by default.
const reads = vi.hoisted(() => ({ backend: null as unknown, account: { state: 'out' } as unknown, session: null as unknown, held: true, listeners: new Set<() => void>() }));
vi.mock('../../../account/client', () => ({ loadBackend: async () => reads.backend, sessionMaybeHeld: () => reads.held }));
vi.mock('../../components/useAccount', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (l: () => void) => {
    reads.listeners.add(l);
    return () => void reads.listeners.delete(l);
  };
  return { useAccount: () => useSyncExternalStore(subscribe, () => reads.account), useSessionKnown: () => useSyncExternalStore(subscribe, () => reads.session) };
});
vi.mock('next/link', async () => {
  const { createElement: h } = await import('react');
  return { default: ({ href, children, ...rest }: { href: string; children: unknown }) => h('a', { href, ...rest }, children as never) };
});

const { ProfileClient } = await import('./ProfileClient');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The graph sizes itself to its box.
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

const ID = '00000000-0000-4000-8000-000000000001';
const best: BestRow = { board: { drill: 'gridshot', durationMs: 30000 }, rank: 3, total: 40, runId: '00000000-0000-4000-8000-000000000002', score: 8750, accuracy: 0.9, cm360: 34, at: '2026-12-01T00:00:00.000Z', hasLog: false };
const initial: ProfileInitial = {
  page: {
    profile: { id: ID, handle: 'demo', avatarUrl: null, bio: '', country: null, socials: {}, setup: null, finder: null, banner: null, bannerFile: null, createdAt: '2025-10-21T00:00:00.000Z' },
    runs: 30,
    playedMs: 1_000_000,
    drills: 5,
    badges: [],
  },
  bests: [best],
  customUrl: null,
};

let host: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  // Unmounted, so a page left from one test never hears the next test's account.
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  reads.account = { state: 'out' };
  reads.session = null;
  reads.held = true;
});

/** The account store answers (the session, then the account), and the page hears it. */
async function known(next: { session?: unknown; account?: unknown }): Promise<void> {
  Object.assign(reads, next);
  await act(async () => {
    for (const l of [...reads.listeners]) l();
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

async function render(): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.append(host);
  const r = (root = createRoot(host));
  await act(async () => r.render(createElement(ProfileClient, { handle: 'demo', initial })));
  // Let the page's own load settle.
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return host;
}

const byId = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`);

describe('the profile first paint', () => {
  it('a follow-up load that fails offline keeps the head and bests; only activity and recent fail, and the graph waits', async () => {
    // No backend: the page's own load answers offline.
    reads.backend = null;
    const el = await render();
    expect(byId(el, 'profile-handle')?.textContent).toBe('demo');
    expect(byId(el, 'best-gridshot-30000')?.textContent).toContain('8750');
    expect(byId(el, 'activity-failed')).not.toBeNull();
    expect(byId(el, 'recent-failed')).not.toBeNull();
    // Recent has settled (failed): the graph is shown now.
    expect(byId(el, 'profile-progress')).not.toBeNull();
  });

  it('while recent is still loading, the graph is not mounted', async () => {
    // A backend whose reads never answer.
    const never = () => new Promise(() => {});
    reads.backend = { kind: 'fake', profile: never, bests: never, activity: never, recent: never, series: never, seasons: never, bannerUrl: () => null };
    const el = await render();
    expect(byId(el, 'profile-handle')?.textContent).toBe('demo');
    expect(byId(el, 'profile-progress')).toBeNull();
  });
});

/** Promises answered by the test, one per call, with what each read was called with. */
function deferred() {
  const calls: { name: string; args: unknown[]; answer: (v: unknown) => void }[] = [];
  const read =
    (name: string) =>
    (...args: unknown[]) =>
      new Promise((answer) => calls.push({ name, args, answer }));
  const backend = {
    kind: 'fake',
    profile: read('profile'),
    bests: read('bests'),
    activity: read('activity'),
    recent: read('recent'),
    series: read('series'),
    seasons: read('seasons'),
    bannerUrl: () => null,
  };
  const names = () => calls.map((c) => c.name).sort();
  const answer = async (name: string, data: unknown) => {
    for (const c of calls.filter((c) => c.name === name)) c.answer({ ok: true, data });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
  };
  return { backend, calls, names, answer };
}

const played = (board: Board): RecentRow => ({ runId: '00000000-0000-4000-8000-000000000003', board, score: 1, accuracy: 0.5, cm360: 34, at: '2026-12-02T00:00:00.000Z', hasLog: false, held: false });

describe('the profile reads over the first paint', () => {
  it('reads neither the profile nor its bests again, and reads activity, recent, the seasons and the graph at once', async () => {
    const d = deferred();
    reads.backend = d.backend;
    await render();
    // Nothing has answered yet: the four reads are one wave.
    expect(d.names()).toEqual(['activity', 'recent', 'seasons', 'series']);
    expect(d.calls.find((c) => c.name === 'series')!.args).toEqual([ID, best.board]);
  });

  it('the graph opens on the board read ahead when it was the last played, without reading it again', async () => {
    const d = deferred();
    reads.backend = d.backend;
    const el = await render();
    await d.answer('activity', []);
    await d.answer('recent', [played(best.board)]);
    expect(byId(el, 'profile-progress')).not.toBeNull();
    expect(d.names()).toEqual(['activity', 'recent', 'seasons', 'series']);
  });

  it('the graph reads the board last played when it is another', async () => {
    const d = deferred();
    reads.backend = d.backend;
    await render();
    await d.answer('activity', []);
    const flicks: Board = { drill: 'flicks', durationMs: 60000 };
    await d.answer('recent', [played(flicks)]);
    expect(d.calls.filter((c) => c.name === 'series').map((c) => c.args[1])).toEqual([best.board, flicks]);
  });

  it('a hard load of the owner\'s own page waits for the session, then reads its profile and bests again with the rest, once', async () => {
    const d = deferred();
    reads.backend = d.backend;
    // As on a hard load: the account is still loading, and the session not read yet.
    reads.account = { state: 'loading' };
    reads.session = undefined;
    const el = await render();
    expect(d.names()).toEqual([]);
    // The session (storage) is read: the owner's. Every read goes at once, in one wave.
    await known({ session: { id: ID, avatarUrl: null, provider: 'discord' } });
    expect(d.names()).toEqual(['activity', 'bests', 'profile', 'recent', 'seasons', 'series']);
    // The account's profile (a network read) answers later: nothing is read again.
    await known({ account: { state: 'in', user: { id: ID, avatarUrl: null, provider: 'discord' }, profile: { id: ID } } });
    expect(d.calls).toHaveLength(6);
    // The page shows what it read, not the server's copy.
    await d.answer('profile', initial.page);
    await d.answer('bests', [{ ...best, score: 9100 }]);
    await d.answer('activity', []);
    await d.answer('recent', [played(best.board)]);
    expect(byId(el, 'best-gridshot-30000')?.textContent).toContain('9100');
    expect(d.calls).toHaveLength(6);
  });

  it('signed out for sure (no session stored), the reads start at once, before the session is read', async () => {
    const d = deferred();
    reads.backend = d.backend;
    reads.account = { state: 'loading' };
    reads.session = undefined;
    reads.held = false;
    await render();
    expect(d.names()).toEqual(['activity', 'recent', 'seasons', 'series']);
    await known({ session: null, account: { state: 'out' } });
    expect(d.names()).toEqual(['activity', 'recent', 'seasons', 'series']);
  });

  it('another player\'s page, signed in, reads activity, recent, the seasons and the graph once, and nothing again when the account answers', async () => {
    const d = deferred();
    reads.backend = d.backend;
    reads.account = { state: 'loading' };
    reads.session = undefined;
    await render();
    const other = { id: '00000000-0000-4000-8000-000000000009', avatarUrl: null, provider: 'discord' };
    await known({ session: other });
    await known({ account: { state: 'in', user: other, profile: { id: other.id } } });
    expect(d.names()).toEqual(['activity', 'recent', 'seasons', 'series']);
  });
});

describe('the profile seasons section', () => {
  const pod = (userId: string, rank: 1 | 2 | 3) => ({ month: '2026-12', board: best.board, rank, userId, handle: 'x', avatarUrl: null, score: 1 });

  it('shows the player’s podium finishes once read, without waiting on the other reads, and none of other players', async () => {
    const d = deferred();
    reads.backend = d.backend;
    const el = await render();
    expect(byId(el, 'profile-seasons')).toBeNull();
    await d.answer('seasons', [pod(ID, 1), pod('00000000-0000-4000-8000-000000000009', 2)]);
    expect(byId(el, 'profile-seasons')).not.toBeNull();
    expect([...el.querySelectorAll('[data-testid="profile-season"]')].map((e) => e.textContent)).toEqual(['dec 2026 · gridshot 30 s · #1']);
  });

  it('is absent with none, and when its read failed or was offline: nothing else changes', async () => {
    for (const answer of [{ ok: true, data: [] }, { ok: true, data: [pod('00000000-0000-4000-8000-000000000009', 1)] }, { ok: false, error: 'failed' }, { ok: false, error: 'offline' }]) {
      const d = deferred();
      reads.backend = d.backend;
      const el = await render();
      await d.answer('activity', []);
      await d.answer('recent', [played(best.board)]);
      for (const c of d.calls.filter((c) => c.name === 'seasons')) c.answer(answer);
      await act(async () => new Promise((r) => setTimeout(r, 0)));
      expect(byId(el, 'profile-seasons')).toBeNull();
      // The page stays: its head, bests and graph; a seasons read offline never takes it offline.
      expect(byId(el, 'profile-handle')?.textContent).toBe('demo');
      expect(byId(el, 'profile-progress')).not.toBeNull();
      expect(el.querySelector('[role="alert"]')).toBeNull();
      act(() => root?.unmount());
      host?.remove();
    }
  });
});
