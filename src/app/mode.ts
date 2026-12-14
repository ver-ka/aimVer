// The site's colour mode: dark or light, or the system's choice; and on each side a theme, the dark pick
// (ice by default) and the light pick (frost by default). Kept in their own localStorage keys, apart from
// the synced settings, because they are this browser's taste and must be known before the first paint:
// the layout's inline script reads them and marks <html data-mode="light"> and, for a theme other than
// the default, <html data-theme="<name>">, so a light page never flashes dark and a themed page never
// flashes ice. globals.css holds the palettes.
//
// The supporter themes (perk 5), nebula and sand, show only on a supporter's page: before the account
// has answered, by the supporter hint useSupporter keeps (the pre-paint script and `applyMode` read it);
// a pick is never rewritten, so a lapsed supporter's comes back with a new grant. Anyone else sees that
// side's default. Only a gate on this browser's own screen: getting round it harms no one.

export type Mode = 'system' | 'dark' | 'light';
export const MODES: readonly Mode[] = ['system', 'dark', 'light'];

/** localStorage key; 'dark' or 'light', absent for the system's choice. */
export const MODE_KEY = 'aimver.mode';

/** The dark themes, the default first, the supporter theme last. */
export const DARK_THEMES = ['ice', 'catppuccin', 'tokyo night', 'dracula', 'nord', 'gruvbox', 'pink noir', 'noir rose', 'nebula'] as const;
/** The light themes, the default first, the supporter theme last. */
export const LIGHT_THEMES = ['frost', 'paper', 'mint', 'pink latte', 'white dragon', 'sand'] as const;
export type DarkTheme = (typeof DARK_THEMES)[number];
export type LightTheme = (typeof LIGHT_THEMES)[number];
export type Theme = DarkTheme | LightTheme;

/** The themes shown only to a supporter: one dark, one light. */
export const SUPPORTER_THEMES = ['nebula', 'sand'] as const;
export type SupporterTheme = (typeof SUPPORTER_THEMES)[number];

export function isSupporterTheme(t: unknown): t is SupporterTheme {
  return (SUPPORTER_THEMES as readonly unknown[]).includes(t);
}

/**
 * localStorage key of the supporter hint (kept by useSupporter.ts): '1' while the last settled read
 * found a supporter, removed once one found not, so it is never stored for anyone else. Any value but
 * '1' reads as not a supporter. Here so the pre-paint script can read it.
 */
export const SUPPORTER_HINT_KEY = 'aimver.supporter.v1';

/** localStorage keys of the picks; absent for the default. */
export const DARK_THEME_KEY = 'aimver.theme.dark';
export const LIGHT_THEME_KEY = 'aimver.theme.light';

/** The mode stored in a value read from storage: anything else is the system's choice. */
export function parseMode(v: unknown): Mode {
  return v === 'dark' || v === 'light' ? v : 'system';
}

const isDarkTheme = (v: unknown): v is DarkTheme => (DARK_THEMES as readonly unknown[]).includes(v);
const isLightTheme = (v: unknown): v is LightTheme => (LIGHT_THEMES as readonly unknown[]).includes(v);

/** The dark pick in a value read from storage: a dark theme's name, else ice. */
export function parseDarkTheme(v: unknown): DarkTheme {
  return isDarkTheme(v) ? v : 'ice';
}

/** The light pick in a value read from storage: a light theme's name, else frost. */
export function parseLightTheme(v: unknown): LightTheme {
  return isLightTheme(v) ? v : 'frost';
}

/** Whether a mode shows the light palette, given whether the system prefers light. */
export function isLight(mode: Mode, systemLight: boolean): boolean {
  return mode === 'light' || (mode === 'system' && systemLight);
}

/**
 * The theme on screen: the light pick while the page is light, the dark pick while it is dark; a
 * supporter theme only for a supporter, else that side's default (the pick itself is kept).
 */
