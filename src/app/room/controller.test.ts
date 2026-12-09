import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, RoomStateRes } from '../../account/backend';
import type { RoomBus, RoomBusHandlers } from '../../rooms/bus';
import { ClockSync } from '../../rooms/clock';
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
    members: [ME, 'b'].map((userId, i) => ({ userId, handle: userId, avatarUrl: null, readyAt: null, watching: false, joinedAt: i, seenAt: NOW })),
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
    now: () => Date.now(),
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (t) => clearTimeout(t),
    emit: (v) => views.push(v),
  });
  const view = () => views.at(-1)!;
  return { ctl, backend, buses, store, listeners, view, locks };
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

  it('a member subscribes after the in read, pings seen every 20 s and reads on a nudge', async () => {
    const t = setup([inState()]);
    t.ctl.start();
    await flush();
    expect(t.buses).toHaveLength(1);
    expect(t.store.get(roomMarkerKey('K7QX'))).toBe('1');
    t.buses[0].h!.status(true);
    t.buses[0].h!.presence([ME, 'b']);
    expect([...t.view().online]).toEqual([ME, 'b']);
    await vi.advanceTimersByTimeAsync(40000);
    expect(t.backend.roomAct.mock.calls.filter((c) => (c as unknown[])[1] && ((c as unknown[])[1] as { kind: string }).kind === 'seen')).toHaveLength(2);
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
    expect(t.store.has(roomMarkerKey('K7QX'))).toBe(false);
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
    expect(t.view().liveOff).toBe(false);
    const up = t.backend.roomState.mock.calls.length;
    await vi.advanceTimersByTimeAsync(19000);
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

  it('a reload of a member who left by pagehide rejoins once; leave by hand clears the marker', async () => {
    const answers = [outside(false), inState()];
    const t = setup(answers);
    t.store.set(roomMarkerKey('K7QX'), '1');
    t.ctl.start();
    await flush();
    await flush();
    expect(t.backend.roomJoin).toHaveBeenCalledTimes(1);
    expect(t.view().read).toMatchObject({ kind: 'in' });
    expect(t.buses).toHaveLength(1);

    t.listeners.get('pagehide')!(new Event('pagehide'));
    expect(t.backend.roomAct).toHaveBeenLastCalledWith('K7QX', { kind: 'leave' }, { keepalive: true });
    expect(t.buses[0].closed).toBe(true);
    expect(t.store.get(roomMarkerKey('K7QX'))).toBe('1');

    await t.ctl.act({ kind: 'leave' });
    expect(t.store.has(roomMarkerKey('K7QX'))).toBe(false);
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
});
