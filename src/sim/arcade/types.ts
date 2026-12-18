import { CLASSIC_DRILLS, type DrillId } from '../types';

/** How a round is won: most points, or the last one standing. */
export type ArcadeWin = 'score' | 'knockout';

/** What a round says about itself: the rules version and the win condition. */
export interface ArcadeRound { v: 1; win: ArcadeWin }

/** A run's arcade config: the round, this player's roster slot and the roster size. */
export interface ArcadeConfig extends ArcadeRound { slot: number; roster: number }

export type AttackKind = 'tiny' | 'shrink' | 'drift' | 'rush' | 'mirror' | 'blackout' | 'fog';

/** Every attack, in wire-code order: the index is the code. */
export const ATTACK_KINDS: readonly AttackKind[] = ['tiny', 'shrink', 'drift', 'rush', 'mirror', 'blackout', 'fog'];

export type PowerUp = 'shield' | 'cleanse' | 'double' | 'focus' | 'big' | 'heal';

/** Every power-up, in the order a cumulative-weight pick walks them. */
export const POWER_UPS: readonly PowerUp[] = ['shield', 'cleanse', 'double', 'focus', 'big', 'heal'];

export type Level = 1 | 2 | 3 | 4;

/** An attack sent: `to` is a roster slot, `sentMs` an integer. */
export interface Send { seq: number; to: number; kind: AttackKind; level: Level; sentMs: number }

/** An attack received from roster slot `from`. */
export interface Incoming { from: number; seq: number; kind: AttackKind; level: Level; sentMs: number }

const VISUAL_ATTACKS: readonly AttackKind[] = ['tiny', 'mirror', 'blackout', 'fog'];

/** The attacks that make sense in a drill: tracking and clusters have no lifetime or spawn pace to attack. */
export function attacksFor(drill: DrillId): readonly AttackKind[] {
  return drill === 'tracking' || drill === 'clusters' ? VISUAL_ATTACKS : ATTACK_KINDS;
}

/** The drills each win condition plays: the classic five (never the switch drills); a knockout has no clusters. */
export const ARCADE_DRILLS: Record<ArcadeWin, readonly DrillId[]> = {
  score: CLASSIC_DRILLS,
  knockout: ['gridshot', 'flicks', 'precision', 'tracking'],
};
