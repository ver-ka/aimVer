'use client';

import { useState } from 'react';
import { START_MODES, type Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { NumberField } from '../NumberField';
import { DPI_MAX, DPI_MIN } from '../bounds';
import { addMouse, parseBounded, removeMouse, renameMouse, setDpi, switchMouse } from '../logic';

const parseDpi = (v: string) => parseBounded(v, DPI_MIN, DPI_MAX);

export function MouseSection({ s }: { s: Settings }) {
  const [name, setName] = useState('');
  const [dpi, setDpiText] = useState('');
  const newDpi = parseDpi(dpi);
  return (
    <div className="panel" data-testid="mouse-panel">
      {s.mice.map((m) => (
        <div className="mouse-row" key={m.id} data-testid={`mouse-${m.id}`}>
          <input
            key={m.name}
            type="text"
            aria-label="name"
            data-testid={`name-${m.id}`}
            defaultValue={m.name}
            onBlur={(e) => {
              updateSettings((cur) => renameMouse(cur, m.id, e.target.value));
              e.target.value = e.target.value.trim() || 'mouse';
            }}
          />
          <NumberField
            testId={`dpi-${m.id}`}
            value={m.dpi}
            format={String}
            parse={parseDpi}
            onCommit={(n) => updateSettings((cur) => setDpi(cur, m.id, n))}
          />
          <button
            type="button"
            className={m.id === s.activeMouseId ? 'btn on' : 'btn'}
            data-testid={`select-${m.id}`}
            aria-pressed={m.id === s.activeMouseId}
            onClick={() => updateSettings((cur) => switchMouse(cur, m.id))}
          >
            select
          </button>
          <button
            type="button"
            className="btn"
            disabled={s.mice.length <= 1}
            data-testid={`remove-${m.id}`}
            onClick={() => updateSettings((cur) => removeMouse(cur, m.id))}
          >
            remove
          </button>
        </div>
      ))}
      <div className="mouse-row">
        <input type="text" aria-label="new name" data-testid="new-name" placeholder="name" value={name} onChange={(e) => setName(e.target.value)} />
        <input type="text" aria-label="new dpi" data-testid="new-dpi" placeholder="dpi" inputMode="numeric" value={dpi} onChange={(e) => setDpiText(e.target.value)} />
        <button
          type="button"
          className="btn"
          data-testid="add"
          disabled={newDpi === null}
          onClick={() => {
            if (newDpi === null) return;
            updateSettings((cur) => addMouse(cur, name, newDpi));
            setName('');
            setDpiText('');
          }}
        >
          add
        </button>
      </div>
      <div className="field mfoot">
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
    </div>
  );
}
