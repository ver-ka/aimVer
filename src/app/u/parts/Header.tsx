'use client';

import type { ReactElement, ReactNode } from 'react';
import type { BestRow, ProfilePage } from '../../../account/backend';
import { topLabel } from '../../../account/boards';
import { easternDay } from '../../../time/eastern';
import { Avatar } from '../../components/Avatar';
import { ButtonLink } from '../../components/Button';
import { CopyIcon, EditIcon } from '../../components/icons';
import { boardName } from '../../leaderboards/logic';
import { Flag } from '../../components/Flag';
import { nameClass, nameColourStyle } from '../../components/nameColour';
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
 * beside them; on one's own profile `copy link` and `edit`. A supporter's custom banner (the public
 * read's `banner`, set only while they are one) is drawn behind the hero under a scrim, the handle and
 * the numbers each on a panel of the card's colour, so their text reads on any picture. `about` (bio
 * and socials) sits under the hero, on the card.
 */
export function Header({
  page,
  own,
  placement,
  about,
}: {
  page: ProfilePage;
  own: boolean;
  placement: BestRow | null;
  about: ReactNode;
}): ReactElement {
  const p = page.profile;
  const top = placement === null ? null : topLabel(placement.rank, placement.total);
  return (
    <section className={p.banner === null ? 'pf-head' : 'pf-head pf-has-banner'} data-testid="profile-head">
      {/* A fixed-height hero, banner or not, so a banner never moves the page; bio and socials below it. */}
      <div className="pf-top">
        {p.banner !== null && <Banner url={p.banner} className="pf-banner" testId="profile-banner" />}
        <div className="pf-id">
          <Avatar handle={p.handle} url={p.avatarUrl} size={72} />
          <div className="pf-who">
            <div className="pf-name">
              {/* a supporter's name colour, as the public read gives it (null unless they are one) */}
              <h1 className={`pf-handle ${nameClass(p.nameColour)}`.trim()} style={nameColourStyle(p.nameColour)} data-testid="profile-handle" data-player="">
                {p.handle}
              </h1>
              <Flag code={p.country} />
            </div>
            <div className="pf-meta">
              <span data-testid="profile-joined">
                joined <span className="pf-fig">{easternDay(p.createdAt)}</span>
              </span>
              {own && (
                <>
                  <CopyButton label="copy link" icon={<CopyIcon size={14} />} text={() => `${location.origin}/u/${p.handle}`} className="btn pf-act" />
                  <ButtonLink href="/account" className="pf-act" icon={<EditIcon size={14} />}>
                    edit
                  </ButtonLink>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="pf-nums" data-testid="profile-numbers">
          <Num label="runs" value={String(page.runs)} testId="profile-runs" />
          <Num label="time" value={playedLabel(page.playedMs)} testId="profile-time" />
          <Num label="drills" value={String(page.drills)} testId="profile-drills" />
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
