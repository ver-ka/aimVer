'use client';

import { START_MODES, type Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';

const LENGTHS: readonly Settings['durationMs'][] = [15000, 30000, 60000];

export function GeneralSection({ s }: { s: Settings }) {
  return (
    <div className="panel" data-testid="general-panel">
      <div className="field">
        start
        <div className="btns" role="group" aria-label="start" data-testid="start">
          {START_MODES.map((m) => (
            <button
              key={m}
              type="button"
              className={s.start === m ? 'btn on' : 'btn'}
              aria-pressed={s.start === m}
              data-testid={`start-${m.replace(' ', '-')}`}
              onClick={() => updateSettings((cur) => (cur.start === m ? cur : { ...cur, start: m }))}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        length
        <div className="btns" role="group" aria-label="length" data-testid="length">
          {LENGTHS.map((d) => (
            <button
              key={d}
              type="button"
              className={s.durationMs === d ? 'btn on' : 'btn'}
              aria-pressed={s.durationMs === d}
              data-testid={`length-${d}`}
              onClick={() => updateSettings((cur) => (cur.durationMs === d ? cur : { ...cur, durationMs: d }))}
            >
              {d / 1000}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
