import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { badgeDef, type BadgeFamily, type BadgeId } from '../../../account/badges';
import { MARK_VIEWBOX, MarkPaths } from '../../components/icons';
import { badgeColour, badgeColourOf, badgeTierLabel } from './badgeColour';

export { BADGE_COLOUR, badgeColour, badgeTierLabel, type BadgeColour } from './badgeColour';

// The badges' art: one glyph per family on the 16 grid of components/icons.tsx (stroke 1.5, round
// ends, currentColor), framed by a crosshair ring, decorative (the holder's label or tip carries the
// badge), each family in its own colour (BADGE_COLOUR). The dev badge is the aimVer cat instead of a
// glyph. The flask, heart, crown and flame are Lucide's shapes (ISC licence) redrawn to this grid; the
// rest are drawn here.

// every family but dev, which draws the cat (Ring)
const GLYPHS: Readonly<Record<Exclude<BadgeFamily, 'dev'>, ReactNode>> = {
  // a flask (Lucide flask-conical)
  beta: <path d="M6.25 1.75v4.5L2.6 12.6a1.1 1.1 0 0 0 .95 1.65h8.9a1.1 1.1 0 0 0 .95-1.65L9.75 6.25v-4.5M5 1.75h6M4.25 10h7.5" />,
  // a heart (Lucide heart)
  supporter: <path d="M8 13.75S1.75 10.25 1.75 5.9A3.15 3.15 0 0 1 8 4.6a3.15 3.15 0 0 1 6.25 1.3c0 4.35-6.25 7.85-6.25 7.85z" />,
  // a crown on its base (Lucide crown)
  first: <path d="M2 5l3 3.25L8 3l3 5.25L14 5l-1.25 6.75h-9.5zM3.75 14.25h8.5" />,
  // two chevrons, a rank's stripes
  top10: <path d="m3.5 7.75 4.5-4 4.5 4M3.5 12.25l4.5-4 4.5 4" />,
  // three steps, the first in the middle
  podium: <path d="M1.75 14.25v-5h4.5v-5.5h3.5v3.5h4.5v7zM6.25 9.25v5M9.75 7.25v7" />,
  // a target, a dot at its centre
  perfect: (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <circle cx="8" cy="8" r="3" />
      <circle cx="8" cy="8" r="0.6" fill="currentColor" />
    </>
  ),
  // a clock
  time: (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.75V8l2.25 1.5" />
    </>
  ),
  // three bars, rising
  runs: <path d="M3.5 13.25v-3.5M8 13.25v-7M12.5 13.25V2.75" />,
  // a flame (Lucide flame)
  streak: (
    <path d="M5.67 9.67A1.67 1.67 0 0 0 7.33 8c0-.92-.33-1.33-.67-2-.71-1.43-.15-2.7 1.33-4 .33 1.67 1.33 3.27 2.67 4.33 1.33 1.07 2 2.33 2 3.67a4.67 4.67 0 1 1-9.33 0c0-.77.29-1.53.67-2a1.67 1.67 0 0 0 1.67 1.67z" />
  ),
  // a radar of the five drills: the full pentagon, a player's shape inside it
  'all-rounder': <path d="M8 2l6.09 4.42-2.33 7.16H4.24L1.91 6.42zM8 4.8l2.47 2.8-.47 3.55-3.41-.81-1.44-2.87z" />,
};

/**
 * the ring on a 32 grid: a circle with a tick at each quarter, the family's glyph (or the cat) inside.
 * `small` thickens every line so the 16 px cut on a leaderboard row stays legible.
 */
function Ring({ family, small }: { family: BadgeFamily; small: boolean }): ReactNode {
  return (
    <>
      <circle className="bdg-ring" cx="16" cy="16" r="13" strokeWidth={small ? 2 : 1.25} />
      <path d="M16 1v4M16 27v4M1 16h4M27 16h4" strokeWidth={small ? 2 : 1.5} />
      {family === 'dev' ? (
        <svg x="8.75" y="9.6" width="14.5" height="13.2" viewBox={MARK_VIEWBOX}>
          <MarkPaths weight={small ? 1.45 : 1} />
        </svg>
      ) : (
        <g transform="translate(9.5 9.5) scale(0.8125)" strokeWidth={small ? 2.4 : 1.7}>
          {GLYPHS[family]}
        </g>
      )}
    </>
  );
}

/**
 * A badge as drawn: `tile` (the profile and the picker) its ring at 32 px, a tier's number (with its
 * unit) beside it; `small` (a leaderboard row) the ring alone at 16 px, no tier (the holder's name or
 * tip carries it). Decorative: the holder says what it is. One `.bdg` whose `--bdg-c` is the family's
 * colour.
 */
export function BadgeIcon({ id, size = 'tile' }: { id: BadgeId; size?: 'tile' | 'small' }): ReactElement {
  const def = badgeDef(id);
  const small = size === 'small';
  const px = small ? 16 : 32;
  const tier = small ? null : badgeTierLabel(id);
  return (
    <span className={`bdg bdg-${size}`} data-family={def.family} data-colour={badgeColourOf(id)} style={{ '--bdg-c': badgeColour(id) } as CSSProperties} aria-hidden="true">
      <svg width={px} height={px} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <Ring family={def.family} small={small} />
      </svg>
      {tier !== null && <span className="bdg-tier">{tier}</span>}
    </span>
  );
}
