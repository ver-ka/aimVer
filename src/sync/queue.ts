// The upload queue: jobs that put this device's data on an account, kept in IndexedDB so they survive a
// reload, sent one at a time and retried with backoff. Nothing here throws, and nothing the game does
// waits on it.
//
// Every item names the account it belongs to, and a drain sends one user's items only, so a queue is
// never drained into another account. Signing out leaves the items in place; a deleted account's go
// with `clearUserData` (db.ts).
//
// Tabs: each tab has its own SyncQueue on the same database. Before sending, a drain takes a lease on
// the item in a readwrite transaction (IndexedDB runs those one at a time across tabs): it pushes the
// item's notBefore LEASE_MS ahead, which every other tab reads as "not due", and stamps a claim token.
// The send's outcome is written only while the token still stands: an item cleared, or re-leased by
// another tab after this lease ran out, is left alone. New content queued during the send keeps the
// lease and is due as soon as the send ends. A tab that closes mid-send leaves the lease to run out,
// and the item is due again for any tab. A send still unanswered when its lease runs out counts as a
// retry.

import type { DocKind, Ticket } from '../account/backend';
import { BY_USER, QUEUE, SYNCED, inTx, markIn, userRange, withSyncDb } from './db';
import { wrap } from '../store/db';

export type Job =
  /** `queuedAt`: the device's clock when queued, for giving up on a submit that keeps failing. */
  | { kind: 'submit'; runId: string; ticket: Ticket; queuedAt?: number }
  /** Unverified summaries, sent in one pushRuns call (at most RUN_BATCH ids). */
  | { kind: 'run'; runIds: string[] }
  /** `removed`: a preset the player removed (sent as a tombstone); without it a missing preset sends nothing. */
  | { kind: 'doc'; doc: DocKind; id: string; removed?: true }
  | { kind: 'card' };

export interface QueueItem {
  key: string;
  /** The account this job belongs to: a run's is the account it was played under. */
  userId: string;
  job: Job;
  /** Order within the user's items; a replacing job keeps the old one's. */
  seq: number;
  /** Failed sends so far. */
  tries: number;
  /** Not sent before this time (ms, the queue's clock). */
  notBefore: number;
}

/** A stored item; `claim` is set while a tab holds its lease. */
interface StoredItem extends QueueItem {
  claim?: string;
}

/** The item without its lease. */
function bare(s: StoredItem): QueueItem {
  return { key: s.key, userId: s.userId, job: s.job, seq: s.seq, tries: s.tries, notBefore: s.notBefore };
}

