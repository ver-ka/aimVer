import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, RoomStateRes } from '../../account/backend';
import type { RoomBus, RoomBusHandlers } from '../../rooms/bus';
import { ClockSync } from '../../rooms/clock';
import { FakeBackend } from '../../account/fake/backend';
import { PROVIDER_USERS } from '../../account/fake/state';
import { resolveRoomSettings } from '../../rooms/settings';
import type { RoomRoundView, RoomState } from '../../rooms/state';
import { RoomController, roomMarkerKey, type RoomView } from './controller';

const ME = 'me';
const NOW = 1_000_000_000;

function settings() {
  const s = resolveRoomSettings({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' }, '2026-12-09');
  if (s === null || s === 'one_drill') throw new Error('settings');
  return s;
}

function inState(round: RoomRoundView | null = null): RoomStateRes {
  const state: RoomState = {
    id: 'room-1',
    code: 'K7QX',
    host: ME,
    public: false,
    locked: false,
    settings: settings(),
    match: 1,
    phase: round === null ? 'lobby' : round.closed ? 'between' : 'round',
    members: [ME, 'b'].map((userId, i) => ({ userId, handle: userId, avatarUrl: null, nameColour: null, readyAt: null, watching: false, joinedAt: i, seenAt: NOW })),
    round,
    results: [],
    now: Date.now(),
  };
  return { ok: true, data: { kind: 'in', state } };
}

const openRound = (n: number, roster = [ME, 'b']): RoomRoundView => ({
  round: n, match: 1, config: settings().config, seed: 1, twist: null, goAt: Date.now() + 5000, deadline: Date.now() + 55000, roster, closed: false,
});

const outside = (kicked: boolean): RoomStateRes => ({
  ok: true,
  data: { kind: 'outside', kicked, peek: { code: 'K7QX', settings: settings(), players: 2, phase: 'lobby', public: false, locked: false } },
});

class StubBus implements RoomBus {
  h: RoomBusHandlers | null = null;
  closed = false;
  sent: [string, Record<string, unknown>][] = [];
  subscribe(_roomId: string, _uid: string, h: RoomBusHandlers): void {
    this.h = h;
  }
  send(event: 'live' | 'react', payload: Record<string, unknown>): void {
    this.sent.push([event, payload]);
  }
  close(): void {
    this.closed = true;
  }
}

/** A Web Locks stand-in with `ifAvailable` and `steal`. */
class StubLocks {
  holder: { abort: (e: unknown) => void } | null = null;
  request(_name: string, opts: LockOptions, cb: LockGrantedCallback<unknown>): Promise<unknown> {
    if (opts.ifAvailable && this.holder !== null) return Promise.resolve(cb(null));
    if (opts.steal && this.holder !== null) this.holder.abort(new DOMException('stolen', 'AbortError'));
    return new Promise((resolve, reject) => {
      const me = { abort: reject };
      this.holder = me;
      Promise.resolve(cb({ name: _name, mode: 'exclusive' } as Lock)).then(() => {
        if (this.holder === me) this.holder = null;
        resolve(undefined);
      });
    });
  }
}

function setup(answers: RoomStateRes[] | (() => RoomStateRes), locks: StubLocks | null = new StubLocks()) {
  const buses: StubBus[] = [];
  const store = new Map<string, string>();
  const listeners = new Map<string, (e: Event) => void>();
  const docListeners = new Map<string, (e: Event) => void>();
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: ((t: string, f: (e: Event) => void) => docListeners.set(t, f)) as Document['addEventListener'],
    removeEventListener: ((t: string) => docListeners.delete(t)) as Document['removeEventListener'],
  };
  const next = typeof answers === 'function' ? answers : () => (answers.length > 1 ? answers.shift()! : answers[0]);
  const backend = {
    roomState: vi.fn(async () => next()),
    roomAct: vi.fn(async () => ({ ok: true as const, data: null })),
    roomJoin: vi.fn(async () => ({ ok: true as const, data: { id: 'room-1' } })),
    roomSubmit: vi.fn(async () => ({ ok: true as const, data: { status: 'dnf' as const } })),
    roomBus: vi.fn(() => {
      const b = new StubBus();
      buses.push(b);
      return b;
    }),
  };
  const views: RoomView[] = [];
  const attacked = vi.fn();
  const ctl = new RoomController({
    backend: backend as unknown as Backend,
    code: 'K7QX',
    me: ME,
    clock: new ClockSync(),
    locks: locks as unknown as Pick<LockManager, 'request'> | null,
    session: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    win: {
      addEventListener: ((t: string, f: (e: Event) => void) => listeners.set(t, f)) as Window['addEventListener'],
      removeEventListener: ((t: string) => listeners.delete(t)) as Window['removeEventListener'],
    },
    doc,
    now: () => Date.now(),
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (t) => clearTimeout(t),
    emit: (v) => views.push(v),
    attacked,
  });
  const view = () => views.at(-1)!;
  return { ctl, backend, buses, store, listeners, docListeners, doc, view, locks, attacked };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('RoomController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('a visitor outside is read once: no bus, no poll, no ping', async () => {
    const t = setup([outside(false)]);
    t.ctl.start();
    await flush();
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.view().read).toMatchObject({ kind: 'outside' });
    expect(t.backend.roomState).toHaveBeenCalledTimes(1);
    expect(t.backend.roomBus).not.toHaveBeenCalled();
    expect(t.backend.roomAct).not.toHaveBeenCalled();
    t.ctl.stop();
  });

  it('too_fast and banned are shown and never read again', async () => {
    const t = setup([{ ok: false, error: 'too_fast' }]);
    t.ctl.start();
    await vi.advanceTimersByTimeAsync(60000);
    expect(t.view().read).toBe('too_fast');
    expect(t.backend.roomState).toHaveBeenCalledTimes(1);
    t.ctl.stop();
  });

  it('a member subscribes after the in read, reads every 20 s (the seen ping) and reads on a nudge', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    expect(t.buses).toHaveLength(1);
    expect(t.store.get(roomMarkerKey('K7QX', ME))).toBe('1');
    t.buses[0].h!.status(true);
    t.buses[0].h!.presence([ME, 'b']);
    expect([...t.view().online]).toEqual([ME, 'b']);
    await flush();
    const before = t.backend.roomState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(40000);
    expect(t.backend.roomState).toHaveBeenCalledTimes(before + 2);
    expect(t.backend.roomAct).not.toHaveBeenCalled();
    const reads = t.backend.roomState.mock.calls.length;
    t.buses[0].h!.nudge();
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 1);
    t.ctl.stop();
    expect(t.buses[0].closed).toBe(true);
  });

  it('a second tab of the player shows otherTab, never subscribes or pings, and use here takes over', async () => {
    const locks = new StubLocks();
    const first = setup([inState()], locks);
    first.ctl.start();
    await flush();
    const second = setup([inState()], locks);
    second.ctl.start();
    await vi.advanceTimersByTimeAsync(30000);
    expect(second.view().otherTab).toBe(true);
    expect(second.backend.roomBus).not.toHaveBeenCalled();
    expect(second.backend.roomAct).not.toHaveBeenCalled();
    second.listeners.get('pagehide')!(new Event('pagehide'));
    expect(second.backend.roomAct).not.toHaveBeenCalled();

    second.ctl.useHere();
    await flush();
    expect(second.view().otherTab).toBe(false);
    expect(second.backend.roomBus).toHaveBeenCalledTimes(1);
    expect(first.view().otherTab).toBe(true);
    expect(first.buses[0].closed).toBe(true);
    first.ctl.stop();
    second.ctl.stop();
  });

  it('a second tab never forfeits the round the first tab is playing', async () => {
    const locks = new StubLocks();
    const first = setup([inState()], locks);
    first.ctl.start();
    await flush();
    const second = setup([inState(openRound(1))], locks);
    second.ctl.start();
    await vi.advanceTimersByTimeAsync(10000);
    second.ctl.refresh();
    await flush();
    expect(second.view().otherTab).toBe(true);
    expect(second.backend.roomSubmit).not.toHaveBeenCalled();
    first.ctl.stop();
    second.ctl.stop();
  });

  it('a kick closes the bus and never resubscribes', async () => {
    const answers = [inState(), outside(true)];
    const t = setup(answers);
    t.ctl.start();
    await flush();
    t.buses[0].h!.status(true);
    t.buses[0].h!.nudge();
    await flush();
    expect(t.view().read).toMatchObject({ kind: 'outside', kicked: true });
    expect(t.buses[0].closed).toBe(true);
    expect(t.store.has(roomMarkerKey('K7QX', ME))).toBe(false);
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.buses).toHaveLength(1);
    expect(t.backend.roomJoin).not.toHaveBeenCalled();
    t.ctl.stop();
  });

  it('a subscription that never comes up is tried again with a backoff, and the page polls meanwhile', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    t.buses[0].h!.status(false);
    expect(t.view().liveOff).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.buses).toHaveLength(2);
    t.buses[1].h!.status(false);
    await vi.advanceTimersByTimeAsync(4000);
    expect(t.buses).toHaveLength(3);
    const before = t.backend.roomState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(7000); // 13 s after the first subscribe
    expect(t.backend.roomState.mock.calls.length).toBeGreaterThan(before);
    t.buses[2].h!.status(true);
    t.buses[2].h!.presence([ME, 'b']); // everyone here: no slow read
    expect(t.view().liveOff).toBe(false);
    const up = t.backend.roomState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000); // up to the 20 s read (the seen ping)
    expect(t.backend.roomState.mock.calls.length).toBe(up);
    expect(t.buses).toHaveLength(3);
    t.ctl.stop();
  });

  it('a round already open at the first in read is forfeited once', async () => {
    const t = setup([inState(openRound(2))]);
    t.ctl.start();
    await flush();
    t.buses[0].h!.nudge();
    await flush();
    expect(t.backend.roomSubmit).toHaveBeenCalledTimes(1);
    expect(t.backend.roomSubmit).toHaveBeenCalledWith('K7QX', 2, 'forfeit');
    expect(t.view().forfeited).toBe(2);
    t.ctl.stop();
  });

  it('a round that opens while the page is open is never forfeited', async () => {
    const answers = [inState(), inState(openRound(1))];
    const t = setup(answers);
    t.ctl.start();
    await flush();
    t.buses[0].h!.nudge();
    await flush();
    t.buses[0].h!.nudge();
    await flush();
    expect(t.view().read).toMatchObject({ kind: 'in', state: { phase: 'round' } });
    expect(t.backend.roomSubmit).not.toHaveBeenCalled();
    expect(t.view().forfeited).toBeNull();
    t.ctl.stop();
  });

  it('a member the server removed rejoins once by the marker; leave by hand clears the marker', async () => {
    const answers = [outside(false), inState()];
    const t = setup(answers);
    t.store.set(roomMarkerKey('K7QX', ME), '1');
    t.ctl.start();
    await flush();
    await flush();
    expect(t.backend.roomJoin).toHaveBeenCalledTimes(1);
    expect(t.view().read).toMatchObject({ kind: 'in' });
    expect(t.buses).toHaveLength(1);

    await t.ctl.act({ kind: 'leave' });
    expect(t.store.has(roomMarkerKey('K7QX', ME))).toBe(false);
    // The schedule stops with the leave: no ping and no poll afterwards.
    const calls = t.backend.roomAct.mock.calls.length;
    const reads = t.backend.roomState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.backend.roomAct).toHaveBeenCalledTimes(calls);
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads);
    expect(vi.getTimerCount()).toBe(0);
    t.ctl.stop();
  });

  it('the marker is the player\'s: another account on the tab is not rejoined', async () => {
    const t = setup([outside(false)]);
    t.store.set(roomMarkerKey('K7QX', 'someone-else'), '1');
    t.ctl.start();
    await flush();
    await flush();
    expect(t.backend.roomJoin).not.toHaveBeenCalled();
    t.ctl.stop();
  });

  it('a refused rejoin clears the marker; an offline one keeps it; a second outside read does not rejoin again', async () => {
    const refused = setup([outside(false)]);
    refused.store.set(roomMarkerKey('K7QX', ME), '1');
    refused.backend.roomJoin.mockResolvedValueOnce({ ok: false, error: 'locked' } as never);
    refused.ctl.start();
    await flush();
    await flush();
    expect(refused.store.has(roomMarkerKey('K7QX', ME))).toBe(false);
    refused.ctl.stop();

    const off = setup([outside(false)]);
    off.store.set(roomMarkerKey('K7QX', ME), '1');
    off.backend.roomJoin.mockResolvedValueOnce({ ok: false, error: 'offline' } as never);
    off.ctl.start();
    await flush();
    await flush();
    expect(off.store.get(roomMarkerKey('K7QX', ME))).toBe('1');
    off.ctl.refresh();
    await flush();
    expect(off.backend.roomJoin).toHaveBeenCalledTimes(1);
    off.ctl.stop();
  });

  it('pagehide in the lobby sends nothing', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    t.listeners.get('pagehide')!(new Event('pagehide'));
    expect(t.backend.roomAct).not.toHaveBeenCalled();
    expect(t.backend.roomSubmit).not.toHaveBeenCalled();
    t.ctl.stop();
  });

  it('pagehide mid-round on the roster with no result sends one keepalive forfeit, synchronously, and no leave', async () => {
    const t = setup([inState(), inState(openRound(1))]);
    t.ctl.start();
    await flush();
    t.buses[0].h!.nudge();
    await flush();
    t.listeners.get('pagehide')!(new Event('pagehide'));
    // No await between the event and the call.
    expect(t.backend.roomSubmit).toHaveBeenCalledTimes(1);
    expect(t.backend.roomSubmit).toHaveBeenCalledWith('K7QX', 1, 'forfeit', { keepalive: true });
    t.listeners.get('pagehide')!(new Event('pagehide'));
    expect(t.backend.roomSubmit).toHaveBeenCalledTimes(1);
    expect(t.backend.roomAct).not.toHaveBeenCalledWith('K7QX', { kind: 'leave' });
    t.ctl.stop();
  });

  it('pagehide sends nothing once the round has a result of this tab, or for a watcher', async () => {
    const done = setup([inState(), inState(openRound(1))]);
    done.ctl.start();
    await flush();
    done.buses[0].h!.nudge();
    await flush();
    done.ctl.roundDone(1);
    done.listeners.get('pagehide')!(new Event('pagehide'));
    expect(done.backend.roomSubmit).not.toHaveBeenCalled();
    done.ctl.stop();

    const watcher = setup([inState(), inState(openRound(1, ['b', 'c']))]);
    watcher.ctl.start();
    await flush();
    watcher.buses[0].h!.nudge();
    await flush();
    watcher.listeners.get('pagehide')!(new Event('pagehide'));
    expect(watcher.backend.roomSubmit).not.toHaveBeenCalled();
    watcher.ctl.stop();
  });

  it('a reload rule forfeit is not sent again on pagehide, and a dnf already stored still marks it forfeited', async () => {
    const t = setup([inState(openRound(2))]);
    t.backend.roomSubmit.mockResolvedValueOnce({ ok: true, data: { status: 'dnf' } });
    t.ctl.start();
    await flush();
    expect(t.view().forfeited).toBe(2);
    t.listeners.get('pagehide')!(new Event('pagehide'));
    expect(t.backend.roomSubmit).toHaveBeenCalledTimes(1);
    t.ctl.stop();
  });

  it('a tab without the lock sends nothing on pagehide mid-round', async () => {
    const locks = new StubLocks();
    const first = setup([inState()], locks);
    first.ctl.start();
    await flush();
    const second = setup([inState(openRound(1))], locks);
    second.ctl.start();
    await flush();
    second.listeners.get('pagehide')!(new Event('pagehide'));
    expect(second.backend.roomSubmit).not.toHaveBeenCalled();
    expect(second.backend.roomAct).not.toHaveBeenCalled();
    first.ctl.stop();
    second.ctl.stop();
  });

  it('reads once when the bus comes up, and once when it is back after a short drop', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    const before = t.backend.roomState.mock.calls.length;
    // A nudge sent before SUBSCRIBED is lost; the read at status(true) catches it.
    t.buses[0].h!.status(true);
    t.buses[0].h!.presence([ME, 'b']);
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(before + 1);
    expect(t.view().busUp).toBe(true);
    t.buses[0].h!.status(false);
    expect(t.view().busUp).toBe(false);
    // The drop itself reads once (fresh seenAt for the fallback), then nothing until it is back.
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.backend.roomState).toHaveBeenCalledTimes(before + 2);
    t.buses[0].h!.status(true);
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(before + 3);
    expect(t.buses).toHaveLength(1);
    t.ctl.stop();
  });

  it('down after being up: no resubscribe within 30 s; still down at 30 s, a fresh subscribe and then the backoff; up stops it and reads once', async () => {
    const back = setup([inState()]);
    back.ctl.start();
    await flush();
    back.buses[0].h!.status(true);
    await flush();
    back.buses[0].h!.status(false);
    await vi.advanceTimersByTimeAsync(29000);
    back.buses[0].h!.status(true);
    await vi.advanceTimersByTimeAsync(60000);
    expect(back.buses).toHaveLength(1);
    back.ctl.stop();

    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    t.buses[0].h!.status(true);
    await flush();
    t.buses[0].h!.status(false);
    await vi.advanceTimersByTimeAsync(29999);
    expect(t.buses).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.buses).toHaveLength(2);
    t.buses[1].h!.status(false);
    await vi.advanceTimersByTimeAsync(1999);
    expect(t.buses).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.buses).toHaveLength(3);
    t.buses[2].h!.status(false);
    await vi.advanceTimersByTimeAsync(4000);
    expect(t.buses).toHaveLength(4);
    const reads = t.backend.roomState.mock.calls.length;
    t.buses[3].h!.status(true);
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 1);
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.buses).toHaveLength(4);
    t.ctl.stop();
  });

  it('the slow read: none while every member is in presence, every 10 s while one is missing, gone when they appear', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    const h = t.buses[0].h!;
    h.status(true);
    h.presence([ME, 'b']);
    await flush();
    let reads = t.backend.roomState.mock.calls.length;
    // only the 20 s reads (the seen ping): at 20, 40 and 60 s
    await vi.advanceTimersByTimeAsync(60000);
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 3);
    h.presence([ME]);
    reads = t.backend.roomState.mock.calls.length;
    // the slow read at 70, 80 and 90 s, and the 20 s read at 80 s
    await vi.advanceTimersByTimeAsync(30000);
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 4);
    h.presence([ME, 'b']);
    reads = t.backend.roomState.mock.calls.length;
    // only the 20 s reads again: 100, 120 and 140 s
    await vi.advanceTimersByTimeAsync(60000);
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 3);
    t.ctl.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the bus going down after up reads once at once, drops the slow read, and polls after 10 s', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    const h = t.buses[0].h!;
    h.status(true);
    h.presence([ME]);
    await flush();
    const reads = t.backend.roomState.mock.calls.length;
    h.status(false);
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 1);
    h.status(false); // a second report while down: no second read
    await vi.advanceTimersByTimeAsync(12000);
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 2);
    t.ctl.stop();
  });

  it('a kick or a leave clears the slow read', async () => {
    const kicked = setup([inState(), inState(), outside(true)]);
    kicked.ctl.start();
    await flush();
    kicked.buses[0].h!.status(true);
    kicked.buses[0].h!.presence([ME]);
    await flush();
    kicked.buses[0].h!.nudge();
    await flush();
    await vi.advanceTimersByTimeAsync(60000);
    expect(kicked.backend.roomState).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    kicked.ctl.stop();

    const left = setup([inState()]);
    left.ctl.start();
    await flush();
    left.buses[0].h!.status(true);
    left.buses[0].h!.presence([ME]);
    await flush();
    await left.ctl.act({ kind: 'leave' });
    const reads = left.backend.roomState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(left.backend.roomState).toHaveBeenCalledTimes(reads);
    expect(vi.getTimerCount()).toBe(0);
    left.ctl.stop();
  });

  it('a kick stops the schedule', async () => {
    const t = setup([inState(), outside(true)]);
    t.ctl.start();
    await flush();
    t.buses[0].h!.nudge();
    await flush();
    await vi.advanceTimersByTimeAsync(60000);
    expect(t.backend.roomAct).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    t.ctl.stop();
  });

  it('no read goes out after stop, even one queued', async () => {
    let answer: (r: RoomStateRes) => void = () => {};
    const t = setup(() => inState());
    t.backend.roomState.mockImplementationOnce(() => new Promise<RoomStateRes>((r) => (answer = r)));
    t.ctl.start();
    t.ctl.refresh(); // queued behind the first
    t.ctl.stop();
    answer(inState());
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(1);
  });

  it('back to visible: the lock holder reads at once (room_state marks it seen)', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    const reads = t.backend.roomState.mock.calls.length;
    t.doc.visibilityState = 'hidden';
    t.docListeners.get('visibilitychange')!(new Event('visibilitychange'));
    await flush();
    expect(t.backend.roomAct).not.toHaveBeenCalled();
    t.doc.visibilityState = 'visible';
    t.docListeners.get('visibilitychange')!(new Event('visibilitychange'));
    await flush();
    expect(t.backend.roomAct).not.toHaveBeenCalled();
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 1);
    t.ctl.stop();
  });

  it('pageshow from the back-forward cache reads', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    const reads = t.backend.roomState.mock.calls.length;
    t.listeners.get('pageshow')!(Object.assign(new Event('pageshow'), { persisted: true }));
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 1);
    t.ctl.stop();
  });

  it("a member call's not_found ends the room; not_member reads again", async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    t.backend.roomAct.mockResolvedValueOnce({ ok: false, error: 'not_member' } as never);
    const reads = t.backend.roomState.mock.calls.length;
    await t.ctl.act({ kind: 'ready', on: true });
    await flush();
    expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 1);
    t.backend.roomAct.mockResolvedValueOnce({ ok: false, error: 'not_found' } as never);
    await t.ctl.act({ kind: 'ready', on: true });
    expect(t.view().read).toEqual({ kind: 'none' });
    expect(t.buses.every((b) => b.closed)).toBe(true);
    expect(await t.ctl.act({ kind: 'seen' })).toEqual({ ok: false, error: 'not_found' });
    t.ctl.stop();
  });

  it('live scores pass the roster filter, and live and react messages go out on the bus', async () => {
    const t = setup([inState(openRound(1))]);
    // The page was open before the round: note a lobby read first.
    t.backend.roomState.mockResolvedValueOnce(inState());
    t.ctl.start();
    await flush();
    t.buses[0].h!.nudge();
    await flush();
    const h = t.buses[0].h!;
    h.live({ uid: 'b', round: 1, score: 300 });
    h.live({ uid: 'x', round: 1, score: 900 });
    h.live({ uid: 'b', round: 2, score: 900 });
    expect([...t.view().live]).toEqual([['b', 300]]);
    t.ctl.sendLive(120);
    t.ctl.sendReact('gg');
    t.ctl.sendReact('nice'); // within 2 s of the last: dropped
    expect(t.buses[0].sent).toEqual([['live', { uid: ME, round: 1, score: 120 }], ['react', { uid: ME, r: 'gg' }]]);
    h.react({ uid: 'b', r: 'glhf' });
    expect(t.view().reactions.get('b')?.r).toBe('glhf');
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.view().reactions.size).toBe(0);
    t.ctl.stop();
  });

  describe('the final fix wave', () => {
    it('a failed first read is read again on the backoff until it answers; the page leaves failed by itself', async () => {
      const failed: RoomStateRes = { ok: false, error: 'failed' };
      const offline: RoomStateRes = { ok: false, error: 'offline' };
      const t = setup([failed, offline, failed, inState()]);
      t.ctl.start();
      await flush();
      expect(t.view().read).toBe('failed');
      expect(t.backend.roomState).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1999);
      expect(t.backend.roomState).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.backend.roomState).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(4000);
      expect(t.backend.roomState).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(8000);
      expect(t.backend.roomState).toHaveBeenCalledTimes(4);
      expect(t.view().read).toMatchObject({ kind: 'in' });
      t.ctl.stop();
    });

    it('the first-read backoff doubles to 30 s; too_fast and banned are never retried; a failure after an answer keeps the last', async () => {
      const t = setup(() => ({ ok: false, error: 'failed' }));
      t.ctl.start();
      await flush();
      await vi.advanceTimersByTimeAsync(2000 + 4000 + 8000 + 16000 + 30000);
      expect(t.backend.roomState).toHaveBeenCalledTimes(6);
      await vi.advanceTimersByTimeAsync(29999);
      expect(t.backend.roomState).toHaveBeenCalledTimes(6);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.backend.roomState).toHaveBeenCalledTimes(7);
      t.ctl.stop();
      for (const error of ['too_fast', 'banned'] as const) {
        const u = setup([{ ok: false, error }]);
        u.ctl.start();
        await flush();
        await vi.advanceTimersByTimeAsync(120000);
        expect(u.backend.roomState).toHaveBeenCalledTimes(1);
        u.ctl.stop();
      }
      const v = setup([outside(false), { ok: false, error: 'failed' }]);
      v.ctl.start();
      await flush();
      v.ctl.refresh();
      await flush();
      await vi.advanceTimersByTimeAsync(120000);
      expect(v.backend.roomState).toHaveBeenCalledTimes(2);
      expect(v.view().read).toMatchObject({ kind: 'outside' });
      v.ctl.stop();
    });

    it('nudges read at most once a second, and the last nudge always reads', async () => {
      const t = setup([inState()]);
      t.ctl.start();
      await flush();
      const h = t.buses[0].h!;
      h.status(true);
      h.presence([ME, 'b']);
      await flush();
      const reads = t.backend.roomState.mock.calls.length;
      for (let i = 0; i < 50; i++) {
        h.nudge();
        await vi.advanceTimersByTimeAsync(20);
      }
      // 1 s of nudges: one read at once, one trailing read for the rest
      await vi.advanceTimersByTimeAsync(1000);
      expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 2);
      // a lone nudge a second later reads at once
      h.nudge();
      await flush();
      expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 3);
      t.ctl.stop();
    });

    it('the 20 s ping is a room read, not a seen call, with the bus up and everyone present', async () => {
      const t = setup([inState()]);
      t.ctl.start();
      await flush();
      const h = t.buses[0].h!;
      h.status(true);
      h.presence([ME, 'b']);
      await flush();
      const reads = t.backend.roomState.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60000);
      expect(t.backend.roomState).toHaveBeenCalledTimes(reads + 3);
      expect(t.backend.roomAct).not.toHaveBeenCalled();
      t.ctl.stop();
    });

    it('a read sent before leave answered sets no marker and restarts nothing', async () => {
      const t = setup([inState()]);
      t.ctl.start();
      await flush();
      let answer!: (r: RoomStateRes) => void;
      t.backend.roomState.mockImplementationOnce(() => new Promise<RoomStateRes>((r) => (answer = r)));
      t.ctl.refresh();
      await flush();
      expect((await t.ctl.act({ kind: 'leave' })).ok).toBe(true);
      expect(t.store.get(roomMarkerKey('K7QX', ME))).toBeUndefined();
      const buses = t.buses.length;
      answer(inState());
      await flush();
      expect(t.store.get(roomMarkerKey('K7QX', ME))).toBeUndefined();
      expect(t.buses).toHaveLength(buses);
      const reads = t.backend.roomState.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60000);
      expect(t.backend.roomState).toHaveBeenCalledTimes(reads);
      t.ctl.stop();
    });

    it('a lock granted after an outside read reads nothing more', async () => {
      const locks = new StubLocks();
      let grant!: () => void;
      const granted = new Promise<void>((r) => (grant = r));
      const real = locks.request.bind(locks);
      locks.request = ((name: string, opts: LockOptions, cb: LockGrantedCallback<unknown>) => granted.then(() => real(name, opts, cb))) as typeof locks.request;
      const t = setup([outside(false)], locks);
      t.ctl.start();
      await flush();
      expect(t.view().read).toMatchObject({ kind: 'outside' });
      grant();
      await flush();
      await vi.advanceTimersByTimeAsync(60000);
      expect(t.backend.roomState).toHaveBeenCalledTimes(1);
      t.ctl.stop();
    });

    it('arcade live messages keep hp and ko per player; an unchanged one emits nothing; a new round starts empty', async () => {
      const t = setup([inState(openRound(1, [ME, 'b', 'c']))]);
      t.backend.roomState.mockResolvedValueOnce(inState());
      t.ctl.start();
      await flush();
      t.buses[0].h!.nudge();
      await flush();
      const h = t.buses[0].h!;
      expect(t.view().liveArcade.size).toBe(0);
      h.live({ uid: 'b', round: 1, score: 300, hp: 80, ko: false });
      h.live({ uid: 'c', round: 1, score: 100 }); // a classic-shaped message: no arcade entry
      expect([...t.view().liveArcade]).toEqual([['b', { hp: 80, ko: false }]]);
      expect([...t.view().live]).toEqual([
        ['b', 300],
        ['c', 100],
      ]);
      // the same score with new hp is a change; the same everything is not
      h.live({ uid: 'b', round: 1, score: 300, hp: 60, ko: false });
      expect(t.view().liveArcade.get('b')).toEqual({ hp: 60, ko: false });
      const n = t.view();
      h.live({ uid: 'b', round: 1, score: 300, hp: 60, ko: false });
      expect(t.view()).toBe(n);
      // a bad field is dropped and the last good one kept
      h.live({ uid: 'b', round: 1, score: 300, hp: NaN, ko: true });
      expect(t.view().liveArcade.get('b')).toEqual({ hp: 60, ko: true });
      h.live({ uid: 'b', round: 1, score: 300, hp: 500, ko: 'yes' });
      expect(t.view().liveArcade.get('b')).toEqual({ hp: 100, ko: true });
      // my own echo and strangers are not kept
      h.live({ uid: ME, round: 1, score: 1, hp: 1, ko: true });
      h.live({ uid: 'x', round: 1, score: 1, hp: 1, ko: true });
      expect([...t.view().liveArcade.keys()]).toEqual(['b']);
      // sendLive carries hp and ko when given, and only then
      t.ctl.sendLive(120, { hp: 55, ko: false });
      t.ctl.sendLive(130, { ko: true });
      t.ctl.sendLive(140);
      expect(t.buses[0].sent).toEqual([
        ['live', { uid: ME, round: 1, score: 120, hp: 55, ko: false }],
        ['live', { uid: ME, round: 1, score: 130, ko: true }],
        ['live', { uid: ME, round: 1, score: 140 }],
      ]);
      // the next round starts with none
      t.backend.roomState.mockResolvedValueOnce(inState(openRound(2, [ME, 'b', 'c'])));
      t.ctl.refresh();
      await flush();
      expect(t.view().liveArcade.size).toBe(0);
      expect(t.view().live.size).toBe(0);
      t.ctl.stop();
    });

    it('an attack ping aimed at me wakes the arcade link; one aimed at another does not', async () => {
      const t = setup([inState(openRound(1))]);
      t.ctl.start();
      await flush();
      const h = t.buses[0].h!;
      h.attack({ to: 'b', from: ME, seq: 1 });
      expect(t.attacked).not.toHaveBeenCalled();
      h.attack({ to: ME, from: 'b', seq: 1 });
      h.attack({ to: ME, from: 'b', seq: 2 });
      expect(t.attacked).toHaveBeenCalledTimes(2);
      // a closed bus's handler is dropped
      t.ctl.stop();
      h.attack({ to: ME, from: 'b', seq: 3 });
      expect(t.attacked).toHaveBeenCalledTimes(2);
    });

    it('an unchanged live score emits nothing; presence counts current members only', async () => {
      const t = setup([inState(openRound(1))]);
      t.backend.roomState.mockResolvedValueOnce(inState());
      t.ctl.start();
      await flush();
      t.buses[0].h!.nudge();
      await flush();
      const h = t.buses[0].h!;
      h.live({ uid: 'b', round: 1, score: 300 });
      const n = t.view();
      h.live({ uid: 'b', round: 1, score: 300 });
      expect(t.view()).toBe(n);
      h.presence([ME, 'b', 'stranger-1', 'stranger-2']);
      expect([...t.view().online].sort()).toEqual([ME, 'b'].sort());
      t.ctl.stop();
    });
  });
});

