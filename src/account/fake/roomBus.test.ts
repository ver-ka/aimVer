import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomBusHandlers } from '../../rooms/bus';
import { FAKE_ROOMS_CHANNEL, fakeAttackPing, fakeNudge } from './nudge';
import { FakeRoomBus } from './roomBus';

const ROOM_A = '11111111-1111-4111-8111-111111111111';
const ROOM_B = '22222222-2222-4222-8222-222222222222';

type Seen = { nudges: number; live: unknown[]; react: unknown[]; attack: unknown[]; presence: string[][]; status: boolean[] };

function handlers(): RoomBusHandlers & { seen: Seen } {
  const seen: Seen = { nudges: 0, live: [], react: [], attack: [], presence: [], status: [] };
  return {
    seen,
    nudge: () => void seen.nudges++,
    live: (p) => void seen.live.push(p),
    react: (p) => void seen.react.push(p),
    attack: (p) => void seen.attack.push(p),
    presence: (uids) => void seen.presence.push([...uids].sort()),
    status: (up) => void seen.status.push(up),
  };
}

const lastPresence = (s: Seen) => s.presence[s.presence.length - 1];
const pause = (ms = 30) => new Promise((r) => setTimeout(r, ms));

let buses: FakeRoomBus[] = [];
function bus(down: () => boolean = () => false, pingMs?: number, member?: (uid: string, topic: string) => boolean): FakeRoomBus {
  const b = new FakeRoomBus(down, pingMs, member);
  buses.push(b);
  return b;
}

afterEach(() => {
  for (const b of buses) b.close();
  buses = [];
});

