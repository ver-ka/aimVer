import type { ReactElement, ReactNode } from 'react';

// The share cards' shared frame and wordmark, drawn in whichever palette a card passes: the profile card
// its One Dark `theme`, the converter and the run card `ICE`. next/og cannot read CSS variables, so a card
// names its colours here.

export interface OgPalette {
  bg: string;
  fg: string;
  blue: string;
}

export const OG_PAD = 64;

/** The full card: the palette's background and text colour, 64 px in. */
export function Frame({ palette, children }: { palette: OgPalette; children: ReactNode }): ReactElement {
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: palette.bg, color: palette.fg, padding: OG_PAD }}>
      {children}
    </div>
  );
}

/** A card of the `aimVer` wordmark alone, centred, in the palette's blue. */
export function Wordmark({ palette }: { palette: OgPalette }): ReactElement {
  return (
    <Frame palette={palette}>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: palette.blue, fontSize: 160, letterSpacing: -6 }}>aimVer</div>
    </Frame>
  );
}
