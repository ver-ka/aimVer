// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BestRow, ProfileInitial } from '../../../account/backend';

const reads = vi.hoisted(() => ({ backend: null as unknown }));
vi.mock('../../../account/client', () => ({ loadBackend: async () => reads.backend }));
vi.mock('../../components/useAccount', () => ({ useAccount: () => ({ state: 'out' }) }));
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
  },
  bests: [best],
  customUrl: null,
};

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

async function render(): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(ProfileClient, { handle: 'demo', initial })));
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
    reads.backend = { kind: 'fake', profile: never, bests: never, activity: never, recent: never, series: never, bannerUrl: () => null };
    const el = await render();
    expect(byId(el, 'profile-handle')?.textContent).toBe('demo');
    expect(byId(el, 'profile-progress')).toBeNull();
  });
});
