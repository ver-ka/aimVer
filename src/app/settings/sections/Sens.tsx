'use client';

import Link from 'next/link';
import { GAMES, getGame } from '../../../sens';
import type { Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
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
    <div className="panel">
      <label className="field">
        game
        <select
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
      </label>
      <NumberField
        label={game?.sensIsPercent ? 'in-game sens %' : 'in-game sens'}
        testId="sens"
        value={displayedSens(s)}
        format={formatSens}
        parse={parsePositive}
        onCommit={(n) => updateSettings((cur) => setInGameSens(cur, n))}
      />
      <NumberField
        label="cm/360"
        testId="cm360"
        value={s.cm360}
        format={formatCm360}
        parse={(v) => parseBounded(v, CM360_MIN, CM360_MAX)}
        onCommit={(n) => updateSettings((cur) => setCm360(cur, n))}
      />
      {showFov && (
        <NumberField
          label="fov"
          testId="fov"
          value={s.fov}
          format={fmtFov}
          parse={parsePositive}
          onCommit={(n) => updateSettings((cur) => setFov(cur, n))}
        />
      )}
      <Link href="/check" data-testid="check-link" style={{ justifySelf: 'start', color: 'var(--blue)', textDecoration: 'none' }}>
        check
      </Link>
    </div>
  );
}
