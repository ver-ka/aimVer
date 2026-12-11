// The room as the client sees it. Times are epoch ms.

import type { NameColourId } from '../account/nameColours';
import type { TwistId } from '../daily/twists';
import { matchOver, type RoomStatus, type Standing } from './score';
import type { RoomMatch, RoomSettings, RoundConfig, StoredRoomSettings } from './settings';

export type RoomPhase = 'lobby' | 'round' | 'between' | 'over';

/** Ready when `readyAt !== null`; `nameColour` is theirs while they are a supporter (room_state's supporter_active), else null. */
export interface RoomMember { userId: string; handle: string; avatarUrl: string | null; nameColour: NameColourId | null; readyAt: number | null; watching: boolean; joinedAt: number; seenAt: number }

export interface RoomRoundView { round: number; match: number; config: RoundConfig; seed: number | null; twist: TwistId | null; goAt: number; deadline: number; roster: string[]; closed: boolean }

export interface RoomResult {
  round: number;
  userId: string;
  handle: string;
  avatarUrl: string | null;
  status: RoomStatus;
  score: number;
  hits: number;
  shots: number;
  accuracy: number;
  place: number;
  points: number;
}

/** `round` is the latest round of the current match; `results` are the current match's closed rounds. */
export interface RoomState {
  id: string;
  code: string;
  host: string | null;
  public: boolean;
  locked: boolean;
  settings: StoredRoomSettings;
  match: number;
  phase: RoomPhase;
  members: RoomMember[];
  round: RoomRoundView | null;
  results: RoomResult[];
  now: number;
}

export interface RoomPeek { code: string; settings: RoomSettings; players: number; phase: RoomPhase; public: boolean; locked: boolean }

export type RoomRead = { kind: 'none' } | { kind: 'outside'; kicked: boolean; peek: RoomPeek } | { kind: 'in'; state: RoomState };

export type RoomAction =
  | { kind: 'seen' }
  | { kind: 'ready'; on: boolean }
  | { kind: 'watch'; on: boolean }
  | { kind: 'kick'; userId: string }
  | { kind: 'host'; userId: string }
  | { kind: 'public'; on: boolean }
  | { kind: 'lock'; on: boolean }
  | { kind: 'leave' }
  | { kind: 'new_match' };

/** A member call's refusal: `not_found` also for a stranger (no membership row), `not_member` for a member who left or was kicked. */
export type RoomActError = 'not_found' | 'not_member' | 'not_host' | 'busy' | 'banned';

/** The phase from the current match's rounds, in order. */
export function phaseOf(match: RoomMatch, rounds: readonly { closed: boolean }[], standings: readonly Standing[]): RoomPhase {
  if (rounds.length === 0) return 'lobby';
  if (!rounds[rounds.length - 1].closed) return 'round';
  return matchOver(match, rounds.filter((r) => r.closed).length, standings) ? 'over' : 'between';
}
