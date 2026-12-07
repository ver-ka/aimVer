'use client';

import { useSyncExternalStore } from 'react';
import { DEFAULT_PERFORMANCE, loadPerformance, subscribePerformance, type Performance } from '../store/performance';

/** This device's performance settings, live: follows `setPerformance` anywhere on the page and other tabs; the defaults on the server. */
export function usePerformance(): Readonly<Performance> {
  return useSyncExternalStore(subscribePerformance, loadPerformance, () => DEFAULT_PERFORMANCE);
}
