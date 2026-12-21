'use client';

import { useEffect, useState } from 'react';

const WAKE = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart', 'focusin'] as const;

/** True after delayMs with no input on the document; any input resets at once. Never idle while disabled. */
export function useIdle(delayMs: number, enabled: boolean): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!enabled) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- turning off clears the mark
      setIdle(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), delayMs);
    };
    const wake = (): void => {
      setIdle(false);
      arm();
    };
    for (const e of WAKE) document.addEventListener(e, wake, { passive: true, capture: true });
    arm();
    return () => {
      clearTimeout(timer);
      for (const e of WAKE) document.removeEventListener(e, wake, { capture: true });
    };
  }, [delayMs, enabled]);
  return idle;
}
