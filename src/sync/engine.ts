// The sync engine: puts this device's runs, settings, presets, playlists and finder sessions on the
// signed-in player's account and brings the account's into the local stores. It runs in the
// background only: the game and the result screen never wait on it, and it never throws to a page.
// Pulling is in pull.ts, sending each queued job in send.ts.
//
// It runs only while a player is signed in with a handle (account state `in`).
// - First sync on this device for this player (meta `merged:<userId>` unset): every run and doc is
//   pulled and joined by Task 16's rules (merge.ts), the local data the account lacks is queued, and
//   the flag is set. Local runs go up as unverified `run` jobs, never through `submit` (backfill).
// - Later: a pull from the stored cursors on start, on `online` and when the page becomes visible, at
//   most once a minute; the server's copies are pruned at most once a day. On each sign-in (and page
//   load) the local rows no account has yet are queued too (pull.ts catchUp), so a run played while
//   signed out goes up the next time a player signs in.
// - A pull that wrote rows here tells the pages (LocalChange `pulled`), which read their stores again.
// - A local change (hooks.ts) queues its jobs and drains. Every queued row is recorded as the
//   player's (markSynced) when it is queued, so it can never go to another account on this device
//   (preflight S11, Review Focus 2), even if the player signs out before it is sent.
// - Sign out stops the queue and drops the ticket pool; queued jobs stay under their player. A
//   deleted account's jobs and meta go (clearUserData); local stores are untouched.

import type { Backend } from '../account/backend';
import { loadBackend } from '../account/client';
import { getAccount, onAccount, type Account } from '../app/components/useAccount';
import { clearUserData, getMeta, markSynced, setMeta, syncedTo } from './db';
import { emitLocal, isRunActive, onLocal, onRunActive, type LocalChange } from './hooks';
import { SETTINGS_CHANGED_AT, SETTINGS_DIRTY, SETTINGS_DOC_ID, isoNow, mergedKey, type SyncCtx } from './meta';
import { topUpCurrent } from './play';
import { catchUp, firstSync, laterPull, notePresetEdit, PullFailed, queuePresetChanges, type PullCtx } from './pull';
import { SyncQueue, type Job } from './queue';
import { queueRuns, sendJob } from './send';
import { clearTickets } from './tickets';

export { SETTINGS_CHANGED_AT, SETTINGS_DOC_ID } from './meta';

/** Pulls are at most this often. */
export const PULL_EVERY_MS = 60_000;

export interface SyncDeps {
  backend: Backend;
  now(): number;
  /** Calls cb after ms; returns the cancel. */
  later(ms: number, cb: () => void): () => void;
  rand?(): number;
}

type Change = Exclude<LocalChange, { kind: 'account-deleted' } | { kind: 'pulled' }>;

export class SyncEngine {
  private readonly queue: SyncQueue;
  private readonly ctx: PullCtx;
  private user: string | null = null;
  /** Pulls, one at a time. */
  private pulling: Promise<void> = Promise.resolve();
  private lastPull = -Infinity;
  /** The player whose local rows were last caught up on (once per sign-in). */
  private caughtUp: string | null = null;
  /** A run is live (setRunActive): nothing is sent, pulled or caught up until it ends. */
  private paused = false;
  /** The retry of a failed first sync, once per sign-in: its cancel, or true once used. */
  private retry: (() => void) | true | null = null;

  constructor(private readonly deps: SyncDeps) {
    this.queue = new SyncQueue({
      // A job of another player than the one signed in waits for that player.
      send: (item) => (item.userId === this.user ? sendJob(this.ctx, item) : Promise.resolve('wait')),
      now: deps.now,
      later: deps.later,
      rand: deps.rand,
    });
    const ctx: SyncCtx = {
      backend: deps.backend,
      now: deps.now,
      enqueue: (uid, job) => this.queue.enqueue(uid, job),
      release: async (uid, which) => {
        await this.queue.release(uid, which);
        if (this.user === uid && !this.paused) void this.queue.drain(uid);
      },
    };
    this.ctx = {
      ...ctx,
      alive: (uid) => {
        if (this.user !== uid) throw new PullFailed('signed out');
        if (this.paused) throw new PullFailed('a run is live');
      },
    };
  }

