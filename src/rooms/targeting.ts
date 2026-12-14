// Who an arcade player's sends go to. The client picks and logs each change as a `target` event; the
// server checks only that the target is another roster player (live scores are unsigned, so the mode
// itself cannot be enforced). See the spec's "Targeting".

import type { ArcadeWin } from '../sim';
import { HEALTH } from '../sim/arcade/tuning';

export type TargetMode = 'random' | 'leader' | 'attackers' | 'weakest';

/** The modes in key order: 1 random, 2 leader, 3 attackers, 4 weakest. */
export const TARGET_MODES: readonly TargetMode[] = ['random', 'leader', 'attackers', 'weakest'];

export interface TargetContext {
  /** This player's roster slot. */
  me: number;
  /** The round's roster, user ids by slot. */
  roster: readonly string[];
  /** Players never chosen: out (a result stored) or known knocked out. */
  out: ReadonlySet<string>;
  /** Live scores by user id; none yet counts as 0. */
  live: ReadonlyMap<string, number>;
  /** Live health by user id (knockout); none yet counts as full. */
  hp: ReadonlyMap<string, number>;
  /** The slot of whoever attacked this player most recently, or null. */
  lastAttacker: number | null;
  win: ArcadeWin;
  /** A number in [0, 1): Math.random in play, a seeded function in tests. */
  random: () => number;
}

/**
 * The slot `mode` aims at: never `me`, never anyone in `out`, and null when nobody is left.
 * - random: any open slot, uniformly, from one draw of `random`;
 * - leader: the highest live score (score race) or most health (knockout); weakest the opposite;
 * - attackers: `lastAttacker` while it is an open slot, else as random.
 * Ties go to the lower slot.
 */
export function chooseTarget(mode: TargetMode, ctx: TargetContext): number | null {
  const { roster, out } = ctx;
  const open: number[] = [];
  for (let s = 0; s < roster.length; s++) if (s !== ctx.me && !out.has(roster[s])) open.push(s);
  if (open.length === 0) return null;
  const random = (): number => {
    const r = ctx.random();
    // a draw outside [0, 1) still lands on an open slot
    const i = Number.isFinite(r) ? Math.floor(r * open.length) : 0;
    return open[Math.min(open.length - 1, Math.max(0, i))];
  };
  if (mode === 'random') return random();
  if (mode === 'attackers') return ctx.lastAttacker !== null && open.includes(ctx.lastAttacker) ? ctx.lastAttacker : random();
  const value = (s: number): number => (ctx.win === 'knockout' ? (ctx.hp.get(roster[s]) ?? HEALTH) : (ctx.live.get(roster[s]) ?? 0));
  let best = open[0];
  let bestValue = value(best);
  for (let i = 1; i < open.length; i++) {
    const v = value(open[i]);
    // strictly better only: a tie keeps the lower slot
    if (mode === 'leader' ? v > bestValue : v < bestValue) {
      best = open[i];
      bestValue = v;
    }
  }
  return best;
}
