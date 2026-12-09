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
      if (control.hold) await new Promise<void>((r) => pending.push(r));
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
    presence: (uids) => seen.push(['presence', uids]),
    status: (up) => seen.push(['status', up]),
  };
  const bus = new SupabaseRoomBus(db as unknown as SupabaseClient);
  return { bus, db, channels, seen, h, order, control, release };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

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

  it('a member kicked while joined whose channel drops is refused on rejoin: down and stopped, not retried', async () => {
    const { bus, db, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    await settle();
    const ch = channels[0];
    ch.fire('SUBSCRIBED');
    // A socket error (a close event's numeric code): down, left to rejoin.
    ch.fire('CHANNEL_ERROR', new Error('socket closed: 1006', { cause: { code: 1006, reason: '' } }));
    expect(db.removeChannel).not.toHaveBeenCalled();
    ch.fire('SUBSCRIBED');
    // The rejoin refused by the server's reply (its { reason }): stopped.
    ch.fire('CHANNEL_ERROR', new Error('Unauthorized', { cause: { reason: 'Unauthorized: You do not have permissions to read from this Channel topic' } }));
    await settle();
    expect(db.removeChannel).toHaveBeenCalledWith(ch);
    ch.fire('SUBSCRIBED');
    expect(seen).toEqual([
      ['status', true],
      ['status', false],
      ['status', true],
      ['status', false],
    ]);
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