  /** The player signed in with a handle, or null; `signedOut` (no session at all) also drops the ticket pool. */
  setUser(userId: string | null, signedOut = userId === null): void {
    if (signedOut) clearTickets();
    if (userId === this.user) return;
    this.queue.stop();
    this.cancelRetry();
    this.retry = null;
    this.user = userId;
    this.lastPull = -Infinity;
    this.caughtUp = null;
    if (userId !== null) void this.sync();
  }

  /** While a run is live nothing is sent or pulled; when it ends, the engine syncs (a pull only if one is due). */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) this.queue.stop();
    else void this.sync();
  }

  /** Pulls (when one is due) and sends what is queued, for the signed-in player; never rejects. */
  async sync(): Promise<void> {
    const uid = this.user;
    if (uid === null || this.paused) return;
    await this.pull(uid);
    if (this.user === uid && !this.paused) await this.queue.drain(uid);
  }

  /** Queues what a local change needs, then drains; never rejects. Nothing while no player is signed in. */
  async local(c: LocalChange): Promise<void> {
    try {
      if (c.kind === 'pulled') return;
      if (c.kind === 'account-deleted') {
        await this.queue.clear(c.userId);
        await clearUserData(c.userId);
        clearTickets();
        return;
      }
      if (c.kind === 'presets') await notePresetEdit();
      if (c.kind === 'settings') {
        // Signed in or not: a later pull must not take older settings over this change, and the
        // next sign-in sends it (pull.ts catchUp).
        await setMeta(SETTINGS_CHANGED_AT, isoNow(this.ctx));
        await setMeta(SETTINGS_DIRTY, true);
      }
      const uid = this.user;
      if (uid === null) return;
      await this.queueChange(uid, c);
      if (this.user === uid && !this.paused) await this.queue.drain(uid);
    } catch {
      // Whatever was queued stays queued for the next drain.
    }
  }

  stop(): void {
    this.queue.stop();
    this.cancelRetry();
    this.user = null;
  }

  private cancelRetry(): void {
    if (typeof this.retry === 'function') this.retry();
  }

  private async queueChange(uid: string, c: Change): Promise<void> {
    const q = (job: Job) => this.queue.enqueue(uid, job);
    switch (c.kind) {
      case 'run': {
        const id = c.summary.id;
        await markSynced([id], uid);
        if (c.ticket !== null && c.ticket.uid === uid) await q({ kind: 'submit', runId: id, ticket: c.ticket, queuedAt: this.deps.now() });
        else await queueRuns(this.ctx, uid, [id]);
        return;
      }
      case 'playlist':
        // Its runs first, so the account never holds a playlist pointing at runs it lacks.
        await markSynced([...c.runIds, c.id], uid);
        await queueRuns(this.ctx, uid, c.runIds);
        await q({ kind: 'doc', doc: 'playlist', id: c.id });
        return;
      case 'finder':
        await markSynced([c.id], uid);
        await q({ kind: 'doc', doc: 'finder', id: c.id });
        await q({ kind: 'card' });
        return;
      case 'finder-reset': {
        // Each of this player's goes up as a tombstone (no local copy is left), so no pull brings it
        // back; another account's sessions are not this one's to delete.
        const owners = await syncedTo(c.ids);
        // Unreadable: no tombstone (never delete what may be another account's).
        if (owners === null) return;
        for (const id of c.ids) if (owners.get(id) === uid) await q({ kind: 'doc', doc: 'finder', id });
        await q({ kind: 'card' });
        return;
      }
      case 'presets':
        return queuePresetChanges(this.ctx, uid);
      case 'settings':
        await q({ kind: 'doc', doc: 'settings', id: SETTINGS_DOC_ID });
        await q({ kind: 'card' });
        return;
    }
  }

  private pull(uid: string): Promise<void> {
    const run = async () => {
      if (this.user !== uid || this.paused || this.ctx.now() - this.lastPull < PULL_EVERY_MS) return;
      this.lastPull = this.ctx.now();
      let wrote = false;
      let merged = false;
      let failed = false;
      try {
        merged = (await getMeta<boolean>(mergedKey(uid))) === true;
        if (merged) wrote = await laterPull(this.ctx, uid);
        else {
          wrote = await firstSync(this.ctx, uid);
          this.caughtUp = uid;
        }
      } catch {
        // Offline, failed, or the player changed: the cursors were not moved; tried again on the next pull.
        failed = true;
      }
      if (merged && this.caughtUp !== uid && !this.paused) {
        try {
          await catchUp(this.ctx, uid, null);
          this.caughtUp = uid;
        } catch {
          // Tried again on the next pull.
        }
      }
      if (wrote) emitLocal({ kind: 'pulled' });
      if (this.paused) {
        // Stopped for a live run: pulled again in full once it ends.
        this.lastPull = -Infinity;
      } else if (failed && !merged && this.retry === null && this.user === uid) {
        // A first sync that failed is tried once more a minute on, even with no event to wake it.
        this.retry = this.deps.later(PULL_EVERY_MS, () => {
          this.retry = true;
          void this.sync();
        });
      }
    };
    const p = this.pulling.then(run, run);
    this.pulling = p;
    return p;
  }
}

