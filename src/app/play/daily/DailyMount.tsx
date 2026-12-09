'use client';

import { useSyncExternalStore } from 'react';
import DailyPlayClient from './DailyPlayClient';

const subscribe = () => () => {};

/** As PlayMount: the arena is drawn on the client only, once the page has hydrated, its code loaded with the page's own. */
export function DailyMount() {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  return mounted ? <DailyPlayClient /> : null;
}
