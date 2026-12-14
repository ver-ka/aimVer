import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttackRow, AttackSend, Backend, Res, RoomAttackError } from '../../account/backend';
import type { ArcadeControl } from '../../game/session';
import type { LiveArcade } from '../../rooms/live';
import type { ArcadeWin, AttackKind, Incoming, Level, Send } from '../../sim';
import type { Arcade } from '../../sim/arcade/layer';
import { ArcadeLink, ATTACK_SETTLE_MS, ARCADE_POLL_MS, KO_TRUST_MS, LAST_STAND_CUTOFF_MS, LINK_TIMEOUT_MS, liveArcadeOf, PUMP_MS, type ArcadeLinkOptions } from './arcadeLink';

const ROSTER = ['a', 'me', 'c', 'd'];
const DURATION = 60000;

interface Deferred<T> {
  p: Promise<T>;
  resolve(v: T): void;
  reject(e: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const p = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { p, resolve, reject };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

const send = (seq: number, to: number, kind: AttackKind = 'tiny', level: Level = 1, sentMs = seq * 10): Send => ({ seq, to, kind, level, sentMs });
const row = (from: string, seq: number, atMs = seq * 100, kind: AttackKind = 'tiny', level: Level = 1, sentMs = seq * 10): AttackRow => ({ from, seq, kind, level, sentMs, atMs });

/**
 * An arcade control as the session's behaves toward the link: every call is ignored while `now` is
 * below 0 (the countdown) or once the run is over; incoming drops a seq at or below the last one
 * logged from its sender; target is a no-op for the current target; stop ends the run (knockout).
 */
function fakeControl(slot: number, roster: number, win: ArcadeWin) {
  const state = { sends: [] as Send[], target: (slot + 1) % roster, over: false, stopped: false, health: 100 };
  const f = {
    now: -1,
    /** Every incoming call, and the ones the control logged. */
    fed: [] as Incoming[],
    logged: [] as Incoming[],
    /** Every target call. */
    targets: [] as number[],
    stops: 0,
    /** What the link did, in order: `in`, `target`, `stop`. */
    timeline: [] as string[],
    onStop: null as null | (() => void),
  };
  const last = new Map<number, number>();
  const ended = () => f.now < 0 || state.over || state.stopped;
  const control: ArcadeControl = {
    state: state as unknown as Arcade,
    incoming(a) {
      f.fed.push(a);
      f.timeline.push('in');
      if (ended() || a.seq <= (last.get(a.from) ?? 0)) return;
      last.set(a.from, a.seq);
      f.logged.push(a);
    },
    target(s) {
      f.targets.push(s);
      f.timeline.push('target');
      if (ended() || s === state.target) return;
      state.target = s;
    },
    stop() {
      f.stops++;
      f.timeline.push('stop');
      if (ended() || win !== 'knockout') return;
      state.stopped = true;
      // The session's onEnd runs inside stop().
      f.onStop?.();
    },
    now: () => (state.stopped ? -1 : f.now),
  };
  return { control, state, f };
}

type ArcadeRes = Awaited<ReturnType<Backend['roomArcade']>>;

function setup(more: Partial<ArcadeLinkOptions> = {}) {
  const roster = more.roster ?? ROSTER;
  const win = more.win ?? 'knockout';
  const me = 'me';
  const { control, state, f } = fakeControl(roster.indexOf(me), roster.length, win);
  const attacks: { args: [string, number, AttackSend]; d: Deferred<Res<null, RoomAttackError>> }[] = [];
  let arcade: ArcadeRes = { ok: true, data: { attacks: [], out: [] } };
  const backend = {
    roomAttack: vi.fn((roomId: string, round: number, a: AttackSend) => {
      const d = deferred<Res<null, RoomAttackError>>();
      attacks.push({ args: [roomId, round, a], d });
      return d.p;
    }),
    roomArcade: vi.fn(async (): Promise<ArcadeRes> => arcade),
  };
  const outs: string[][] = [];
  const selfs: LiveArcade[] = [];
  const live = { live: new Map<string, number>(), liveArcade: new Map<string, LiveArcade>() };
  const link = new ArcadeLink({
    backend: backend as unknown as Backend,
    roomId: 'room-1',
    round: 3,
    me,
    roster,
    win,
    durationMs: DURATION,
    control: more.control ?? control,
    onOut: (o) => {
      outs.push([...o]);
      f.timeline.push('out');
    },
    live: () => live,
    onSelf: (a) => selfs.push(a),
    random: () => 0,
    ...more,
  });
  return {
    link,
    control,
    state,
    f,
    backend,
    attacks,
    outs,
    selfs,
    live,
    /** The next roomArcade answers. */
    answer(attacksIn: AttackRow[], out: string[] = []) {
      arcade = { ok: true, data: { attacks: attacksIn, out } };
    },
    answerRes(res: ArcadeRes) {
      arcade = res;
    },
    /** The sends posted so far, as [to, seq]. */
    posted: () => attacks.map((x) => [x.args[2].to, x.args[2].seq]),
    /** Settles the attack post at `i`. */
    async settleSend(i: number, res: Res<null, RoomAttackError> = { ok: true, data: null }) {
      attacks[i].d.resolve(res);
      await flush();
    },
  };
}

describe('ArcadeLink', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  describe('sends', () => {
    it('pump posts each send once with the roster uid of its slot', async () => {
      const t = setup();
      t.f.now = 100;
      t.state.sends.push(send(1, 0, 'drift', 2, 40), send(2, 2));
      t.link.pump();
      expect(t.attacks.map((x) => x.args)).toEqual([['room-1', 3, { to: 'a', seq: 1, kind: 'drift', level: 2, sentMs: 40 }]]);
      await t.settleSend(0);
      expect(t.attacks.map((x) => x.args[2])).toEqual([
        { to: 'a', seq: 1, kind: 'drift', level: 2, sentMs: 40 },
        { to: 'c', seq: 2, kind: 'tiny', level: 1, sentMs: 20 },
      ]);
      await t.settleSend(1);
      t.link.pump();
      t.link.pump();
      expect(t.attacks).toHaveLength(2);
      t.link.dispose();
    });

    it('sends post in seq order, one at a time', async () => {
      const t = setup();
      t.f.now = 100;
      t.state.sends.push(send(1, 0), send(2, 3), send(3, 2));
      t.link.pump();
      t.link.pump();
      expect(t.posted()).toEqual([['a', 1]]);
      t.state.sends.push(send(4, 0));
      t.link.pump();
      expect(t.posted()).toEqual([['a', 1]]);
      await t.settleSend(0);
      expect(t.posted()).toEqual([
        ['a', 1],
        ['d', 2],
      ]);
      await t.settleSend(1);
      await t.settleSend(2);
      await t.settleSend(3);
      expect(t.posted().map(([, s]) => s)).toEqual([1, 2, 3, 4]);
      t.link.dispose();
    });

    it('a failed insert does not block later sends, and is never retried', async () => {
      const t = setup();
      t.f.now = 100;
      t.state.sends.push(send(1, 0), send(2, 2), send(3, 3), send(4, 0));
      t.link.pump();
      await t.settleSend(0, { ok: false, error: 'bad_target' });
      t.attacks[1].d.reject(new Error('down'));
      await flush();
      await t.settleSend(2, { ok: false, error: 'failed' });
      await t.settleSend(3);
      t.link.pump();
      await flush();
      expect(t.posted().map(([, s]) => s)).toEqual([1, 2, 3, 4]);
      t.link.dispose();
    });

    it('a post that throws at once does not jam the queue', async () => {
      const t = setup();
      t.f.now = 100;
      t.backend.roomAttack.mockImplementationOnce(() => {
        throw new Error('sync');
      });
      t.state.sends.push(send(1, 0), send(2, 2));
      t.link.pump();
      await flush();
      expect(t.backend.roomAttack).toHaveBeenCalledTimes(2);
      t.link.dispose();
    });

    it('a post with no answer in LINK_TIMEOUT_MS is dropped and the next one goes; its late answer changes nothing', async () => {
      expect(LINK_TIMEOUT_MS).toBe(3000);
      const t = setup();
      t.f.now = 100;
      t.state.sends.push(send(1, 0), send(2, 2));
      t.link.pump();
      expect(t.posted()).toEqual([['a', 1]]);
      await vi.advanceTimersByTimeAsync(LINK_TIMEOUT_MS - 1);
      expect(t.posted()).toEqual([['a', 1]]);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.posted()).toEqual([
        ['a', 1],
        ['c', 2],
      ]);
      // the hung one answers late: never retried, and the queue is not disturbed
      await t.settleSend(0);
      t.link.pump();
      expect(t.posted()).toEqual([
        ['a', 1],
        ['c', 2],
      ]);
      await t.settleSend(1);
      t.state.sends.push(send(3, 3));
      t.link.pump();
      expect(t.posted().map(([, seq]) => seq)).toEqual([1, 2, 3]);
      await t.settleSend(2);
      t.link.dispose();
    });

    it('settle waits for the queue, collecting sends made since the last pump', async () => {
      const t = setup();
      t.f.now = 100;
      t.state.sends.push(send(1, 0));
      t.link.pump();
      t.state.sends.push(send(2, 2)); // the run's last send, after the last pump
      let done = false;
      void t.link.settle().then(() => {
        done = true;
      });
      await t.settleSend(0);
      expect(t.posted()).toEqual([
        ['a', 1],
        ['c', 2],
      ]);
      expect(done).toBe(false);
      await t.settleSend(1);
      expect(done).toBe(true);
      // nothing pending: at once
      let again = false;
      void t.link.settle().then(() => {
        again = true;
      });
      await flush();
      expect(again).toBe(true);
      t.link.dispose();
    });

    it('settle gives up after 2 s', async () => {
      expect(ATTACK_SETTLE_MS).toBe(2000);
      const t = setup();
      t.f.now = 100;
      t.state.sends.push(send(1, 0));
      t.link.pump();
      let done = false;
      void t.link.settle().then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(1999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
      t.link.dispose();
    });
  });

  describe('incoming', () => {
    it('poll feeds every row each time, sorted by sender then seq, mapping uid to slot', async () => {
      const t = setup();
      t.f.now = 100;
      t.answer([row('d', 2, 300), row('a', 1, 100), row('d', 1, 200, 'fog', 3, 7), row('zz', 1, 50), row('me', 1, 60)]);
      await t.link.poll();
      expect(t.f.fed).toEqual([
        { from: 0, seq: 1, kind: 'tiny', level: 1, sentMs: 10 },
        { from: 3, seq: 1, kind: 'fog', level: 3, sentMs: 7 },
        { from: 3, seq: 2, kind: 'tiny', level: 1, sentMs: 20 },
      ]);
      // fed again on the next poll; the control drops what it logged
      await t.link.poll();
      expect(t.f.fed).toHaveLength(6);
      expect(t.f.logged.map((a) => [a.from, a.seq])).toEqual([
        [0, 1],
        [3, 1],
        [3, 2],
      ]);
      t.link.dispose();
    });

    it('a row ignored in the countdown is fed again and accepted after the start', async () => {
      const t = setup();
      t.answer([row('c', 1)]);
      await t.link.poll();
      expect(t.f.fed).toHaveLength(1);
      expect(t.f.logged).toHaveLength(0);
      t.f.now = 40;
      await t.link.poll();
      expect(t.f.fed).toHaveLength(2);
      expect(t.f.logged).toEqual([{ from: 2, seq: 1, kind: 'tiny', level: 1, sentMs: 10 }]);
      t.link.dispose();
    });

    it('a refused or failed read changes nothing', async () => {
      const t = setup();
      t.f.now = 100;
      t.answerRes({ ok: false, error: 'not_found' });
      await t.link.poll();
      t.backend.roomArcade.mockRejectedValueOnce(new Error('down'));
      await t.link.poll();
      expect(t.f.fed).toHaveLength(0);
      expect(t.outs).toHaveLength(0);
      t.answer([row('a', 1)], ['a']);
      await t.link.poll();
      expect(t.f.logged).toHaveLength(1);
      t.link.dispose();
    });

    it('polls are coalesced: one in flight and one queued', async () => {
      const t = setup();
      t.f.now = 100;
      const reads: Deferred<ArcadeRes>[] = [];
      t.backend.roomArcade.mockImplementation(() => {
        const d = deferred<ArcadeRes>();
        reads.push(d);
        return d.p;
      });
      const done: Promise<void>[] = [];
      for (let i = 0; i < 5; i++) done.push(t.link.poll());
      expect(reads).toHaveLength(1);
      reads[0].resolve({ ok: true, data: { attacks: [row('a', 1)], out: [] } });
      await flush();
      expect(reads).toHaveLength(2);
      reads[1].resolve({ ok: true, data: { attacks: [row('a', 1), row('a', 2)], out: [] } });
      await flush();
      expect(reads).toHaveLength(2);
      await Promise.all(done);
      expect(t.f.logged.map((a) => a.seq)).toEqual([1, 2]);
      // idle again: a fresh read
      void t.link.poll();
      expect(reads).toHaveLength(3);
      reads[2].resolve({ ok: true, data: { attacks: [], out: [] } });
      t.link.dispose();
    });

    it('a read with no answer in LINK_TIMEOUT_MS releases the poll for the next on schedule, and its late answer still delivers its rows', async () => {
      // Every read takes 3 to 5 s: each one's answer still reaches the control, in order.
      const t = setup();
      t.f.now = 100;
      const reads: Deferred<ArcadeRes>[] = [];
      t.backend.roomArcade.mockImplementation(() => {
        const d = deferred<ArcadeRes>();
        reads.push(d);
        return d.p;
      });
      t.link.start();
      expect(reads).toHaveLength(1);
      // the poll at 1500 queues behind the read in flight
      await vi.advanceTimersByTimeAsync(ARCADE_POLL_MS);
      expect(reads).toHaveLength(1);
      // at LINK_TIMEOUT_MS the poll is released: the queued read goes at once, not waiting for the answer
      await vi.advanceTimersByTimeAsync(LINK_TIMEOUT_MS - ARCADE_POLL_MS - 1);
      expect(reads).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(reads).toHaveLength(2);
      // the first answer comes at 4000, 1 s late: its rows are fed and logged
      await vi.advanceTimersByTimeAsync(1000);
      reads[0].resolve({ ok: true, data: { attacks: [row('a', 1)], out: [] } });
      await flush();
      expect(t.f.logged.map((a) => [a.from, a.seq])).toEqual([[0, 1]]);
      // polls keep their schedule: the one at 4500 queues behind the second read, which is released at 6000
      await vi.advanceTimersByTimeAsync(500);
      expect(reads).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1500);
      expect(reads).toHaveLength(3);
      // the second answer, late too: its new row and its out
      reads[1].resolve({ ok: true, data: { attacks: [row('a', 1), row('a', 2)], out: ['c'] } });
      await flush();
      expect(t.f.logged.map((a) => [a.from, a.seq])).toEqual([
        [0, 1],
        [0, 2],
      ]);
      expect(t.outs).toEqual([['c']]);
      t.link.dispose();
    });

    it("a late answer older than one already applied is dropped: the newer read's answer carried its rows", async () => {
      const t = setup();
      t.f.now = 100;
      t.live.live.set('a', 10).set('c', 20).set('d', 30);
      const hung = deferred<ArcadeRes>();
      t.backend.roomArcade.mockImplementationOnce(() => hung.p);
      const first = t.link.poll();
      await vi.advanceTimersByTimeAsync(LINK_TIMEOUT_MS);
      await first;
      // the newer read answers at once: a's rows, c out, d the last attacker
      t.answer([row('a', 1, 100), row('d', 1, 900)], ['c']);
      await t.link.poll();
      expect(t.f.logged.map((a) => [a.from, a.seq])).toEqual([
        [0, 1],
        [3, 1],
      ]);
      const fed = t.f.fed.length;
      // the older one's answer comes after it: nothing from it is fed, and it names no other last attacker
      hung.resolve({ ok: true, data: { attacks: [row('a', 1, 100), row('c', 1, 50)], out: [] } });
      await flush();
      expect(t.f.fed).toHaveLength(fed);
      expect(t.outs).toEqual([['c']]);
      t.link.setMode('attackers');
      expect(t.state.target).toBe(3);
      t.link.dispose();
    });

    it('a late answer after the link stopped or was disposed is ignored', async () => {
      // stopped: the first read's late answer is the last standing stop; the second's, newer, comes after it
      const t = setup();
      t.f.now = 10000;
      const reads: Deferred<ArcadeRes>[] = [];
      t.backend.roomArcade.mockImplementation(() => {
        const d = deferred<ArcadeRes>();
        reads.push(d);
        return d.p;
      });
      void t.link.poll();
      const second = t.link.poll();
      await vi.advanceTimersByTimeAsync(LINK_TIMEOUT_MS);
      expect(reads).toHaveLength(2);
      reads[0].resolve({ ok: true, data: { attacks: [], out: ['a', 'c', 'd'] } });
      await flush();
      expect(t.f.stops).toBe(1);
      const fed = t.f.fed.length;
      reads[1].resolve({ ok: true, data: { attacks: [row('a', 1)], out: ['a', 'c', 'd'] } });
      await flush();
      await second;
      expect(t.f.fed).toHaveLength(fed);
      expect(t.outs).toHaveLength(1);
      t.link.dispose();

      // disposed: a read in flight when the link goes feeds nothing when it answers
      const u = setup();
      u.f.now = 100;
      const hung = deferred<ArcadeRes>();
      u.backend.roomArcade.mockImplementationOnce(() => hung.p);
      const read = u.link.poll();
      await vi.advanceTimersByTimeAsync(LINK_TIMEOUT_MS);
      await read;
      u.link.dispose();
      hung.resolve({ ok: true, data: { attacks: [row('a', 1)], out: ['c'] } });
      await flush();
      expect(u.f.fed).toHaveLength(0);
      expect(u.outs).toHaveLength(0);
    });
  });

  describe('last standing', () => {
    it('last standing stops once all others are out, never in score race, never when knocked out', async () => {
      const t = setup();
      t.f.now = 10000;
      t.answer([], ['a', 'c']);
      await t.link.poll();
      expect(t.f.stops).toBe(0);
      t.answer([], ['a', 'c', 'd']);
      await t.link.poll();
      expect(t.f.stops).toBe(1);
      expect(t.state.stopped).toBe(true);
      expect(t.outs).toEqual([
        ['a', 'c'],
        ['a', 'c', 'd'],
      ]);
      await t.link.poll();
      expect(t.f.stops).toBe(1);
      t.link.dispose();

      const s = setup({ win: 'score' });
      s.f.now = 10000;
      s.answer([], ['a', 'c', 'd']);
      await s.link.poll();
      expect(s.f.stops).toBe(0);
      expect(s.outs).toEqual([['a', 'c', 'd']]);
      s.link.dispose();

      const k = setup();
      k.f.now = 10000;
      k.state.over = true;
      k.answer([], ['a', 'c', 'd']);
      await k.link.poll();
      expect(k.f.stops).toBe(0);
      k.link.dispose();
    });

    it('never stops in the last 5 s of the run, nor before the clock starts', async () => {
      expect(LAST_STAND_CUTOFF_MS).toBe(5000);
      for (const now of [-1, DURATION - 5000, DURATION - 1, DURATION + 100]) {
        const t = setup();
        t.f.now = now;
        t.answer([], ['a', 'c', 'd']);
        await t.link.poll();
        expect(t.f.stops).toBe(0);
        t.link.dispose();
      }
      const t = setup();
      t.f.now = DURATION - 5001;
      t.answer([], ['a', 'c', 'd']);
      await t.link.poll();
      expect(t.f.stops).toBe(1);
      t.link.dispose();
      // before the start, then once the clock runs
      const c = setup();
      c.answer([], ['a', 'c', 'd']);
      await c.link.poll();
      expect(c.f.stops).toBe(0);
      c.f.now = 300;
      await c.link.poll();
      expect(c.f.stops).toBe(1);
      c.link.dispose();
    });

    it('a uid out that is not on the roster, or me, does not count', async () => {
      const t = setup();
      t.f.now = 10000;
      t.answer([], ['a', 'c', 'zz', 'me']);
      await t.link.poll();
      expect(t.f.stops).toBe(0);
      expect(t.outs).toEqual([['a', 'c']]);
      t.link.dispose();
    });

    it('rows are fed before the stop; after stop() the link touches nothing (its onEnd settles and disposes inside the call)', async () => {
      const t = setup();
      t.f.now = 10000;
      t.link.start();
      t.state.sends.push(send(1, 0));
      t.link.pump();
      await t.settleSend(0);
      t.state.sends.push(send(2, 2)); // the last send, made after the last pump
      let settled = false;
      t.f.onStop = () => {
        // as RoomArena's finish: settle, then dispose
        void t.link.settle().then(() => {
          settled = true;
          t.link.dispose();
        });
      };
      t.answer([row('a', 1), row('c', 1)], ['a', 'c', 'd']);
      await t.link.poll();
      expect(t.f.timeline.filter((x) => x !== 'target')).toEqual(['in', 'in', 'out', 'stop']);
      // the settle posted the last send
      expect(t.posted()).toEqual([
        ['a', 1],
        ['c', 2],
      ]);
      const timeline = t.f.timeline.length;
      const reads = t.backend.roomArcade.mock.calls.length;
      await t.settleSend(1);
      expect(settled).toBe(true);
      t.state.sends.push(send(3, 0));
      await vi.advanceTimersByTimeAsync(5000);
      await t.link.poll();
      t.link.pump();
      expect(t.f.timeline).toHaveLength(timeline);
      expect(t.f.stops).toBe(1);
      expect(t.backend.roomArcade).toHaveBeenCalledTimes(reads);
      expect(t.attacks).toHaveLength(2);
    });
  });

  describe('targeting', () => {
    it('the target moves off a player who goes out; leader re-chooses when the leader changes; no target event when the choice is unchanged', async () => {
      const t = setup({ win: 'score' });
      t.f.now = 100;
      t.live.live = new Map([
        ['a', 100],
        ['c', 500],
        ['d', 300],
      ]);
      t.link.setMode('leader');
      t.link.pump();
      expect(t.state.target).toBe(2);
      // the default target was already 2: no event at all
      expect(t.f.targets).toEqual([]);
      for (let i = 0; i < 5; i++) t.link.pump();
      expect(t.f.targets).toEqual([]);
      t.live.live = new Map([
        ['a', 100],
        ['c', 500],
        ['d', 900],
      ]);
      t.link.pump();
      t.link.pump();
      expect(t.f.targets).toEqual([3]);
      t.answer([], ['d']);
      await t.link.poll();
      t.link.pump();
      t.link.pump();
      expect(t.f.targets).toEqual([3, 2]);
      expect(t.state.target).toBe(2);
      t.link.dispose();
    });

    it('random picks after each send, and only then; a player out is left at once', async () => {
      const rolls = [0, 0.99, 0.5, 0.99];
      const t = setup({ win: 'score', random: () => rolls.shift() ?? 0 });
      t.f.now = 100;
      t.link.pump(); // roll 0: slot 0
      t.link.pump();
      expect(t.f.targets).toEqual([0]);
      t.state.sends.push(send(1, 0));
      t.link.pump(); // roll 0.99: slot 3
      t.link.pump();
      expect(t.f.targets).toEqual([0, 3]);
      t.answer([], ['d']);
      await t.link.poll();
      t.link.pump(); // d is out: chosen again from a and c with the same roll
      expect(t.f.targets).toEqual([0, 3, 2]);
      t.link.pump();
      expect(t.f.targets).toEqual([0, 3, 2]);
      t.link.dispose();
    });

    it('the first target is retried until the clock starts takes it', () => {
      const t = setup({ win: 'score', random: () => 0.99 });
      t.link.pump();
      t.link.pump();
      expect(t.state.target).toBe(2); // the default; the control ignored the calls
      t.f.now = 0;
      t.link.pump();
      t.link.pump();
      expect(t.state.target).toBe(3);
      expect(t.f.targets).toEqual([3, 3, 3]);
      t.link.dispose();
    });

    it('attackers follows the row with the latest atMs in the latest fetch, else random', async () => {
      const t = setup({ win: 'score', random: () => 0 });
      t.f.now = 100;
      t.link.setMode('attackers');
      t.answer([row('a', 1, 500), row('d', 1, 900), row('c', 1, 700)]);
      await t.link.poll();
      t.link.pump();
      expect(t.state.target).toBe(3);
      t.answer([]);
      await t.link.poll();
      t.link.pump();
      expect(t.state.target).toBe(0); // no attacker: random
      t.link.dispose();
    });

    it('knockout: leader and weakest read live hp; a live ko is skipped', () => {
      const t = setup({ random: () => 0 });
      t.f.now = 100;
      t.live.liveArcade = new Map<string, LiveArcade>([
        ['a', { hp: 30, ko: false }],
        ['c', { hp: 80, ko: false }],
        ['d', { hp: 0, ko: true }],
      ]);
      t.link.setMode('weakest');
      expect(t.state.target).toBe(0);
      t.link.setMode('leader');
      expect(t.state.target).toBe(2);
      expect(t.link.mode).toBe('leader');
      t.link.dispose();
    });

    it('a live ko hides a player for at most KO_TRUST_MS, once per player; a read listing them out hides them for good', async () => {
      expect(KO_TRUST_MS).toBe(3000);
      let now = 50_000;
      const t = setup({ clock: () => now });
      t.f.now = 100;
      const arc = (cKo: boolean) =>
        new Map<string, LiveArcade>([
          ['a', { hp: 30, ko: false }],
          ['c', { hp: 80, ko: cKo }],
          ['d', { hp: 50, ko: false }],
        ]);
      // any member can broadcast a ko for c: the leader (most hp) skips c while it is trusted
      t.live.liveArcade = arc(true);
      t.link.setMode('leader');
      expect(t.state.target).toBe(3);
      now += KO_TRUST_MS - 1;
      t.link.pump();
      expect(t.state.target).toBe(3);
      now += 1;
      t.link.pump();
      expect(t.state.target).toBe(2);
      // c's own broadcast clears it, and a fresh forged ko gains nothing: each player's trust is spent once
      t.live.liveArcade = arc(false);
      t.link.pump();
      t.live.liveArcade = arc(true);
      now += 500;
      t.link.pump();
      expect(t.state.target).toBe(2);
      // room_arcade's out (stored results) is permanent, whatever the live data says
      t.answer([], ['c']);
      await t.link.poll();
      t.link.pump();
      expect(t.state.target).toBe(3);
      t.live.liveArcade = arc(false);
      now += 60_000;
      t.link.pump();
      t.link.setMode('leader');
      expect(t.state.target).toBe(3);
      t.link.dispose();
    });

    it('a live ko on a player already out never starts a trust window that ends', async () => {
      let now = 0;
      const t = setup({ clock: () => now });
      t.f.now = 100;
      t.answer([], ['c']);
      await t.link.poll();
      t.live.liveArcade = new Map<string, LiveArcade>([
        ['a', { hp: 30, ko: false }],
        ['c', { hp: 0, ko: true }],
        ['d', { hp: 50, ko: false }],
      ]);
      t.link.setMode('leader');
      expect(t.state.target).toBe(3);
      now += 10 * KO_TRUST_MS;
      t.link.pump();
      expect(t.state.target).toBe(3);
      t.link.dispose();
    });

    it('1v1: no target event in any mode', () => {
      const t = setup({ roster: ['me', 'b'], random: () => 0.7 });
      t.f.now = 100;
      for (const m of ['random', 'leader', 'attackers', 'weakest'] as const) {
        t.link.setMode(m);
        t.link.pump();
      }
      t.state.sends.push(send(1, 1));
      t.link.pump();
      expect(t.f.targets).toEqual([]);
      expect(t.posted()).toEqual([['b', 1]]);
      t.link.dispose();
    });

    it('no target call once knocked out or stopped', () => {
      const t = setup({ random: () => 0 });
      t.f.now = 100;
      t.state.over = true;
      t.link.pump();
      t.link.setMode('leader');
      expect(t.f.targets).toEqual([]);
      t.link.dispose();
    });
  });

  describe('own live data', () => {
    it('onSelf reports hp (knockout) and ko when they change', () => {
      const t = setup();
      t.link.pump();
      t.link.pump();
      expect(t.selfs).toEqual([{ hp: 100, ko: false }]);
      t.state.health = 72.4;
      t.link.pump();
      t.state.health = 72.1;
      t.link.pump();
      t.state.health = 0;
      t.state.over = true;
      t.link.pump();
      expect(t.selfs).toEqual([
        { hp: 100, ko: false },
        { hp: 73, ko: false },
        { hp: 0, ko: true },
      ]);
      t.link.dispose();

      const s = setup({ win: 'score' });
      s.link.pump();
      expect(s.selfs).toEqual([{ ko: false }]);
      s.link.dispose();
    });

    it('liveArcadeOf: hp only in knockout, whole and never 0 while alive', () => {
      expect(liveArcadeOf({ health: 0.2, over: false }, 'knockout')).toEqual({ hp: 1, ko: false });
      expect(liveArcadeOf({ health: 0, over: true }, 'knockout')).toEqual({ hp: 0, ko: true });
      expect(liveArcadeOf({ health: 100, over: false }, 'score')).toEqual({ ko: false });
    });
  });

  describe('timers and disposal', () => {
    it('start pumps every 100 ms, and polls every 1500 ms once the clock runs', async () => {
      expect(PUMP_MS).toBe(100);
      expect(ARCADE_POLL_MS).toBe(1500);
      const t = setup();
      t.link.start();
      await vi.advanceTimersByTimeAsync(3000);
      expect(t.backend.roomArcade).not.toHaveBeenCalled(); // the countdown: no rows can exist yet
      t.f.now = 0;
      await vi.advanceTimersByTimeAsync(1500);
      expect(t.backend.roomArcade).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1500);
      expect(t.backend.roomArcade).toHaveBeenCalledTimes(2);
      t.state.sends.push(send(1, 0));
      await vi.advanceTimersByTimeAsync(100);
      expect(t.attacks).toHaveLength(1);
      t.link.dispose();
      await vi.advanceTimersByTimeAsync(10000);
      expect(t.backend.roomArcade).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('start reads at once when the clock already runs (a late lock-in), with no timer advanced', async () => {
      const t = setup();
      t.f.now = 9000;
      t.answer([row('a', 1, 3000)]);
      t.link.start();
      expect(t.backend.roomArcade).toHaveBeenCalledTimes(1);
      await flush();
      expect(t.f.logged).toEqual([{ from: 0, seq: 1, kind: 'tiny', level: 1, sentMs: 10 }]);
      t.link.dispose();
    });

    it('a dispose mid-poll ignores the answer; mid-send it posts nothing more; a pending settle resolves', async () => {
      const t = setup();
      t.f.now = 10000;
      const read = deferred<ArcadeRes>();
      t.backend.roomArcade.mockImplementationOnce(() => read.p);
      const polled = t.link.poll();
      t.state.sends.push(send(1, 0), send(2, 2));
      t.link.pump();
      const targets = t.f.targets.length;
      const selfs = t.selfs.length;
      let settled = false;
      void t.link.settle().then(() => {
        settled = true;
      });
      t.link.dispose();
      await flush();
      expect(settled).toBe(true);
      read.resolve({ ok: true, data: { attacks: [row('a', 1)], out: ['a', 'c', 'd'] } });
      await polled;
      await t.settleSend(0);
      expect(t.f.fed).toHaveLength(0);
      expect(t.outs).toHaveLength(0);
      expect(t.f.stops).toBe(0);
      expect(t.attacks).toHaveLength(1);
      // every later call is a no-op
      t.link.pump();
      t.link.setMode('leader');
      await t.link.poll();
      await t.link.settle();
      expect(t.backend.roomArcade).toHaveBeenCalledTimes(1);
      expect(t.f.targets).toHaveLength(targets);
      expect(t.selfs).toHaveLength(selfs);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
