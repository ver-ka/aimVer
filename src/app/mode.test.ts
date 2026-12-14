import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DARK_THEME_KEY,
  isLight,
  LIGHT_THEME_KEY,
  MODE_KEY,
  MODE_SCRIPT,
  DARK_THEMES,
  LIGHT_THEMES,
  nextMode,
  parseDarkTheme,
  parseLightTheme,
  parseMode,
  shownTheme,
  subscribeMode,
  SUPPORTER_HINT_KEY,
  SUPPORTER_THEMES,
  themeAttr,
} from './mode';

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

describe('themes', () => {
  it('parses the theme picks, unknown names as the defaults', () => {
    expect(parseDarkTheme('dracula')).toBe('dracula');
    expect(parseDarkTheme('paper')).toBe('ice');
    expect(parseDarkTheme(null)).toBe('ice');
    expect(parseLightTheme('mint')).toBe('mint');
    expect(parseLightTheme('dracula')).toBe('frost');
  });

  it('shows the light pick on light and the dark pick on dark', () => {
    expect(shownTheme(true, 'dracula', 'paper', false)).toBe('paper');
    expect(shownTheme(false, 'dracula', 'paper', false)).toBe('dracula');
    expect(themeAttr('ice')).toBeNull();
    expect(themeAttr('frost')).toBeNull();
    expect(themeAttr('nord')).toBe('nord');
  });

  it('the supporter themes, nebula (dark) and sand (light), close each side', () => {
    expect(SUPPORTER_THEMES).toEqual(['nebula', 'sand']);
    expect(DARK_THEMES.at(-1)).toBe('nebula');
    expect(LIGHT_THEMES.at(-1)).toBe('sand');
    expect(parseDarkTheme('nebula')).toBe('nebula');
    expect(parseLightTheme('sand')).toBe('sand');
    expect(parseLightTheme('nebula')).toBe('frost');
    expect(themeAttr('nebula')).toBe('nebula');
    expect(SUPPORTER_HINT_KEY).toBe('aimver.supporter.v1');
  });

  it("a supporter theme shows only for a supporter; anyone else sees that side's default", () => {
    expect(shownTheme(false, 'nebula', 'frost', false)).toBe('ice');
    expect(shownTheme(false, 'nebula', 'frost', true)).toBe('nebula');
    expect(shownTheme(true, 'ice', 'sand', false)).toBe('frost');
    expect(shownTheme(true, 'ice', 'sand', true)).toBe('sand');
    // the other side's supporter pick does not matter
    expect(shownTheme(true, 'nebula', 'paper', false)).toBe('paper');
    expect(shownTheme(false, 'nord', 'sand', false)).toBe('nord');
  });

  /** Runs the pre-paint script over a stored mode and picks and the system's preference; answers the marks it leaves on <html>. */
  function prePaint(stored: Record<string, string>, systemLight: boolean, getItem?: (k: string) => string | null): Record<string, string> {
    const attrs: Record<string, string> = {};
    const storage = { getItem: getItem ?? ((k: string) => stored[k] ?? null) };
    const matchMedia = (q: string) => ({ matches: q === '(prefers-color-scheme: light)' && systemLight });
    const document = { documentElement: { setAttribute: (n: string, v: string) => (attrs[n] = v) } };
    new Function('localStorage', 'matchMedia', 'document', MODE_SCRIPT)(storage, matchMedia, document);
    return attrs;
  }

  const NONE = undefined;
  it.each([
    [NONE, NONE, NONE, false, NONE, NONE],
    ['light', NONE, 'paper', false, 'light', 'paper'],
    ['dark', 'dracula', 'paper', true, NONE, 'dracula'],
    [NONE, 'nord', 'mint', true, 'light', 'mint'],
    [NONE, 'nord', 'mint', false, NONE, 'nord'],
    ['light', 'dracula', NONE, false, 'light', NONE],
    ['dark', 'neon', NONE, false, NONE, NONE],
    ['dark', 'ice', NONE, false, NONE, NONE],
  ] as const)('the pre-paint script marks mode and theme: mode %s, dark %s, light %s, system light %s', (mode, dark, light, systemLight, wantMode, wantTheme) => {
    const stored: Record<string, string> = {};
    if (mode) stored[MODE_KEY] = mode;
    if (dark) stored[DARK_THEME_KEY] = dark;
    if (light) stored[LIGHT_THEME_KEY] = light;
    const attrs = prePaint(stored, systemLight);
    expect(attrs['data-mode']).toBe(wantMode);
    expect(attrs['data-theme']).toBe(wantTheme);
  });

  it.each([
    ['dark', 'nebula', NONE, '1', NONE, 'nebula'],
    ['dark', 'nebula', NONE, '0', NONE, NONE],
    ['dark', 'nebula', NONE, NONE, NONE, NONE],
    ['light', NONE, 'sand', '1', 'light', 'sand'],
    ['light', NONE, 'sand', '0', 'light', NONE],
    ['light', NONE, 'sand', 'yes', 'light', NONE],
    // the hint opens the supporter themes only: the others mark as before
    ['dark', 'nord', NONE, '0', NONE, 'nord'],
    ['light', 'nebula', 'mint', '1', 'light', 'mint'],
  ] as const)('the pre-paint script marks a supporter theme only under the supporter hint: mode %s, dark %s, light %s, hint %s', (mode, dark, light, hint, wantMode, wantTheme) => {
    const stored: Record<string, string> = { [MODE_KEY]: mode };
    if (dark) stored[DARK_THEME_KEY] = dark;
    if (light) stored[LIGHT_THEME_KEY] = light;
    if (hint) stored[SUPPORTER_HINT_KEY] = hint;
    const attrs = prePaint(stored, false);
    expect(attrs['data-mode']).toBe(wantMode);
    expect(attrs['data-theme']).toBe(wantTheme);
  });

  it('the pre-paint script marks nothing, and does not throw, when storage throws', () => {
    const attrs = prePaint({}, true, () => {
      throw new Error('denied');
    });
    expect(attrs).toEqual({});
  });

  it('the pre-paint script embeds only the listed names', () => {
    for (const k of [MODE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY, SUPPORTER_HINT_KEY]) expect(MODE_SCRIPT).toContain(JSON.stringify(k));
    expect(MODE_SCRIPT).not.toContain('neon');
  });
});

