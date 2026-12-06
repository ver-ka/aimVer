import type { ReactElement, ReactNode } from 'react';
import { Frame, Wordmark } from './frame';

// The ice palette for share images. Satori cannot read CSS variables, so the images draw from this one
// constant; ice.test.ts holds it equal to globals.css's ice block (`:root, [data-sky]`).

export type IceToken = 'bg' | 'bg2' | 'bg3' | 'line' | 'edge' | 'fg' | 'dim' | 'hi' | 'silver' | 'red' | 'green' | 'yellow' | 'blue' | 'purple' | 'cyan' | 'orange';

export const ICE: Readonly<Record<IceToken, string>> = {
  bg: '#1b2230',
  bg2: '#151b27',
  bg3: '#222b3b',
  line: '#33405a',
  edge: '#647797',
  fg: '#a9bad0',
  dim: '#8394ad',
  hi: '#e6f1fb',
  silver: '#c3d0df',
  red: '#e0717a',
  green: '#98c379',
  yellow: '#e5c07b',
  blue: '#5cc2ff',
  purple: '#c678dd',
  cyan: '#56b6c2',
  orange: '#d19a66',
};

export const OG_SIZE = { width: 1200, height: 630 } as const;

/** A full ice card, 64 px in. */
export function IceFrame({ children }: { children: ReactNode }): ReactElement {
  return <Frame palette={ICE}>{children}</Frame>;
}

/** The `aimVer` wordmark alone, centred, in ice blue. */
export function IceWordmark(): ReactElement {
  return <Wordmark palette={ICE} />;
}
