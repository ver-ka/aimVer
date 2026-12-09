// Changes made on this device that the sync engine (engine.ts) acts on, and the board status of runs
// it submitted. A few lines, imported by pages; imports nothing from the backend.

import type { Ticket } from '../account/backend';
import type { RunSummary } from '../store';

export type LocalChange =
  /** A run saved locally; `ticket` when it was played on one (a ranked run). */
  | { kind: 'run'; summary: RunSummary; ticket: Ticket | null }
  /** A playlist play saved locally, with the runs of its steps. */
  | { kind: 'playlist'; id: string; runIds: string[] }
  /** A finder session saved locally. */
  | { kind: 'finder'; id: string }
  /** The finder's reset cleared these sessions. */
  | { kind: 'finder-reset'; ids: string[] }
  /** The account was deleted (deleteAccount answered ok): its queued jobs and meta go, local data stays. */
  | { kind: 'account-deleted'; userId: string }
  /** The player changed their presets (never sent for presets taken from the account: preflight S10). */
  | { kind: 'presets' }
  /** The player changed their settings (never sent for settings taken from the account: preflight S10). */
  | { kind: 'settings' }
  /** Sent by the sync engine: a pull wrote rows into the local stores (runs, playlists, finder sessions); pages read them again. */
  | { kind: 'pulled' };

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

/**
 * Where a submitted run stands on its board: queued (being sent), waiting (held back by a live run, or
 * offline), judged, or gone up as an unranked summary.
 */
export type RunStatus =
  | { state: 'queued' }
  | { state: 'waiting' }
  /** `placed` false: counted, but not the player's best on its board, so it holds no place there (the run page). */
  | { state: 'verified'; rank: number | null; total: number | null; newBest?: boolean; placed?: false }
  | { state: 'held' }
  /** `closed`: a daily run that reached the server after its day closed (`daily_closed`). */
  | { state: 'unverified'; closed?: true };

const statuses = new Map<string, RunStatus>();
const runListeners = new Map<string, Set<(s: RunStatus) => void>>();
const anyListeners = new Set<(runId: string, s: RunStatus) => void>();

function tell<A extends unknown[]>(cbs: Iterable<(...a: A) => void>, ...args: A): void {
  for (const cb of [...cbs]) {
    try {
      cb(...args);
    } catch {
      // As emitLocal.
    }
  }
}

/** Records a run's status for this page and tells its listeners, here and in the site's other tabs; never throws. */
export function setRunStatus(runId: string, s: RunStatus): void {
  heard(runId, s);
  try {
    channel()?.postMessage({ runId, status: s });
  } catch {
    // Another tab learns it on its own next read.
  }
}

/** Records and tells this page's listeners only: a status from another tab is not posted again. */
function heard(runId: string, s: RunStatus): void {
  statuses.set(runId, s);
  tell(runListeners.get(runId) ?? [], s);
  tell(anyListeners, runId, s);
}

// Run statuses reach the site's other tabs (a leaderboard kept open beside the play tab) over a
// BroadcastChannel, opened with the first status or listener. A channel's own posts never come back
// to it, so the tab that set a status hears it once. Where there is no BroadcastChannel (or it throws),
// statuses stay in their tab.
const CHANNEL = 'aimver.run-status';
const STATES = new Set<string>(['queued', 'waiting', 'verified', 'held', 'unverified']);
let bus: BroadcastChannel | null | undefined;

/**
 * A status from another tab (perhaps of another deploy), rebuilt from the fields this one knows;
 * null when it is none: a verified one needs its rank and total as numbers or null.
 */
function statusFrom(x: unknown): RunStatus | null {
  if (typeof x !== 'object' || x === null) return null;
  const { state, rank, total, newBest, placed, closed } = x as Record<string, unknown>;
  if (typeof state !== 'string' || !STATES.has(state)) return null;
  if (state === 'unverified' && closed === true) return { state, closed: true };
  if (state !== 'verified') return { state } as RunStatus;
  const num = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));
  if (!num(rank) || !num(total) || (newBest !== undefined && typeof newBest !== 'boolean')) return null;
  return {
    state,
    rank: rank as number | null,
    total: total as number | null,
    ...(newBest === undefined ? {} : { newBest: newBest as boolean }),
    ...(placed === false ? { placed: false as const } : {}),
  };
}

function channel(): BroadcastChannel | null {
  if (bus !== undefined) return bus;
  bus = null;
  try {
    if (typeof BroadcastChannel !== 'function') return null;
    const c = new BroadcastChannel(CHANNEL);
    c.onmessage = (e: MessageEvent) => {
      const m: unknown = e.data;
      if (typeof m !== 'object' || m === null) return;
      const { runId, status } = m as { runId?: unknown; status?: unknown };
      const s = statusFrom(status);
      if (typeof runId === 'string' && s !== null) heard(runId, s);
    };
    // Node's channel would hold the process open; a browser's has no unref.
    (c as { unref?: () => void }).unref?.();
    bus = c;
  } catch {
    bus = null;
  }
  return bus;
}

/** The last status this page knows for the run, or undefined. */
export function runStatusOf(runId: string): RunStatus | undefined {
  return statuses.get(runId);
}

/** `cb` runs on each status of this run, at once with the last one known; returns the unsubscribe. */
export function onRunStatus(runId: string, cb: (s: RunStatus) => void): () => void {
  channel();
  let set = runListeners.get(runId);
  if (!set) runListeners.set(runId, (set = new Set()));
  set.add(cb);
  const known = statuses.get(runId);
  if (known) tell([cb], known);
  return () => {
    set.delete(cb);
    if (set.size === 0 && runListeners.get(runId) === set) runListeners.delete(runId);
  };
}

/** `cb` runs on each status of any run (preflight S14: the home page's ranks refresh on it); returns the unsubscribe. */
export function onAnyRunStatus(cb: (runId: string, s: RunStatus) => void): () => void {
  channel();
  anyListeners.add(cb);
  return () => void anyListeners.delete(cb);
}

let runActive = false;
const activeListeners = new Set<(active: boolean) => void>();

/**
 * A play page sets this around a live session (from its start to its end or pause): while it is
 * true the sync engine sends, pulls and catches up nothing, so a run never shares the main thread
 * with sync work; it carries on when it clears. Never throws.
 */
export function setRunActive(active: boolean): void {
  if (active === runActive) return;
  runActive = active;
  tell(activeListeners, active);
}

export function isRunActive(): boolean {
  return runActive;
}

/** `cb` runs on each change of setRunActive; returns the unsubscribe. */
export function onRunActive(cb: (active: boolean) => void): () => void {
  activeListeners.add(cb);
  return () => void activeListeners.delete(cb);
}

let timingLog = false;

/** The play page's debug overlay turns the sync engine's submit timing log on (always on in development). */
export function setSyncTimingLog(on: boolean): void {
  timingLog = on;
}

export function syncTimingLog(): boolean {
  return timingLog || process.env.NODE_ENV === 'development';
}
