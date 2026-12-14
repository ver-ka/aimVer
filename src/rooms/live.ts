// Live scores, reactions and read coalescing. Broadcasts are cosmetic; these filter what is shown.

import { HEALTH } from '../sim/arcade/tuning';
import { REACT_GAP_MS } from './constants';

export const REACTIONS = ['glhf', 'gg', 'nice', 'wp'] as const;
export type Reaction = (typeof REACTIONS)[number];

export function liveIntervalMs(rosterSize: number): number {
  return Math.max(1000, 500 * rosterSize);
}

/**
 * Sends a changed score at most once per interval, plus a changed final one. `T` is what counts as a
 * change, compared with ===: the score, or an arcade message's key (score, hp and ko).
 */
export class LiveThrottle<T = number> {
  private sentScore: T | null = null;
  private sentAt = -Infinity;

  constructor(private readonly intervalMs: number) {}

  offer(score: T, now: number): boolean {
    if (score === this.sentScore || now - this.sentAt < this.intervalMs) return false;
    this.sentScore = score;
    this.sentAt = now;
    return true;
  }

  /** The run's final message. */
  last(score: T): boolean {
    if (score === this.sentScore) return false;
    this.sentScore = score;
    return true;
  }
}

/**
 * What an arcade run's live message carries besides its score: `hp` (knockout only, 0..HEALTH) and
 * `ko` (knocked out). Cosmetic and anyone's, like the score (any member can send one with any roster
 * uid): shown, and read for targeting, where a ko hides a player for at most KO_TRUST_MS
 * (src/app/room/arcadeLink.ts). Only room_arcade's `out` is trusted as out.
 */
export interface LiveArcade {
  hp?: number;
  ko?: boolean;
}

/** What a live message's LiveThrottle compares: the score alone, or an arcade message's score, hp and ko together. */
export function liveKey(score: number, arcade?: LiveArcade): number | string {
  return arcade === undefined ? score : `${score}|${arcade.hp ?? ''}|${arcade.ko === true ? 1 : 0}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** The largest live score shown; a broadcast is cosmetic and anyone's. */
export const LIVE_SCORE_MAX = 1e7;

/**
 * A live message as shown: from a roster player, of this round, with a finite score. An arcade
 * message's `hp` (finite, held to 0..HEALTH) and `ko` (a boolean) are kept when good; a bad one of
 * them is dropped and the message kept. Without them it is as before, with neither key.
 */
export function liveAccepted(
  msg: unknown,
  round: { round: number; roster: readonly string[] } | null,
): ({ uid: string; round: number; score: number } & LiveArcade) | null {
  if (!round || !isObj(msg)) return null;
  const { uid, round: r, score, hp, ko } = msg;
  if (typeof uid !== 'string' || !round.roster.includes(uid)) return null;
  if (r !== round.round) return null;
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  // a score no drill reaches (or below zero) is held to 0..LIVE_SCORE_MAX: digits, never a long or signed figure
  const m: { uid: string; round: number; score: number } & LiveArcade = { uid, round: r, score: Math.min(LIVE_SCORE_MAX, Math.max(0, score)) };
  if (typeof hp === 'number' && Number.isFinite(hp)) m.hp = Math.min(HEALTH, Math.max(0, hp));
  if (typeof ko === 'boolean') m.ko = ko;
  return m;
}

/** At most one reaction per `REACT_GAP_MS` per uid. */
export class ReactGate {
  private lastAt = new Map<string, number>();

  allow(uid: string, now: number): boolean {
    const prev = this.lastAt.get(uid);
    if (prev !== undefined && now - prev < REACT_GAP_MS) return false;
    this.lastAt.set(uid, now);
    return true;
  }
}

export function reactAccepted(msg: unknown, members: readonly string[]): { uid: string; r: Reaction } | null {
  if (!isObj(msg)) return null;
  const { uid, r } = msg;
  if (typeof uid !== 'string' || !members.includes(uid)) return null;
  if (typeof r !== 'string' || !(REACTIONS as readonly string[]).includes(r)) return null;
  return { uid, r: r as Reaction };
}

/** At most one read in flight and one queued; calls during a read collapse into the queued one. */
export function coalesce(read: () => Promise<void>): () => void {
  let running = false;
  let queued = false;
  const run = (): void => {
    running = true;
    let p: Promise<void>;
    try {
      p = read();
    } catch (e) {
      p = Promise.reject(e);
    }
    p.catch(() => {}).then(() => {
      running = false;
      if (queued) {
        queued = false;
        run();
      }
    });
  };
  return () => {
    if (running) queued = true;
    else run();
  };
}
