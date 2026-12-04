import { setRunActive } from '../../sync/hooks';

/**
 * The play engine's `running` slot, which tells the sync engine whether a session is live
 * (setRunActive). Setting a session marks it live at once; clearing takes effect at the end of the
 * current microtask checkpoint, so a restart in place (clear, then the next run in the same
 * synchronous code) never lets sync work in between two runs.
 */
export function liveSlot<T>(): { get(): T | null; set(r: T | null): void } {
  let live: T | null = null;
  return {
    get: () => live,
    set(r) {
      live = r;
      if (r !== null) setRunActive(true);
      else
        queueMicrotask(() => {
          if (live === null) setRunActive(false);
        });
    },
  };
}
