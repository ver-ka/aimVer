// The sync engine's meta keys and the context its parts share (engine.ts, pull.ts, send.ts).

import type { Backend } from '../account/backend';
import type { Job } from './queue';

/** The one settings doc's id. */
export const SETTINGS_DOC_ID = 'settings';
/** Meta: when this device's settings last changed or were taken from an account (ISO); settingsWinner's local time. */
export const SETTINGS_CHANGED_AT = 'settingsChangedAt';
/** Meta: this device's settings changed since they last went up (set signed in or not; cleared when they go up or are taken). */
export const SETTINGS_DIRTY = 'settingsDirty';

// Per-player keys end in `:<userId>`, so clearUserData removes them with the account.
export const mergedKey = (u: string) => `merged:${u}`;
export const runsCursorKey = (u: string) => `runsCursor:${u}`;
export const docsCursorKey = (u: string) => `docsCursor:${u}`;
/** The presets as last synced, id → updatedAt: a local change sends what differs from it. */
export const presetsKey = (u: string) => `presets:${u}`;
/** Pulled playlists whose runs were not stored yet (putPlaylists skipped them), tried again on each pull. */
export const waitingKey = (u: string) => `playlistsWaiting:${u}`;
/** Pulled playlists whose runs never came within WAITING_MS (the newest WAITING_MAX ids): not waited for again. */
export const gaveUpKey = (u: string) => `playlistsGaveUp:${u}`;
/** When the account was found full for this kind (ms): nothing more of it is sent, docs until QUOTA_DOC_MS has passed or a prune deleted some. */
export const quotaKey = (kind: 'run' | 'doc', u: string) => `quota-${kind}:${u}`;
export const QUOTA_DOC_MS = 86_400_000;
/**
 * Meta (device-wide): the preset ids as the player last left them (a change through the presets UI,
 * or a list taken from an account), so the next UI change can tell what the player removed.
 */
export const PRESETS_LOCAL = 'presetsLocal';
/** Meta (device-wide): preset ids the player removed through the presets UI, not yet sent as tombstones. */
export const PRESETS_REMOVED = 'presetsRemoved';
/**
 * Finder sessions this player reset here whose tombstones have not been acknowledged yet: a pull
 * (an overlapping one above all) never brings them back, and so never sends them up live again.
 */
export const finderRemovedKey = (u: string) => `finderRemoved:${u}`;
/** Bodies of presets the 50 cap dropped here while the account was full: they still go up, from here. */
export const presetsPendingKey = (u: string) => `presetsPending:${u}`;
/** When the server's copies were last pruned (ms). */
export const prunedKey = (u: string) => `pruned:${u}`;
/** The profile cards last sent (their JSON): a card job sends only when they changed. */
export const cardKey = (u: string) => `card:${u}`;

export interface SyncCtx {
  backend: Backend;
  now(): number;
  /** Queues `job` for `userId`, recording `mark` as that player's rows in the same transaction. */
  enqueue(userId: string, job: Job, mark?: readonly string[]): Promise<void>;
  /** Makes this player's held items that `which` picks due now, and sends them (room was made). */
  release(userId: string, which: (job: Job) => boolean): Promise<void>;
}

let presetChain: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` once every earlier preset read-modify-write of this page has finished: the stored list,
 * the snapshot, the removals and the pending bodies are only ever read and written by one at a time.
 */
export function withPresets<T>(fn: () => Promise<T>): Promise<T> {
  const p = presetChain.then(fn, fn);
  presetChain = p.catch(() => undefined);
  return p;
}

export const isoNow = (ctx: Pick<SyncCtx, 'now'>) => new Date(ctx.now()).toISOString();
