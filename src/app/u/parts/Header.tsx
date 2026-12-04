'use client';

import Link from 'next/link';
import type { ReactElement, ReactNode } from 'react';
import type { ProfilePage } from '../../../account/backend';
import { utcDay } from '../../../account/periods';
import { Avatar } from '../../components/Avatar';
import { Flag } from '../../components/Flag';
import { timeLabel } from '../../history/logic';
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
 * The profile's head: avatar, handle, flag and joined date; the three numbers (runs, time played,
 * drills played); on one's own profile `copy link` and `edit`. `about` (socials and bio) sits under it.
 */
export function Header({ page, own, about }: { page: ProfilePage; own: boolean; about: ReactNode }): ReactElement {
  const p = page.profile;
  return (
    <section className="pf-head" data-testid="profile-head">
      <div className="pf-id">
        <Avatar handle={p.handle} url={p.avatarUrl} size={72} />
        <div className="pf-who">
          <h1 className="pf-handle">
            <span data-testid="profile-handle">{p.handle}</span>
            <Flag code={p.country} />
          </h1>
          <div className="pf-meta">
            <span data-testid="profile-joined">joined {utcDay(p.createdAt)}</span>
            {own && (
              <>
                <CopyButton label="copy link" text={() => `${location.origin}/u/${p.handle}`} className="pf-copy" />
                <Link href="/account" className="pf-copy">
                  edit
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
      <div className="pf-nums" data-testid="profile-numbers">
        <Num label="runs" value={String(page.runs)} testId="profile-runs" />
        <Num label="time" value={timeLabel(page.playedMs)} testId="profile-time" />
        <Num label="drills" value={String(page.drills)} testId="profile-drills" />
      </div>
      {about}
    </section>
  );
}
