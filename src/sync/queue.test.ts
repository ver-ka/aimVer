import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../account/backend';
import { clearUserData, getMeta, getStatus, markSynced, setMeta, setStatus, syncedTo } from './db';
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS, LEASE_MS, SyncQueue, WAIT_MS, backoffMs, jobKey, type Job, type QueueItem, type Sent } from './queue';

const ME = '00000000-0000-4000-8000-000000000001';
const YOU = '00000000-0000-4000-8000-000000000002';

function ticket(seed: number): Ticket {
  return { id: `t-${seed}`, uid: ME, drill: 'gridshot', durationMs: 30000, seed, iat: 1_780_000_000_000, sig: 'sig' };
}

interface Timer { ms: number; cb: () => void; live: boolean }

/** A queue on an injected clock and timer list; `answer` decides each send. */
function harness(answer: (item: QueueItem) => Sent | Promise<Sent> = () => 'done') {
  const h = {
    clock: 0,
    timers: [] as Timer[],
    sent: [] as QueueItem[],
    answer,
    queue: null as unknown as SyncQueue,
    /** The delays of the timers still waiting (the scheduled drain, and any send still under its lease). */
    live: () => h.timers.filter((t) => t.live).map((t) => t.ms),
    keys: () => h.sent.map((i) => i.key),
  };
  h.queue = new SyncQueue({
    send: async (item) => {
      h.sent.push(item);
      return h.answer(item);
    },
    now: () => h.clock,
    later: (ms, cb) => {
      const t: Timer = { ms, cb, live: true };
      h.timers.push(t);
      return () => void (t.live = false);
    },
    rand: () => 0.5,
  });
  return h;
}

const run = (runId: string): Job => ({ kind: 'run', runIds: [runId] });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('jobKey and backoff', () => {
  it('keys a job by its user and identity', () => {
    expect(jobKey(ME, { kind: 'submit', runId: 'r1', ticket: ticket(1) })).toBe(`${ME}|submit:r1`);
    expect(jobKey(ME, run('r1'))).toBe(`${ME}|run:r1`);
    const batch: Job = { kind: 'run', runIds: ['r1', 'r2', 'r3'] };
    expect(jobKey(ME, batch)).toBe(jobKey(ME, { kind: 'run', runIds: ['r1', 'r2', 'r3'] }));
    expect(jobKey(ME, batch)).toMatch(new RegExp(`^${ME}\\|run:r1\\+2:[0-9a-f]+$`));
    expect(jobKey(ME, batch)).not.toBe(jobKey(ME, { kind: 'run', runIds: ['r1', 'r2', 'r4'] }));
    expect(jobKey(ME, batch)).not.toBe(jobKey(ME, run('r1')));
    expect(jobKey(ME, { kind: 'doc', doc: 'preset', id: 'p1' })).toBe(`${ME}|doc:preset:p1`);
    expect(jobKey(ME, { kind: 'card' })).toBe(`${ME}|card`);
  });

  it('backs off from 2 s, doubling, capped at 5 min, with ±20% jitter', () => {
    expect([BACKOFF_BASE_MS, BACKOFF_MAX_MS, WAIT_MS]).toEqual([2000, 300_000, 2000]);
    expect([backoffMs(0), backoffMs(1), backoffMs(2)]).toEqual([2000, 4000, 8000]);
    expect(backoffMs(20)).toBe(300000);
    expect(backoffMs(0, 0)).toBe(1600);
    expect(backoffMs(0, 1)).toBe(2400);
  });
});

