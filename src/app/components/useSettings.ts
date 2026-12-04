'use client';

import { useSyncExternalStore } from 'react';
import { SETTINGS_KEY, loadSettings, saveSettings, type Settings } from '../../store';
import { emitLocal } from '../../sync/hooks';

// One shared copy so the navbar, home and settings agree. Storage does not exist during server
// rendering, so the server snapshot is null and consumers show a dash until mounted.
let current: Settings | null = null;
/** The last write was refused by storage: `current` is newer than what is stored. */
let unsaved = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

/** Another tab changed the settings (a null key means storage was cleared). */
function onStorage(ev: StorageEvent): void {
  if (ev.storageArea !== localStorage || (ev.key !== null && ev.key !== SETTINGS_KEY)) return;
  current = loadSettings();
  unsaved = false; // the stored settings replaced whatever was being held
  notify();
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

/**
 * Makes `next` the settings, saves them and tells subscribers; with `emit`, a saved change also tells
 * the sync engine. Settings taken from the account never emit (preflight S10), or a pull would queue
 * them straight back up. Returns whether storage took them.
 */
function commit(next: Settings, { emit }: { emit: boolean }): boolean {
  current = next;
  // A refused write (false) leaves the in-memory settings in place for the session.
  const saved = saveSettings(next);
  unsaved = !saved;
  notify();
  if (saved && emit) emitLocal({ kind: 'settings' });
  return saved;
}

/** Applies a pure update to the stored settings and saves immediately. */
export function updateSettings(fn: (s: Settings) => Settings): void {
  const next = fn(snapshot());
  if (next === current) return;
  commit(next, { emit: true });
}

/**
 * Takes settings from the account: they go through the store's own repair (saved, then read back),
 * replace the shared copy and reach subscribers, and are never sent back. When storage refuses
 * them nothing changes and the answer is false.
 */
export function replaceSettings(s: Settings): boolean {
  if (!saveSettings(s)) return false;
  return commit(loadSettings(), { emit: false });
}

/** The settings, or null before mount. */
export function useSettings(): Settings | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
