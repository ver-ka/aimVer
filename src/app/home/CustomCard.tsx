import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';
import { cardStyle } from '../components/DrillCard';
import { DASH } from '../components/dash';
import { STILLS } from './stills';

// Home's custom card: the presets /custom lists (built-ins included) and the playlists played, counted,
// and `Open` to /custom. Each count is null until read.

export function CustomCard(p: { presets: number | null; playlists: number | null }): ReactElement {
  return (
    <div className="mode tool" style={cardStyle('var(--orange)', STILLS.custom)} data-testid="custom-card">
      <div className="head">
        <h3>Custom</h3>
      </div>
      <div className="tool-stats">
        <div className="tool-stat">
          <div className="n" data-testid="custom-card-presets">
            {p.presets ?? DASH}
          </div>
          <div className="u">Presets</div>
        </div>
        <div className="tool-stat">
          <div className="n" data-testid="custom-card-playlists">
            {p.playlists ?? DASH}
          </div>
          <div className="u">Playlists</div>
        </div>
      </div>
      <ButtonLink className="go" href="/custom">
        Open
      </ButtonLink>
    </div>
  );
}
