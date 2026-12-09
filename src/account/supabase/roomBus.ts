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
// - Going down leaves the presence list where it was; close() reports nothing after it, the CLOSED that
//   removing the channel fires included.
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
  /** Whether the current channel has come up at least once (and so has { uid } tracked). */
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
        await this.db.realtime.setAuth();
      } catch {
        // No token to set: the join goes as it is, and the policy answers it.
      }
      if (!live()) return;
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
        .subscribe((status) => {
          if (!live()) return;
          if (status === 'SUBSCRIBED') {
            this.joined = true;
            ch.track({ uid }).catch(() => {});
            report(true);
          } else if (status === 'CHANNEL_ERROR' && !this.joined) {
            // Refused: reported once, then stopped, so supabase-js's rejoin cannot bring it up.
            report(false);
            this.gen++;
            this.ch = null;
            this.db.removeChannel(ch).catch(() => {});
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            report(false);
          }
        });
    })();
  }

  send(event: 'live' | 'react', payload: Record<string, unknown>): void {
    if (this.ch === null || this.up !== true) return;
    this.ch.send({ type: 'broadcast', event, payload }).catch(() => {});
  }

  close(): void {
    this.gen++;
    const ch = this.ch;
    const joined = this.joined;
    this.ch = null;
    this.up = null;
    this.joined = false;
    if (ch === null) return;
    const untracked = joined ? ch.untrack().catch(() => {}) : Promise.resolve();
    void untracked.then(() => this.db.removeChannel(ch)).catch(() => {});
  }
}
