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
//   player's (markSynced) in the same transaction as its job, so it can never go to another account
//   on this device (preflight S11, Review Focus 2), even if the player signs out before it is sent.
//   While a session's player is not `in` yet (no handle, or the profile not read), their changes are
//   recorded and queued the same way, and go up once they are `in`: no row played under a session
//   is left to no account. A ranked run goes to its ticket's player, whoever is signed in.
// - Sign out stops the queue and drops the ticket pool; queued jobs stay under their player. Rows
//   only a pull brought here (recorded `pulled`) leave the device with their player (purgePulled):
//   when nobody is signed in, every such row; when a player is, every other player's. Their account's
//   cursors go with them, so the next sign-in pulls them back. A deleted account's jobs and meta go
//   (clearUserData); the rest of the local stores are untouched.

import type { Backend } from '../account/backend';
import { loadBackend, sessionMaybeHeld } from '../account/client';
import { getAccount, getSessionKnown, onAccount, onSessionKnown, type Account } from '../app/components/useAccount';
import { clearUserData, forgetPulled, getMeta, pulledRows, setMeta, syncDbOpens, syncedTo } from './db';
import { emitLocal, isRunActive, onLocal, onRunActive, setRunStatus, type LocalChange } from './hooks';
import { SETTINGS_CHANGED_AT, SETTINGS_DIRTY, SETTINGS_DOC_ID, finderRemovedKey, isoNow, mergedKey, type SyncCtx } from './meta';
import { topUpCurrent } from './play';
import { catchUp, firstSync, laterPull, notePresetEdit, PullFailed, queuePresetChanges, type PullCtx } from './pull';
import { SyncQueue, type Job } from './queue';
import { queueRuns, sendJob } from './send';
import { clearTickets } from './tickets';
import { deleteFinderSessions, deleteRows } from '../store';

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
  /** The player of the session the browser holds, `in` or not (setSession); null signed out. */
  private session: string | null = null;
  /** The sync database would not open: nothing is pulled or sent, and nothing is retried. */
  private dead = false;
  /** Purges of pulled rows, one at a time. */
  private purging: Promise<void> = Promise.resolve();
  /** Pulls, one at a time. */
  private pulling: Promise<void> = Promise.resolve();
  private lastPull = -Infinity;
  /** The player whose local rows were last caught up on (once per sign-in). */
  private caughtUp: string | null = null;
  /** A run is live (setRunActive): nothing new is sent, pulled or caught up until it ends (a request already out finishes). */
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
      enqueue: (uid, job, mark) => this.queue.enqueue(uid, job, mark),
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

  /** The player of the session the browser holds, whatever their account state; null when signed out. */
  setSession(userId: string | null): void {
    this.session = userId;
  }

  /**
   * Removes from this device the rows only a pull brought here (runs, playlist plays, finder
   * sessions) of every player but `keep` (all of them when null: nobody is signed in), with their
   * records and their accounts' cursors. Waits for a pull in progress, so its rows are recorded
   * first. Tells the pages when it removed some. Never rejects.
   */
  purgePulled(keep: string | null): Promise<void> {
    const run = async () => {
      await this.pulling;
      await purgePulledRows(keep);
    };
    const p = this.purging.then(run, run);
    this.purging = p;
    return p;
  }

  /** While a run is live nothing new is sent or pulled; when it ends, the engine syncs (a pull only if one is due). */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    // A request already out is not dropped: the queue claims nothing new, and its send finishes.
    if (paused) this.queue.pause();
    else {
      this.queue.resume();
      void this.sync();
    }
  }

  /** Pulls (when one is due) and sends what is queued, for the signed-in player; never rejects. */
  async sync(): Promise<void> {
    const uid = this.user;
    if (uid === null || this.paused || this.dead) return;
    await this.pull(uid);
    if (this.user === uid && !this.paused) await this.queue.drain(uid);
  }

  /**
   * Queues what a local change needs, then drains; never rejects. Queued for the player `in`, else
   * for the session's player (sent once they are `in`); a ranked run for its ticket's player. Nothing
   * else while no session is held.
   */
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
      // A ranked run belongs to the player its ticket was made for, signed in or not.
      const uid = c.kind === 'run' && c.ticket !== null ? c.ticket.uid : (this.user ?? this.session);
      if (uid === null) return;
      await this.queueChange(uid, c);
      if (this.user === uid && !this.paused && !this.dead) await this.queue.drain(uid);
      // A ranked run not sent now (the next run is live, or its player is not `in`: offline, say)
      // waits: the result line says so.
      else if (c.kind === 'run' && c.ticket !== null) setRunStatus(c.summary.id, { state: 'waiting' });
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
        // `uid` is the ticket's player for a ranked run (local).
        if (c.ticket !== null) await this.queue.enqueue(uid, { kind: 'submit', runId: id, ticket: c.ticket, queuedAt: this.deps.now() }, [id]);
        else await queueRuns(this.ctx, uid, [id], true);
        return;
      }
      case 'playlist':
        // Its runs first, so the account never holds a playlist pointing at runs it lacks.
        await queueRuns(this.ctx, uid, c.runIds, true);
        await this.queue.enqueue(uid, { kind: 'doc', doc: 'playlist', id: c.id }, [c.id]);
        return;
      case 'finder':
        await this.queue.enqueue(uid, { kind: 'doc', doc: 'finder', id: c.id }, [c.id]);
        await q({ kind: 'card' });
        return;
      case 'finder-reset': {
        // Each of this player's goes up as a tombstone (no local copy is left), so no pull brings it
        // back; another account's sessions are not this one's to delete.
        const owners = await syncedTo(c.ids);
        // Unreadable: no tombstone (never delete what may be another account's).
        if (owners === null) return;
        const mine = c.ids.filter((id) => owners.get(id) === uid);
        // Kept from pulls until each tombstone is acknowledged (sendDoc), written before they are queued.
        await setMeta(finderRemovedKey(uid), [...new Set([...((await getMeta<string[]>(finderRemovedKey(uid))) ?? []), ...mine])]);
        for (const id of mine) await q({ kind: 'doc', doc: 'finder', id });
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
      if (this.user !== uid || this.paused || this.dead || this.ctx.now() - this.lastPull < PULL_EVERY_MS) return;
      this.lastPull = this.ctx.now();
      // A sync database that will not open can store no cursor or flag: every pull would be a first
      // sync again, so none is made (nor retried) on this page.
      if (!(await syncDbOpens())) {
        this.dead = true;
        this.queue.stop();
        return;
      }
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

/**
 * Removes the rows only a pull brought here of every player but `keep` (every one when null), with
 * their records and their accounts' cursors (SyncEngine.purgePulled, which also waits for a pull).
 * Tells the pages when it removed some. Never rejects.
 */
export async function purgePulledRows(keep: string | null): Promise<void> {
  try {
    const rows = await pulledRows(keep);
    if (rows === null || rows.length === 0) return;
    const ids = rows.map((r) => r.id);
    // Records go only once the copies are gone: a failure leaves both, for the next purge.
    if (!(await deleteRows(ids)) || !(await deleteFinderSessions(ids))) return;
    await forgetPulled(rows);
    emitLocal({ kind: 'pulled' });
  } catch {
    // Tried again on the next change of account.
  }
}

// The page's one engine, mounted by SyncMount in the root layout.

/**
 * Whom the engine syncs for: the player in state `in` (a session and a handle), else nobody.
 * `signedOut` (no session, or no backend) also drops the ticket pool; a player still loading, without
 * a handle, or whose profile could not be read keeps it. `session`: the session's player whatever
 * their state (null signed out; undefined while loading or with no backend, when it is not known).
 */
export function syncUserOf(a: Account): { userId: string | null; signedOut: boolean; session: string | null | undefined } {
  const session = a.state === 'in' || a.state === 'claim' || a.state === 'offline' ? a.user.id : a.state === 'out' ? null : undefined;
  return { userId: a.state === 'in' ? a.user.id : null, signedOut: a.state === 'out' || a.state === 'off', session };
}

let mounted: { refs: number; stop(): void } | null = null;

function launch(): { refs: number; stop(): void } {
  let alive = true;
  let engine: SyncEngine | null = null;
  let toppedUp = false;
  const offs: (() => void)[] = [];
  const apply = (a: Account) => {
    const { userId, signedOut, session } = syncUserOf(a);
    if (engine && session !== undefined) {
      engine.setSession(session);
      // Another player's pulled rows leave the device (all of them once nobody is signed in).
      void engine.purgePulled(session);
    }
    engine?.setUser(userId, signedOut);
    // Once per page: the pool for the player's current board fills in the background (preflight N18).
    if (userId !== null && !toppedUp) {
      toppedUp = true;
      topUpCurrent();
    }
  };
  const go = () =>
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
  if (sessionMaybeHeld()) void go();
  else {
    // Signed out with no session stored: no backend is downloaded until one is. Rows a pull left
    // here go now (a session that ended without this page seeing it).
    void purgePulledRows(null);
    const off = onSessionKnown(() => {
      if (getSessionKnown() == null) return;
      off();
      if (alive) void go();
    });
    offs.push(off);
  }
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
