import type { ReactElement } from 'react';
import type { SetupRow } from '../logic';

/**
 * The setup card: cm/360 large (the number aim players compare first) with the in-game sens and its
 * game under it, then mouse, dpi and the finder's latest result as quiet rows. The mouse's name is
 * the player's own text (`data-player`). Nothing when the player shows neither card.
 */
export function SetupCard({ rows }: { rows: readonly SetupRow[] }): ReactElement | null {
  if (rows.length === 0) return null;
  const at = (key: SetupRow['key']) => rows.find((r) => r.key === key);
  const cm = at('cm/360');
  const game = at('game');
  const sens = at('sens');
  const rest = rows.filter((r) => r !== cm && r !== game && r !== sens);
  return (
    <section className="pf-setup" data-testid="profile-setup">
      <h2 className="pf-h">Setup</h2>
      {cm && (
        <div className="pf-hero">
          <div className="pf-cm" data-testid="setup-cm360">
            <b>{cm.value}</b>
            <span className="pf-unit">cm/360</span>
          </div>
          {game && sens && (
            <div className="pf-sens" data-testid="setup-sens">
              <b>{sens.value}</b>
              <span className="pf-unit">{game.value}</span>
            </div>
          )}
        </div>
      )}
      <dl className="pf-rows">
        {rest.map((r) => (
          <div key={r.key} className={r.key === 'finder' ? 'pf-row pf-finder' : 'pf-row'} data-testid={`setup-${r.key}`}>
            <dt>{r.label}</dt>
            <dd {...(r.key === 'mouse' ? { 'data-player': '' } : {})}>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
