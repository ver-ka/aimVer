import type { ReactElement, ReactNode } from 'react';
import type { Provider } from '../../../account/backend';
import type { Platform } from '../../../account/socials';

// The socials' glyphs: simple monochrome outlines drawn here (no icon dependency), 20 px in
// currentColor, so a link's colour (dim, bright on hover) is the glyph's. Decorative: the link
// beside or around a glyph carries the platform's name.

function Glyph({ children }: { children: ReactNode }): ReactElement {
  return (
    <svg className="pf-glyph" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const GLYPHS: Record<Platform, ReactNode> = {
  // The X mark: a slanted bar crossed by a thin stroke.
  x: (
    <>
      <path d="M4.5 4h4l11 16h-4z" />
      <path d="M19.5 4l-6.3 7.2M10.8 13.8 4.5 20" />
    </>
  ),
  // A speech box with a notched corner and two bars.
  twitch: (
    <>
      <path d="M5 3.5h14.5v10l-4 4H12l-3 3v-3H5z" />
      <path d="M11 8v4.2M15.2 8v4.2" />
    </>
  ),
  // A rounded screen with a play mark.
  youtube: (
    <>
      <rect x="2.5" y="5.5" width="19" height="13" rx="4" />
      <path d="M10.2 9.3v5.4l4.6-2.7z" fill="currentColor" />
    </>
  ),
  // A controller-shaped face with two eyes.
  discord: (
    <>
      <path d="M8.2 6.3A15 15 0 0 1 12 5.8a15 15 0 0 1 3.8.5c1.8 2.5 2.9 5.4 2.9 9.1-1.4 1.2-3 2-4.7 2.4l-.9-1.6M8.2 6.3C6.4 8.8 5.3 11.7 5.3 15.4c1.4 1.2 3 2 4.7 2.4l.9-1.6" />
      <path d="M8.9 15.2c2 .9 4.2.9 6.2 0" />
      <circle cx="9.7" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="14.3" cy="12" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  // A note with a flag: the tiktok mark in outline.
  tiktok: (
    <>
      <path d="M13.5 3.5v11.3a3.3 3.3 0 1 1-3.3-3.3" />
      <path d="M13.5 3.5c.4 2.6 2.2 4.3 5 4.5" />
    </>
  ),
  // A crosshair: kovaaks, the aim trainer (linked through its steam profile).
  kovaaks: (
    <>
      <circle cx="12" cy="12" r="7" />
      <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  // A globe.
  website: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5M12 3.5C9.7 5.9 8.6 8.7 8.6 12s1.1 6.1 3.4 8.5" />
    </>
  ),
};

export function SocialGlyph({ platform }: { platform: Platform }): ReactElement {
  return <Glyph>{GLYPHS[platform]}</Glyph>;
}

/** The sign in providers' glyphs, in the same outline style: discord's is the social one. */
const PROVIDER_GLYPHS: Record<Exclude<Provider, 'discord'>, ReactNode> = {
  // An open G: a ring broken at the top right, its bar reaching in.
  google: <path d="M19.6 10.6c.1.5.1.9.1 1.4 0 4.5-3.2 7.8-7.7 7.8a7.8 7.8 0 1 1 5.2-13.6M12.4 11.6h7.2" />,
  // A cat's head and its tail: the github mark in outline.
  github: (
    <>
      <path d="M9.2 20.5v-2.6c0-.8.2-1.4.6-1.8-2.7-.3-5.3-1.3-5.3-5.6 0-1.2.4-2.3 1.2-3.1-.2-.4-.5-1.6.1-3.2 0 0 1-.3 3.3 1.2a11 11 0 0 1 5.8 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.6.3 2.8.1 3.2.8.8 1.2 1.9 1.2 3.1 0 4.3-2.6 5.3-5.3 5.6.4.4.7 1.1.7 2v2.4" />
      <path d="M9.2 18.4c-2.8.9-3.4-1.4-4.7-1.8" />
    </>
  ),
};

export function ProviderGlyph({ provider }: { provider: Provider }): ReactElement {
  return provider === 'discord' ? <SocialGlyph platform="discord" /> : <Glyph>{PROVIDER_GLYPHS[provider]}</Glyph>;
}
