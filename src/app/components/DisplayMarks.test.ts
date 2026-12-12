// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DARK_THEME_KEY, MODE_KEY, SUPPORTER_HINT_KEY } from '../mode';
import type { Account } from './useAccount';

// The supporter themes on <html> once the account answers (Review Focus 1): the pre-paint script went by
// the hint; when the read settles, the page shows what it decided, and the stored pick is never touched.

const user = { id: 'u1', avatarUrl: null };
const DAY = 86_400_000;
const signedIn = (supporterUntil: string | null): Account => ({ state: 'in', user, profile: { id: 'u1', supporterUntil, supporterMonths: 1 } }) as unknown as Account;

let account: Account = { state: 'loading' };
const listeners = new Set<() => void>();
vi.mock('./useAccount', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };
  return { useAccount: () => useSyncExternalStore(subscribe, () => account) };
});
vi.mock('./useSettings', () => ({ useSettings: () => null }));

const { DisplayMarks } = await import('./DisplayMarks');

function answer(next: Account): void {
  account = next;
  act(() => listeners.forEach((l) => l()));
}

describe('DisplayMarks and the supporter themes', () => {
  let root: ReturnType<typeof createRoot> | null = null;
  const theme = () => document.documentElement.getAttribute('data-theme');

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    localStorage.clear();
    localStorage.setItem(MODE_KEY, 'dark');
    localStorage.setItem(DARK_THEME_KEY, 'nebula');
    document.documentElement.removeAttribute('data-theme');
    account = { state: 'loading' };
  });

  afterEach(() => {
    const r = root;
    root = null;
    if (r) act(() => r.unmount());
    vi.unstubAllGlobals();
  });

  function mount(): void {
    root = createRoot(document.createElement('div'));
    act(() => root!.render(createElement(DisplayMarks)));
  }

  it('a supporter whose hint was missing gets their theme once the account answers', () => {
    mount();
    expect(theme()).toBeNull();
    answer(signedIn(new Date(Date.now() + 30 * DAY).toISOString()));
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBe('1');
    expect(theme()).toBe('nebula');
  });

  it("a stale hint's theme gives way to the default once the account answers not a supporter, the pick kept", () => {
    localStorage.setItem(SUPPORTER_HINT_KEY, '1');
    document.documentElement.setAttribute('data-theme', 'nebula'); // as the pre-paint script marked it
    mount();
    // still loading: the hint's theme stays
    expect(theme()).toBe('nebula');
    answer(signedIn(new Date(Date.now() - DAY).toISOString()));
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBeNull();
    expect(theme()).toBeNull();
    expect(localStorage.getItem(DARK_THEME_KEY)).toBe('nebula');
  });

  it('signing out shows the default; a new grant brings the theme back', () => {
    mount();
    answer(signedIn(new Date(Date.now() + DAY).toISOString()));
    expect(theme()).toBe('nebula');
    answer({ state: 'out' });
    expect(theme()).toBeNull();
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBeNull();
    answer(signedIn(new Date(Date.now() + 90 * DAY).toISOString()));
    expect(theme()).toBe('nebula');
  });

  it('an unreachable profile leaves the page as the hint had it', () => {
    localStorage.setItem(SUPPORTER_HINT_KEY, '1');
    document.documentElement.setAttribute('data-theme', 'nebula');
    mount();
    answer({ state: 'offline', user } as unknown as Account);
    expect(theme()).toBe('nebula');
    expect(localStorage.getItem(SUPPORTER_HINT_KEY)).toBe('1');
  });
});
