'use client';

import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';
import { cardStyle } from '../components/DrillCard';
import { DASH } from '../components/dash';
import { useStoredPick } from '../funbox/usePick';
import { TWIST_COUNT, pickLabel } from '../play/funbox';

// Home's funbox card: the picker's last pick (`tiny targets · gridshot 30 s`), or how many twists there
// are before a first pick, and `open` to /funbox. It has no still.

export function FunboxCard(): ReactElement {
  const pick = useStoredPick();
  return (
    <div className="mode tool" style={cardStyle('var(--purple)')} data-testid="funbox-card">
      <div className="head">
        <h3>funbox</h3>
      </div>
      <div className="tool-stats">
        {pick ? (
          <div className="tool-stat">
            <span className="tool-pick" data-testid="funbox-card-pick">
              {pickLabel(pick)}
            </span>
            <div className="u">last pick</div>
          </div>
        ) : (
          <div className="tool-stat">
            <span className="n" data-testid="funbox-card-twists">
              {pick === undefined ? DASH : TWIST_COUNT}
            </span>
            <div className="u">twists</div>
          </div>
        )}
      </div>
      <ButtonLink className="go" href="/funbox">
        open
      </ButtonLink>
    </div>
  );
}
