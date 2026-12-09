// The room's Realtime channel. Implementations: Supabase (private channel) and the fake.

export interface RoomBusHandlers {
  nudge(): void;
  live(payload: unknown): void;
  react(payload: unknown): void;
  presence(uids: string[]): void;
  /** False when the join failed or the channel dropped. */
  status(up: boolean): void;
}

export interface RoomBus {
  /** Joins `room:<roomId>` privately with presence key `uid` and tracks `{ uid }` once joined. */
  subscribe(roomId: string, uid: string, h: RoomBusHandlers): void;
  send(event: 'live' | 'react', payload: Record<string, unknown>): void;
  close(): void;
}
