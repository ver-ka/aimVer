'use client';

import { useEffect, useState } from 'react';
import { useIdle } from '../components/useIdle';

/** Marks <html data-idle> on home after 3 s of no input, so the chrome can fade. Renders nothing. */
export function HomeIdle(): null {
  const [canFade, setCanFade] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the client's own read, after hydration
    setCanFade(window.matchMedia('(hover: hover)').matches);
  }, []);
  const idle = useIdle(3000, canFade);
  useEffect(() => {
    const root = document.documentElement;
    const menuOpen = document.querySelector('[aria-expanded="true"]') !== null;
    const focusInside = document.activeElement?.closest('.nav, .foot, .home-bottom') != null;
    if (idle && !menuOpen && !focusInside) root.dataset.idle = '1';
    else delete root.dataset.idle;
    return () => {
      delete root.dataset.idle;
    };
  }, [idle]);
  return null;
}
