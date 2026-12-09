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
// - A member kicked while joined whose channel then drops is refused on rejoin (the server's reply
//   names a reason): reported down and stopped, not retried until close.
// - Going down leaves the presence list where it was; close() reports nothing after it, the CLOSED that
//   removing the channel fires included. close() removes the channel without waiting (leaving drops
//   its presence); supabase-js keeps a channel on its topic until it has closed, so the next
//   subscribe waits for that removal before asking for the topic again.
// - broadcast.self is off: a player never hears their own send. Payloads are passed on as they came:
//   a broadcast does not prove its sender (src/rooms/live.ts filters what is shown).
// The token: realtime.setAuth() (no argument) takes the session's access token through the client's
// accessToken callback before the private join; supabase-js passes a refreshed token to Realtime itself
// (TOKEN_REFRESHED → realtime.setAuth(token), sent to joined channels as access_token), so a channel
// outlives its first token.

import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { RoomBus, RoomBusHandlers } from '../../rooms/bus';

type Client = Pick<SupabaseClient, 'channel' | 'removeChannel' | 'realtime'>;

export class SupabaseRoomBus implements RoomBus {
  private ch: RealtimeChannel | null = null;
  /** Each subscribe's number; a callback of an older one (or after close) is dropped. */
  private gen = 0;
  /** The last status reported; null before the first. */
  private up: boolean | null = null;
  /** Whether the current channel has come up at least once. */
  private joined = false;
  /**
   * The removals of earlier channels, in order. supabase-js hands back the channel already on a topic
   * until it has closed and left the client's list, so a subscribe waits for these before it asks for
   * its own (close() never makes its caller wait).
   */
  private removing: Promise<void> = Promise.resolve();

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
    const removed = this.removing;
    void (async () => {
      await removed;
      try {
        await this.db.realtime.setAuth();
      } catch {
        // No token to set: the join goes as it is, and the policy answers it.
      }
      if (!live()) return;
      try {
        const ch = this.db.channel(`room:${roomId}`, { config: { private: true, broadcast: { self: false }, presence: { key: uid } } });
        this.ch = ch;
        ch.on('broadcast', { event: 'nudge' }, () => {
          if (live()) h.nudge();
        })
          .on('broadcast', { event: 'live' }, (m: { payload?: unknown }) => {
            if (live()) h.live(m.payload);
          })
          .on('broadcast', { event: 'react' }, (m: { payload?: unknown }) => {
            if (live()) h.react(m.payload);
          })
          .on('presence', { event: 'sync' }, () => {
            if (live()) h.presence([uid, ...Object.keys(ch.presenceState()).filter((k) => k !== uid)]);
          })
          .subscribe((status, err) => {
            if (!live()) return;
            if (status === 'SUBSCRIBED') {
              this.joined = true;
              ch.track({ uid }).catch(() => {});
              report(true);
            } else if (status === 'CHANNEL_ERROR' && (!this.joined || refusedByServer(err))) {
              // Refused (a first join, or a rejoin of a member since kicked): reported once, then
              // stopped, so supabase-js's rejoin cannot bring it up or keep asking.
              report(false);
              this.stop();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              report(false);
            }
          });
      } catch {
        // The client refused the channel (one still on the topic, say): down, not silent.
        report(false);
        this.stop();
      }
    })();
  }

  send(event: 'live' | 'react', payload: Record<string, unknown>): void {
    if (this.ch === null || this.up !== true) return;
    this.ch.send({ type: 'broadcast', event, payload }).catch(() => {});
  }

  /** Reports nothing more; removes the channel without waiting (a later subscribe waits for it). */
  close(): void {
    this.gen++;
    this.up = null;
    this.stop();
  }

  /** Drops the current channel: callbacks of this subscribe stop, and its removal is queued. Leaving drops its presence. */
  private stop(): void {
    this.gen++;
    const ch = this.ch;
    this.ch = null;
    this.joined = false;
    if (ch === null) return;
    this.removing = this.removing.then(() => this.db.removeChannel(ch)).then(
      () => {},
      () => {},
    );
  }
}

/** A join the server's reply refused (its payload, `{ reason }`), as against a socket that closed or failed (a close event has a numeric code). */
function refusedByServer(err: unknown): boolean {
  const cause = err instanceof Error ? (err.cause as unknown) : undefined;
  if (typeof cause !== 'object' || cause === null) return false;
  const c = cause as { reason?: unknown; code?: unknown };
  return typeof c.reason === 'string' && typeof c.code !== 'number' && !(typeof Event !== 'undefined' && cause instanceof Event);
}
