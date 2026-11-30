'use client';

import { useSyncExternalStore } from 'react';
import { loadSettings, saveSettings, type Settings } from '../../store';

// One shared copy so the navbar, home and settings agree. Storage does not exist during server
// rendering, so the server snapshot is null and consumers show a dash until mounted.
let current: Settings | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = () => {
    current = loadSettings();
    emit();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function snapshot(): Settings {
  if (current === null) current = loadSettings();
  return current;
}

/** The current settings; client only. */
export function getSettings(): Settings {
  return snapshot();
}

/** Applies a pure update to the stored settings and saves immediately. */
export function updateSettings(fn: (s: Settings) => Settings): void {
  const next = fn(snapshot());
  if (next === current) return;
  current = next;
  // A refused write (false) leaves the in-memory settings in place for the session.
  saveSettings(next);
  emit();
}

/** The settings, or null before mount. */
export function useSettings(): Settings | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
