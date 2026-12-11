import Link from 'next/link';
import type { ReactElement } from 'react';
import type { OwnProfile } from '../../account/profile';
import { settingsHref } from '../settings/logic';
import { statusLine } from '../supporter/logic';

/**
 * The player's supporter status above the editor (statusLine): while a supporter, the end date (a reminder
 * in the last 5 days) and links to the perks that live in settings (the name colour and banner are in the
 * editor below); once lapsed, when it ended, choices kept, and a link to /supporter. Nothing for a player
 * who never was one: no nagging.
 */
export function SupporterCard({ profile }: { profile: OwnProfile }): ReactElement | null {
  const s = statusLine(profile.supporterUntil, profile.supporterMonths, new Date());
  if (s.kind === 'none') return null;
  return (
    <section className="ac-sp" data-testid="supporter-card" data-kind={s.kind}>
      <span className={s.kind === 'ending' ? 'ac-sp-line ac-sp-ending' : 'ac-sp-line'} data-testid="supporter-line">
        {s.text}
      </span>
      {s.kind === 'lapsed' ? (
        <Link href="/supporter">supporter</Link>
      ) : (
        <>
          <Link href={settingsHref('sound')}>hit sounds</Link>
          <Link href={settingsHref('display')}>themes</Link>
        </>
      )}
    </section>
  );
}
