/** Calls `fn` once the next frame has painted: after a frame, then in a task of its own. */
export function afterNextPaint(fn: () => void): void {
  requestAnimationFrame(() => setTimeout(fn, 0));
}

/**
 * Calls `fn` on each item in order, one item per task (`setTimeout(0)`), so the page can paint and
 * take input between items. Stops, calling nothing more, once `alive()` is false; `alive` is read
 * before every item, the first included.
 */
export function eachTask<T>(items: readonly T[], fn: (item: T, i: number) => void, alive: () => boolean): void {
  const step = (i: number): void => {
    if (i >= items.length || !alive()) return;
    fn(items[i], i);
    if (i + 1 < items.length) setTimeout(() => step(i + 1), 0);
  };
  setTimeout(() => step(0), 0);
}
