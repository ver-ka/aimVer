'use client';

import { useEffect } from 'react';
import { refreshMode } from '../mode';
import { useAccount } from './useAccount';
import { useSettings } from './useSettings';
import { supporterOf, useSupporter } from './useSupporter';

/**
 * Puts the colour blind mode on <html> (data-cb) so the hit and miss marks pick their pair; and, once the
 * account answers whether the player is a supporter, re-applies the theme (mode.ts), so a supporter theme
 * the pre-paint script left to the hint shows or gives way. Renders nothing.
 */
export function DisplayMarks(): null {
  const mode = useSettings()?.display.colourBlind;
  useEffect(() => {
    if (mode === undefined) return;
    const root = document.documentElement;
    if (mode === 'none') delete root.dataset.cb;
    else root.dataset.cb = mode;
  }, [mode]);
  // useSupporter's own effect, declared first, writes the hint this re-apply reads.
  useSupporter();
  const known = supporterOf(useAccount(), new Date());
  useEffect(() => {
    if (known !== null) refreshMode();
  }, [known]);
  return null;
}
