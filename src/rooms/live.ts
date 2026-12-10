// Live scores, reactions and read coalescing. Broadcasts are cosmetic; these filter what is shown.

import { REACT_GAP_MS } from './constants';

export const REACTIONS = ['glhf', 'gg', 'nice', 'wp'] as const;
export type Reaction = (typeof REACTIONS)[number];

export function liveIntervalMs(rosterSize: number): number {
  return Math.max(1000, 500 * rosterSize);
}

/** Sends a changed score at most once per interval, plus a changed final one. */
export class LiveThrottle {
  private sentScore: number | null = null;
  private sentAt = -Infinity;

  constructor(private readonly intervalMs: number) {}

  offer(score: number, now: number): boolean {
    if (score === this.sentScore || now - this.sentAt < this.intervalMs) return false;
    this.sentScore = score;
    this.sentAt = now;
    return true;
  }

  /** The run's final message. */
  last(score: number): boolean {
    if (score === this.sentScore) return false;
    this.sentScore = score;
    return true;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** The largest live score shown; a broadcast is cosmetic and anyone's. */
export const LIVE_SCORE_MAX = 1e7;

export function liveAccepted(
  msg: unknown,
  round: { round: number; roster: readonly string[] } | null,
): { uid: string; round: number; score: number } | null {
  if (!round || !isObj(msg)) return null;
  const { uid, round: r, score } = msg;
  if (typeof uid !== 'string' || !round.roster.includes(uid)) return null;
  if (r !== round.round) return null;
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  // a score no drill reaches (or below zero) is held to 0..LIVE_SCORE_MAX: digits, never a long or signed figure
  return { uid, round: r, score: Math.min(LIVE_SCORE_MAX, Math.max(0, score)) };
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
