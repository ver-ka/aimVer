'use client';

import { useEffect, useRef } from 'react';
import { msToDayEnd } from './logic';

/** The least time between two re-reads of today, and how many times a re-read that found the same day retries. */
const REREAD_GAP_MS = 60_000;
const RETRIES = 5;

/**
 * Today's daily read again once its eastern day is over, for a page left open past midnight: at the day's
 * end, and on a return to the tab once the device's clock is past it. `date` is the date of the today
 * read (null while none); `reread` reads it again (a new date runs this again). A re-read that comes back
 * with the same day (the server's day not yet turned) retries a minute apart, a few times; a device
 * clock that runs ahead re-reads at most once a minute, and only on a return to the tab.
 */
export function useDayRollover(date: string | null, reread: () => void): void {
  const last = useRef(0);
  useEffect(() => {
    if (date === null) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = (): boolean => {
      const left = msToDayEnd(date, Date.now());
      if (left === null || left > 0 || Date.now() - last.current < REREAD_GAP_MS) return false;
      last.current = Date.now();
      reread();
      return true;
    };
    const onTimer = () => {
      check();
      if (tries++ < RETRIES) timer = setTimeout(onTimer, REREAD_GAP_MS);
    };
    const left = msToDayEnd(date, Date.now());
    // at most a day ahead (setTimeout's delay is a 32-bit number); a second past midnight
    if (left !== null && left > 0) timer = setTimeout(onTimer, Math.min(left, 86_400_000) + 1000);
    const onShow = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [date, reread]);
}