describe('sync queue', () => {
  it('sends in the order queued', async () => {
    const h = harness();
    const jobs: Job[] = [run('r2'), { kind: 'doc', doc: 'preset', id: 'p1' }, { kind: 'card' }, { kind: 'submit', runId: 'r1', ticket: ticket(1) }];
    for (const j of jobs) await h.queue.enqueue(ME, j);
    expect(await h.queue.pending(ME)).toBe(4);
    await h.queue.drain(ME);
    expect(h.keys()).toEqual(jobs.map((j) => jobKey(ME, j)));
    expect(h.sent.map((i) => i.job)).toEqual(jobs);
    expect(h.sent.every((i) => i.userId === ME && i.tries === 0)).toBe(true);
    expect(await h.queue.pending(ME)).toBe(0);
    expect(h.live()).toEqual([]);
  });

  it('a job queued with rows to mark records them as its player\'s in the same transaction', async () => {
    const h = harness();
    await markSynced(['b'], YOU);
    await h.queue.enqueue(ME, run('a'), ['a', 'b']);
    expect(await syncedTo(['a', 'b'])).toEqual(new Map([['a', ME], ['b', YOU]]));
    expect(await h.queue.pending(ME)).toBe(1);
  });

  it('a job with the same key replaces the old one in place', async () => {
    const h = harness();
    await h.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(1) });
    await h.queue.enqueue(ME, run('r2'));
    await h.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(2) });
    expect(await h.queue.pending(ME)).toBe(2);
    await h.queue.drain(ME);
    expect(h.sent.map((i) => i.job)).toEqual([{ kind: 'submit', runId: 'r1', ticket: ticket(2) }, run('r2')]);
  });

  it('queueing the same content again keeps its tries and backoff', async () => {
    const h = harness(() => 'retry');
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.drain(ME);
    h.clock = 100;
    await h.queue.enqueue(ME, { runIds: ['r1'], kind: 'run' });
    await h.queue.drain(ME);
    expect(h.sent).toHaveLength(1);
    h.clock = 2000;
    await h.queue.drain(ME);
    expect(h.sent.map((i) => [i.tries, i.notBefore])).toEqual([
      [0, 0],
      [1, 2000],
    ]);
  });

  it('new content under the same key starts over: due now, no tries', async () => {
    const h = harness(() => 'retry');
    await h.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(1) });
    await h.queue.drain(ME);
    h.answer = () => 'done';
    h.clock = 100;
    await h.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(2) });
    await h.queue.drain(ME);
    expect(h.sent.map((i) => [i.tries, i.notBefore, i.job.kind === 'submit' && i.job.ticket.seed])).toEqual([
      [0, 0, 1],
      [0, 100, 2],
    ]);
  });

  it('new content queued while another tab sends keeps that tab’s lease, and goes once its send ends', async () => {
    let answerA: (s: Sent) => void = () => undefined;
    const a = harness(() => new Promise<Sent>((r) => (answerA = r)));
    const b = harness();
    await a.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(1) });
    const drained = a.queue.drain(ME);
    await vi.waitFor(() => expect(a.sent).toHaveLength(1));
    await b.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(2) });
    await b.queue.drain(ME);
    expect(b.sent).toEqual([]);
    a.answer = () => 'done';
    answerA('done');
    await drained;
    expect(a.sent.map((i) => i.job.kind === 'submit' && i.job.ticket.seed)).toEqual([1, 2]);
    expect(await a.queue.pending(ME)).toBe(0);
  });

  it('retry backs off', async () => {
    const h = harness(() => 'retry');
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.drain(ME);
    expect(h.live()).toEqual([2000]);
    for (const [at, wait, tries] of [
      [2000, 4000, 1],
      [6000, 8000, 2],
      [14000, 16000, 3],
    ]) {
      h.clock = at - 1;
      await h.queue.drain(ME);
      expect(h.sent).toHaveLength(tries);
      h.clock = at;
      await h.queue.drain(ME);
      expect(h.sent).toHaveLength(tries + 1);
      expect(h.sent[tries]).toMatchObject({ tries, notBefore: at });
      expect(h.live()).toEqual([wait]);
    }
  });

  it('the scheduled drain sends the item when it is due', async () => {
    const h = harness(() => 'retry');
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.drain(ME);
    h.answer = () => 'done';
    h.clock = 2000;
    h.timers.find((t) => t.live)!.cb();
    await vi.waitFor(async () => expect(await h.queue.pending(ME)).toBe(0));
    expect(h.sent).toHaveLength(2);
  });

  it('wait does not count as a try', async () => {
    const h = harness(() => 'wait');
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.drain(ME);
    expect(h.live()).toEqual([WAIT_MS]);
    h.clock = 2000;
    await h.queue.drain(ME);
    expect(h.sent.map((i) => [i.tries, i.notBefore])).toEqual([
      [0, 0],
      [0, 2000],
    ]);
  });

  it('a throwing send is a retry and later items still go', async () => {
    const h = harness((item) => {
      if (item.job.kind === 'run' && item.job.runIds[0] === 'r1') throw new Error('network');
      return 'done';
    });
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.enqueue(ME, run('r2'));
    await h.queue.drain(ME);
    expect(h.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, run('r2'))]);
    expect(await h.queue.pending(ME)).toBe(1);
    expect(h.live()).toEqual([2000]);
    h.clock = 2000;
    h.answer = () => 'done';
    await h.queue.drain(ME);
    expect(h.sent[2]).toMatchObject({ key: jobKey(ME, run('r1')), tries: 1 });
  });

  it('an item that is not due does not hold up the ones after it', async () => {
    const h = harness(() => 'retry');
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.drain(ME);
    h.answer = () => 'done';
    await h.queue.enqueue(ME, run('r2'));
    await h.queue.drain(ME);
    expect(h.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, run('r2'))]);
    expect(await h.queue.pending(ME)).toBe(1);
  });

  it('survives a reload', async () => {
    const first = harness();
    await first.queue.enqueue(ME, run('r1'));
    await first.queue.enqueue(ME, { kind: 'card' });
    const second = harness();
    await second.queue.drain(ME);
    expect(second.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, { kind: 'card' })]);
    expect(first.sent).toEqual([]);
  });

  it('two drains send each item once', async () => {
    const h = harness(async (): Promise<Sent> => {
      await tick(2);
      return 'done';
    });
    for (const id of ['r1', 'r2', 'r3']) await h.queue.enqueue(ME, run(id));
    await Promise.all([h.queue.drain(ME), h.queue.drain(ME)]);
    expect(h.keys()).toEqual(['r1', 'r2', 'r3'].map((id) => jobKey(ME, run(id))));
  });

  it('two tabs send each item once', async () => {
    const slow = async () => {
      await tick(2);
      return 'done' as const;
    };
    const a = harness(slow);
    const b = harness(slow);
    for (const id of ['r1', 'r2', 'r3', 'r4']) await a.queue.enqueue(ME, run(id));
    await Promise.all([a.queue.drain(ME), b.queue.drain(ME)]);
    expect([...a.keys(), ...b.keys()].sort()).toEqual(['r1', 'r2', 'r3', 'r4'].map((id) => jobKey(ME, run(id))));
  });

  it("a tab that dies mid-send leaves the item to another once the lease ends", async () => {
    const a = harness(() => new Promise<Sent>(() => undefined));
    const b = harness();
    await a.queue.enqueue(ME, run('r1'));
    void a.queue.drain(ME);
    await vi.waitFor(() => expect(a.sent).toHaveLength(1));
    await b.queue.drain(ME);
    expect(b.sent).toEqual([]);
    expect(b.live()).toEqual([LEASE_MS]);
    b.clock = LEASE_MS;
    await b.queue.drain(ME);
    expect(b.keys()).toEqual([jobKey(ME, run('r1'))]);
  });

  it('a send that never answers is a retry once its lease ends, and the pass goes on', async () => {
    const h = harness((item) => (item.key === jobKey(ME, run('r1')) ? new Promise<Sent>(() => undefined) : 'done'));
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.enqueue(ME, run('r2'));
    const drained = h.queue.drain(ME);
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.live()).toEqual([LEASE_MS]);
    h.timers.find((t) => t.live)!.cb();
    await drained;
    expect(h.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, run('r2'))]);
    expect(await h.queue.pending(ME)).toBe(1);
    expect(h.live()).toEqual([2000]);
  });

  it('a drain called while a pass runs joins it and sends what was queued meanwhile', async () => {
    const h = harness();
    await h.queue.enqueue(ME, run('r1'));
    h.answer = async (): Promise<Sent> => {
      if (h.sent.length === 1) {
        await h.queue.enqueue(ME, run('r2'));
        void h.queue.drain(ME);
      }
      return 'done';
    };
    await h.queue.drain(ME);
    expect(h.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, run('r2'))]);
  });

  it('a send can queue a follow-up under the item’s own user, sent in the same pass', async () => {
    // How a rejected submit goes up as an unverified run, to the account it was played under.
    const h = harness(async (item): Promise<Sent> => {
      if (item.job.kind === 'submit') {
        await h.queue.enqueue(item.userId, run(item.job.runId));
        return 'done';
      }
      return 'done';
    });
    await h.queue.enqueue(YOU, { kind: 'submit', runId: 'r1', ticket: ticket(1) });
    await h.queue.drain(YOU);
    expect(h.keys()).toEqual([`${YOU}|submit:r1`, `${YOU}|run:r1`]);
    expect(await h.queue.pending(ME)).toBe(0);
  });

  it('a job replaced while it was being sent stays queued and goes next', async () => {
    const h = harness(async (item): Promise<Sent> => {
      if (h.sent.length === 1) await h.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(2) });
      return item.job.kind === 'submit' ? 'done' : 'retry';
    });
    await h.queue.enqueue(ME, { kind: 'submit', runId: 'r1', ticket: ticket(1) });
    await h.queue.drain(ME);
    expect(h.sent.map((i) => i.job)).toEqual([
      { kind: 'submit', runId: 'r1', ticket: ticket(1) },
      { kind: 'submit', runId: 'r1', ticket: ticket(2) },
    ]);
    expect(await h.queue.pending(ME)).toBe(0);
  });

  it("another user's items stay queued and unsent", async () => {
    const h = harness();
    await h.queue.enqueue(YOU, run('theirs'));
    await h.queue.enqueue(ME, run('mine'));
    await h.queue.drain(ME);
    expect(h.keys()).toEqual([jobKey(ME, run('mine'))]);
    expect(await h.queue.pending(YOU)).toBe(1);
    expect(h.live()).toEqual([]);
  });

  it("clear removes only that user's", async () => {
    const h = harness(() => 'retry');
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.enqueue(ME, { kind: 'card' });
    await h.queue.enqueue(YOU, run('r2'));
    await h.queue.drain(ME);
    expect(h.live()).toEqual([2000]);
    await h.queue.clear(ME);
    expect(await h.queue.pending(ME)).toBe(0);
    expect(await h.queue.pending(YOU)).toBe(1);
    expect(h.live()).toEqual([]);
  });

  it('stop cancels the scheduled drains and ends a pass after its current send', async () => {
    const h = harness(() => 'retry');
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.drain(ME);
    expect(h.live()).toEqual([2000]);
    h.queue.stop();
    expect(h.live()).toEqual([]);
    h.clock = 2000;
    h.answer = () => {
      h.queue.stop();
      return 'done';
    };
    await h.queue.enqueue(ME, run('r2'));
    await h.queue.drain(ME);
    expect(h.sent).toHaveLength(2);
    expect(await h.queue.pending(ME)).toBe(1);
    expect(h.live()).toEqual([]);
  });

  it('a drain after stop does not join the stopped pass, and sends while that pass is mid-send', async () => {
    let answerR1: (s: Sent) => void = () => undefined;
    const h = harness((item) => (item.key === jobKey(ME, run('r1')) ? new Promise<Sent>((r) => (answerR1 = r)) : 'done'));
    await h.queue.enqueue(ME, run('r1'));
    const old = h.queue.drain(ME);
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    h.queue.stop();
    await h.queue.enqueue(ME, run('r2'));
    await h.queue.drain(ME);
    expect(h.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, run('r2'))]);
    answerR1('done');
    await old;
    expect(await h.queue.pending(ME)).toBe(0);
    expect(h.sent).toHaveLength(2);
  });

  it('a late answer from a tab whose lease ran out leaves the item to the tab that took it', async () => {
    let answerA: (s: Sent) => void = () => undefined;
    let answerB: (s: Sent) => void = () => undefined;
    const a = harness(() => new Promise<Sent>((r) => (answerA = r)));
    const b = harness(() => new Promise<Sent>((r) => (answerB = r)));
    const c = harness();
    await a.queue.enqueue(ME, run('r1'));
    const drainedA = a.queue.drain(ME);
    await vi.waitFor(() => expect(a.sent).toHaveLength(1));
    b.clock = LEASE_MS;
    const drainedB = b.queue.drain(ME);
    await vi.waitFor(() => expect(b.sent).toHaveLength(1));
    a.clock = LEASE_MS + 10;
    answerA('done');
    await drainedA;
    expect(await a.queue.pending(ME)).toBe(1);
    c.clock = LEASE_MS + 10;
    await c.queue.drain(ME);
    expect(c.sent).toEqual([]);
    b.clock = LEASE_MS + 20;
    answerB('retry');
    await drainedB;
    c.clock = LEASE_MS + 20 + 2000;
    await c.queue.drain(ME);
    expect(c.sent).toEqual([expect.objectContaining({ key: jobKey(ME, run('r1')), tries: 1, notBefore: LEASE_MS + 2020 })]);
  });

  it('a wait until a time holds the item until then, without a try', async () => {
    const h = harness(() => ({ waitUntil: 60_000 }));
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.drain(ME);
    h.answer = () => 'done';
    h.clock = 59_999;
    await h.queue.drain(ME);
    expect(h.sent).toHaveLength(1);
    h.clock = 60_000;
    await h.queue.drain(ME);
    expect(h.sent.map((i) => i.tries)).toEqual([0, 0]);
    expect(await h.queue.pending(ME)).toBe(0);
  });

  it('release makes the picked held items due now, keeping their tries', async () => {
    const h = harness(() => ({ waitUntil: 1_000_000 }));
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.enqueue(ME, { kind: 'card' });
    await h.queue.drain(ME);
    h.answer = () => 'done';
    h.clock = 10;
    await h.queue.release(ME, (j) => j.kind === 'card');
    await h.queue.drain(ME);
    expect(h.keys().slice(2)).toEqual([jobKey(ME, { kind: 'card' })]);
    expect(await h.queue.pending(ME)).toBe(1);
  });

  it('a request in flight survives a pause: its answer is recorded, and nothing else goes while paused', async () => {
    let answerR1: (s: Sent) => void = () => undefined;
    const h = harness((item) => (item.key === jobKey(ME, run('r1')) ? new Promise<Sent>((r) => (answerR1 = r)) : 'done'));
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.enqueue(ME, run('r2'));
    const pass = h.queue.drain(ME);
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    h.queue.pause();
    answerR1('done');
    await pass;
    // r1 is done (not sent again later); r2 waits for the run to end, with no drain scheduled.
    expect(h.keys()).toEqual([jobKey(ME, run('r1'))]);
    expect(await h.queue.pending(ME)).toBe(1);
    expect(h.live()).toEqual([]);
    await h.queue.drain(ME);
    expect(h.sent).toHaveLength(1);
    h.queue.resume();
    await h.queue.drain(ME);
    expect(h.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, run('r2'))]);
    expect(await h.queue.pending(ME)).toBe(0);
  });

  it('a pause that ends before the request in flight answers: the pass carries on after it, and schedules its wait', async () => {
    let answerR1: (s: Sent) => void = () => undefined;
    const h = harness((item) => (item.key === jobKey(ME, run('r1')) ? new Promise<Sent>((r) => (answerR1 = r)) : 'done'));
    await h.queue.enqueue(ME, run('r1'));
    const pass = h.queue.drain(ME);
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    // A short run: started and ended while r1 is in flight. r2 was queued meanwhile.
    h.queue.pause();
    await h.queue.enqueue(ME, run('r2'));
    h.queue.resume();
    const joined = h.queue.drain(ME);
    answerR1('wait');
    await Promise.all([pass, joined]);
    expect(h.keys()).toEqual([jobKey(ME, run('r1')), jobKey(ME, run('r2'))]);
    expect(await h.queue.pending(ME)).toBe(1);
    // The wait is followed up WAIT_MS on, not when the lease would have run out.
    expect(h.live()).toEqual([WAIT_MS]);
  });

  it('a database that cannot open loses nothing else', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('no storage');
      },
    });
    const h = harness();
    await expect(h.queue.enqueue(ME, run('r1'))).resolves.toBeUndefined();
    await expect(h.queue.drain(ME)).resolves.toBeUndefined();
    await expect(h.queue.pending(ME)).resolves.toBe(0);
    await expect(h.queue.clear(ME)).resolves.toBeUndefined();
    await expect(setMeta('k', 1)).resolves.toBeUndefined();
    await expect(getMeta('k')).resolves.toBeNull();
    await expect(clearUserData(ME)).resolves.toBeUndefined();
    await expect(markSynced(['a'], ME)).resolves.toBeUndefined();
    await expect(syncedTo(['a'])).resolves.toBeNull();
    expect(h.sent).toEqual([]);
    expect(h.live()).toEqual([]);
    vi.stubGlobal('indexedDB', undefined);
    await expect(h.queue.enqueue(ME, run('r1'))).resolves.toBeUndefined();
    await expect(h.queue.drain(ME)).resolves.toBeUndefined();
  });
});

