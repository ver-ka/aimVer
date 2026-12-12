import { useCallback, useEffect, useRef, useState } from 'react';
import type { DrillId } from '../../sim';

/**
 * The home's one previewing drill card. `show(d)` takes effect after `delayMs` (a pointer resting, not
 * passing), `show(null)` at once; a newer call cancels a pending one, so sweeping across the cards
 * never starts a clip. `show` keeps its identity across renders.
 */
export function useShowDelay(delayMs = 150): { shown: DrillId | null; show(d: DrillId | null): void } {
  const [shown, setShown] = useState<DrillId | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback(
    (d: DrillId | null) => {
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
