import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';
import { cardStyle } from '../components/DrillCard';
import { DASH } from '../components/dash';
import type { FinderCardView } from './finder';
import { STILLS } from './stills';

// Home's finder card: the current estimate (value with its state beside it, as the dashboard shows it,
// or a dash), the value in the player's game, sessions played, and `open` to /finder. `view` is null
// until the sessions are read.

export function FinderCard(p: { view: FinderCardView | null }): ReactElement {
  const v = p.view;
  return (
    <div className="mode tool" style={cardStyle('var(--blue)', STILLS.finder)} data-testid="finder-card">
      <div className="head">
        <h3>finder</h3>
      </div>
      <div className="tool-stats">
        <div className="tool-stat">
          <div className="tool-fig">
            <span className="n" data-testid="finder-card-value">
              {v?.value ?? DASH}
            </span>
            {v?.headline && (
              <span className="tool-state" data-testid="finder-card-state">
                {v.headline}
              </span>
            )}
          </div>
          <div className="u">cm/360</div>
        </div>
        {v?.inGame && (
          <div className="tool-stat">
            <span className="n" data-testid="finder-card-ingame">
              {v.inGame}
            </span>
            <div className="u" data-testid="finder-card-game">
              {v.game}
            </div>
          </div>
        )}
        <div className="tool-stat">
          <span className="n" data-testid="finder-card-sessions">
            {v ? v.sessions : DASH}
          </span>
          <div className="u">sessions</div>
        </div>
      </div>
      <ButtonLink className="go" href="/finder">
        open
      </ButtonLink>
    </div>
  );
}
