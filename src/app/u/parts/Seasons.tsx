import type { ReactElement } from 'react';
import type { SeasonLine } from '../logic';

/** The player's season podium finishes, newest first, each in its place's colour; nothing without any. */
export function Seasons({ lines }: { lines: readonly SeasonLine[] }): ReactElement | null {
  if (lines.length === 0) return null;
  return (
    <section className="pf-seasons" data-testid="profile-seasons">
      <h2 className="pf-h">seasons</h2>
      <ul className="pf-season-list">
        {lines.map((l) => (
          <li key={l.key} className={`pf-season rk-${l.rank}`} data-testid="profile-season">
            {l.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
