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
