import type { ReactElement, ReactNode } from 'react';
import { Frame, Wordmark } from './frame';

// The ice palette for share images. Satori cannot read CSS variables, so the images draw from this one
// constant; ice.test.ts holds it equal to globals.css's ice block (`:root, [data-theme='ice']`).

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

// The cards of a profile or a run are drawn on every request the CDN passes on; nothing is kept on the
// server, so junk paths leave no entries behind. The CDN keeps a card ten minutes and never serves it
// stale, so a rename, a new best, a ban, a hold, a hide or a deletion reaches a fresh fetch within ten
// minutes, and a widely posted link is drawn at most once per ten minutes, not once per crawler.
// Unfurlers keep their own copies. The wordmark holds nothing of a player, so it keeps its stale day.

/** A player's or a run's card. */
export const CARD_CACHE = 'public, max-age=0, s-maxage=600';
/** The wordmark card, for a profile or a run that is not shown. */
export const WORDMARK_CACHE = 'public, max-age=0, s-maxage=86400, stale-while-revalidate=86400';

/** A full ice card, 64 px in. */
export function IceFrame({ children }: { children: ReactNode }): ReactElement {
  return <Frame palette={ICE}>{children}</Frame>;
}

/** The `aimVer` wordmark alone, centred, in ice blue. */
export function IceWordmark(): ReactElement {
  return <Wordmark palette={ICE} />;
}
