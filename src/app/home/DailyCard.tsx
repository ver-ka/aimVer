import Link from 'next/link';
import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';
import { DRILL_COLOR, cardStyle } from '../components/DrillCard';
import { PlayIcon } from '../components/icons';
import type { DailyCardView } from './daily';
import { STILLS } from './stills';

// Home's daily card: today's number, its drill, length and twist; the player's best and rank today and
// their streak (signed out, the prompt to sign in); `play` to /play/daily and `leaderboard` to /daily. It
// wears its drill's colour and still; while today's is read, the plain card in its place.

export function DailyCard({ view }: { view: DailyCardView }): ReactElement {
  const style = view.drill === null ? cardStyle('var(--line)') : cardStyle(DRILL_COLOR[view.drill], STILLS[view.drill]);
  return (
    <div className="mode dc" style={style} data-drill={view.drill ?? undefined} data-testid="daily-card">
      <div className="head">
        <h3 data-testid="daily-card-title">{view.title}</h3>
        <ul className="dc-tags" data-testid="daily-card-tags">
          {view.tags.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </div>
      <div className="dc-stats">
        <div className="dc-stat">
          <div className="n" data-testid="daily-card-best">
            {view.best}
          </div>
          <div className="u">{view.bestLabel}</div>
        </div>
        {view.rank !== null && (
          <div className="dc-stat">
            <div className={view.podium ? `n rank rk-${view.podium}` : 'n rank'}>
              <span aria-hidden="true" data-testid="daily-card-rank">
                {view.rank}
              </span>
              <span className="sr-only">{view.rankLabel}</span>
            </div>
            <div className="u">rank today</div>
          </div>
        )}
        {view.streak !== null && (
          <>
            <div className="dc-stat">
              <div className="n" data-testid="daily-card-streak">
                {view.streak.current}
              </div>
              <div className="u">streak</div>
            </div>
            <div className="dc-stat">
              <div className="n" data-testid="daily-card-best-streak">
                {view.streak.best}
              </div>
              <div className="u">best streak</div>
            </div>
          </>
        )}
        {view.prompt !== null && (
          <Link href="/account" className="dc-prompt" data-testid="daily-card-prompt">
            {view.prompt}
          </Link>
        )}
      </div>
      <div className="dc-acts">
        <ButtonLink className="go" href="/play/daily" icon={<PlayIcon />}>
          play
        </ButtonLink>
        <ButtonLink className="go" href="/daily">
          leaderboard
        </ButtonLink>
      </div>
    </div>
  );
}
