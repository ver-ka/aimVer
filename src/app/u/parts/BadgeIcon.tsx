import type { ReactElement, ReactNode } from 'react';
import { badgeDef, type BadgeFamily, type BadgeId } from '../../../account/badges';

// The badges' art: one glyph per family on the 16 grid of components/icons.tsx (stroke 1.5, round
// ends, currentColor, so the holder's ink is the glyph's), decorative (the name or the tip beside it
// carries the badge). A tier draws its number beside the glyph (`.bdg-tier`). The code, flask, heart,
// crown and flame are Lucide's shapes (ISC licence) redrawn to this grid; the rest are drawn here.

/** The five dots of all-rounder, one per drill, at a star's points around (8, 8.5). */
const STAR = [0, 72, 144, 216, 288].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return [Math.round((8 + 5.4 * Math.sin(a)) * 100) / 100, Math.round((8.5 - 5.4 * Math.cos(a)) * 100) / 100] as const;
});

const GLYPHS: Readonly<Record<BadgeFamily, ReactNode>> = {
  // `</>` (Lucide code-xml)
  dev: <path d="M4.5 4.5 1.5 8l3 3.5M11.5 4.5l3 3.5-3 3.5M9.25 2.75l-2.5 10.5" />,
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
  // five dots at a star's points, one per drill
  'all-rounder': (
    <>
      {STAR.map(([cx, cy]) => (
        <circle key={`${cx},${cy}`} cx={cx} cy={cy} r="1.4" fill="currentColor" stroke="none" />
      ))}
    </>
  ),
};

/** A badge's glyph, and its tier's number beside it when it has one: one inline `.bdg`, in the holder's colour. */
export function BadgeIcon({ id, size = 16 }: { id: BadgeId; size?: number }): ReactElement {
  const def = badgeDef(id);
  return (
    <span className="bdg" data-family={def.family}>
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {GLYPHS[def.family]}
      </svg>
      {def.tier !== null && (
        <span className="bdg-tier" aria-hidden="true">
          {def.tier}
        </span>
      )}
    </span>
  );
}
