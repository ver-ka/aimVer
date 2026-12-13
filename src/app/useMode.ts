'use client';

import { useEffect, useMemo, useRef, useSyncExternalStore, type PointerEvent } from 'react';
import { previewTheme, readDarkTheme, readLightTheme, readMode, readSupporterHint, subscribeMode, type DarkTheme, type LightTheme, type Mode, type Theme } from './mode';

/** The stored mode, live: follows changes made by `setMode` anywhere on the page and by other tabs. */
export function useMode(): Mode {
  return useSyncExternalStore(subscribeMode, readMode, () => 'system');
}

/** Whether the page shows the light palette (read from <html>, as the pre-paint script and `applyMode` mark it); null before the browser's. */
export function useLight(): boolean | null {
  return useSyncExternalStore(subscribeMode, () => document.documentElement.getAttribute('data-mode') === 'light', () => null);
}

/** The dark pick, live, as `useMode`; ice on the server. */
export function useDarkTheme(): DarkTheme {
  return useSyncExternalStore(subscribeMode, readDarkTheme, () => 'ice');
}

/** The light pick, live, as `useMode`; frost on the server. */
export function useLightTheme(): LightTheme {
  return useSyncExternalStore(subscribeMode, readLightTheme, () => 'frost');
}

/**
 * The supporter hint as the page's theme goes by it (mode.ts), live: re-read whenever the theme is
 * re-applied, as when the account answers (DisplayMarks.tsx); false on the server.
 */
export function useSupporterHint(): boolean {
  return useSyncExternalStore(subscribeMode, readSupporterHint, () => false);
}

/**
 * Hover previews for a theme list: `show(t, ev)` puts theme `t` on the page while a mouse rests on it
 * (a touch never previews), `clear()` puts the stored theme back, as does unmounting mid-preview (the
 * list closing under the pointer).
 */
export function useThemePreview(): { show: (t: Theme, ev: PointerEvent) => void; clear: () => void } {
  const showing = useRef(false);
  useEffect(
    () => () => {
      if (showing.current) previewTheme(null);
    },
    [],
  );
  return useMemo(
    () => ({
      show: (t: Theme, ev: PointerEvent) => {
        if (ev.pointerType !== 'mouse') return;
        showing.current = true;
        previewTheme(t);
      },
      clear: () => {
        if (!showing.current) return;
        showing.current = false;
        previewTheme(null);
      },
    }),
    [],
  );
}
