'use client';

import type { ReactElement, ReactNode } from 'react';
import type { BestRow, ProfilePage } from '../../../account/backend';
import { CUSTOM_BANNER } from '../../../account/banners';
import { topLabel } from '../../../account/boards';
import { utcDay } from '../../../account/periods';
import { Avatar } from '../../components/Avatar';
import { ButtonLink } from '../../components/Button';
import { CopyIcon, EditIcon } from '../../components/icons';
import { boardName } from '../../leaderboards/logic';
import { Flag } from '../../components/Flag';
import { playedLabel } from '../logic';
import { Banner } from './Banner';
import { CopyButton } from './Socials';

/** A dim label over a big number. */
function Num({ label, value, testId }: { label: string; value: string; testId: string }): ReactElement {
  return (
    <div className="pf-num">
      <span className="pf-label">{label}</span>
      <b data-testid={testId}>{value}</b>
    </div>
  );
}

/**
 * The profile's head: a hero of fixed height holding avatar, handle, flag and joined date, the three
 * numbers (runs, time played, drills played) and, when ranked, the best all-time placement large
 * beside them; on one's own profile `Copy link` and `Edit`. A banner the profile shows is drawn
 * behind the hero under a scrim, the handle and the numbers each on a panel of the card's colour:
 * a drawn one, or the player's own image (`customUrl`, built by Backend.bannerUrl from the player's
 * id and a known extension), cropped to fill (object-fit: cover) and decorative (alt="").
 * `about` (bio and socials) sits under the hero, on the card.
 */
export function Header({
  page,
  own,
  placement,
  about,
  customUrl,
}: {
  page: ProfilePage;
  own: boolean;
  placement: BestRow | null;
  about: ReactNode;
  /** The URL of the custom banner the profile shows; null when it shows none or the URL cannot be built. */
  customUrl: string | null;
}): ReactElement {
  const p = page.profile;
  const top = placement === null ? null : topLabel(placement.rank, placement.total);
  const banner = p.banner === CUSTOM_BANNER ? (customUrl === null ? null : CUSTOM_BANNER) : p.banner;
  return (
    <section className={banner === null ? 'pf-head' : banner === CUSTOM_BANNER ? 'pf-head pf-has-banner pf-own-banner' : 'pf-head pf-has-banner'} data-testid="profile-head">
      {/* A fixed-height hero, banner or not, so a banner never moves the page; bio and socials below it. */}
      <div className="pf-top">
        {banner === CUSTOM_BANNER ? (
          <div className="pf-banner pf-banner-own" aria-hidden="true" data-banner={CUSTOM_BANNER}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={customUrl!} alt="" decoding="async" />
          </div>
        ) : (
          banner !== null && <Banner id={banner} className="pf-banner" />
        )}
        <div className="pf-id">
          <Avatar handle={p.handle} url={p.avatarUrl} size={72} />
          <div className="pf-who">
            <div className="pf-name">
              <h1 className="pf-handle" data-testid="profile-handle" data-player="">
                {p.handle}
              </h1>
              <Flag code={p.country} />
            </div>
            <div className="pf-meta">
              <span data-testid="profile-joined">
                Joined <span className="pf-fig">{utcDay(p.createdAt)}</span>
              </span>
              {own && (
                <>
                  <CopyButton label="Copy link" icon={<CopyIcon size={14} />} text={() => `${location.origin}/u/${p.handle}`} className="btn pf-act" />
                  <ButtonLink href="/account" className="pf-act" icon={<EditIcon size={14} />}>
                    Edit
                  </ButtonLink>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="pf-nums" data-testid="profile-numbers">
          <Num label="Runs" value={String(page.runs)} testId="profile-runs" />
          <Num label="Time" value={playedLabel(page.playedMs)} testId="profile-time" />
          <Num label="Drills" value={String(page.drills)} testId="profile-drills" />
          {/* The head's one large number: the best placement, its board as the label above it. */}
          {placement && (
            <div className="pf-place" data-testid="profile-placement">
              <b className={placement.rank <= 3 ? `rk-${placement.rank}` : undefined}>#{placement.rank}</b>{' '}
              <span className="pf-label">{boardName(placement.board)}</span>
              {top !== null && (
                <>
                  {' '}
                  <span className="pf-pct">{top}</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {about}
    </section>
  );
}
