'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { FUNBOX_KEY, readPick, type FunboxPick } from '../play/funbox';

// The picker's last pick, for the picker and the home card. Storage does not exist while the server
// renders: the server snapshot is undefined, and the pick is read once the page has hydrated.

const subscribe = () => () => {};

/** The stored text, so the snapshot stays the same string between renders. */
function stored(): string | null {
  try {
    return localStorage.getItem(FUNBOX_KEY);
  } catch {
    return null;
  }
}

/** The last pick: undefined until read, null when there is none (or it no longer fits). */
export function useStoredPick(): FunboxPick | null | undefined {
  const raw = useSyncExternalStore(subscribe, stored, () => undefined);
  return useMemo(() => (raw === undefined ? undefined : raw === null ? null : readPick()), [raw]);
}