export function shownTheme(light: boolean, dark: DarkTheme, lightPick: LightTheme, supporter: boolean): Theme {
  const pick = light ? lightPick : dark;
  if (!supporter && isSupporterTheme(pick)) return light ? 'frost' : 'ice';
  return pick;
}

/** The theme's mark on <html>: none for the defaults, whose palettes the page has without one. */
export function themeAttr(t: Theme): Theme | null {
  return t === 'ice' || t === 'frost' ? null : t;
}

/** A theme's name as shown: the defaults are the brand's own, `aimVer dark` (ice) and `aimVer light` (frost). */
export function themeLabel(t: Theme): string {
  if (t === 'ice') return 'aimVer dark';
  if (t === 'frost') return 'aimVer light';
  return t;
}

/** The three modes as shown (the navbar's toggle and the Display tab's mode control share it). */
export const MODE_LABEL: Readonly<Record<Mode, string>> = { system: 'system', light: 'light', dark: 'dark' };

const marked = (themes: readonly Theme[]) => JSON.stringify(themes.filter((t) => themeAttr(t) !== null));

/**
 * The layout's inline script: marks <html data-mode="light"> and <html data-theme> before the first
 * paint. It accepts only the listed names, a supporter theme only under the supporter hint '1', and marks
 * nothing where storage throws. Never throws.
 */
export const MODE_SCRIPT = `(function(){try{var s=localStorage,m=s.getItem(${JSON.stringify(MODE_KEY)}),l=m==="light"||(m!=="dark"&&matchMedia("(prefers-color-scheme: light)").matches),t=l?s.getItem(${JSON.stringify(LIGHT_THEME_KEY)}):s.getItem(${JSON.stringify(DARK_THEME_KEY)}),d=document.documentElement;if(l)d.setAttribute("data-mode","light");if((l?${marked(LIGHT_THEMES)}:${marked(DARK_THEMES)}).indexOf(t)>=0&&(${JSON.stringify(SUPPORTER_THEMES)}.indexOf(t)<0||s.getItem(${JSON.stringify(SUPPORTER_HINT_KEY)})==="1"))d.setAttribute("data-theme",t)}catch(e){}})()`;

const systemLight = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;

/**
 * Values storage refused to keep, by key (null for a removed key): held for this page, as the synced
 * settings hold a refused write, until another tab's write of that key replaces them.
 */
const held = new Map<string, string | null>();

/** A key's value: the one held for this page, else the stored one; null where storage is unavailable. */
function stored(key: string): string | null {
  if (held.has(key)) return held.get(key) ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores a key's value (null removes it); a write storage refuses is held for this page. Never throws. */
function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    held.delete(key);
  } catch {
    held.set(key, value);
  }
}

/** The stored mode; 'system' where storage is unavailable. */
export function readMode(): Mode {
  return parseMode(stored(MODE_KEY));
}

/** The dark pick; ice where storage is unavailable. */
export function readDarkTheme(): DarkTheme {
  return parseDarkTheme(stored(DARK_THEME_KEY));
}

/** The light pick; frost where storage is unavailable. */
export function readLightTheme(): LightTheme {
  return parseLightTheme(stored(LIGHT_THEME_KEY));
}

/** Whether the supporter hint says supporter ('1'); false where storage is unavailable. */
export function readSupporterHint(): boolean {
  return stored(SUPPORTER_HINT_KEY) === '1';
}

/** Marks <html> for a mode: data-mode="light" on the light palette, none on the dark; data-theme for a pick other than that side's default (a supporter theme under the hint only). */
export function applyMode(mode: Mode): void {
  if (typeof document === 'undefined') return;
  lightBeforePreview = null;
  const root = document.documentElement;
  const light = isLight(mode, systemLight());
  root.toggleAttribute('data-mode', false);
  if (light) root.setAttribute('data-mode', 'light');
  const theme = themeAttr(shownTheme(light, readDarkTheme(), readLightTheme(), readSupporterHint()));
  if (theme === null) root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
}

/**
 * While a preview shows, whether the page showed the light palette before it; null with no preview.
 * `pageLight` answers from it, so a preview changes the colours and nothing that reads the mode.
 */
