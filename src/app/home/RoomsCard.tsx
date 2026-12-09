import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';
import { cardStyle } from '../components/DrillCard';

// Home's rooms card: how many players a room takes, and `open` to /rooms. It has no still.

export function RoomsCard(): ReactElement {
  return (
    <div className="mode tool" style={cardStyle('var(--green)')} data-testid="rooms-card">
      <div className="head">
        <h3>rooms</h3>
      </div>
      <div className="tool-stats">
        <div className="tool-stat">
          <div className="n" data-testid="rooms-card-players">
            2–8
          </div>
          <div className="u">players</div>
        </div>
      </div>
      <ButtonLink className="go" href="/rooms">
        open
      </ButtonLink>
    </div>
  );
}