describe('sync database', () => {
  it("is its own database, 'aimver-sync' version 1, with the queue, meta, status and synced stores", async () => {
    await setMeta('k', 1);
    expect(await indexedDB.databases()).toEqual([{ name: 'aimver-sync', version: 1 }]);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('aimver-sync');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    expect([...db.objectStoreNames].sort()).toEqual(['meta', 'queue', 'status', 'synced']);
    const tx = db.transaction(['queue', 'meta', 'status', 'synced']);
    expect(['queue', 'meta', 'status', 'synced'].map((s) => tx.objectStore(s).keyPath)).toEqual(['key', 'key', 'id', 'id']);
    db.close();
  });

  it('meta reads back what was set, null for a key never set', async () => {
    expect(await getMeta('merged:x')).toBeNull();
    await setMeta('cursor:runs:x', { at: 'c1' });
    await setMeta('cursor:runs:x', { at: 'c2' });
    expect(await getMeta<{ at: string }>('cursor:runs:x')).toEqual({ at: 'c2' });
  });

  it("clearUserData removes that user's queue, meta and status rows, keeps its synced rows under a deleted owner, and touches no one else's", async () => {
    const h = harness();
    await h.queue.enqueue(ME, run('r1'));
    await h.queue.enqueue(ME, { kind: 'card' });
    await h.queue.enqueue(YOU, run('r2'));
    await setMeta(`merged:${ME}`, true);
    await setMeta(`cursor:docs:${ME}`, 'c');
    await setMeta(`merged:${YOU}`, true);
    await setMeta('settingsChangedAt', 5);
    await markSynced(['a', 'b'], ME);
    await markSynced(['c'], YOU);
    await setStatus('a', ME, { state: 'verified' });
    await setStatus('c', YOU, { state: 'held' });
    await clearUserData(ME);
    expect(await h.queue.pending(ME)).toBe(0);
    expect(await h.queue.pending(YOU)).toBe(1);
    expect(await getMeta(`merged:${ME}`)).toBeNull();
    expect(await getMeta(`cursor:docs:${ME}`)).toBeNull();
    expect(await getMeta(`merged:${YOU}`)).toBe(true);
    expect(await getMeta('settingsChangedAt')).toBe(5);
    expect(await syncedTo(['a', 'b', 'c'])).toEqual(new Map([['a', `deleted:${ME}`], ['b', `deleted:${ME}`], ['c', YOU]]));
    // Still owned: a later account cannot claim them.
    await markSynced(['a'], YOU);
    expect(await syncedTo(['a'])).toEqual(new Map([['a', `deleted:${ME}`]]));
    expect(await getStatus('a')).toBeNull();
    expect(await getStatus('c')).toEqual({ userId: YOU, status: { state: 'held' } });
  });

  it('status reads back with its account, null for a run never recorded', async () => {
    expect(await getStatus('r1')).toBeNull();
    await setStatus('r1', ME, { state: 'queued' });
    await setStatus('r1', ME, { state: 'verified', rank: 1, total: 3 });
    expect(await getStatus('r1')).toEqual({ userId: ME, status: { state: 'verified', rank: 1, total: 3 } });
  });

  it('synced records each id under the first account it went to', async () => {
    expect(await syncedTo(['a'])).toEqual(new Map());
    await markSynced(['a', 'b', 'a'], ME);
    await markSynced(['b', 'c'], YOU);
    expect(await syncedTo(['a', 'b', 'c', 'd'])).toEqual(
      new Map([
        ['a', ME],
        ['b', ME],
        ['c', YOU],
      ]),
    );
  });
});
