'use client';

import { useEffect } from 'react';
import { useSettings } from './useSettings';

/** Puts the colour blind mode on <html> (data-cb) so the hit and miss marks pick their pair. Renders nothing. */
export function DisplayMarks(): null {
  const mode = useSettings()?.display.colourBlind;
  useEffect(() => {
    if (mode === undefined) return;
    const root = document.documentElement;
    if (mode === 'none') delete root.dataset.cb;
    else root.dataset.cb = mode;
  }, [mode]);
  return null;
}
