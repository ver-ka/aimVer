'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * A box's size in whole pixels, kept up to date as it resizes; null until first measured. The graphs
 * draw to it so their text and lines stay crisp. `watch` re-attaches the observer when the box itself
 * mounts later (a graph that renders nothing until it has enough points).
 */
export function useBoxSize<T extends HTMLElement = HTMLDivElement>(watch: unknown = null): [RefObject<T | null>, { w: number; h: number } | null] {
  const box = useRef<T>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [watch]);
  return [box, size];
}
