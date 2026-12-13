import type { ReactElement } from 'react';

/**
 * The home cards' stills and clips are drawn with flat targets in a pure red marker over an arena of
 * pure greys (dev/still/scene.ts cardDisplay). One SVG filter per card colour turns the marker into that
 * colour and leaves the greys, or turns them to their inverse in a light theme; a card's art layer wears
 * `filter: url(#tint-<colour>)`, or `url(#tint-<colour>-light)` in a light theme (DrillCard.tsx cardStyle,
 * ui.css).
 *
 * The colour itself is the theme's CSS (`flood-color: var(--<colour>)`), so the filters are plain markup:
 * right from the first paint, before the page is live, and they follow a theme change at once.
 *
 * Per pixel x, with k = R - G (1 on the marker, 0 on a grey): out = base(x) - k·base(marker) + k·C, where
 * base is x itself in a dark theme and 1 - x in a light one. Linear in the pixel, so an edge or a fading
 * ring part marker and part grey comes out part colour and part grey. The first term is one matrix (BASE),
 * k·C the product of k (K) and the flood, and the two are added; every term stays within 0..1.
 */
export const TINTS = ['accent', 'tool'] as const;
export type Tint = (typeof TINTS)[number];

/** base(x) - k·base(marker), as a 4×5 feColorMatrix: dark (G, G, B); light (1 - R, 1 - R, 1 - R + G - B). */
export const BASE = {
  dark: '0 1 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0',
  light: '-1 0 0 0 1  -1 0 0 0 1  -1 1 -1 0 1  0 0 0 1 0',
} as const;

/** k = R - G in every colour channel, alpha kept. */
export const K = '1 -1 0 0 0  1 -1 0 0 0  1 -1 0 0 0  0 0 0 1 0';

/** The filter's id for a colour in a mode, as cardStyle names it. */
export const tintId = (t: Tint, light: boolean) => (light ? `tint-${t}-light` : `tint-${t}`);

export function TintFilters(): ReactElement {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      {TINTS.flatMap((t) =>
        ([false, true] as const).map((light) => (
          <filter key={tintId(t, light)} id={tintId(t, light)} colorInterpolationFilters="sRGB" x="0" y="0" width="1" height="1">
            <feColorMatrix in="SourceGraphic" type="matrix" values={light ? BASE.light : BASE.dark} result="base" />
            <feColorMatrix in="SourceGraphic" type="matrix" values={K} result="k" />
            <feFlood style={{ floodColor: `var(--${t})` }} result="c" />
            <feComposite in="k" in2="c" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="kc" />
            <feComposite in="base" in2="kc" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" />
          </filter>
        )),
      )}
    </svg>
  );
}