// The page's one engine, mounted by SyncMount in the root layout.

/**
 * Whom the engine syncs for: the player in state `in` (a session and a handle), else nobody.
 * `signedOut` (no session, or no backend) also drops the ticket pool; a player still loading, without
 * a handle, or whose profile could not be read keeps it.
 */
export function syncUserOf(a: Account): { userId: string | null; signedOut: boolean } {
  return { userId: a.state === 'in' ? a.user.id : null, signedOut: a.state === 'out' || a.state === 'off' };
}

let mounted: { refs: number; stop(): void } | null = null;

function launch(): { refs: number; stop(): void } {
  let alive = true;
  let engine: SyncEngine | null = null;
  let toppedUp = false;
  const offs: (() => void)[] = [];
  const apply = (a: Account) => {
    const { userId, signedOut } = syncUserOf(a);
    engine?.setUser(userId, signedOut);
    // Once per page: the pool for the player's current board fills in the background (preflight N18).
    if (userId !== null && !toppedUp) {
      toppedUp = true;
      topUpCurrent();
    }
  };
  loadBackend().then(
    (backend) => {
      if (!alive || backend === null) return;
      const e = new SyncEngine({
        backend,
        now: () => Date.now(),
        later: (ms, cb) => {
          const t = setTimeout(cb, ms);
          return () => clearTimeout(t);
        },
      });
      engine = e;
      // The presets as they stand now are what the player last left: a removal made before this
      // page (with no engine running) is recorded, and the next UI change is compared against them.
      void notePresetEdit();
      offs.push(onLocal((c) => void e.local(c)));
      offs.push(onAccount(apply));
      offs.push(onRunActive((active) => e.setPaused(active)));
      e.setPaused(isRunActive());
      apply(getAccount());
      const wake = () => void e.sync();
      const visible = () => {
        if (document.visibilityState === 'visible') wake();
      };
      window.addEventListener('online', wake);
      document.addEventListener('visibilitychange', visible);
      offs.push(() => window.removeEventListener('online', wake));
      offs.push(() => document.removeEventListener('visibilitychange', visible));
    },
    () => undefined,
  );
  return {
    refs: 0,
    stop() {
      alive = false;
      for (const off of offs) off();
      engine?.stop();
    },
  };
}

/** Starts the page's sync engine once (later calls share it); the returned stop ends it when every caller has stopped. */
export function startSync(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const m = (mounted ??= launch());
  m.refs++;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--m.refs === 0 && mounted === m) {
      mounted = null;
      m.stop();
    }
  };
}
