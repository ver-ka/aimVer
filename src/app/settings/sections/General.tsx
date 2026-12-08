'use client';

import { START_MODES, type Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { START_LABEL } from '../labels';
import { hintId, Setting } from '../Setting';

// The run's length is picked on the home page (it is stored in the same settings, `durationMs`).
export function GeneralSection({ s }: { s: Settings }) {
  return (
    <div className="panel" data-testid="general-panel">
      <Setting id="start" name="Start method">
        <div className="seg" role="group" aria-label="Start method" aria-describedby={hintId('start')} data-testid="start">
          {START_MODES.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={s.start === m}
              data-testid={`start-${m.replace(' ', '-')}`}
              onClick={() => updateSettings((cur) => (cur.start === m ? cur : { ...cur, start: m }))}
            >
              {START_LABEL[m]}
            </button>
          ))}
        </div>
      </Setting>
    </div>
  );
}