/**
 * Stubs the browser for mode.ts: a storage holding `stored` (refusing every write with `refuse`), the
 * system's colour-scheme query, and <html>'s attributes. `fire` sends a system change, `storage` another
 * tab's write.
 */
function stub(stored: Record<string, string> = {}, { refuse = false } = {}) {
  let change: (() => void) | null = null;
  const on = new Map<string, (e: unknown) => void>();
  const attrs = new Map<string, string>();
  const items = new Map(Object.entries(stored));
  const state = { light: false, removed: 0 };
  vi.stubGlobal('window', {
    addEventListener: (type: string, f: (e: unknown) => void) => on.set(type, f),
    removeEventListener: (type: string) => on.delete(type),
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse) throw new Error('refused');
      items.set(k, v);
    },
    removeItem: (k: string) => {
      if (refuse) throw new Error('refused');
      items.delete(k);
    },
  });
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
      removeAttribute: (n: string) => attrs.delete(n),
      setAttribute: (n: string, v: string) => attrs.set(n, v),
      getAttribute: (n: string) => attrs.get(n) ?? null,
    },
  });
  return { attrs, state, items, fire: () => change?.(), storage: (key: string | null) => on.get('storage')?.({ key }) };
}

/** mode.ts afresh: its held picks and listeners are module state, so each test that writes starts clean. */
async function fresh() {
  vi.resetModules();
  return import('./mode');
}

describe('following the system', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('re-applies and notifies on a system change while the mode is system', () => {
    const t = stub();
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
    const t = stub({ [MODE_KEY]: 'dark' });
    const seen = vi.fn();
    const off = subscribeMode(seen);
    t.state.light = true;
    t.fire();
    expect(t.attrs.has('data-mode')).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    off();
  });
});

