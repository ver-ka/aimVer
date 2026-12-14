// The fake's room bus: the room's channel over the BroadcastChannel every tab of the browser shares
// (FAKE_ROOMS_CHANNEL), where the fake's nudges (fakeNudge) also travel. Every message is
// `{ topic: 'room:<id>', event, payload }`, and a bus keeps only its own room's topic. A
// BroadcastChannel never delivers to the instance that posted, so a tab never hears its own `send`
// (Supabase's `broadcast.self` off).
//
// Presence, as Supabase's keyed by uid: on subscribe a bus says `{ t: 'hello', uid }`; each other bus
// on the topic answers with its own hello (marked `re`, which is not answered again). Every `pingMs`
// a bus asks `{ t: 'who' }`, which is answered with a hello, and drops a player not heard from for
// 2.5 pings (a tab that died without a bye). `{ t: 'bye', uid }` goes out on close and on pagehide.
// `presence` is given the set of uids heard, its own included.
//
// The channel is private, as Realtime's: `member(uid, topic)` (fakeTopicMember, room_topic_member's
// mirror) is asked once at subscribe, as Realtime authorises a join. A non-member's bus reports
// status(false), joins nothing and never comes up; a member who stops being one (kicked, left) keeps
// the channel they joined until they subscribe again, as live.
//
// While `down()` (FakeState.roomBusDown) holds, the bus reports status(false), sends nothing and
// delivers nothing; it looks again at each message and each ping, and reports status(true) when it
// clears. Going down leaves the last presence list where it was (as Realtime does); `close()` reports
// nothing, so a Realtime bus must not pass on the CLOSED its own close causes.

import { attackPing, type RoomBus, type RoomBusHandlers } from '../../rooms/bus';
import { FAKE_ROOMS_CHANNEL } from './nudge';

/** How often a bus asks who is there. */
export const FAKE_PRESENCE_PING_MS = 5000;

type Presence = { t: 'hello'; uid: string; re?: true } | { t: 'who' } | { t: 'bye'; uid: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export class FakeRoomBus implements RoomBus {
  private ch: BroadcastChannel | null = null;
  private topic = '';
  private uid = '';
  private h: RoomBusHandlers | null = null;
  /** Each other uid heard, with when (Date.now()). */
  private readonly heard = new Map<string, number>();
  /** Null until the first look. */
  private up: boolean | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly onHide = () => {
    if (this.up === true) this.post('presence', { t: 'bye', uid: this.uid });
  };

  constructor(
    private readonly down: () => boolean = () => false,
    private readonly pingMs: number = FAKE_PRESENCE_PING_MS,
    /** Whether `uid` may join `topic` (room:<id>); asked once per subscribe. */
    private readonly member: (uid: string, topic: string) => boolean = () => true,
  ) {}

  subscribe(roomId: string, uid: string, h: RoomBusHandlers): void {
    this.close();
    this.topic = `room:${roomId}`;
    this.uid = uid;
    this.h = h;
    let allowed: boolean;
    try {
      allowed = this.member(uid, this.topic);
    } catch {
      allowed = false;
    }
    if (!allowed || typeof BroadcastChannel === 'undefined') {
      queueMicrotask(() => {
        if (this.h === h && this.ch === null) h.status(false);
      });
      return;
    }
    const ch = new BroadcastChannel(FAKE_ROOMS_CHANNEL);
    this.ch = ch;
    ch.onmessage = (e: MessageEvent) => this.receive(e.data);
    this.timer = setInterval(() => this.tick(), this.pingMs);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('pagehide', this.onHide);
    queueMicrotask(() => {
      if (this.ch === ch) this.look();
    });
  }

  send(event: 'live' | 'react', payload: Record<string, unknown>): void {
    if (this.ch === null || !this.look()) return;
    this.post(event, payload);
  }

  close(): void {
    if (this.ch !== null) {
      if (this.up === true) this.post('presence', { t: 'bye', uid: this.uid });
      this.ch.onmessage = null;
      this.ch.close();
      this.ch = null;
    }
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('pagehide', this.onHide);
    this.heard.clear();
    this.up = null;
    this.h = null;
  }

  /** Whether the bus is up now; reports a change, and on coming up says hello. */
  private look(): boolean {
    let up: boolean;
    try {
      up = !this.down();
    } catch {
      up = true;
    }
    if (up !== this.up) {
      this.up = up;
      this.heard.clear();
      this.h?.status(up);
      if (up) {
        this.post('presence', { t: 'hello', uid: this.uid });
        this.emit();
      }
    }
    return up;
  }

  private post(event: string, payload: unknown): void {
    this.ch?.postMessage({ topic: this.topic, event, payload });
  }

  private emit(): void {
    this.h?.presence([this.uid, ...[...this.heard.keys()].filter((u) => u !== this.uid)]);
  }

  private receive(msg: unknown): void {
    if (!isObject(msg) || msg.topic !== this.topic || this.h === null) return;
    if (!this.look()) return;
    const h = this.h;
    switch (msg.event) {
      case 'nudge':
        h.nudge();
        return;
      case 'live':
        h.live(msg.payload);
        return;
      case 'react':
        h.react(msg.payload);
        return;
      case 'attack': {
        const a = attackPing(msg.payload);
        if (a !== null) h.attack(a);
        return;
      }
      case 'presence':
        this.presence(msg.payload);
    }
  }

  private presence(p: unknown): void {
    if (!isObject(p)) return;
    const m = p as Presence;
    if (m.t === 'who') {
      this.post('presence', { t: 'hello', uid: this.uid, re: true });
      return;
    }
    if (typeof m.uid !== 'string') return;
    if (m.t === 'hello') {
      const known = this.heard.has(m.uid);
      this.heard.set(m.uid, Date.now());
      if (m.re !== true) this.post('presence', { t: 'hello', uid: this.uid, re: true });
      if (!known && m.uid !== this.uid) this.emit();
    } else if (m.t === 'bye') {
      // Another tab of this player left: this one is still here, so it says so again.
      if (m.uid === this.uid) this.post('presence', { t: 'hello', uid: this.uid });
      else if (this.heard.delete(m.uid)) this.emit();
    }
  }

  private tick(): void {
    if (!this.look()) return;
    this.post('presence', { t: 'who' });
    const old = Date.now() - this.pingMs * 2.5;
    let dropped = false;
    for (const [uid, at] of this.heard) {
      if (at < old) {
        this.heard.delete(uid);
        dropped = true;
      }
    }
    if (dropped) this.emit();
  }
}
