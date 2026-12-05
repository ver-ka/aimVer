// The site's colour mode: dark (the ice palette) or light (frost), or the system's choice. Kept in
// its own localStorage key, apart from the synced settings, because it is this browser's taste and
// must be known before the first paint: the layout's inline script reads it and marks
// <html data-mode="light">, so a light page never flashes dark. globals.css holds both palettes.

export type Mode = 'system' | 'dark' | 'light';
export const MODES: readonly Mode[] = ['system', 'dark', 'light'];

/** localStorage key; 'dark' or 'light', absent for the system's choice. */
export const MODE_KEY = 'aimver.mode';

/** The mode stored in a value read from storage: anything else is the system's choice. */
export function parseMode(v: unknown): Mode {
  return v === 'dark' || v === 'light' ? v : 'system';
}

/** Whether a mode shows the light palette, given whether the system prefers light. */
export function isLight(mode: Mode, systemLight: boolean): boolean {
  return mode === 'light' || (mode === 'system' && systemLight);
}

/** The layout's inline script: marks <html data-mode="light"> before the first paint. Never throws. */
export const MODE_SCRIPT = `(function(){try{var m=localStorage.getItem(${JSON.stringify(MODE_KEY)});if(m==="light"||(m!=="dark"&&matchMedia("(prefers-color-scheme: light)").matches))document.documentElement.setAttribute("data-mode","light")}catch(e){}})()`;

const systemLight = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;

/** The stored mode; 'system' where storage is unavailable. */
export function readMode(): Mode {
  try {
    return parseMode(localStorage.getItem(MODE_KEY));
  } catch {
    return 'system';
  }
}

/** Marks <html> for a mode: data-mode="light" on the light palette, none on the dark. */
export function applyMode(mode: Mode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.toggleAttribute('data-mode', false);
  if (isLight(mode, systemLight())) document.documentElement.setAttribute('data-mode', 'light');
}

/** Stores a mode and applies it; never throws. */
export function setMode(mode: Mode): void {
  if (typeof window === 'undefined') return;
  try {
    if (mode === 'system') localStorage.removeItem(MODE_KEY);
    else localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Storage unavailable: the mode holds for this page only.
  }
  applyMode(mode);
  emit();
}

/** The mode a toggle switches to: the opposite of what the page shows now (so `system` flips to the explicit other one). */
export function nextMode(mode: Mode, systemLight: boolean): 'dark' | 'light' {
  return isLight(mode, systemLight) ? 'dark' : 'light';
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Another tab changed the mode: show it here too. */
function onStorage(e: StorageEvent): void {
  if (e.key !== null && e.key !== MODE_KEY) return;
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

/** Calls `l` whenever the mode changes: by `setMode` on this page, or in another tab. Returns the unsubscribe. */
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
