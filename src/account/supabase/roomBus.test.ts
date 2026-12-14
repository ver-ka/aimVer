// The Realtime room bus against a stub client: the channel it asks for, and how it reads the channel's
// statuses, broadcasts and presence. Realtime itself (a real private join, a nudge, presence) is the
// live suite's (src/server/live.test.ts).

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { RoomBusHandlers } from '../../rooms/bus';
import { SupabaseRoomBus } from './roomBus';

const ROOM = '55555555-5555-4555-8555-555555555555';
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '44444444-4444-4444-8444-444444444444';

type Status = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';
type Handler = (msg: { type: string; event: string; payload?: unknown }) => void;

/**
 * A stub channel as realtime-js 2.120 behaves: `presence` bindings throw once it is joining or joined
 * (RealtimeChannel.on), and subscribe does nothing unless it is closed.
 */
function stubChannel(topic: string) {
  const bindings: { type: string; filter: { event: string }; cb: Handler }[] = [];
  let onStatus: ((s: Status, err?: Error) => void) | null = null;
  const presence: Record<string, unknown[]> = {};
  const ch = {
    topic,
    state: 'closed' as 'closed' | 'joining' | 'joined' | 'leaving',
    bindings,
    presence,
    on: vi.fn((type: string, filter: { event: string }, cb: Handler) => {
      if (type === 'presence' && (ch.state === 'joining' || ch.state === 'joined')) throw new Error(`cannot add \`presence\` callbacks for realtime:${topic} after \`subscribe()\`.`);
      bindings.push({ type, filter, cb });
      return ch;
    }),
    subscribe: vi.fn((cb: (s: Status, err?: Error) => void) => {
      if (ch.state !== 'closed') return ch;
      ch.state = 'joining';
      onStatus = cb;
      return ch;
    }),
    track: vi.fn(async () => 'ok'),
    untrack: vi.fn(async () => 'ok'),
    send: vi.fn(async () => 'ok'),
    presenceState: vi.fn(() => presence),
    fire: (s: Status, err?: Error) => {
      if (s === 'SUBSCRIBED') ch.state = 'joined';
      onStatus?.(s, err);
    },
    emit: (type: string, event: string, payload?: unknown) => {
      for (const b of bindings) if (b.type === type && b.filter.event === event) b.cb({ type, event, payload });
    },
  };
  return ch;
}

/**
 * A stub client as realtime-js behaves: `channel(topic)` hands back the channel already on the topic
 * until its removal has finished (it leaves the list once closed). With `hold`, a removal waits for
 * `release()` (a dead socket's leave timing out).
 */
function rig() {
  const channels: ReturnType<typeof stubChannel>[] = [];
  const list: ReturnType<typeof stubChannel>[] = [];
  const order: string[] = [];
  const pending: (() => void)[] = [];
  const control = { hold: false };
  const db = {
    realtime: {
      setAuth: vi.fn(async () => {
        order.push('setAuth');
      }),
    },
    channel: vi.fn((topic: string) => {
      order.push(`channel ${topic}`);
      const there = list.find((c) => c.topic === topic);
      if (there) return there;
      const ch = stubChannel(topic);
      channels.push(ch);
      list.push(ch);
      return ch;
    }),
    // Removing a channel leaves it, then fires its CLOSED and takes it off the list, as supabase-js does.
    removeChannel: vi.fn(async (ch: ReturnType<typeof stubChannel>) => {
      order.push('removeChannel');
      ch.state = 'leaving';
      // The server's acknowledgement of the leave takes a round trip (a task, not a microtask); held, it waits for release().
      if (control.hold) await new Promise<void>((r) => pending.push(r));
      else await new Promise((r) => setTimeout(r, 1));
      ch.state = 'closed';
      list.splice(list.indexOf(ch), 1);
      ch.fire('CLOSED');
      return 'ok';
    }),
  };
  const release = () => {
    control.hold = false;
    for (const r of pending.splice(0)) r();
  };
  const seen: unknown[][] = [];
  const h: RoomBusHandlers = {
    nudge: () => seen.push(['nudge']),
    live: (p) => seen.push(['live', p]),
    react: (p) => seen.push(['react', p]),
    attack: (p) => seen.push(['attack', p]),
    presence: (uids) => seen.push(['presence', uids]),
    status: (up) => seen.push(['status', up]),
  };
  const bus = new SupabaseRoomBus(db as unknown as SupabaseClient);
  /** Another bus on the same client, with its own handlers (as the app takes a fresh bus each subscribe). */
  const another = () => {
    const heard: unknown[][] = [];
    const hh: RoomBusHandlers = {
      nudge: () => heard.push(['nudge']),
      live: (p) => heard.push(['live', p]),
      react: (p) => heard.push(['react', p]),
      attack: (p) => heard.push(['attack', p]),
      presence: (uids) => heard.push(['presence', uids]),
      status: (up) => heard.push(['status', up]),
    };
    return { bus: new SupabaseRoomBus(db as unknown as SupabaseClient), heard, h: hh };
  };
  return { bus, db, channels, seen, h, order, control, release, another, list };
}

