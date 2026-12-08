import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';
import { cardStyle } from '../components/DrillCard';
import { DASH } from '../components/dash';
import type { ConvertCardView } from './convert';

// Home's convert card: the settings' cm/360, the sens in the settings' game, and `open` to /convert. It has
// no still. `view` is null until the settings are read.

export function ConvertCard(p: { view: ConvertCardView | null }): ReactElement {
  const v = p.view;
  return (
    <div className="mode tool" style={cardStyle('var(--cyan)')} data-testid="convert-card">
      <div className="head">
        <h3>convert</h3>
      </div>
      <div className="tool-stats">
        <div className="tool-stat">
          <span className="n" data-testid="convert-card-cm360">
            {v?.cm360 ?? DASH}
          </span>
          <div className="u">cm/360</div>
        </div>
        {v?.inGame && (
          <div className="tool-stat">
            <span className="n" data-testid="convert-card-ingame">
              {`${v.inGame}${v.unit}`}
            </span>
            <div className="u">{v.game}</div>
          </div>
        )}
      </div>
      <ButtonLink className="go" href="/convert">
        open
      </ButtonLink>
    </div>
  );
}
