'use client';

import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { socialLink, socialText, type Platform, type Socials as SocialsData } from '../../../account/socials';
import { IconButton } from '../../components/Button';
import { CheckIcon, CopyIcon, CrossIcon } from '../../components/icons';
import { PLATFORM_LABEL } from '../../copy';
import { SocialGlyph } from './icons';

/** How long a copy button reads `copied`. */
const COPIED_MS = 1500;

const SAID = { copied: 'copied', failed: 'failed' } as const;
type Said = keyof typeof SAID | null;

/** What a copy said (`copied` or `failed`, for 1.5 s, else null) and the copy itself. */
function useCopy(text: () => string): [Said, () => void] {
  const [said, setSaid] = useState<Said>(null);
  useEffect(() => {
    if (said === null) return;
    const t = setTimeout(() => setSaid(null), COPIED_MS);
    return () => clearTimeout(t);
  }, [said]);
  const copy = () => {
    // No clipboard outside a secure context (a plain http address other than localhost).
    if (!navigator.clipboard) {
      setSaid('failed');
      return;
    }
    navigator.clipboard.writeText(text()).then(
      () => setSaid('copied'),
      () => setSaid('failed'),
    );
  };
  return [said, copy];
}

/** The feedback, announced as it appears. */
function Status({ said }: { said: Said }): ReactElement {
  return (
    <span className="sr-only" role="status">
      {said === null ? '' : SAID[said]}
    </span>
  );
}

/** A text button that puts `text()` on the clipboard and reads `copied` (or `failed`) for 1.5 s; `icon` sits before the words. */
export function CopyButton({ label, icon, text, className }: { label: string; icon?: ReactNode; text: () => string; className?: string }): ReactElement {
  const [said, copy] = useCopy(text);
  return (
    <button type="button" className={className ?? 'btn'} onClick={copy}>
      {icon}
      {said === null ? label : SAID[said]}
      <Status said={said} />
    </button>
  );
}

/**
 * The shared icon button for a copy: named `label`, then `copied` (a check) or `failed` (a cross) for
 * 1.5 s in its name and tooltip; it keeps its square, no word in it.
 */
function CopyIconButton({ label, text }: { label: string; text: () => string }): ReactElement {
  const [said, copy] = useCopy(text);
  const icon = said === 'copied' ? <CheckIcon size={14} /> : said === 'failed' ? <CrossIcon size={14} /> : <CopyIcon size={14} />;
  return (
    <>
      <IconButton label={said === null ? label : SAID[said]} icon={icon} onClick={copy} />
      <Status said={said} />
    </>
  );
}

/** Links built from a stored handle by the platform's pattern only: never the stored text as a URL. */
const LINKED: readonly Exclude<Platform, 'discord' | 'website'>[] = ['x', 'twitch', 'youtube', 'tiktok', 'kovaaks'];
/** A profile link leaves aimver: no opener, no referrer, and no endorsement of the player's site. */
const REL = 'noopener noreferrer nofollow ugc';

/**
 * The player's socials: a glyph link per platform, the website with its domain, Discord as its
 * username with a copy icon (not a link). Each value is rendered as text, marked as the player's own
 * (`data-player`); an invalid one is left out.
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
        <a className="pf-social pf-site" href={site} target="_blank" rel={REL} data-testid="social-website">
          <SocialGlyph platform="website" />
          {/* Named `website example.com`: the word for a screen reader, the domain the player's own. */}
          <span className="sr-only">website </span>
          <span data-player="">{socialText('website', site)}</span>
        </a>
      )}
      {discord !== undefined && (
        <span className="pf-discord" data-testid="social-discord">
          <SocialGlyph platform="discord" />
          <span className="pf-discordname" data-player="">
            {socialText('discord', discord)}
          </span>
          <CopyIconButton label="copy Discord" text={() => discord} />
        </span>
      )}
    </div>
  );
}
