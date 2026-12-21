import Link from 'next/link';
import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';
import { PlayIcon } from '../components/icons';
import type { DailyCardView } from './daily';

// Home's daily, as one quiet line: today's number, its drill, length and twist; the player's best, rank and
// streak today (signed out, the prompt to sign in); `play` to /play/daily and `leaderboard` to /daily.
// While today's is read, `daily` alone. Plain text: no box, no clip, no still.

export function DailyLine({ view }: { view: DailyCardView }): ReactElement {
  const read = view.drill !== null;
  return (
    <section className="home-sec" data-testid="daily-line">
      <div className="home-line daily-line">
        <span className="home-h dl-text">
          <span data-testid="daily-card-title">{view.title}</span>
          {read && (
            <>
              <span data-testid="daily-card-tags">{view.tags.join(' · ')}</span>
              <span>
                <span data-testid="daily-card-best">{view.best}</span> {view.bestLabel}
              </span>
              {view.rank !== null && (
                <span>
                  <span aria-hidden="true" data-testid="daily-card-rank">
                    {view.rank}
                  </span>
                  <span className="sr-only">{view.rankLabel}</span>
                </span>
              )}
              {view.streak !== null && <span data-testid="daily-card-streak">{`streak ${view.streak.current}`}</span>}
              {view.prompt !== null && (
                <Link href="/account" className="dc-prompt" data-testid="daily-card-prompt">
                  {view.prompt}
                </Link>
              )}
            </>
          )}
        </span>
        {read && (
          <span className="dl-acts">
            <ButtonLink className="go" href="/play/daily" icon={<PlayIcon size={11} />}>
              play
            </ButtonLink>
            <ButtonLink className="go" href="/daily">
              leaderboard
            </ButtonLink>
          </span>
        )}
      </div>
    </section>
  );
}