describe('FakeRoomBus', () => {
  it('is up once subscribed', async () => {
    const h = handlers();
    bus().subscribe(ROOM_A, 'u1', h);
    await vi.waitFor(() => expect(h.seen.status).toEqual([true]));
  });

  it('two buses on one topic exchange live and react, and not with another topic, and never to their own sender', async () => {
    const [h1, h2, h3] = [handlers(), handlers(), handlers()];
    const [b1, b2, b3] = [bus(), bus(), bus()];
    b1.subscribe(ROOM_A, 'u1', h1);
    b2.subscribe(ROOM_A, 'u2', h2);
    b3.subscribe(ROOM_B, 'u3', h3);
    await vi.waitFor(() => expect([h1, h2, h3].every((h) => h.seen.status[0] === true)).toBe(true));

    b1.send('live', { uid: 'u1', round: 1, score: 50 });
    b2.send('react', { uid: 'u2', r: 'gg' });
    b3.send('live', { uid: 'u3', round: 1, score: 9 });
    await vi.waitFor(() => {
      expect(h2.seen.live).toEqual([{ uid: 'u1', round: 1, score: 50 }]);
      expect(h1.seen.react).toEqual([{ uid: 'u2', r: 'gg' }]);
    });
    await pause();
    expect(h1.seen.live).toEqual([]);
    expect(h2.seen.react).toEqual([]);
    expect(h3.seen.live).toEqual([]);
    expect(h3.seen.react).toEqual([]);
  });

  it('presence shows both and drops one after close', async () => {
    const [h1, h2] = [handlers(), handlers()];
    const b1 = bus();
    const b2 = bus();
    b1.subscribe(ROOM_A, 'u1', h1);
    await vi.waitFor(() => expect(lastPresence(h1.seen)).toEqual(['u1']));
    b2.subscribe(ROOM_A, 'u2', h2);
    await vi.waitFor(() => {
      expect(lastPresence(h1.seen)).toEqual(['u1', 'u2']);
      expect(lastPresence(h2.seen)).toEqual(['u1', 'u2']);
    });
    b2.close();
    await vi.waitFor(() => expect(lastPresence(h1.seen)).toEqual(['u1']));
  });

  it('presence of another topic is not seen', async () => {
    const [h1, h2] = [handlers(), handlers()];
    bus().subscribe(ROOM_A, 'u1', h1);
    bus().subscribe(ROOM_B, 'u2', h2);
    await vi.waitFor(() => expect(h2.seen.status).toEqual([true]));
    await pause();
    expect(h1.seen.presence.every((p) => !p.includes('u2'))).toBe(true);
    expect(h2.seen.presence.every((p) => !p.includes('u1'))).toBe(true);
  });

  it('messages travel in the { topic, event, payload } envelope, presence included', async () => {
    const got: unknown[] = [];
    const spy = new BroadcastChannel(FAKE_ROOMS_CHANNEL);
    spy.onmessage = (e) => void got.push(e.data);
    try {
      const b = bus();
      b.subscribe(ROOM_A, 'u1', handlers());
      await vi.waitFor(() => expect(got).toContainEqual({ topic: `room:${ROOM_A}`, event: 'presence', payload: { t: 'hello', uid: 'u1' } }));
      b.send('react', { uid: 'u1', r: 'wp' });
      b.close();
      await vi.waitFor(() => {
        expect(got).toContainEqual({ topic: `room:${ROOM_A}`, event: 'react', payload: { uid: 'u1', r: 'wp' } });
        expect(got).toContainEqual({ topic: `room:${ROOM_A}`, event: 'presence', payload: { t: 'bye', uid: 'u1' } });
      });
    } finally {
      spy.close();
    }
  });

  it('a who ping is answered with hello, and a player who goes silent drops off', async () => {
    const h1 = handlers();
    bus(() => false, 40).subscribe(ROOM_A, 'u1', h1);
    // A tab that answers once, then vanishes without a bye (a crash).
    const ghost = new BroadcastChannel(FAKE_ROOMS_CHANNEL);
    const whos: unknown[] = [];
    ghost.onmessage = (e) => {
      if ((e.data as { payload?: { t?: string } }).payload?.t === 'who') whos.push(e.data);
    };
    try {
      ghost.postMessage({ topic: `room:${ROOM_A}`, event: 'presence', payload: { t: 'hello', uid: 'ghost' } });
      await vi.waitFor(() => expect(lastPresence(h1.seen)).toEqual(['ghost', 'u1']));
      await vi.waitFor(() => expect(whos.length).toBeGreaterThan(0));
      await vi.waitFor(() => expect(lastPresence(h1.seen)).toEqual(['u1']), { timeout: 1000 });
    } finally {
      ghost.close();
    }
  });

  it('fakeNudge reaches both', async () => {
    const [h1, h2, h3] = [handlers(), handlers(), handlers()];
    bus().subscribe(ROOM_A, 'u1', h1);
    bus().subscribe(ROOM_A, 'u2', h2);
    bus().subscribe(ROOM_B, 'u3', h3);
    await vi.waitFor(() => expect([h1, h2, h3].every((h) => h.seen.status[0] === true)).toBe(true));
    fakeNudge(ROOM_A);
    await vi.waitFor(() => {
      expect(h1.seen.nudges).toBe(1);
      expect(h2.seen.nudges).toBe(1);
    });
    await pause();
    expect(h3.seen.nudges).toBe(0);
  });

  it('fakeAttackPing reaches the buses on the topic with to/from/seq, and nothing malformed gets through', async () => {
    const [h1, h2, h3] = [handlers(), handlers(), handlers()];
    bus().subscribe(ROOM_A, 'u1', h1);
    bus().subscribe(ROOM_A, 'u2', h2);
    bus().subscribe(ROOM_B, 'u3', h3);
    await vi.waitFor(() => expect([h1, h2, h3].every((h) => h.seen.status[0] === true)).toBe(true));
    fakeAttackPing(ROOM_A, { to: 'u2', from: 'u1', seq: 4 });
    await vi.waitFor(() => {
      expect(h1.seen.attack).toEqual([{ to: 'u2', from: 'u1', seq: 4 }]);
      expect(h2.seen.attack).toEqual([{ to: 'u2', from: 'u1', seq: 4 }]);
    });
    const ghost = new BroadcastChannel(FAKE_ROOMS_CHANNEL);
    try {
      for (const payload of [null, 'x', {}, { to: 'a', from: 'b', seq: 0 }, { to: 'a', from: 'b', seq: 1024 }, { to: 'a', from: 'b', seq: 1.5 }, { to: 'a', from: 'b', seq: '3' }, { to: 1, from: 'b', seq: 3 }, { to: 'a', from: null, seq: 3 }]) {
        ghost.postMessage({ topic: `room:${ROOM_A}`, event: 'attack', payload });
      }
      ghost.postMessage({ topic: `room:${ROOM_A}`, event: 'attack', payload: { to: 'a', from: 'b', seq: 1023, extra: 1 } });
      await vi.waitFor(() => expect(h1.seen.attack).toHaveLength(2));
      expect(h1.seen.attack[1]).toEqual({ to: 'a', from: 'b', seq: 1023 });
    } finally {
      ghost.close();
    }
    await pause();
    expect(h3.seen.attack).toEqual([]);
  });

  it('roomBusDown gives status(false) and no delivery', async () => {
    let down = true;
    const [h1, h2] = [handlers(), handlers()];
    const b1 = bus(() => down);
    const b2 = bus();
    b1.subscribe(ROOM_A, 'u1', h1);
    b2.subscribe(ROOM_A, 'u2', h2);
    await vi.waitFor(() => {
      expect(h1.seen.status).toEqual([false]);
      expect(h2.seen.status).toEqual([true]);
    });
    b2.send('live', { uid: 'u2', round: 1, score: 5 });
    b1.send('react', { uid: 'u1', r: 'gg' });
    fakeNudge(ROOM_A);
    await vi.waitFor(() => expect(h2.seen.nudges).toBe(1));
    await pause();
    expect(h1.seen.live).toEqual([]);
    expect(h1.seen.nudges).toBe(0);
    expect(h1.seen.presence).toEqual([]);
    expect(h2.seen.react).toEqual([]);
    expect(lastPresence(h2.seen)).toEqual(['u2']);

    // Back up: status(true), and messages flow again.
    down = false;
    fakeNudge(ROOM_A);
    await vi.waitFor(() => {
      expect(h1.seen.status).toEqual([false, true]);
      expect(lastPresence(h1.seen)).toEqual(['u1', 'u2']);
    });
  });

  it('a non-member\'s subscribe stays down and hears nothing; a member\'s is up; the check is made at subscribe only', async () => {
    const members = new Set(['u1']);
    const asked: [string, string][] = [];
    const member = (uid: string, topic: string) => (asked.push([uid, topic]), members.has(uid));
    const [h1, h2] = [handlers(), handlers()];
    const b1 = bus(() => false, undefined, member);
    const b2 = bus(() => false, undefined, member);
    b1.subscribe(ROOM_A, 'u1', h1);
    b2.subscribe(ROOM_A, 'u2', h2);
    await vi.waitFor(() => {
      expect(h1.seen.status).toEqual([true]);
      expect(h2.seen.status).toEqual([false]);
    });
    expect(asked).toEqual([['u1', `room:${ROOM_A}`], ['u2', `room:${ROOM_A}`]]);
    b2.send('react', { uid: 'u2', r: 'gg' });
    fakeNudge(ROOM_A);
    await vi.waitFor(() => expect(h1.seen.nudges).toBe(1));
    await pause();
    expect(h2.seen.nudges).toBe(0);
    expect(h2.seen.presence).toEqual([]);
    expect(h1.seen.react).toEqual([]);
    expect(lastPresence(h1.seen)).toEqual(['u1']);

    // A member who stops being one keeps the channel they joined (Realtime authorises at join) until they subscribe again.
    members.delete('u1');
    fakeNudge(ROOM_A);
    await vi.waitFor(() => expect(h1.seen.nudges).toBe(2));
    b1.subscribe(ROOM_A, 'u1', h1);
    await vi.waitFor(() => expect(h1.seen.status).toEqual([true, false]));
    fakeNudge(ROOM_A);
    await pause();
    expect(h1.seen.nudges).toBe(2);
  });
});
