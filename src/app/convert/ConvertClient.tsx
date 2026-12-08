'use client';

import { useMemo, useState, useSyncExternalStore, type ReactElement } from 'react';
import { GAMES, getGame } from '../../sens';
import { hasStoredSettings } from '../../store';
import { useSettings } from '../components/useSettings';
import { FIELD_MAX, convertHref, convertView, prefillOf, type ConvertInput } from './logic';

const noop = (): (() => void) => () => undefined;

/**
 * The converter. Linked inputs show as linked; with none, the player's own setup when they have stored
 * one, else the defaults. Each change replaces the URL (no history entry), so the page is its own link.
 */
export function ConvertClient({ initial, fromLink }: { initial: ConvertInput; fromLink: boolean }): ReactElement {
  const stored = useSyncExternalStore(noop, hasStoredSettings, () => false);
  const settings = useSettings();
  const [edit, setEdit] = useState<ConvertInput | null>(null);
  const shown = edit ?? (fromLink ? initial : stored && settings ? prefillOf(settings) : initial);
  const view = useMemo(() => convertView(shown), [shown]);
  const percent = getGame(shown.game)?.sensIsPercent === true;

  function change(patch: Partial<ConvertInput>): void {
    const next = { ...shown, ...patch };
    setEdit(next);
    window.history.replaceState(null, '', convertHref(next));
  }

  return (
    <>
      <div className="cv-in">
        <label className="cv-f">
          <span aria-hidden="true">Game</span>
          <select aria-label="Game" data-testid="convert-game" value={shown.game} onChange={(e) => change({ game: e.target.value })}>
            {GAMES.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label className="cv-f">
          <span aria-hidden="true">Sens</span>
          <span className="cv-num">
            <input
              type="text"
              inputMode="decimal"
              aria-label="Sens"
              data-testid="convert-sens"
              maxLength={FIELD_MAX}
              autoComplete="off"
              value={shown.sens}
              onChange={(e) => change({ sens: e.target.value })}
            />
            {percent && <span className="cv-unit">%</span>}
          </span>
        </label>
        <label className="cv-f">
          <span aria-hidden="true">dpi</span>
          <input
            type="text"
            inputMode="numeric"
            aria-label="dpi"
            data-testid="convert-dpi"
            maxLength={FIELD_MAX}
            autoComplete="off"
            value={shown.dpi}
            onChange={(e) => change({ dpi: e.target.value })}
          />
        </label>
      </div>
      <div className="cv-out">
        <div className="cv-fig">
          <span className="cv-n" data-testid="convert-cm360">
            {view.cm360}
          </span>
          <span className="cv-u">cm/360</span>
          {view.sourceProvisional && (
            <span className="cv-prov" data-testid="convert-cm360-provisional">
              Provisional
            </span>
          )}
        </div>
        <div className="cv-fig">
          <span className="cv-n" data-testid="convert-in360">
            {view.in360}
          </span>
          <span className="cv-u">in/360</span>
        </div>
      </div>
      <table className="cv-table">
        <tbody>
          {view.rows.map((r) => (
            <tr key={r.id} data-testid="convert-row" data-game={r.id} aria-current={r.from ? 'true' : undefined}>
              <td className="cv-name">{r.name}</td>
              <td className="cv-sens">
                <span data-testid={`convert-sens-${r.id}`}>{r.sens}</span>
                {r.unit !== '' && r.sens !== '-' && <span className="cv-unit">{r.unit}</span>}
              </td>
              <td className="cv-prov">{r.provisional && <span data-testid="convert-provisional">Provisional</span>}</td>
              <td className="cv-src">
                <a href={r.source} target="_blank" rel="noopener noreferrer">
                  Source
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
