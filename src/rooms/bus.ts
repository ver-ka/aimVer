// The room's Realtime channel. Implementations: Supabase (private channel) and the fake.

import { ARCADE_SEQ_MAX } from './constants';

/** The broadcast room_attack sends on 'attack': who it is for, who sent it, and the sender's seq. */
export interface AttackPing { to: string; from: string; seq: number }

/**
 * An 'attack' broadcast's payload as the bus delivers it: `to` and `from` strings and `seq` an
 * integer in 1..ARCADE_SEQ_MAX, nothing else kept; null for any other payload (which is dropped).
 */
export function attackPing(p: unknown): AttackPing | null {
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return null;
  const { to, from, seq } = p as Record<string, unknown>;
  if (typeof to !== 'string' || typeof from !== 'string' || typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1 || seq > ARCADE_SEQ_MAX) return null;
  return { to, from, seq };
}

export interface RoomBusHandlers {
  nudge(): void;
  live(payload: unknown): void;
  react(payload: unknown): void;
  /** An attack aimed at someone in the room (room_attack's broadcast): only a well-formed `{ to, from, seq }`, seq an integer in 1..1023, is delivered. */
  attack(payload: AttackPing): void;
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
