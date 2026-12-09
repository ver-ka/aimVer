'use client';

import type { FocusEvent, PointerEvent, ReactElement } from 'react';
import type { EarnedBadge } from '../../../account/badges';
import { badgeLines, badgeTip } from '../logic';
import { BadgeIcon } from './BadgeIcon';

/** The page's side gutter: a tip stays this far inside the screen. */
const GUTTER = 16;
/** A tip's widest. */
const TIP_MAX = 280;

/**
 * Places a badge's tip: centred under its badge, moved sideways to stay inside the badges' card (or,
 * narrower, the page's gutter), its caret still pointing at the badge; as wide as its widest line (each line wraps at its spaces when the
 * screen is narrower than it; a wrapped box would otherwise keep the width it had before wrapping).
 * Read when the tip shows (hover, focus or a tap).
 */
function placeTip(e: PointerEvent<HTMLLIElement> | FocusEvent<HTMLLIElement>): void {
  const el = e.currentTarget;
  const tip = el.querySelector<HTMLElement>('.pf-tip');
  if (tip === null) return;
  const r = el.getBoundingClientRect();
  const view = document.documentElement.clientWidth;
  const room = Math.max(0, Math.min(TIP_MAX, view - 2 * GUTTER));
  // laid out unseen at the widest it may be, to read its lines
  tip.style.cssText = `display: block; visibility: hidden; width: max-content; max-width: ${room}px`;
  const range = document.createRange();
  range.selectNodeContents(tip);
  const widest = Math.max(0, ...[...range.getClientRects()].map((x) => x.width));
  const box = getComputedStyle(tip);
  const chrome = parseFloat(box.paddingLeft) + parseFloat(box.paddingRight) + parseFloat(box.borderLeftWidth) + parseFloat(box.borderRightWidth);
  tip.style.cssText = '';
  const w = Math.min(room, Math.ceil(widest + chrome));
  const mid = r.left + r.width / 2;
  // inside the badges' card when it fits there (so it never hangs off the card's edge), else the page's gutter
  const card = el.closest('.pf-badges')?.getBoundingClientRect();
  const [lo, hi] = card !== undefined && card.width >= w ? [Math.max(GUTTER, card.left), Math.min(view - GUTTER, card.right)] : [GUTTER, view - GUTTER];
  const left = Math.min(Math.max(lo, mid - w / 2), hi - w);
  el.style.setProperty('--tip-w', `${w}px`);
  el.style.setProperty('--tip-x', `${Math.round(left - r.left)}px`);
  el.style.setProperty('--tip-caret', `${Math.round(mid - left)}px`);
}

/**
 * The badges a player holds, rarest first, each an icon tile in its family's colour (no label beside
 * it, as on a Discord profile); nothing without any. Hover, keyboard focus or a tap shows its tip: its
 * name, what it is for, when it was earned. Screen readers read the same from the badge's own text
 * (sr-only); the drawn tip is hidden from them, so it is read once.
 */
export function Badges({ badges }: { badges: readonly EarnedBadge[] }): ReactElement | null {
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
              onPointerEnter={placeTip}
              onFocus={placeTip}
              // a tap or click focuses it (and so shows its tip) where the browser would not by itself
              onClick={(e) => e.currentTarget.focus()}
            >
              <BadgeIcon id={b.id} />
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