const settle = () => new Promise((r) => setTimeout(r, 5));

describe('SupabaseRoomBus', () => {
  it('sets the Realtime token, then joins room:<id> privately, presence keyed by uid, never hearing itself', async () => {
    const { bus, db, h, order } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    expect(order).toEqual(['setAuth', `channel room:${ROOM}`]);
    expect(db.realtime.setAuth).toHaveBeenCalledWith();
    expect(db.channel).toHaveBeenCalledWith(`room:${ROOM}`, { config: { private: true, broadcast: { self: false }, presence: { key: ME } } });
  });

  it('broadcast and presence handlers are wired: nudge, live, react, and the presence sync with its own uid first', async () => {
    const { bus, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    const ch = channels[0];
    expect(ch.bindings.map((b) => [b.type, b.filter])).toEqual([
      ['broadcast', { event: 'nudge' }],
      ['broadcast', { event: 'live' }],
      ['broadcast', { event: 'react' }],
      ['broadcast', { event: 'attack' }],
      ['presence', { event: 'sync' }],
    ]);
    ch.fire('SUBSCRIBED');
    seen.length = 0;
    ch.emit('broadcast', 'nudge', { v: 1 });
    // The payload as sent, unread: the bus vouches for no sender (src/rooms/live.ts filters it).
    ch.emit('broadcast', 'live', { uid: OTHER, round: 1, score: 5 });
    ch.emit('broadcast', 'react', { uid: OTHER, r: 'gg' });
    ch.presence[OTHER] = [{ uid: OTHER }];
    ch.presence[ME] = [{ uid: ME }];
    ch.emit('presence', 'sync');
    expect(seen).toEqual([
      ['nudge'],
      ['live', { uid: OTHER, round: 1, score: 5 }],
      ['react', { uid: OTHER, r: 'gg' }],
      ['presence', [ME, OTHER]],
    ]);
  });

  it('attack is delivered for a well-formed { to, from, seq } only, as { to, from, seq }', async () => {
    const { bus, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    const ch = channels[0];
    ch.fire('SUBSCRIBED');
    seen.length = 0;
    ch.emit('broadcast', 'attack', { to: ME, from: OTHER, seq: 7, extra: true });
    ch.emit('broadcast', 'attack', { to: ME, from: OTHER, seq: 1 });
    ch.emit('broadcast', 'attack', { to: ME, from: OTHER, seq: 1023 });
    for (const bad of [undefined, null, 'x', [], {}, { to: ME, from: OTHER, seq: 0 }, { to: ME, from: OTHER, seq: 1024 }, { to: ME, from: OTHER, seq: 2.5 }, { to: ME, from: OTHER, seq: '2' }, { to: 5, from: OTHER, seq: 2 }, { to: ME, from: null, seq: 2 }, { from: OTHER, seq: 2 }]) {
      ch.emit('broadcast', 'attack', bad);
    }
    expect(seen).toEqual([
      ['attack', { to: ME, from: OTHER, seq: 7 }],
      ['attack', { to: ME, from: OTHER, seq: 1 }],
      ['attack', { to: ME, from: OTHER, seq: 1023 }],
    ]);
  });

  it('SUBSCRIBED tracks { uid } once and reports up; a drop reports down, a rejoin up and tracks again', async () => {
    const { bus, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    const ch = channels[0];
    expect(seen).toEqual([]);
    ch.fire('SUBSCRIBED');
    expect(ch.track).toHaveBeenCalledTimes(1);
    expect(ch.track).toHaveBeenCalledWith({ uid: ME });
    expect(seen).toEqual([['status', true]]);
    ch.presence[ME] = [{ uid: ME }];
    ch.emit('presence', 'sync');
    for (const s of ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'] as const) {
      seen.length = 0;
      ch.fire(s);
      // Down once; going down leaves the presence list as it was (no presence report).
      ch.fire(s);
      expect(seen).toEqual([['status', false]]);
      ch.fire('SUBSCRIBED');
      expect(seen).toEqual([
        ['status', false],
        ['status', true],
      ]);
    }
    expect(ch.track).toHaveBeenCalledTimes(4);
  });

  it('a refused join (CHANNEL_ERROR before SUBSCRIBED) reports down once and stops: no retry its way up', async () => {
    const { bus, db, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    const ch = channels[0];
    ch.fire('CHANNEL_ERROR');
    await settle();
    expect(seen).toEqual([['status', false]]);
    expect(db.removeChannel).toHaveBeenCalledWith(ch);
    expect(ch.track).not.toHaveBeenCalled();
    // A late rejoin of the stopped channel is not reported.
    ch.fire('SUBSCRIBED');
    ch.emit('broadcast', 'nudge');
    expect(seen).toEqual([['status', false]]);
    expect(ch.track).not.toHaveBeenCalled();
  });

  it('a member kicked while joined keeps the channel: a nudge never tears it down', async () => {
    const { bus, db, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    channels[0].fire('SUBSCRIBED');
    channels[0].emit('broadcast', 'nudge');
    channels[0].emit('broadcast', 'nudge');
    expect(db.removeChannel).not.toHaveBeenCalled();
    expect(seen).toEqual([['status', true], ['nudge'], ['nudge']]);
  });

  it('send broadcasts while up only; close removes the channel and reports nothing after, its CLOSED included', async () => {
    const { bus, db, channels, seen, h, order } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    const ch = channels[0];
    bus.send('live', { uid: ME, round: 1, score: 2 });
    expect(ch.send).not.toHaveBeenCalled();
    ch.fire('SUBSCRIBED');
    bus.send('live', { uid: ME, round: 1, score: 3 });
    bus.send('react', { uid: ME, r: 'gg' });
    expect(ch.send.mock.calls).toEqual([
      [{ type: 'broadcast', event: 'live', payload: { uid: ME, round: 1, score: 3 } }],
      [{ type: 'broadcast', event: 'react', payload: { uid: ME, r: 'gg' } }],
    ]);
    seen.length = 0;
    bus.close();
    await settle();
    // Leaving the channel drops its presence: no separate untrack to wait on.
    expect(order.slice(-1)).toEqual(['removeChannel']);
    expect(db.removeChannel).toHaveBeenCalledWith(ch);
    ch.emit('broadcast', 'nudge');
    ch.emit('presence', 'sync');
    expect(seen).toEqual([]);
    bus.send('live', { uid: ME, round: 1, score: 4 });
    expect(ch.send).toHaveBeenCalledTimes(2);
  });

  it('a close before the token is set joins nothing', async () => {
    const { bus, db, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    bus.close();
    await settle();
    expect(db.channel).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it('subscribe, close, subscribe at once: the second gets a fresh channel once the first is removed, and comes up', async () => {
    const { bus, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    channels[0].fire('SUBSCRIBED');
    bus.close();
    bus.subscribe(ROOM, ME, h);
    await settle();
    await settle();
    expect(channels).toHaveLength(2);
    expect(channels[1].subscribe).toHaveBeenCalledTimes(1);
    channels[1].fire('SUBSCRIBED');
    channels[1].emit('broadcast', 'nudge');
    expect(seen).toEqual([['status', true], ['status', true], ['nudge']]);
  });

  it('the same while the first removal is still pending (a dead socket): the second waits for it, then comes up', async () => {
    const { bus, db, channels, seen, h, control, release } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    channels[0].fire('SUBSCRIBED');
    control.hold = true;
    bus.close();
    bus.subscribe(ROOM, ME, h);
    await settle();
    await settle();
    // Nothing asked for the topic while the old channel is still on it.
    expect(db.channel).toHaveBeenCalledTimes(1);
    release();
    await settle();
    await settle();
    expect(channels).toHaveLength(2);
    channels[1].fire('SUBSCRIBED');
    expect(seen).toEqual([
      ['status', true],
      ['status', true],
    ]);
  });

  it('two subscribes in a row without a close: the old channel goes, the new one comes up, the old one reports nothing', async () => {
    const { bus, db, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    channels[0].fire('SUBSCRIBED');
    bus.subscribe(ROOM, ME, h);
    await settle();
    await settle();
    expect(db.removeChannel).toHaveBeenCalledWith(channels[0]);
    expect(channels).toHaveLength(2);
    channels[0].emit('broadcast', 'nudge');
    channels[1].fire('SUBSCRIBED');
    expect(seen).toEqual([
      ['status', true],
      ['status', true],
    ]);
  });

  it('a throw inside subscribe reports status(false) instead of going quiet', async () => {
    const { bus, db, seen, h } = rig();
    db.channel.mockImplementationOnce(() => {
      throw new Error('cannot add `presence` callbacks after `subscribe()`');
    });
    bus.subscribe(ROOM, ME, h);
    await settle();
    expect(seen).toEqual([['status', false]]);
  });

  it('after it has been up, a server-replied error (an expired token, a rate limit) is down, not a stop: the library\'s rejoin brings it up again', async () => {
    const { bus, db, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    const ch = channels[0];
    ch.fire('SUBSCRIBED');
    ch.fire('CHANNEL_ERROR', new Error('token has expired', { cause: { reason: 'InvalidJWTToken: Token has expired' } }));
    ch.fire('TIMED_OUT');
    await settle();
    expect(db.removeChannel).not.toHaveBeenCalled();
    ch.fire('SUBSCRIBED');
    ch.emit('broadcast', 'nudge');
    expect(seen).toEqual([['status', true], ['status', false], ['status', true], ['nudge']]);
  });

  it('two buses on one client: A up, A.close(), B subscribes at once and comes up on a new channel', async () => {
    const r = rig();
    r.bus.subscribe(ROOM, ME, r.h);
    await settle();
    r.channels[0].fire('SUBSCRIBED');
    r.bus.close();
    const b = r.another();
    b.bus.subscribe(ROOM, ME, b.h);
    await settle();
    await settle();
    expect(r.channels).toHaveLength(2);
    expect(r.channels[1].subscribe).toHaveBeenCalledTimes(1);
    r.channels[1].fire('SUBSCRIBED');
    r.channels[1].emit('broadcast', 'nudge');
    expect(b.heard).toEqual([['status', true], ['nudge']]);
    expect(r.seen).toEqual([['status', true]]);
  });

  it('the same with A\'s removal held (a dead socket): B waits for it, then comes up', async () => {
    const r = rig();
    r.bus.subscribe(ROOM, ME, r.h);
    await settle();
    r.channels[0].fire('SUBSCRIBED');
    r.control.hold = true;
    r.bus.close();
    const b = r.another();
    b.bus.subscribe(ROOM, ME, b.h);
    await settle();
    await settle();
    expect(r.db.channel).toHaveBeenCalledTimes(1);
    expect(r.channels[0].subscribe).toHaveBeenCalledTimes(1);
    r.release();
    await settle();
    await settle();
    expect(r.channels).toHaveLength(2);
    r.channels[1].fire('SUBSCRIBED');
    expect(b.heard).toEqual([['status', true]]);
  });

  it('a remount three times in a row (close, a fresh bus, subscribe): the last comes up on its own channel', async () => {
    const r = rig();
    let cur = { bus: r.bus, heard: r.seen, h: r.h };
    cur.bus.subscribe(ROOM, ME, cur.h);
    await settle();
    r.channels[0].fire('SUBSCRIBED');
    for (let i = 0; i < 3; i++) {
      cur.bus.close();
      cur = r.another();
      cur.bus.subscribe(ROOM, ME, cur.h);
    }
    for (let i = 0; i < 6; i++) await settle();
    const last = r.channels[r.channels.length - 1];
    expect(r.list).toEqual([last]);
    expect(last.subscribe).toHaveBeenCalledTimes(1);
    last.fire('SUBSCRIBED');
    expect(cur.heard).toEqual([['status', true]]);
    // Every earlier channel was removed; none of the intermediate buses reported anything.
    expect(r.db.removeChannel.mock.calls.map((c) => c[0])).not.toContain(last);
  });

  it('B never binds to, subscribes on or removes A\'s live channel: it gives up with status(false)', async () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      r.bus.subscribe(ROOM, ME, r.h);
      await vi.advanceTimersByTimeAsync(0);
      const a = r.channels[0];
      a.fire('SUBSCRIBED');
      const bindings = a.bindings.length;
      const b = r.another();
      b.bus.subscribe(ROOM, ME, b.h);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(b.heard).toEqual([['status', false]]);
      expect(a.bindings).toHaveLength(bindings);
      expect(a.subscribe).toHaveBeenCalledTimes(1);
      expect(r.db.removeChannel).not.toHaveBeenCalled();
      b.bus.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(r.db.removeChannel).not.toHaveBeenCalled();
      a.emit('broadcast', 'nudge');
      expect(r.seen).toEqual([['status', true], ['nudge']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a token that cannot be set still joins: the join itself is refused or not', async () => {
    const { bus, db, channels, seen, h } = rig();
    db.realtime.setAuth.mockRejectedValueOnce(new Error('no session'));
    bus.subscribe(ROOM, ME, h);
    await settle();
    expect(channels).toHaveLength(1);
    channels[0].fire('CHANNEL_ERROR');
    expect(seen).toEqual([['status', false]]);
  });
});
