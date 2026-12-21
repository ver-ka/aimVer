'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { homeKey } from './stage';

/**
 * Home's keys: arrows step the drill, space or enter start it, only from the body or the stage, with no
 * modifier and no menu open (homeKey decides). One listener on the document; the latest handlers are used.
 */
export function useHomeKeys({
  onPrev,
  onNext,
  onStart,
  stageRef,
}: {
  onPrev: () => void;
  onNext: () => void;
  onStart: () => void;
  stageRef: RefObject<HTMLElement | null>;
}): void {
  const handlers = useRef({ onPrev, onNext, onStart });
  useEffect(() => {
    handlers.current = { onPrev, onNext, onStart };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const active = document.activeElement;
      const action = homeKey({
        key: e.key,
        alt: e.altKey,
        ctrl: e.ctrlKey,
        meta: e.metaKey,
        shift: e.shiftKey,
        target: active === null || active === document.body ? 'body' : active === stageRef.current ? 'stage' : 'other',
        menuOpen: document.querySelector('[aria-expanded="true"]') !== null,
      });
      if (action === null) return;
      // a key held down from another page must not start a drill on arrival
      if (action === 'start' && e.repeat) return;
      e.preventDefault();
      if (action === 'prev') handlers.current.onPrev();
      else if (action === 'next') handlers.current.onNext();
      else handlers.current.onStart();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [stageRef]);
}
