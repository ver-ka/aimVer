import type { ReactElement, ReactNode } from 'react';

function Svg({ size = 16, children }: { size?: number; children: ReactNode }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/**
 * The aimVer cat: a winking cat with a crosshair eye, in the current colour. This is the small cut of
 * the mark (thicker lines, no mouth), the one drawn at 32 px and under, as in the navbar and the favicon.
 */
export function MarkIcon({ size }: { size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox={MARK_VIEWBOX} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <MarkPaths />
    </svg>
  );
}

/** the mark's own grid, for a holder that nests the cat in a larger drawing (the dev badge). */
export const MARK_VIEWBOX = '-80 -82 160 146';

/** the small cut's three strokes on MARK_VIEWBOX; `weight` thickens them where the cat is drawn smaller still. */
export function MarkPaths({ weight = 1 }: { weight?: number }): ReactElement {
  return (
    <>
      <path d="M-22,-46 Q0,-51 22,-46 L47,-66 Q57,-73 59,-62 Q70,-30 70,2 C70,32 45,50 0,50 C-45,50 -70,32 -70,2 Q-70,-30 -59,-62 Q-57,-73 -47,-66 Z" strokeWidth={15 * weight} />
      <path d="M-44,6 Q-30,-9 -16,6" strokeWidth={13 * weight} />
      <path d="M30,-8V-20M30,12V24M20,2H8M40,2H52" strokeWidth={11 * weight} />
    </>
  );
}

export function SignOutIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M6.5 2.5h-3v11h3M6 8h7M10.5 5.5 13 8l-2.5 2.5" />
    </Svg>
  );
}

export function CheckIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="m3 8.5 3.25 3.25L13 4.5" />
    </Svg>
  );
}

const CHEVRON = { left: 'm10 3.5-4.5 4.5 4.5 4.5', right: 'm6 3.5 4.5 4.5L6 12.5', down: 'm3.5 6 4.5 4.5L12.5 6' } as const;

export function ChevronIcon({ dir, size }: { dir: 'left' | 'right' | 'down'; size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d={CHEVRON[dir]} />
    </Svg>
  );
}

export function CrossIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="m3.5 3.5 9 9m0-9-9 9" />
    </Svg>
  );
}

export function CopyIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
    </Svg>
  );
}

/** The sun: shown while the page is light. */
export function SunIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.05 1.05M11.55 11.55l1.05 1.05M3.4 12.6l1.05-1.05M11.55 4.45l1.05-1.05" />
    </Svg>
  );
}

/** The moon: shown while the page is dark. */
export function MoonIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M13.25 9.4A5.5 5.5 0 0 1 6.6 2.75a5.5 5.5 0 1 0 6.65 6.65Z" />
    </Svg>
  );
}

/** A painter's palette, its thumb hole at the lower right: the footer's theme button. */
export function PaletteIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M8 1.75a6.25 6.25 0 0 0 0 12.5c.8 0 1.3-.55 1.3-1.2 0-.35-.13-.65-.35-.9-.22-.25-.35-.55-.35-.9 0-.7.55-1.25 1.25-1.25h1.4A2.75 2.75 0 0 0 14 7.25C14 4.2 11.3 1.75 8 1.75Z" />
      <path d="M4.75 8.25h.01M6 5h.01M9 4.25h.01M11.5 5.75h.01" />
    </Svg>
  );
}

/** The share glyph: a box with an arrow leaving its top. */
export function ShareIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M5.5 6.5h-2v7h9v-7h-2M8 2.5v7M5.5 5 8 2.5 10.5 5" />
    </Svg>
  );
}

// The action icons below are redrawn to the 16 grid from Lucide (ISC licence): play, pencil, trash-2 and arrow-left.

export function PlayIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M4.5 2.75v10.5L13 8z" />
    </Svg>
  );
}

export function EditIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M2.75 13.25 3.5 10 10.75 2.75a1.4 1.4 0 0 1 2 0l.5.5a1.4 1.4 0 0 1 0 2L6 12.5zM9.5 4l2.5 2.5" />
    </Svg>
  );
}

export function DeleteIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M2.5 4.25h11M6 4.25V2.75h4v1.5M3.75 4.25l.6 8.5a1 1 0 0 0 1 .92h5.3a1 1 0 0 0 1-.92l.6-8.5M6.75 7v3.75M9.25 7v3.75" />
    </Svg>
  );
}

export function BackIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M13 8H3M7.25 3.75 3 8l4.25 4.25" />
    </Svg>
  );
}

/** A crown: the room's host (on their row, and on `make host`). */
export function CrownIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <path d="M2.5 12.5h11M3 10.5 2 4.5l3.5 2.5L8 3l2.5 4L14 4.5l-1 6z" />
    </Svg>
  );
}
