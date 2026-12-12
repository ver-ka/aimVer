// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account } from './useAccount';

const user = { id: 'u1', avatarUrl: null };
const DAY = 86_400_000;
const until = (ms: number) => new Date(Date.now() + ms).toISOString();
const signedIn = (supporterUntil: string | null): Account => ({ state: 'in', user, profile: { id: 'u1', supporterUntil, supporterMonths: 1 } } as unknown as Account);

let account: Account = { state: 'loading' };
vi.mock('./useAccount', () => ({ useAccount: () => account }));

const { SUPPORTER_HINT_KEY, useSupporter } = await import('./useSupporter');

describe('useSupporter', () => {
  let seen: boolean[] = [];
  let root: ReturnType<typeof createRoot> | null = null;

  function Probe() {
    seen.push(useSupporter());
    return null;
  }

  function unmount(): void {
    const r = root;
    root = null;
    if (r) act(() => r.unmount());
  }

  async function render(a: Account): Promise<boolean> {
    account = a;
    if (root === null) root = createRoot(document.createElement('div'));
    const r = root;
    await act(async () => r.render(createElement(Probe)));
    return seen[seen.length - 1];
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    seen = [];
    localStorage.clear();
  });

  afterEach(() => unmount());

  it('uses the key Task 7 reads', () => {
    expect(SUPPORTER_HINT_KEY).toBe('aimver.supporter.v1');
  });

  it('is true for a signed-in player whose supporter time is ahead, and stores the hint 1', async () => {
    expect(await render(signedIn(until(30 * DAY)))).toBe(true);
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBe('1');
  });

  it('is false once the time has passed (lapsed), and removes the hint', async () => {
    localStorage.setItem(SUPPORTER_HINT_KEY, '1');
    expect(await render(signedIn(until(-1000)))).toBe(false);
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBeNull();
  });

  it('is false for a player who never supported, and stores nothing', async () => {
    expect(await render(signedIn(null))).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it('never stores 0: a hint left as 0 is removed too', async () => {
    localStorage.setItem(SUPPORTER_HINT_KEY, '0');
    expect(await render({ state: 'out' })).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it('a supporter who lapses or signs out on the page loses the hint', async () => {
    expect(await render(signedIn(until(DAY)))).toBe(true);
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBe('1');
    expect(await render({ state: 'out' })).toBe(false);
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBeNull();
  });

  it('a signed-out visitor, a player with no backend or no handle: false, and nothing in storage', async () => {
    for (const a of [{ state: 'out' }, { state: 'off' }, { state: 'claim', user }] as Account[]) {
      unmount();
      expect(await render(a)).toBe(false);
      expect(localStorage.length, a.state).toBe(0);
    }
  });

  it('is false signed out, with no backend, or with no handle yet, and removes a stale hint', async () => {
    for (const a of [{ state: 'out' }, { state: 'off' }, { state: 'claim', user }] as Account[]) {
      unmount(); // each a page load of its own
      localStorage.setItem(SUPPORTER_HINT_KEY, '1');
      expect(await render(a)).toBe(false);
      expect(localStorage.getItem(SUPPORTER_HINT_KEY), a.state).toBeNull();
    }
  });

  it('is false while the account loads or its profile is out of reach, and leaves the hint as it was', async () => {
    for (const a of [{ state: 'loading' }, { state: 'offline', user }] as Account[]) {
      unmount();
      localStorage.setItem(SUPPORTER_HINT_KEY, '1');
      expect(await render(a)).toBe(false);
      expect(localStorage.getItem(SUPPORTER_HINT_KEY), a.state).toBe('1');
    }
    localStorage.removeItem(SUPPORTER_HINT_KEY);
    await render({ state: 'loading' });
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBeNull();
  });

  it('follows the account as it settles: loading, then a supporter', async () => {
    expect(await render({ state: 'loading' })).toBe(false);
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBeNull();
    expect(await render(signedIn(until(DAY)))).toBe(true);
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBe('1');
  });
});
