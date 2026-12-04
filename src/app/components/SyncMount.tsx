'use client';

import { useEffect } from 'react';
import { startSync } from '../../sync/engine';

/** Starts the background sync once per page, from the root layout. Renders nothing. */
export function SyncMount() {
  useEffect(() => startSync(), []);
  return null;
}
