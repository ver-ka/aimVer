import type { StaticImageData } from 'next/image';
import { TINTS, tintId } from '../home/TintFilters';

/**
 * A home card's own custom properties: its colour (`var(--accent)` for a drill's or the daily's, the
 * theme's accent; `var(--tool)` for a tool's), and its still (a CSS background, so it never holds up first
 * paint) with the filters that turn the still's marker into that colour, a dark theme's and a light one's
 * (TintFilters.tsx; ui.css picks by the mode); a card with no still sets none of these.
 */
export function cardStyle(colour: string, still?: StaticImageData): React.CSSProperties {
  const token = /^var\(--([a-z]+)\)$/.exec(colour)?.[1];
  const tint = TINTS.find((t) => t === token);
  const vars: Record<string, string> = { '--c': colour };
  if (still) {
    vars['--still'] = `url(${still.src})`;
    if (tint) {
      vars['--tint'] = `url(#${tintId(tint, false)})`;
      vars['--tint-light'] = `url(#${tintId(tint, true)})`;
    }
  }
  return vars as React.CSSProperties;
}
