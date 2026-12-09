'use client';

import { useEffect, type FocusEvent, type PointerEvent, type ReactElement } from 'react';
import type { EarnedBadge } from '../../../account/badges';
import { badgeLines, badgeTip } from '../logic';
import { BadgeIcon } from './BadgeIcon';

/** The page's side gutter: a tip stays this far inside the screen. */
const GUTTER = 16;
/** A tip's widest. */
const TIP_MAX = 280;

/**
 * Places a badge's tip: centred under its badge, moved sideways to stay inside the badges' card, lined
 * up with its tiles (its padding), or when narrower than the tip the page's gutter, its caret still on
 * the badge; as wide as its widest line of text (each line wraps at its spaces when the room is narrower
 * than it; a wrapped box would otherwise keep the width it had before wrapping). Run when the tip shows
 * (hover, focus or a tap) and again when the window is resized while it shows.
 */
function placeTip(el: HTMLElement): void {
  const tip = el.querySelector<HTMLElement>('.pf-tip');
  if (tip === null) return;
  const r = el.getBoundingClientRect();
  const view = document.documentElement.clientWidth;
  const room = Math.max(0, Math.min(TIP_MAX, view - 2 * GUTTER));
  // laid out unseen at the widest it may be, to read its lines: the text's line boxes only (a block
  // line's own box is the tip's full width)
  tip.style.cssText = `display: block; visibility: hidden; width: max-content; max-width: ${room}px`;
  let widest = 0;
  const walk = document.createTreeWalker(tip, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const x of range.getClientRects()) widest = Math.max(widest, x.width);
  }
  const box = getComputedStyle(tip);
  const chrome = parseFloat(box.paddingLeft) + parseFloat(box.paddingRight) + parseFloat(box.borderLeftWidth) + parseFloat(box.borderRightWidth);
  tip.style.cssText = '';
  const w = Math.min(room, Math.ceil(widest + chrome));
  const mid = r.left + r.width / 2;
  const card = el.closest<HTMLElement>('.pf-badges');
  let [lo, hi] = [GUTTER, view - GUTTER];
  if (card !== null) {
    const c = card.getBoundingClientRect();
    const cs = getComputedStyle(card);
    const [inLo, inHi] = [c.left + parseFloat(cs.paddingLeft), c.right - parseFloat(cs.paddingRight)];
    if (inHi - inLo >= w) [lo, hi] = [Math.max(lo, inLo), Math.min(hi, inHi)];
    else if (c.width >= w) [lo, hi] = [Math.max(lo, c.left), Math.min(hi, c.right)];
  }
  const left = Math.min(Math.max(lo, mid - w / 2), hi - w);
  el.style.setProperty('--tip-w', `${w}px`);
  el.style.setProperty('--tip-x', `${Math.round(left - r.left)}px`);
  el.style.setProperty('--tip-caret', `${Math.round(mid - left)}px`);
}

const onShow = (e: PointerEvent<HTMLLIElement> | FocusEvent<HTMLLIElement>) => placeTip(e.currentTarget);

/**
 * While the strip is on the page: a press outside the focused badge lets go of it (so a tap elsewhere
 * closes its tip, whatever the browser does with focus on a tap), and a resize places the tips that
 * show again.
 */
function useTipClosers(): void {
  useEffect(() => {
    const down = (e: globalThis.PointerEvent) => {
      const open = document.activeElement;
      if (open instanceof HTMLElement && open.matches('.pf-badge') && !(e.target instanceof Node && open.contains(e.target))) open.blur();
    };
    const resize = () => {
      for (const el of document.querySelectorAll<HTMLElement>('.pf-badge:is(:focus, :hover)')) placeTip(el);
    };
    document.addEventListener('pointerdown', down);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', down);
      window.removeEventListener('resize', resize);
    };
  }, []);
}

/**
 * The badges a player holds, rarest first, each an icon tile in its family's colour (no label beside
 * it, as on a Discord profile); nothing without any. Hover, keyboard focus or a tap shows its tip: its
 * name, what it is for, when it was earned. Screen readers read the same from the badge's own text
 * (sr-only); the drawn tip is hidden from them, so it is read once.
 */
export function Badges({ badges }: { badges: readonly EarnedBadge[] }): ReactElement | null {
  useTipClosers();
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
              onPointerEnter={onShow}
              onFocus={onShow}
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
