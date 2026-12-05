'use client';

import { useState, type KeyboardEvent } from 'react';
import type { Settings } from '../../../store';
import { CheckIcon, CrossIcon } from '../../components/icons';
import { updateSettings } from '../../components/useSettings';
import { NumberField } from '../NumberField';
import { DPI_MAX, DPI_MIN } from '../bounds';
import { addMouse, parseBounded, radioStep, removeMouse, renameMouse, setDpi, switchMouse } from '../logic';

const parseDpi = (v: string) => parseBounded(v, DPI_MIN, DPI_MAX);

// The mice as cards, one radio group: a card is the whole mouse, and a click anywhere on it but its
// fields and remove selects it. The active card is filled, outlined and checked (`.opt` in ui.css).
// As a radio group should, it is one tab stop (the checked radio), and the arrow keys move the choice.
export function MouseSection({ s }: { s: Settings }) {
  const [name, setName] = useState('');
  const [dpi, setDpiText] = useState('');
  const newDpi = parseDpi(dpi);
  const select = (id: string) => updateSettings((cur) => (cur.activeMouseId === id ? cur : switchMouse(cur, id)));
  const onRadioKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = radioStep(e.key, i, s.mice.length);
    if (next === null) return;
    e.preventDefault();
    select(s.mice[next].id);
    e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <div className="panel" data-testid="mouse-panel">
      <div className="mouse-cards" role="radiogroup" aria-label="mouse">
        {s.mice.map((m, i) => {
          const on = m.id === s.activeMouseId;
          return (
            <div
              className={on ? 'opt mouse-card on' : 'opt mouse-card'}
              key={m.id}
              data-testid={`mouse-${m.id}`}
              onClick={(e) => {
                if (!(e.target as Element).closest('input, button')) select(m.id);
              }}
            >
              <button
                type="button"
                role="radio"
                aria-checked={on}
                aria-label="select"
                className="opt-radio"
                data-testid={`select-${m.id}`}
                tabIndex={on ? 0 : -1}
                onClick={() => select(m.id)}
                onKeyDown={(e) => onRadioKey(e, i)}
              >
                <span className="opt-check">
                  <CheckIcon size={12} />
                </span>
              </button>
              <input
                key={m.name}
                type="text"
                className="mouse-name"
                aria-label="name"
                data-testid={`name-${m.id}`}
                defaultValue={m.name}
                onBlur={(e) => {
                  updateSettings((cur) => renameMouse(cur, m.id, e.target.value));
                  e.target.value = e.target.value.trim() || 'mouse';
                }}
              />
              <span className="mouse-dpi">
                <NumberField
                  testId={`dpi-${m.id}`}
                  ariaLabel="dpi"
                  value={m.dpi}
                  format={String}
                  parse={parseDpi}
                  onCommit={(n) => updateSettings((cur) => setDpi(cur, m.id, n))}
                />
                dpi
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label="remove"
                disabled={s.mice.length <= 1}
                data-testid={`remove-${m.id}`}
                onClick={() => updateSettings((cur) => removeMouse(cur, m.id))}
              >
                <CrossIcon size={14} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="mouse-add">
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
    </div>
  );
}
