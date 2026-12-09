'use client';

import type { FocusEvent, PointerEvent, ReactElement } from 'react';
import { badgeDef, type EarnedBadge } from '../../../account/badges';
import { badgeTip } from '../logic';
import { BadgeIcon } from './BadgeIcon';

/**
 * A tip as wide as fits, and no wider than its text: anchored at the badge's start when more of the
 * screen lies after it, else at its end, its lines wrapped at no more than that side's room (less the
 * page's 16 px gutter) or 320 px, so a long tip wraps inside the screen at any width instead of widening
 * the page. Its width is its widest line's, measured on a hidden copy in the tip's font (a wrapped
 * box would otherwise keep the width it had before wrapping). Read when the tip shows (hover or focus).
 */
function placeTip(e: PointerEvent<HTMLLIElement> | FocusEvent<HTMLLIElement>): void {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const view = document.documentElement.clientWidth;
  const after = view - r.left;
  const side = after >= r.right ? 'start' : 'end';
  const room = Math.min(320, Math.max(120, Math.floor((side === 'start' ? after : r.right) - 16)));
  el.dataset.side = side;
  const probe = document.createElement('span');
  probe.className = 'pf-tip-probe';
  probe.style.maxWidth = `${room}px`;
  probe.textContent = el.dataset.tipLines ?? '';
  el.append(probe);
  const range = document.createRange();
  range.selectNodeContents(probe);
  const widest = Math.max(0, ...[...range.getClientRects()].map((x) => x.width));
  const box = getComputedStyle(probe);
  const chrome = parseFloat(box.paddingLeft) + parseFloat(box.paddingRight) + parseFloat(box.borderLeftWidth) + parseFloat(box.borderRightWidth);
  probe.remove();
  el.style.setProperty('--tip-w', `${Math.min(room, Math.ceil(widest + chrome))}px`);
}

/**
 * The badges a player holds, rarest first, each its glyph and name, its tip what it is for and when it
 * was earned; nothing without any. The tip (data-tip, the label) shows in two lines, what it is for,
 * then when (data-tip-lines): a long one wraps at its spaces, never inside the date. Screen readers
 * read the tip from the badge's own text (sr-only), not from the drawn one.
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
              {/* the tip for screen readers; the drawn one is decoration (its alt text is empty) */}
              <span className="sr-only">, {tip}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
