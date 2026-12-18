'use client';

import { useCallback, useState } from 'react';
import { easternDay } from '../../time/eastern';
import { useDayRollover } from '../daily/useDayRollover';

/**
 * Home's routines clock: `now` (when home read its history), moved on to the time the Eastern day turned when the page
 * is left open past midnight, so what counts as today is read again without a reload. A newer `now` wins.
 */
export function useDayClock(now: number): number {
  const [turned, setTurned] = useState<number | null>(null);
  const clock = turned !== null && turned > now ? turned : now;
  const onTurn = useCallback(() => setTurned(Date.now()), []);
  useDayRollover(easternDay(clock), onTurn);
  return clock;
}
