import { badgeDef, type BadgeFamily, type BadgeId } from '../../../account/badges';

// The colour each badge family is drawn in, as a theme token (--purple and so on): every theme's
// tokens hold their contrast, so a badge reads in all of them. The profile's rings, the editor's picker
// and a leaderboard row's badge all draw from here.

export type BadgeColour = 'red' | 'green' | 'yellow' | 'blue' | 'purple' | 'cyan' | 'orange';

export const BADGE_COLOUR: Readonly<Record<BadgeFamily, BadgeColour>> = {
  dev: 'purple',
  supporter: 'red',
  first: 'yellow',
  podium: 'orange',
  perfect: 'green',
  beta: 'cyan',
};

/** A badge's colour token's name (`purple`). */
export function badgeColourOf(id: BadgeId): BadgeColour {
  return BADGE_COLOUR[badgeDef(id).family];
}

/** A badge's colour as CSS (`var(--purple)`), the ring's `--bdg-c`. */
export function badgeColour(id: BadgeId): string {
  return `var(--${badgeColourOf(id)})`;
}
