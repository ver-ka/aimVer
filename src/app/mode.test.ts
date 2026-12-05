import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLight, MODE_KEY, MODE_SCRIPT, nextMode, parseMode, subscribeMode } from './mode';

describe('mode', () => {
  it('reads dark and light, and anything else as the system choice', () => {
    expect(parseMode('dark')).toBe('dark');
    expect(parseMode('light')).toBe('light');
    expect(parseMode(null)).toBe('system');
    expect(parseMode('frost')).toBe('system');
  });

  it('shows light for light, and for system when the system prefers it', () => {
    expect(isLight('light', false)).toBe(true);
    expect(isLight('dark', true)).toBe(false);
    expect(isLight('system', true)).toBe(true);
    expect(isLight('system', false)).toBe(false);
  });

  it('reads its own key in the pre-paint script', () => {
    expect(MODE_SCRIPT).toContain(JSON.stringify(MODE_KEY));
  });

  it('switches to the opposite of what the page shows', () => {
    expect(nextMode('system', false)).toBe('light');
    expect(nextMode('system', true)).toBe('dark');
    expect(nextMode('light', false)).toBe('dark');
    expect(nextMode('dark', false)).toBe('light');
    expect(nextMode('dark', true)).toBe('light');
  });
});

describe('following the system', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stub(stored: string | null) {
    let change: (() => void) | null = null;
    const attrs = new Map<string, string>();
    const state = { light: false, removed: 0 };
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal('localStorage', { getItem: () => stored, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return state.light;
      },
      addEventListener: (_: string, f: () => void) => (change = f),
      removeEventListener: () => {
        state.removed++;
        change = null;
      },
    }));
    vi.stubGlobal('document', {
      documentElement: {
        toggleAttribute: (n: string) => attrs.delete(n),
        setAttribute: (n: string, v: string) => attrs.set(n, v),
        getAttribute: (n: string) => attrs.get(n) ?? null,
      },
    });
    return { attrs, state, fire: () => change?.() };
  }

  it('re-applies and notifies on a system change while the mode is system', () => {
    const t = stub(null);
    const seen = vi.fn();
    const off = subscribeMode(seen);
    t.state.light = true;
    t.fire();
    expect(t.attrs.get('data-mode')).toBe('light');
    expect(seen).toHaveBeenCalledTimes(1);
    t.state.light = false;
    t.fire();
    expect(t.attrs.has('data-mode')).toBe(false);
    off();
    expect(t.state.removed).toBe(1);
  });

  it('leaves an explicit mode alone', () => {
    const t = stub('dark');
    const seen = vi.fn();
    const off = subscribeMode(seen);
    t.state.light = true;
    t.fire();
    expect(t.attrs.has('data-mode')).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    off();
  });
});