/** Whether two jobs carry the same content (plain JSON-like values; key order does not matter). */
function sameJob(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameJob((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** The most runs one `run` job carries. */
export const RUN_BATCH = 500;

/** FNV-1a (32-bit) of the ids joined, in hex. */
function idsHash(ids: readonly string[]): string {
  let h = 0x811c9dc5;
  const text = ids.join(',');
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

/**
 * One key per job identity, so queueing the same job again replaces it (or, with the same content,
 * leaves it). A run batch is named by its ids: one run by its id, more by the first, the count and a
 * hash of them all, so the same batch queued again keeps one key and another batch never takes it.
 */
export function jobKey(userId: string, j: Job): string {
  switch (j.kind) {
    case 'submit':
      return `${userId}|submit:${j.runId}`;
    case 'run':
      return j.runIds.length === 1 ? `${userId}|run:${j.runIds[0]}` : `${userId}|run:${j.runIds[0]}+${j.runIds.length - 1}:${idsHash(j.runIds)}`;
    case 'doc':
      return `${userId}|doc:${j.doc}:${j.id}`;
    case 'card':
      return `${userId}|card`;
  }
}

export const BACKOFF_BASE_MS = 2000;
export const BACKOFF_MAX_MS = 300_000;
/** How long a `wait` (the server's "too fast") holds an item. */
export const WAIT_MS = 2000;
/** How long a tab holds an item it is sending before any tab may send it again. */
export const LEASE_MS = 300_000;

/**
 * The delay after a failed send. `tries` is the count before this failure is added (preflight N15):
 * the first failure (tries 0) waits 2 s, then 4 s, 8 s, up to 5 min, each ±20% by `rand` (0.5: none).
 * Whole milliseconds: 0.8 + 0.4 is 1.2000000000000002 in floating point.
 */
export function backoffMs(tries: number, rand = 0.5): number {
  return Math.round(Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** tries) * (0.8 + 0.4 * rand));
}

/**
 * A send's outcome: `done` removes the item, `retry` backs off and counts a try, `wait` holds it
 * WAIT_MS without one, `{ waitUntil }` holds it until that time (at least WAIT_MS) without one.
 */
export type Sent = 'done' | 'retry' | 'wait' | { waitUntil: number };

export interface QueueDeps {
  send(item: QueueItem): Promise<Sent>;
  now(): number;
  /** Calls cb after ms; returns the cancel. */
  later(ms: number, cb: () => void): () => void;
  /** In [0, 1); Math.random when absent. */
  rand?(): number;
}

interface Pass {
  again: boolean;
  done: Promise<void>;
}

export class SyncQueue {
  private readonly passes = new Map<string, Pass>();
  private readonly timers = new Map<string, () => void>();
  private readonly tab = Math.random().toString(36).slice(2);
  private claims = 0;
  /** Bumped by stop; a pass of an older generation ends after its current send. */
  private generation = 0;
  /** A run is live (pause): no item is claimed and no drain is scheduled; a send in flight still finishes. */
  private paused = false;

  constructor(private readonly deps: QueueDeps) {}

  /**
   * Queues a job for `userId`'s account. A job with a key already queued keeps its seq: with the same
   * content nothing changes (its tries and notBefore stand); with new content it is due now with no
   * tries. A lease another send holds is kept, and that send's outcome then yields to the new content
   * (see `finish`), so no two tabs send one key at once. `mark`: ids recorded as `userId`'s (markSynced)
   * in the same transaction, so a row is never queued without being recorded, nor recorded without its job.
   */
  enqueue(userId: string, job: Job, mark: readonly string[] = []): Promise<void> {
    const key = jobKey(userId, job);
    return withSyncDb(undefined, (db) =>
      inTx(db, mark.length > 0 ? [QUEUE, SYNCED] : QUEUE, 'readwrite', async (tx) => {
        if (mark.length > 0) await markIn(tx.objectStore(SYNCED), mark, userId);
        const store = tx.objectStore(QUEUE);
        const old = (await wrap(store.get(key))) as StoredItem | undefined;
        if (old) {
          if (sameJob(old.job, job)) return;
          store.put(old.claim === undefined ? { ...old, job, tries: 0, notBefore: this.deps.now() } : { ...old, job });
          return;
        }
        const last = await wrap(store.index(BY_USER).openCursor(userRange(userId), 'prev'));
        const seq = last ? (last.value as StoredItem).seq + 1 : 0;
        store.put({ key, userId, job, seq, tries: 0, notBefore: this.deps.now() } satisfies StoredItem);
      }),
    );
  }

  /**
   * Sends this user's due items, one at a time in seq order; an item not yet due does not hold up the
   * ones after it. Then asks `later` to drain again at the earliest notBefore left. Never throws. A
   * call while a pass runs joins it, and the pass looks again for items before it ends. A pass that
   * `stop` ended is not joined: a drain after stop starts a new one.
   */
  drain(userId: string): Promise<void> {
    const running = this.passes.get(userId);
    if (running) {
      running.again = true;
      return running.done;
    }
    if (this.paused) return Promise.resolve();
    const generation = this.generation;
    const pass: Pass = { again: true, done: Promise.resolve() };
    this.passes.set(userId, pass);
    // A paused pass ends after its current send; one resumed before that send answers goes on.
    const live = () => generation === this.generation && !this.paused;
    pass.done = (async () => {
      try {
        while (pass.again && live()) {
          pass.again = false;
          while (live()) {
            const claimed = await this.claimNext(userId);
            if (!claimed) break;
            const outcome = await this.sendLeased(claimed.item);
            await this.finish(claimed.item, claimed.claim, outcome);
          }
        }
        if (live()) await this.schedule(userId);
      } catch {
        // Never thrown to the caller; whatever is left stays queued for the next drain.
      } finally {
        if (this.passes.get(userId) === pass) this.passes.delete(userId);
      }
    })();
    return pass.done;
  }

  /** How many items this user has queued, due or not. */
  pending(userId: string): Promise<number> {
    return withSyncDb(0, async (db) => await wrap(db.transaction(QUEUE).objectStore(QUEUE).index(BY_USER).count(userRange(userId))));
  }

  /**
   * Makes this user's items that `which` picks due now (those held by a wait, or backing off), keeping
   * their tries; an item a send holds is left alone. For a hold that ended early (room made on the
   * account). Drain after it to send them.
   */
  release(userId: string, which: (job: Job) => boolean): Promise<void> {
    const now = this.deps.now();
    return withSyncDb(undefined, (db) =>
      inTx(db, QUEUE, 'readwrite', async (tx) => {
        const store = tx.objectStore(QUEUE);
        const items = (await wrap(store.index(BY_USER).getAll(userRange(userId)))) as StoredItem[];
        for (const i of items) if (i.claim === undefined && i.notBefore > now && which(i.job)) store.put({ ...i, notBefore: now });
      }),
    );
  }

  /** Removes every item of this user (a deleted account), and its scheduled drain. */
  clear(userId: string): Promise<void> {
    this.cancelTimer(userId);
    return withSyncDb(undefined, (db) =>
      inTx(db, QUEUE, 'readwrite', async (tx) => {
        const store = tx.objectStore(QUEUE);
        const keys = (await wrap(store.index(BY_USER).getAllKeys(userRange(userId)))) as string[];
        for (const k of keys) store.delete(k);
      }),
    );
  }

  /**
   * Cancels every scheduled drain, and running passes end after their current send. Items stay
   * queued; a later drain starts a new pass rather than joining a stopped one (the lease keeps it
   * off the item still being sent).
   */
  stop(): void {
    this.generation++;
    this.passes.clear();
    for (const cancel of this.timers.values()) cancel();
    this.timers.clear();
  }

  /**
   * While a run is live: no item is claimed and the scheduled drains are cancelled, but a send already
   * in flight is not abandoned: it finishes and its outcome is written. A drain meanwhile sends nothing.
   */
  pause(): void {
    this.paused = true;
    for (const cancel of this.timers.values()) cancel();
    this.timers.clear();
  }

  /** The run ended: drains go again. A pass still in its send is joined by the next drain, and carries on after it. */
  resume(): void {
    this.paused = false;
  }

  /** Leases the first due item of this user (in seq order); null when none is due or the database fails. */
  private claimNext(userId: string): Promise<{ item: QueueItem; claim: string } | null> {
    const now = this.deps.now();
    const claim = `${this.tab}:${++this.claims}`;
    return withSyncDb(null, (db) =>
      inTx(db, QUEUE, 'readwrite', (tx) => {
        const req = tx.objectStore(QUEUE).index(BY_USER).openCursor(userRange(userId));
        return new Promise<{ item: QueueItem; claim: string } | null>((resolve, reject) => {
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return resolve(null);
            const item = bare(cursor.value as StoredItem);
            if (item.notBefore > now) return cursor.continue();
            cursor.update({ ...item, notBefore: now + LEASE_MS, claim } satisfies StoredItem);
            resolve({ item, claim });
          };
        });
      }),
    );
  }

  /** The send's outcome; a throw, an unknown answer, or no answer before the lease runs out is a retry. */
  private sendLeased(item: QueueItem): Promise<Sent> {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (s: Sent) => {
        if (settled) return;
        settled = true;
        cancel();
        resolve(s);
      };
      const cancel = this.deps.later(LEASE_MS, () => settle('retry'));
      Promise.resolve()
        .then(() => this.deps.send(item))
        .then(
          (s) => settle(s === 'done' || s === 'wait' || (typeof s === 'object' && s !== null && Number.isFinite(s.waitUntil)) ? s : 'retry'),
          () => settle('retry'),
        );
    });
  }

  /**
   * Writes the outcome and ends the lease. Nothing when the item is gone or another lease holds it
   * (this one ran out and another tab took it). When new content was queued during the send, that
   * content is due now with no tries, whatever this send's outcome.
   */
  private finish(sent: QueueItem, claim: string, outcome: Sent): Promise<void> {
    const key = sent.key;
    return withSyncDb(undefined, (db) =>
      inTx(db, QUEUE, 'readwrite', async (tx) => {
        const store = tx.objectStore(QUEUE);
        const stored = (await wrap(store.get(key))) as StoredItem | undefined;
        if (!stored || stored.claim !== claim) return;
        const item = bare(stored);
        const now = this.deps.now();
        if (!sameJob(item.job, sent.job)) store.put({ ...item, tries: 0, notBefore: now } satisfies StoredItem);
        else if (outcome === 'done') store.delete(key);
        else if (outcome === 'wait') store.put({ ...item, notBefore: now + WAIT_MS } satisfies StoredItem);
        else if (typeof outcome === 'object') store.put({ ...item, notBefore: Math.max(now + WAIT_MS, outcome.waitUntil) } satisfies StoredItem);
        else store.put({ ...item, tries: item.tries + 1, notBefore: now + backoffMs(item.tries, this.deps.rand?.() ?? Math.random()) } satisfies StoredItem);
      }),
    );
  }

  /** Asks `later` to drain this user again at the earliest notBefore left (leases included); nothing when the queue is empty. */
  private async schedule(userId: string): Promise<void> {
    const earliest = await withSyncDb<number | null>(null, async (db) => {
      const items = (await wrap(db.transaction(QUEUE).objectStore(QUEUE).index(BY_USER).getAll(userRange(userId)))) as StoredItem[];
      return items.reduce<number | null>((min, i) => (min === null || i.notBefore < min ? i.notBefore : min), null);
    });
    this.cancelTimer(userId);
    if (earliest === null || this.paused) return;
    const cancel = this.deps.later(Math.max(0, earliest - this.deps.now()), () => {
      if (this.timers.get(userId) === cancel) this.timers.delete(userId);
      void this.drain(userId);
    });
    this.timers.set(userId, cancel);
  }

  private cancelTimer(userId: string): void {
    this.timers.get(userId)?.();
    this.timers.delete(userId);
  }
}
