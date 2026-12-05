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

/** The favicon's reticle: ring and ticks in the current colour, the dot yellow. */
export function MarkIcon({ size }: { size?: number }): ReactElement {
  return (
    <Svg size={size}>
      <circle cx="8" cy="8" r="4.5" />
      <path d="M8 1.75v2.5M8 11.75v2.5M1.75 8h2.5M11.75 8h2.5" />
      <circle cx="8" cy="8" r="1.25" fill="var(--yellow)" stroke="none" />
    </Svg>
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
