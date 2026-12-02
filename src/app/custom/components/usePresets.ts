'use client';

import { useSyncExternalStore } from 'react';
import { PRESETS_KEY, loadPresets, savePresets } from '../../../store';
import type { Preset } from '../../../preset';

// One shared copy of the player's presets so the list and the editor agree. Storage does not exist during
// server rendering, so the server snapshot is null and consumers show a dash until mounted.
let current: Preset[] | null = null;
const listeners = new Set<() => void>();

/** Another tab changed the presets (a null key means storage was cleared). */
function onStorage(ev: StorageEvent): void {
  if (ev.key !== null && ev.key !== PRESETS_KEY) return;
  current = loadPresets();
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener('storage', onStorage);
    // With nobody listening, another tab's changes go unseen: drop the copy so the next page reads
    // storage again instead of saving a stale list over them.
    current = null;
  };
}

function snapshot(): Preset[] {
  if (current === null) current = loadPresets();
  return current;
}

/**
 * Applies a pure update to the stored list and saves immediately. A refused update (same list) or a refused
 * write changes nothing; returns whether the new list was stored.
 */
export function updatePresets(fn: (list: readonly Preset[]) => Preset[]): boolean {
  const cur = snapshot();
  const next = fn(cur);
  if (next === cur) return false;
  if (!savePresets(next)) return false;
  current = next;
  for (const l of listeners) l();
  return true;
}

/** The player's presets, or null before mount. */
export function usePresets(): Preset[] | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

export const newId = (): string => crypto.randomUUID();
export const nowIso = (): string => new Date().toISOString();
