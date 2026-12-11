'use client';

import type { ReactElement } from 'react';
import type { EarnedBadge } from '../../../account/badges';
import { badgeLines, badgeTip } from '../logic';
import { tipHandlers, useTipClosers } from '../../components/tips';
import { BadgeIcon } from './BadgeIcon';

const PLACE = { tip: '.pf-tip', within: '.pf-badges' };
const HANDLERS = tipHandlers(PLACE);

/**
 * The badges a player holds, rarest first, each a crosshair ring in its family's colour (no label beside
 * it, as on a Discord profile; the supporter badge drawn at its tier); nothing without any. Hover,
 * keyboard focus or a tap shows its tip: its name (the supporter badge's with its tier's months), what
 * it is for, when it was earned. Screen readers read the same from the badge's own text
 * (sr-only); the drawn tip is hidden from them, so it is read once.
 */
export function Badges({ badges }: { badges: readonly EarnedBadge[] }): ReactElement | null {
  // a press elsewhere closes a tip; a resize places the one showing (components/tips.ts)
  useTipClosers('.pf-badge', PLACE);
  if (badges.length === 0) return null;
  return (
    <section className="pf-badges" data-testid="profile-badges">
      <h2 className="pf-h">badges</h2>
      <ul className="pf-badge-list">
        {badges.map((b) => {
          const lines = badgeLines(b);
          return (
            <li
              key={b.id}
              className="pf-badge"
              data-testid="profile-badge"
              data-badge={b.id}
              tabIndex={0}
              data-badge-tip={badgeTip(b)}
              // its tip placed as it shows; a tap or click focuses it (and so shows its tip)
              {...HANDLERS}
            >
              <BadgeIcon id={b.id} tier={b.tier} />
              <span className="sr-only">{lines.join(', ')}</span>
              <span className="pf-tip" aria-hidden="true">
                <span className="pf-tip-name">{lines[0]}</span>
                <span className="pf-tip-about">{lines[1]}</span>
                <span className="pf-tip-when">{lines[2]}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
