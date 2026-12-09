import { badgeDef, type BadgeFamily, type BadgeId } from '../../../account/badges';

// The colour each badge family is drawn in, as a theme token (--purple and so on): every theme's
// tokens hold their contrast, so a badge reads in all of them. The profile's tiles, the editor's picker
// and a leaderboard row's badge all draw from here.

export type BadgeColour = 'red' | 'green' | 'yellow' | 'blue' | 'purple' | 'cyan' | 'orange';

export const BADGE_COLOUR: Readonly<Record<BadgeFamily, BadgeColour>> = {
  dev: 'purple',
  supporter: 'red',
  first: 'yellow',
  top10: 'orange',
  podium: 'yellow',
  perfect: 'green',
  beta: 'cyan',
  time: 'blue',
  runs: 'cyan',
  streak: 'orange',
  'all-rounder': 'green',
};

/** A badge's colour token's name (`purple`). */
export function badgeColourOf(id: BadgeId): BadgeColour {
  return BADGE_COLOUR[badgeDef(id).family];
}

/** A badge's colour as CSS (`var(--purple)`), for a holder drawing the badge outside BadgeIcon. */
export function badgeColour(id: BadgeId): string {
  return `var(--${badgeColourOf(id)})`;
}

/** a time or streak tier's unit, shown after its number since a badge has no label beside it. */
const TIER_UNIT: Readonly<Partial<Record<BadgeFamily, string>>> = { time: 'h', streak: 'd' };

/** the number drawn beside a tier's ring (`100h`, `10k`, `30d`); null for a badge without tiers. */
export function badgeTierLabel(id: BadgeId): string | null {
  const def = badgeDef(id);
  return def.tier === null ? null : `${def.tier}${TIER_UNIT[def.family] ?? ''}`;
}