describe('RoomController on the fake backend', () => {
  it('a host alone in a room who reloads is still in, still host, and the room still open, with no rejoin', async () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    const fake = new FakeBackend(storage);
    await fake.signIn('discord');
    expect((await fake.claimHandle('room_host')).ok).toBe(true);
    const made = await fake.roomCreate({ drill: 'gridshot', durationMs: 15000, twist: null, match: 'one' });
    if (!made.ok) throw new Error(made.error);
    const code = made.data.code;
    const me = PROVIDER_USERS.discord;
    data(await fake.roomAct(code, { kind: 'ready', on: true }));
    const join = vi.spyOn(fake, 'roomJoin');
    const session = new Map<string, string>();
    const page = () => {
      const listeners = new Map<string, (e: Event) => void>();
      const views: RoomView[] = [];
      const ctl = new RoomController({
        backend: fake,
        code,
        me,
        clock: new ClockSync(),
        locks: null,
        session: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => void session.set(k, v), removeItem: (k) => void session.delete(k) },
        win: {
          addEventListener: ((t: string, f: (e: Event) => void) => listeners.set(t, f)) as Window['addEventListener'],
          removeEventListener: ((t: string) => listeners.delete(t)) as Window['removeEventListener'],
        },
        doc: null,
        now: () => Date.now(),
        setTimeout: (f, ms) => setTimeout(f, ms),
        clearTimeout: (t) => clearTimeout(t),
        emit: (v) => views.push(v),
      });
      return { ctl, listeners, views };
    };
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
    };
    const isIn = (v: RoomView | undefined) => v !== undefined && typeof v.read === 'object' && v.read.kind === 'in';

    const first = page();
    first.ctl.start();
    await until(() => isIn(first.views.at(-1)));
    first.listeners.get('pagehide')!(new Event('pagehide'));
    first.ctl.stop();

    const second = page();
    second.ctl.start();
    await until(() => isIn(second.views.at(-1)));
    const read = second.views.at(-1)!.read;
    if (typeof read !== 'object' || read.kind !== 'in') throw new Error('not in');
    expect(read.state.host).toBe(me);
    expect(read.state.members.find((m) => m.userId === me)?.readyAt).not.toBeNull();
    expect(join).not.toHaveBeenCalled();
    second.ctl.stop();
    expect(data(await fake.roomState(code))).toMatchObject({ kind: 'in' });
  });
});

function data<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
