// The performance settings (spec C and D): render scale, anti-aliasing, the fps counter and low latency. This device's, not
// the account's: kept in their own localStorage key, apart from the synced settings, because they suit a
// machine, and a weak laptop's 50% must not follow the player to a strong PC (controller ruling P22).
// Read, written and followed across tabs as the site's mode is (src/app/mode.ts); `usePerformance`
// (src/app/usePerformance.ts) is the hook.

/** The drawing buffer's share of the canvas's device pixels. */
export type RenderScale = 1 | 0.75 | 0.5;
/** The render scales offered, the default first. */
export const RENDER_SCALES: readonly RenderScale[] = [1, 0.75, 0.5];

export type Performance = {
  renderScale: RenderScale;
  /** MSAA. Fixed when a WebGL context is made, so it applies to arenas made after a change. */
  antialias: boolean;
  /** The fps counter during a run. */
  fpsCounter: boolean;
  /** Asks the browser for a desynchronized WebGL context (spec D). Fixed when the context is made, so it applies to play pages opened after a change; the browser may ignore it. */
  lowLatency: boolean;
};

/** localStorage key of the performance settings. */
export const PERFORMANCE_KEY = 'aimver.performance.v1';

/** 100%, anti-aliasing on, the counter and low latency off: nothing changes for a player who touches nothing. */
export const DEFAULT_PERFORMANCE: Readonly<Performance> = Object.freeze({ renderScale: 1, antialias: true, fpsCounter: false, lowLatency: false });

/** A stored value repaired key by key: an unknown scale, a non-boolean or a missing key takes its default; any other key drops out. */
function repair(v: unknown): Readonly<Performance> {
  const x = (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const d = DEFAULT_PERFORMANCE;
  return Object.freeze({
    renderScale: RENDER_SCALES.find((s) => s === x.renderScale) ?? d.renderScale,
    antialias: typeof x.antialias === 'boolean' ? x.antialias : d.antialias,
    fpsCounter: typeof x.fpsCounter === 'boolean' ? x.fpsCounter : d.fpsCounter,
    lowLatency: typeof x.lowLatency === 'boolean' ? x.lowLatency : d.lowLatency,
  });
}

/** A write storage refused, held for this page (as mode.ts holds one) until another tab writes the key. */
let held: Readonly<Performance> | null = null;
/** The stored text last read and its repaired value: an unchanged store answers the same object, as useSyncExternalStore needs. */
let lastText: string | null | undefined;
let lastValue: Readonly<Performance> = DEFAULT_PERFORMANCE;

function storedText(): string | null {
  try {
    return localStorage.getItem(PERFORMANCE_KEY);
  } catch {
    return null;
  }
}

function parse(text: string | null): Readonly<Performance> {
  if (text === null) return DEFAULT_PERFORMANCE;
  try {
    return repair(JSON.parse(text));
  } catch {
    return DEFAULT_PERFORMANCE;
  }
}

/**
 * This device's performance settings, repaired; the defaults where storage is unavailable. Reads storage
 * at each call, so a page that does not subscribe (a play page) sees another tab's change at its next
 * read; while the stored value is unchanged it answers the same object.
 */
export function loadPerformance(): Readonly<Performance> {
  if (held !== null) return held;
  const text = storedText();
  if (text !== lastText) {
    lastText = text;
    lastValue = parse(text);
  }
  return lastValue;
}

/** Stores the performance settings and tells subscribers; a write storage refuses is held for this page. Answers whether storage took it. Never throws. */
export function savePerformance(p: Performance): boolean {
  const next = repair(p);
  let saved: boolean;
  try {
    localStorage.setItem(PERFORMANCE_KEY, JSON.stringify(next));
    held = null;
    saved = true;
  } catch {
    held = next;
    saved = false;
  }
  emit();
  return saved;
}

/** Changes some performance settings and keeps the rest: the display tab's controls. */
export function setPerformance(p: Partial<Performance>): boolean {
  return savePerformance({ ...loadPerformance(), ...p });
}

/** Every performance setting back to its default: the display tab's reset (spec Call 29). */
export function resetPerformance(): boolean {
  return savePerformance(DEFAULT_PERFORMANCE);
}

const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((l) => l());

/** Another tab wrote the key (a null key: storage cleared): this page reads it again. */
function onStorage(e: StorageEvent): void {
  if (e.key !== null && e.key !== PERFORMANCE_KEY) return;
  held = null;
  emit();
}

/** Calls `l` whenever the performance settings change, on this page or in another tab. Returns the unsubscribe. */
export function subscribePerformance(l: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}
