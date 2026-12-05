'use client';

import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { socialLink, socialText, type Platform, type Socials as SocialsData } from '../../../account/socials';
import { CopyIcon } from '../../components/icons';
import { PLATFORM_LABEL } from '../../copy';
import { SocialGlyph } from './icons';

/** How long a copy button reads `copied`. */
const COPIED_MS = 1500;

/**
 * A button that puts `text()` on the clipboard and reads `copied` (or `failed`) for 1.5 s. `name`,
 * when given, is its accessible name while it reads `label`.
 */
export function CopyButton({ label, name, text, className }: { label: ReactNode; name?: string; text: () => string; className?: string }): ReactElement {
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (said === null) return;
    const t = setTimeout(() => setSaid(null), COPIED_MS);
    return () => clearTimeout(t);
  }, [said]);
  return (
    <button
      type="button"
      className={className ?? 'btn'}
      aria-label={said === null ? name : undefined}
      onClick={() => {
        // No clipboard outside a secure context (a plain http address other than localhost).
        if (!navigator.clipboard) {
          setSaid('failed');
          return;
        }
        navigator.clipboard.writeText(text()).then(
          () => setSaid('copied'),
          () => setSaid('failed'),
        );
      }}
    >
      {said ?? label}
      {/* The feedback is announced as it appears; the button keeps its own name. */}
      <span className="sr-only" role="status">
        {said ?? ''}
      </span>
    </button>
  );
}

/** Links built from a stored handle by the platform's pattern only: never the stored text as a URL. */
const LINKED: readonly Exclude<Platform, 'discord' | 'website'>[] = ['x', 'twitch', 'youtube', 'tiktok', 'kovaaks'];
/** A profile link leaves aimver: no opener, no referrer, and no endorsement of the player's site. */
const REL = 'noopener noreferrer nofollow ugc';

/**
 * The player's socials: a glyph link per platform, the website with its domain, discord as its
 * username with `copy` (not a link). Each value is rendered as text; an invalid one is left out.
 */
export function Socials({ socials }: { socials: SocialsData }): ReactElement | null {
  const links = LINKED.flatMap((p) => {
    const v = socials[p];
    const href = v === undefined ? null : socialLink(p, v);
    return href === null ? [] : [{ p, href }];
  });
  const site = socials.website === undefined ? null : socialLink('website', socials.website);
  const discord = socials.discord;
  if (links.length === 0 && site === null && discord === undefined) return null;
  return (
    <div className="pf-socials" data-testid="profile-socials">
      {links.map(({ p, href }) => (
        <a key={p} className="pf-social" href={href} target="_blank" rel={REL} aria-label={PLATFORM_LABEL[p]} data-testid={`social-${p}`}>
          <SocialGlyph platform={p} />
        </a>
      ))}
      {site !== null && (
        <a className="pf-social pf-site" href={site} target="_blank" rel={REL} aria-label={`website ${socialText('website', site)}`} data-testid="social-website">
          <SocialGlyph platform="website" />
          <span>{socialText('website', site)}</span>
        </a>
      )}
      {discord !== undefined && (
        <span className="pf-discord" data-testid="social-discord">
          <SocialGlyph platform="discord" />
          <span className="pf-discordname">{socialText('discord', discord)}</span>
          <CopyButton label={<CopyIcon size={14} />} name="copy discord" text={() => discord} className="mini-btn" />
        </span>
      )}
    </div>
  );
}