let lightBeforePreview: boolean | null = null;

/** Whether the page shows the light palette (as `applyMode` marks <html>), a preview aside. */
export function pageLight(): boolean {
  return lightBeforePreview ?? document.documentElement.getAttribute('data-mode') === 'light';
}

/**
 * Shows theme `t` on the page for now without storing it (a pointer resting on a theme in a list);
 * null puts the stored mode and picks back. A supporter theme previews for anyone: only picking it is
 * a perk. Never throws.
 */
export function previewTheme(t: Theme | null): void {
  if (typeof document === 'undefined') return;
  if (t === null) {
    applyMode(readMode());
    return;
  }
  const root = document.documentElement;
  lightBeforePreview ??= root.getAttribute('data-mode') === 'light';
  root.toggleAttribute('data-mode', false);
  if (!isDarkTheme(t)) root.setAttribute('data-mode', 'light');
  const attr = themeAttr(t);
  if (attr === null) root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', attr);
}

/** Re-applies the stored mode and picks, and notifies: the supporter status has settled (DisplayMarks.tsx), so a supporter theme shows or gives way. Never throws. */
export function refreshMode(): void {
  if (typeof window === 'undefined') return;
  applyMode(readMode());
  emit();
}

/** Stores a mode and applies it; never throws. */
export function setMode(mode: Mode): void {
  if (typeof window === 'undefined') return;
  store(MODE_KEY, mode === 'system' ? null : mode);
  applyMode(mode);
  emit();
}

/** Stores the dark pick (the default removes its key) and applies it; never throws. */
export function setDarkTheme(t: DarkTheme): void {
  if (typeof window === 'undefined') return;
  store(DARK_THEME_KEY, themeAttr(t));
  applyMode(readMode());
  emit();
}

/** Stores the light pick (the default removes its key) and applies it; never throws. */
export function setLightTheme(t: LightTheme): void {
  if (typeof window === 'undefined') return;
  store(LIGHT_THEME_KEY, themeAttr(t));
  applyMode(readMode());
  emit();
}

/**
 * The footer's palette button: stores the theme as its side's pick and that side as the mode, so the page
 * always shows the theme pressed; applies once and notifies once. Never throws.
 */
export function pickTheme(t: Theme): void {
  if (typeof window === 'undefined') return;
  const side = isDarkTheme(t) ? 'dark' : 'light';
  store(side === 'dark' ? DARK_THEME_KEY : LIGHT_THEME_KEY, themeAttr(t));
  store(MODE_KEY, side);
  applyMode(side);
  emit();
}

/** The mode a toggle switches to: the opposite of what the page shows now (so `system` flips to the explicit other one). */
export function nextMode(mode: Mode, systemLight: boolean): 'dark' | 'light' {
  return isLight(mode, systemLight) ? 'dark' : 'light';
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const KEYS: readonly (string | null)[] = [null, MODE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY, SUPPORTER_HINT_KEY];

/** Another tab changed the mode, a pick or the supporter hint (a null key: storage cleared): show it here too. */
function onStorage(e: StorageEvent): void {
  if (!KEYS.includes(e.key)) return;
  if (e.key === null) held.clear();
  else held.delete(e.key);
  applyMode(readMode());
  emit();
}

/** The system's colour scheme changed: a page on the system's choice follows it. */
function onSystem(): void {
  if (readMode() !== 'system') return;
  applyMode('system');
  emit();
}

let query: MediaQueryList | null = null;

/** Calls `l` whenever the mode or a pick changes: by this page's setters, in another tab, or by the system. Returns the unsubscribe. */
export function subscribeMode(l: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('storage', onStorage);
    query = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
    query?.addEventListener('change', onSystem);
  }
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) {
      window.removeEventListener('storage', onStorage);
      query?.removeEventListener('change', onSystem);
      query = null;
    }
  };
}

/** Switches the page between dark and light, from whatever it shows now. */
export function toggleMode(): void {
  setMode(nextMode(readMode(), systemLight()));
}
