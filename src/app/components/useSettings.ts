'use client';

import { useSyncExternalStore } from 'react';
import { SETTINGS_KEY, loadSettings, saveSettings, type Settings } from '../../store';

// One shared copy so the navbar, home and settings agree. Storage does not exist during server
// rendering, so the server snapshot is null and consumers show a dash until mounted.
let current: Settings | null = null;
/** The last write was refused by storage: `current` is newer than what is stored. */
let unsaved = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** Another tab changed the settings (a null key means storage was cleared). */
function onStorage(ev: StorageEvent): void {
  if (ev.storageArea !== localStorage || (ev.key !== null && ev.key !== SETTINGS_KEY)) return;
  current = loadSettings();
  unsaved = false; // the stored settings replaced whatever was being held
  emit();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener('storage', onStorage);
    // With nobody listening, another tab's changes go unseen: drop the copy so the next reader loads
    // storage again, unless a write storage refused is being kept in memory for this session.
    if (!unsaved) current = null;
  };
}

function snapshot(): Settings {
  if (current === null) current = loadSettings();
  return current;
}

/** The current settings; client only. The play pages read this, so a run uses what the navbar shows. */
export function getSettings(): Settings {
  return snapshot();
}

/** Applies a pure update to the stored settings and saves immediately. */
export function updateSettings(fn: (s: Settings) => Settings): void {
  const next = fn(snapshot());
  if (next === current) return;
  current = next;
  // A refused write (false) leaves the in-memory settings in place for the session.
  unsaved = !saveSettings(next);
  emit();
}

/** The settings, or null before mount. */
export function useSettings(): Settings | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
