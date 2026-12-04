// The sync engine's meta keys and the context its parts share (engine.ts, pull.ts, send.ts).

import type { Backend } from '../account/backend';
import type { Job } from './queue';

/** The one settings doc's id. */
export const SETTINGS_DOC_ID = 'settings';
/** Meta: when this device's settings last changed or were taken from an account (ISO); settingsWinner's local time. */
export const SETTINGS_CHANGED_AT = 'settingsChangedAt';

// Per-player keys end in `:<userId>`, so clearUserData removes them with the account.
export const mergedKey = (u: string) => `merged:${u}`;
export const runsCursorKey = (u: string) => `runsCursor:${u}`;
export const docsCursorKey = (u: string) => `docsCursor:${u}`;
/** The presets as last synced, id → updatedAt: a local change sends what differs from it. */
export const presetsKey = (u: string) => `presets:${u}`;
/** Pulled playlists whose runs were not stored yet (putPlaylists skipped them), tried again on each pull. */
export const waitingKey = (u: string) => `playlistsWaiting:${u}`;
/** The account is full for this kind: nothing more of it is sent. */
export const quotaKey = (kind: 'run' | 'doc', u: string) => `quota-${kind}:${u}`;
/** When the server's copies were last pruned (ms). */
export const prunedKey = (u: string) => `pruned:${u}`;

export interface SyncCtx {
  backend: Backend;
  now(): number;
  enqueue(userId: string, job: Job): Promise<void>;
}

export const isoNow = (ctx: Pick<SyncCtx, 'now'>) => new Date(ctx.now()).toISOString();
