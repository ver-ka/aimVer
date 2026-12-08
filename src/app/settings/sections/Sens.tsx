'use client';

import { GAMES, getGame } from '../../../sens';
import type { Settings } from '../../../store';
import { ButtonLink } from '../../components/Button';
import { updateSettings } from '../../components/useSettings';
import { hintId, Setting } from '../Setting';
import { CM360_MAX, CM360_MIN } from '../bounds';
import { NumberField } from '../NumberField';
import {
  displayedSens,
  formatCm360,
  formatSens,
  parseBounded,
  parsePositive,
  selectGame,
  setCm360,
  setFov,
  setInGameSens,
} from '../logic';

const fmtFov = (n: number) => String(Number(n.toFixed(2)));

export function SensSection({ s }: { s: Settings }) {
  const game = s.gameId === null ? undefined : getGame(s.gameId);
  const showFov = game === undefined || game.fov.adjustable;
  return (
    <div className="panel" data-testid="sens-panel">
      <Setting id="game" name="game" as="label">
        <select
          aria-label="game"
          aria-describedby={hintId('game')}
          data-testid="game"
          value={s.gameId ?? ''}
          onChange={(e) => updateSettings((cur) => selectGame(cur, e.target.value === '' ? null : e.target.value))}
        >
          <option value="">none</option>
          {GAMES.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </Setting>
      <NumberField
        label={game?.sensIsPercent ? 'in-game sens %' : 'in-game sens'}
        setting="sens"
        testId="sens"
        value={displayedSens(s)}
        format={formatSens}
        parse={parsePositive}
        onCommit={(n) => updateSettings((cur) => setInGameSens(cur, n))}
      />
      <NumberField
        label="cm/360"
        setting="cm360"
        testId="cm360"
        value={s.cm360}
        format={formatCm360}
        parse={(v) => parseBounded(v, CM360_MIN, CM360_MAX)}
        onCommit={(n) => updateSettings((cur) => setCm360(cur, n))}
      />
      {showFov && (
        <NumberField
          label="field of view"
          setting="fov"
          testId="fov"
          value={s.fov}
          format={fmtFov}
          parse={parsePositive}
          onCommit={(n) => updateSettings((cur) => setFov(cur, n))}
        />
      )}
      <ButtonLink href="/check" data-testid="check-link" className="st-check">
        check your sens
      </ButtonLink>
    </div>
  );
}
