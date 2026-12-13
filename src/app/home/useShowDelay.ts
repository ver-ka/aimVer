import { useCallback, useEffect, useRef, useState } from 'react';
import type { DrillId } from '../../sim';

/**
 * The home's one previewing card, a drill's or the daily's (`K`, a drill by default). `show(d)` takes
 * effect after `delayMs` (a pointer resting, not passing), `show(null)` at once; a newer call cancels a
 * pending one, so sweeping across the cards never starts a clip. `show` keeps its identity across renders.
 */
export function useShowDelay<K extends string = DrillId>(delayMs = 150): { shown: K | null; show(d: K | null): void } {
  const [shown, setShown] = useState<K | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback(
    (d: K | null) => {
      if (pending.current !== null) clearTimeout(pending.current);
      pending.current = null;
      if (d === null) {
        setShown(null);
        return;
      }
      pending.current = setTimeout(() => {
        pending.current = null;
        setShown(d);
      }, delayMs);
    },
    [delayMs],
  );

  useEffect(
    () => () => {
      if (pending.current !== null) clearTimeout(pending.current);
      pending.current = null;
    },
    [],
  );

  return { shown, show };
}
