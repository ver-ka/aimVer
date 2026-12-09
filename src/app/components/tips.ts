import { useEffect, type FocusEvent, type MouseEvent, type PointerEvent } from 'react';

// A badge's drawn tip, shared by the profile's strip and a leaderboard row's badge: placed when it
// shows, shown on hover, focus or a tap, and let go of on a press elsewhere. The holder is focusable
// (tabIndex 0) and holds its tip (`tip`, a selector) inside it; CSS shows the tip on the holder's
// :focus, and on :hover where there is a pointer that hovers.

/** The page's side gutter: a tip stays this far inside the screen. */
const GUTTER = 16;
/** A tip's widest. */
const TIP_MAX = 280;

/** Where a holder's tip lives and what it may stay inside: `within`, a card it keeps to when it fits. */
export interface TipPlace {
  tip: string;
  within?: string;
}

/**
 * Places a holder's tip: centred on its holder, moved sideways to stay inside `within` (lined up with
 * its padding) when it fits there, else inside the page's gutter, its caret still on the holder; as wide
 * as its widest line of text (each line wraps at its spaces when the room is narrower than it; a wrapped
 * box would otherwise keep the width it had before wrapping). Sets --tip-w, --tip-x and --tip-caret on
 * the holder. Run when the tip shows and again when the window is resized while it shows.
 */
export function placeTip(el: HTMLElement, place: TipPlace): void {
  const tip = el.querySelector<HTMLElement>(place.tip);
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
  const card = place.within === undefined ? null : el.closest<HTMLElement>(place.within);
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

/** The holder's handlers: place its tip as it shows (hover or focus), and focus it on a tap or click where the browser would not by itself. */
export function tipHandlers(place: TipPlace): {
  onPointerEnter: (e: PointerEvent<HTMLElement>) => void;
  onFocus: (e: FocusEvent<HTMLElement>) => void;
  onClick: (e: MouseEvent<HTMLElement>) => void;
} {
  const show = (e: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) => placeTip(e.currentTarget, place);
  return { onPointerEnter: show, onFocus: show, onClick: (e) => e.currentTarget.focus() };
}

/**
 * While mounted: a press outside the focused holder (`holder`, a selector) lets go of it, so a tap
 * elsewhere closes its tip whatever the browser does with focus on a tap; and a resize places the tips
 * that show again.
 */
export function useTipClosers(holder: string, place: TipPlace): void {
  const { tip, within } = place;
  useEffect(() => {
    const down = (e: globalThis.PointerEvent) => {
      const open = document.activeElement;
      if (open instanceof HTMLElement && open.matches(holder) && !(e.target instanceof Node && open.contains(e.target))) open.blur();
    };
    const resize = () => {
      for (const el of document.querySelectorAll<HTMLElement>(`${holder}:is(:focus, :hover)`)) placeTip(el, { tip, within });
    };
    document.addEventListener('pointerdown', down);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', down);
      window.removeEventListener('resize', resize);
    };
  }, [holder, tip, within]);
}
