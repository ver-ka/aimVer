// Changes made on this device that the sync engine (Task 17) acts on. A few lines, imported by pages;
// imports nothing from the backend. Task 17 adds the other kinds (runs, playlists, the finder) and
// the run statuses.

export type LocalChange =
  /** The account was deleted (deleteAccount answered ok): its queued jobs and meta go, local data stays. */
  | { kind: 'account-deleted'; userId: string }
  /** The player changed their presets (never sent for presets taken from the account: preflight S10). */
  | { kind: 'presets' }
  /** The player changed their settings (never sent for settings taken from the account: preflight S10). */
  | { kind: 'settings' };

const listeners = new Set<(c: LocalChange) => void>();

/** Tells every listener, synchronously; never throws. */
export function emitLocal(c: LocalChange): void {
  for (const l of [...listeners]) {
    try {
      l(c);
    } catch {
      // A listener's failure is its own; the page carries on.
    }
  }
}

/** `cb` runs on each local change; returns the unsubscribe. */
export function onLocal(cb: (c: LocalChange) => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}
