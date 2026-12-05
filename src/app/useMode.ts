'use client';

import { useSyncExternalStore } from 'react';
import { readMode, subscribeMode, type Mode } from './mode';

/** The stored mode, live: follows changes made by `setMode` anywhere on the page and by other tabs. */
export function useMode(): Mode {
  return useSyncExternalStore(subscribeMode, readMode, () => 'system');
}

/** Whether the page shows the light palette (read from <html>, as the pre-paint script and `applyMode` mark it); null before the browser's. */
export function useLight(): boolean | null {
  return useSyncExternalStore(subscribeMode, () => document.documentElement.getAttribute('data-mode') === 'light', () => null);
}
