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

/** A stub channel: records its bindings, and fires the status it is told to. */
function stubChannel() {
  const bindings: { type: string; filter: { event: string }; cb: Handler }[] = [];
  let onStatus: ((s: Status) => void) | null = null;
  const presence: Record<string, unknown[]> = {};
  const ch = {
    bindings,
    presence,
    on: vi.fn((type: string, filter: { event: string }, cb: Handler) => {
      bindings.push({ type, filter, cb });
      return ch;
    }),
    subscribe: vi.fn((cb: (s: Status) => void) => {
      onStatus = cb;
      return ch;
    }),
    track: vi.fn(async () => 'ok'),
    untrack: vi.fn(async () => 'ok'),
    send: vi.fn(async () => 'ok'),
    presenceState: vi.fn(() => presence),
    fire: (s: Status) => onStatus?.(s),
    emit: (type: string, event: string, payload?: unknown) => {
      for (const b of bindings) if (b.type === type && b.filter.event === event) b.cb({ type, event, payload });
    },
  };
  return ch;
}

function rig() {
  const channels: ReturnType<typeof stubChannel>[] = [];
  const order: string[] = [];
  const db = {
    realtime: {
      setAuth: vi.fn(async () => {
        order.push('setAuth');
      }),
    },
    channel: vi.fn((topic: string) => {
      order.push(`channel ${topic}`);
      const ch = stubChannel();
      channels.push(ch);
      return ch;
    }),
    // Removing a channel fires its CLOSED, as supabase-js does.
    removeChannel: vi.fn(async (ch: ReturnType<typeof stubChannel>) => {
      order.push('removeChannel');
      ch.fire('CLOSED');
      return 'ok';
    }),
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
  return { bus, db, channels, seen, h, order };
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

  it('send broadcasts while up only; close untracks, removes the channel and reports nothing after, its CLOSED included', async () => {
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
    expect(ch.untrack).toHaveBeenCalledTimes(1);
    expect(order.slice(-1)).toEqual(['removeChannel']);
    expect(ch.untrack.mock.invocationCallOrder[0]).toBeLessThan(db.removeChannel.mock.invocationCallOrder[0]);
    ch.emit('broadcast', 'nudge');
    ch.emit('presence', 'sync');
    expect(seen).toEqual([]);
    bus.send('live', { uid: ME, round: 1, score: 4 });
    expect(ch.send).toHaveBeenCalledTimes(2);
  });

  it('a close before the token is set joins nothing; a new subscribe replaces the old channel, whose reports stop', async () => {
    const { bus, db, channels, seen, h } = rig();
    bus.subscribe(ROOM, ME, h);
    bus.close();
    await settle();
    expect(db.channel).not.toHaveBeenCalled();
    expect(seen).toEqual([]);

    bus.subscribe(ROOM, ME, h);
    await settle();
    channels[0].fire('SUBSCRIBED');
    bus.subscribe(ROOM, ME, h);
    await settle();
    expect(db.removeChannel).toHaveBeenCalledWith(channels[0]);
    channels[0].emit('broadcast', 'nudge');
    channels[1].fire('SUBSCRIBED');
    expect(seen).toEqual([
      ['status', true],
      ['status', true],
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