describe('theme picks', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a storage event of a theme key re-applies and notifies', async () => {
    const m = await fresh();
    const t = stub();
    const seen = vi.fn();
    const off = m.subscribeMode(seen);
    t.items.set(DARK_THEME_KEY, 'gruvbox');
    t.storage(DARK_THEME_KEY);
    expect(t.attrs.get('data-theme')).toBe('gruvbox');
    expect(seen).toHaveBeenCalledTimes(1);
    // another key's write is not the mode's
    t.storage('aimver.settings.v1');
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it('a cleared storage re-applies the defaults and notifies', async () => {
    const m = await fresh();
    const t = stub({ [DARK_THEME_KEY]: 'nord' });
    const seen = vi.fn();
    const off = m.subscribeMode(seen);
    m.applyMode('system');
    expect(t.attrs.get('data-theme')).toBe('nord');
    t.items.clear();
    t.storage(null);
    expect(t.attrs.has('data-theme')).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it('setDarkTheme stores and applies; the default removes the key', async () => {
    const m = await fresh();
    const t = stub();
    const seen = vi.fn();
    const off = m.subscribeMode(seen);
    m.setDarkTheme('catppuccin');
    expect(t.items.get(DARK_THEME_KEY)).toBe('catppuccin');
    expect(t.attrs.get('data-theme')).toBe('catppuccin');
    expect(m.readDarkTheme()).toBe('catppuccin');
    m.setDarkTheme('ice');
    expect(t.items.has(DARK_THEME_KEY)).toBe(false);
    expect(t.attrs.has('data-theme')).toBe(false);
    expect(seen).toHaveBeenCalledTimes(2);
    off();
  });

  it('setLightTheme stores its pick and shows it only while the page is light', async () => {
    const m = await fresh();
    const t = stub();
    m.setLightTheme('mint');
    expect(t.items.get(LIGHT_THEME_KEY)).toBe('mint');
    // the system is dark and the mode is the system's: the dark pick (ice) shows
    expect(t.attrs.has('data-theme')).toBe(false);
    m.setMode('light');
    expect(t.attrs.get('data-mode')).toBe('light');
    expect(t.attrs.get('data-theme')).toBe('mint');
    m.setLightTheme('frost');
    expect(t.items.has(LIGHT_THEME_KEY)).toBe(false);
    expect(t.attrs.has('data-theme')).toBe(false);
  });

  it('a theme pick without storage applies for the page and does not throw', async () => {
    const m = await fresh();
    const t = stub({}, { refuse: true });
    expect(() => m.setDarkTheme('dracula')).not.toThrow();
    expect(t.attrs.get('data-theme')).toBe('dracula');
    // the pick is held for the page: a later apply keeps it, and the reader answers it
    m.applyMode('dark');
    expect(t.attrs.get('data-theme')).toBe('dracula');
    expect(m.readDarkTheme()).toBe('dracula');
    expect(() => m.setLightTheme('paper')).not.toThrow();
    expect(m.readLightTheme()).toBe('paper');
  });

  it('a held pick gives way to another tab\'s write of its key', async () => {
    const m = await fresh();
    const t = stub({}, { refuse: true });
    const off = m.subscribeMode(() => {});
    m.setDarkTheme('dracula');
    t.items.set(DARK_THEME_KEY, 'nord');
    t.storage(DARK_THEME_KEY);
    expect(m.readDarkTheme()).toBe('nord');
    expect(t.attrs.get('data-theme')).toBe('nord');
    off();
  });

  it('applyMode shows a stored supporter theme only under the hint, and never rewrites the pick', async () => {
    const m = await fresh();
    const t = stub({ [DARK_THEME_KEY]: 'nebula', [LIGHT_THEME_KEY]: 'sand', [SUPPORTER_HINT_KEY]: '1' });
    m.applyMode('dark');
    expect(t.attrs.get('data-theme')).toBe('nebula');
    m.applyMode('light');
    expect(t.attrs.get('data-theme')).toBe('sand');
    t.items.set(SUPPORTER_HINT_KEY, '0');
    m.applyMode('light');
    expect(t.attrs.get('data-mode')).toBe('light');
    expect(t.attrs.has('data-theme')).toBe(false);
    m.applyMode('dark');
    expect(t.attrs.has('data-theme')).toBe(false);
    t.items.delete(SUPPORTER_HINT_KEY);
    m.applyMode('dark');
    expect(t.attrs.has('data-theme')).toBe(false);
    // the picks are kept, and come back with the hint
    expect(t.items.get(DARK_THEME_KEY)).toBe('nebula');
    expect(t.items.get(LIGHT_THEME_KEY)).toBe('sand');
    expect(m.readDarkTheme()).toBe('nebula');
    t.items.set(SUPPORTER_HINT_KEY, '1');
    m.applyMode('dark');
    expect(t.attrs.get('data-theme')).toBe('nebula');
  });

  it('refreshMode re-applies after the supporter status settles, and notifies', async () => {
    const m = await fresh();
    const t = stub({ [MODE_KEY]: 'dark', [DARK_THEME_KEY]: 'nebula' });
    const seen = vi.fn();
    const off = m.subscribeMode(seen);
    m.applyMode('dark');
    expect(t.attrs.has('data-theme')).toBe(false);
    // the account answers: a supporter (useSupporter writes the hint)
    t.items.set(SUPPORTER_HINT_KEY, '1');
    m.refreshMode();
    expect(t.attrs.get('data-theme')).toBe('nebula');
    expect(seen).toHaveBeenCalledTimes(1);
    // then not (lapsed or signed out): useSupporter removes the hint
    t.items.delete(SUPPORTER_HINT_KEY);
    m.refreshMode();
    expect(t.attrs.has('data-theme')).toBe(false);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(t.items.get(DARK_THEME_KEY)).toBe('nebula');
    off();
  });

  it("another tab's write of the supporter hint re-applies and notifies", async () => {
    const m = await fresh();
    const t = stub({ [MODE_KEY]: 'dark', [DARK_THEME_KEY]: 'nebula', [SUPPORTER_HINT_KEY]: '1' });
    const seen = vi.fn();
    const off = m.subscribeMode(seen);
    m.applyMode('dark');
    expect(t.attrs.get('data-theme')).toBe('nebula');
    t.items.delete(SUPPORTER_HINT_KEY); // that tab signed out: its useSupporter removed the hint
    t.storage(SUPPORTER_HINT_KEY);
    expect(t.attrs.has('data-theme')).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it('the readers answer the defaults where storage is unavailable', async () => {
    const m = await fresh();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
    });
    expect(m.readDarkTheme()).toBe('ice');
    expect(m.readLightTheme()).toBe('frost');
  });
});

describe('the palette button', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('themeLabel names the defaults aimVer', async () => {
    const m = await fresh();
    expect(m.themeLabel('ice')).toBe('aimVer dark');
    expect(m.themeLabel('frost')).toBe('aimVer light');
    expect(['ice', 'frost', 'dracula', 'nord', 'gruvbox', 'catppuccin', 'paper', 'mint'].map((t) => m.themeLabel(t as never))).toEqual([
      'aimVer dark',
      'aimVer light',
      'dracula',
      'nord',
      'gruvbox',
      'catppuccin',
      'paper',
      'mint',
    ]);
    // guard: the stored names and the page's marks are the lowercase ids
    expect(m.parseDarkTheme('dracula')).toBe('dracula');
    expect(m.themeAttr('dracula')).toBe('dracula');
    expect(m.MODE_LABEL).toEqual({ system: 'system', light: 'light', dark: 'dark' });
  });

  it("pickTheme sets the pick and that side's mode", async () => {
    const m = await fresh();
    const t = stub();
    const seen = vi.fn();
    const off = m.subscribeMode(seen);
    m.pickTheme('dracula');
    expect(t.items.get(DARK_THEME_KEY)).toBe('dracula');
    expect(t.items.get(MODE_KEY)).toBe('dark');
    expect(t.attrs.get('data-theme')).toBe('dracula');
    expect(t.attrs.has('data-mode')).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    m.pickTheme('paper');
    expect(t.items.get(LIGHT_THEME_KEY)).toBe('paper');
    expect(t.items.get(MODE_KEY)).toBe('light');
    expect(t.attrs.get('data-mode')).toBe('light');
    expect(t.attrs.get('data-theme')).toBe('paper');
    m.pickTheme('ice');
    expect(t.items.has(DARK_THEME_KEY)).toBe(false);
    expect(t.items.get(MODE_KEY)).toBe('dark');
    expect(t.attrs.has('data-theme')).toBe(false);
    expect(t.attrs.has('data-mode')).toBe(false);
    off();
  });

  it('pickTheme without storage still shows the pick, and does not throw', async () => {
    const m = await fresh();
    const t = stub({}, { refuse: true });
    expect(() => m.pickTheme('paper')).not.toThrow();
    expect(t.attrs.get('data-mode')).toBe('light');
    expect(t.attrs.get('data-theme')).toBe('paper');
    expect(() => m.pickTheme('gruvbox')).not.toThrow();
    expect(t.attrs.has('data-mode')).toBe(false);
    expect(t.attrs.get('data-theme')).toBe('gruvbox');
    // the mode is held for the page too: the toggle flips from what the page shows (dark, dusk) to light, paper
    m.toggleMode();
    expect(t.attrs.get('data-mode')).toBe('light');
    expect(t.attrs.get('data-theme')).toBe('paper');
  });
});
