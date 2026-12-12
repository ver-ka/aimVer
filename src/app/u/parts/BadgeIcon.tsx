import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { badgeDef, drawnTier, type BadgeFamily, type BadgeId } from '../../../account/badges';
import type { SupporterTier } from '../../../account/supporter';
import { MARK_VIEWBOX, MarkPaths } from '../../components/icons';
import { badgeColour, badgeColourOf } from './badgeColour';

// The badges' art: one glyph per family on the 16 grid of components/icons.tsx (stroke 1.5, round
// ends, currentColor), framed by a crosshair ring, decorative (the holder's label or tip carries the
// badge), each family in its own colour (BADGE_COLOUR). The dev badge is the aimVer cat instead of a
// glyph. The flask, heart and crown are Lucide's shapes (ISC licence) redrawn to this grid; the
// rest are drawn here. The supporter badge's tier (1+, 6+, 24+ months) is drawn as that many rings,
// nested inside the crosshair's (TIERS), in the same colour.

// every family but dev, which draws the cat (Ring)
const GLYPHS: Readonly<Record<Exclude<BadgeFamily, 'dev'>, ReactNode>> = {
  // a flask (Lucide flask-conical)
  beta: <path d="M6.25 1.75v4.5L2.6 12.6a1.1 1.1 0 0 0 .95 1.65h8.9a1.1 1.1 0 0 0 .95-1.65L9.75 6.25v-4.5M5 1.75h6M4.25 10h7.5" />,
  // a heart (Lucide heart)
  supporter: <path d="M8 13.75S1.75 10.25 1.75 5.9A3.15 3.15 0 0 1 8 4.6a3.15 3.15 0 0 1 6.25 1.3c0 4.35-6.25 7.85-6.25 7.85z" />,
  // a crown on its base (Lucide crown)
  first: <path d="M2 5l3 3.25L8 3l3 5.25L14 5l-1.25 6.75h-9.5zM3.75 14.25h8.5" />,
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
};

/**
 * Each tier's rings (radii on the 32 grid, the crosshair's first) and the glyph's box (its side, centred),
 * at each size. The glyph shrinks as rings close in, so a ring never touches it; the 16 px cut spaces
 * its rings wider and its glyph smaller, so they stay apart there too.
 */
const TIERS: Readonly<Record<1 | 2 | 3, Readonly<Record<'tile' | 'small', { rings: readonly number[]; glyph: number }>>>> = {
  1: { tile: { rings: [13], glyph: 13 }, small: { rings: [13], glyph: 13 } },
  2: { tile: { rings: [13, 10.25], glyph: 12 }, small: { rings: [13, 9.5], glyph: 10 } },
  3: { tile: { rings: [13, 10.25, 7.5], glyph: 9 }, small: { rings: [13, 9.5, 6], glyph: 6 } },
};

/**
 * the ring on a 32 grid: a circle with a tick at each quarter, the family's glyph (or the cat) inside;
 * the supporter badge's tier adds a ring inside it for each tier past the first. `small` thickens every
 * line so the 16 px cut on a leaderboard row stays legible.
 */
function Ring({ family, small, tier }: { family: BadgeFamily; small: boolean; tier: 1 | 2 | 3 }): ReactNode {
  const { rings, glyph } = TIERS[tier][small ? 'small' : 'tile'];
  const at = 16 - glyph / 2;
  // the glyph's lines keep their drawn width at any box (its grid is 16)
  const line = (small ? 1.95 : 1.38) / (glyph / 16);
  return (
    <>
      {rings.map((r, i) => (
        <circle key={r} className="bdg-ring" cx="16" cy="16" r={r} strokeWidth={small ? (i === 0 ? 2 : 1.5) : 1.25} />
      ))}
      <path d="M16 1v4M16 27v4M1 16h4M27 16h4" strokeWidth={small ? 2 : 1.5} />
      {family === 'dev' ? (
        <svg x="8.75" y="9.6" width="14.5" height="13.2" viewBox={MARK_VIEWBOX}>
          <MarkPaths weight={small ? 1.45 : 1} />
        </svg>
      ) : (
        <g transform={`translate(${at} ${at}) scale(${glyph / 16})`} strokeWidth={Number(line.toFixed(2))}>
          {GLYPHS[family]}
        </g>
      )}
    </>
  );
}

/**
 * A badge as drawn: `tile` (the profile and the picker) its ring at 32 px; `small` (a leaderboard row)
 * at 16 px. Decorative: the holder says what it is. One `.bdg` whose `--bdg-c` is the family's colour.
 * `tier` is the supporter badge's (none, or 0, draws the first; `data-tier` says which); other badges
 * ignore it.
 */
export function BadgeIcon({ id, size = 'tile', tier }: { id: BadgeId; size?: 'tile' | 'small'; tier?: SupporterTier | null }): ReactElement {
  const def = badgeDef(id);
  const small = size === 'small';
  const px = small ? 16 : 32;
  const drawn = drawnTier(id, tier);
  return (
    <span
      className={`bdg bdg-${size}`}
      data-family={def.family}
      data-colour={badgeColourOf(id)}
      data-tier={drawn ?? undefined}
      style={{ '--bdg-c': badgeColour(id) } as CSSProperties}
      aria-hidden="true"
    >
      <svg width={px} height={px} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <Ring family={def.family} small={small} tier={drawn ?? 1} />
      </svg>
    </span>
  );
}
