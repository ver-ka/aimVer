'use client';

import type { FocusEvent, PointerEvent, ReactElement } from 'react';
import { badgeDef, type EarnedBadge } from '../../../account/badges';
import { badgeTip } from '../logic';
import { BadgeIcon } from './BadgeIcon';

/**
 * A tip as wide as fits: anchored at the badge's start when more of the screen lies after it, else at
 * its end, and no wider than that side's room (less the page's 16 px gutter), so a long tip wraps
 * inside the screen at any width instead of widening the page. Read when the tip shows (hover or focus).
 */
function placeTip(e: PointerEvent<HTMLLIElement> | FocusEvent<HTMLLIElement>): void {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const view = document.documentElement.clientWidth;
  const after = view - r.left;
  const side = after >= r.right ? 'start' : 'end';
  el.dataset.side = side;
  el.style.setProperty('--tip-room', `${Math.max(120, Math.floor((side === 'start' ? after : r.right) - 16))}px`);
}

/**
 * The badges a player holds, rarest first, each its glyph and name, its tip what it is for and when it
 * was earned; nothing without any. The tip (data-tip, the label) shows in two lines, what it is for,
 * then when (data-tip-lines): a long one wraps at its spaces, never inside the date.
 */
export function Badges({ badges }: { badges: readonly EarnedBadge[] }): ReactElement | null {
  if (badges.length === 0) return null;
  return (
    <section className="pf-badges" data-testid="profile-badges">
      <h2 className="pf-h">badges</h2>
      <ul className="pf-badge-list">
        {badges.map((b) => {
          const tip = badgeTip(b);
          return (
            <li
              key={b.id}
              className="pf-badge"
              data-testid="profile-badge"
              data-badge={b.id}
              tabIndex={0}
              data-tip={tip}
              data-tip-lines={tip.replace(' · ', '\n')}
              onPointerEnter={placeTip}
              onFocus={placeTip}
            >
              <BadgeIcon id={b.id} />
              <span className="pf-badge-name">{badgeDef(b.id).name}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
