// The room's bus over Supabase Realtime: the private channel room:<room uuid>, which the migration's
// policies on realtime.messages open to a current member of the open room only (room_topic_member).
// It behaves as the fake's (src/account/fake/roomBus.ts):
// - status(true) on SUBSCRIBED (and { uid } is tracked then, presence keyed by uid); status(false) on
//   CHANNEL_ERROR, TIMED_OUT or CLOSED, each change reported once. A drop after joining is retried by
//   supabase-js, and a rejoin reports up again.
// - A join refused before it ever came up (CHANNEL_ERROR: a non-member, whom the policy refuses) reports
//   status(false) and the channel is removed, so it never retries its way up (the fake asks once).
// - A member kicked while joined keeps the channel until they subscribe again (Realtime caches a
//   channel's policies for the connection); nothing here tears it down on a nudge.
// - After it has been up, a CHANNEL_ERROR or TIMED_OUT is never a stop: down once, and supabase-js
//   rejoins (status(true) again). The hook closes the bus on a kick or a leave.
// - Going down leaves the presence list where it was; close() reports nothing after it, the CLOSED that
//   removing the channel fires included. close() removes the channel without waiting (leaving drops
//   its presence); supabase-js keeps a channel on its topic until it has closed, so a subscribe on the
//   same client (any bus: the app takes a fresh one each time) waits for every earlier removal, and a
//   channel handed back still in use is never bound to; a bus removes only channels it made.
// - broadcast.self is off: a player never hears their own send. Payloads are passed on as they came:
//   a broadcast does not prove its sender (src/rooms/live.ts filters what is shown). 'attack' is the
//   exception: only a well-formed { to, from, seq } is delivered (attackPing), anything else dropped.
// The token: realtime.setAuth() (no argument) takes the session's access token through the client's
// accessToken callback before the private join; supabase-js passes a refreshed token to Realtime itself
// (TOKEN_REFRESHED → realtime.setAuth(token), sent to joined channels as access_token), so a channel
// outlives its first token.

import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { attackPing, type RoomBus, type RoomBusHandlers } from '../../rooms/bus';

type Client = Pick<SupabaseClient, 'channel' | 'removeChannel' | 'realtime'>;

/**
 * The removals of channels on each client, in order, whichever bus made them: supabase-js hands back
 * the channel already on a topic until it has closed and left the client's list, and the app takes a
 * fresh bus for every subscribe, so every bus on a client waits for every earlier removal on it.
 */
const removals = new WeakMap<object, Promise<void>>();
/** Tries at a fresh channel when the client still hands back one in use (someone else's, still leaving). */
const STALE_TRIES = 5;
const STALE_WAIT_MS = 500;

export class SupabaseRoomBus implements RoomBus {
  private ch: RealtimeChannel | null = null;
  /** Each subscribe's number; a callback of an older one (or after close) is dropped. */
  private gen = 0;
  /** The last status reported; null before the first. */
  private up: boolean | null = null;
  /** Whether the current channel has come up at least once. */
  private joined = false;

  constructor(private readonly db: Client) {}

  subscribe(roomId: string, uid: string, h: RoomBusHandlers): void {
    this.close();
    const gen = ++this.gen;
    const live = () => gen === this.gen;
    const report = (up: boolean) => {
      if (!live() || up === this.up) return;
      this.up = up;
      h.status(up);
    };
    void (async () => {
      try {
        await this.removed();
        try {
          await this.db.realtime.setAuth();
        } catch {
          // No token to set: the join goes as it is, and the policy answers it.
        }
        if (!live()) return;
        // A channel the client hands back that is not closed is another's (still joined or leaving):
        // never bound or subscribed, never removed by this bus; wait for the removals and ask again.
        let ch: RealtimeChannel | null = null;
        for (let i = 0; i < STALE_TRIES && live(); i++) {
          const c = this.db.channel(`room:${roomId}`, { config: { private: true, broadcast: { self: false }, presence: { key: uid } } });
          if (c.state === 'closed') {
            ch = c;
            break;
          }
          await this.removed();
          await new Promise((r) => setTimeout(r, STALE_WAIT_MS));
        }
        if (!live()) return;
        if (ch === null) {
          report(false);
          this.gen++;
          return;
        }
        const own = ch;
        this.ch = own;
        own
          .on('broadcast', { event: 'nudge' }, () => {
            if (live()) h.nudge();
          })
          .on('broadcast', { event: 'live' }, (m: { payload?: unknown }) => {
            if (live()) h.live(m.payload);
          })
          .on('broadcast', { event: 'react' }, (m: { payload?: unknown }) => {
            if (live()) h.react(m.payload);
          })
          .on('broadcast', { event: 'attack' }, (m: { payload?: unknown }) => {
            const a = attackPing(m.payload);
            if (live() && a !== null) h.attack(a);
          })
          .on('presence', { event: 'sync' }, () => {
            if (live()) h.presence([uid, ...Object.keys(own.presenceState()).filter((k) => k !== uid)]);
          })
          .subscribe((status) => {
            if (!live()) return;
            if (status === 'SUBSCRIBED') {
              this.joined = true;
              own.track({ uid }).catch(() => {});
              report(true);
            } else if (status === 'CHANNEL_ERROR' && !this.joined) {
              // A first join refused: reported once, then stopped, so supabase-js's rejoin cannot
              // bring a non-member up (the hook tries again with a backoff).
              report(false);
              this.stop();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              // After it has been up: down, and the rejoin is supabase-js's (an expired token or a
              // rate limit heals); the hook closes the bus on a kick or a leave.
              report(false);
            }
          });
      } catch {
        // Anything thrown on the way: down, not silent. Only a channel this bus made is removed.
        report(false);
        this.stop();
      }
    })();
  }

  send(event: 'live' | 'react', payload: Record<string, unknown>): void {
    if (this.ch === null || this.up !== true) return;
    this.ch.send({ type: 'broadcast', event, payload }).catch(() => {});
  }

  /** Reports nothing more; removes the channel without waiting (a later subscribe on the client waits for it). */
  close(): void {
    this.gen++;
    this.up = null;
    this.stop();
  }

  /** Every removal queued on this client so far. */
  private removed(): Promise<void> {
    return removals.get(this.db) ?? Promise.resolve();
  }

  /** Drops this bus's channel: callbacks of this subscribe stop, and its removal joins the client's queue. Leaving drops its presence. */
  private stop(): void {
    this.gen++;
    const ch = this.ch;
    this.ch = null;
    this.joined = false;
    if (ch === null) return;
    const next = this.removed()
      .then(() => this.db.removeChannel(ch))
      .then(
        () => {},
        () => {},
      );
    removals.set(this.db, next);
  }
}
