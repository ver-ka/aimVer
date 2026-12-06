'use client';

import { useSyncExternalStore } from 'react';
import type { DrillId } from '../../../sim';
import PlayClient from './PlayClient';

const subscribe = () => () => {};

/**
 * The arena needs WebGL, pointer lock and browser storage, and PlayClient reads the URL and storage
 * as it renders: it is drawn on the client only, once the page has hydrated. It is imported here, not
 * through a lazy loader, so its code (three.js with it) downloads with the page's own scripts, and the
 * start screen is not held behind a Suspense fallback.
 */
export function PlayMount({ drill }: { drill: DrillId }) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  return mounted ? <PlayClient drill={drill} /> : null;
}
