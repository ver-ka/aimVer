'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Settings } from '../../../store';
import { Button, IconButton } from '../../components/Button';
import { CheckIcon, DeleteIcon } from '../../components/icons';
import { updateSettings } from '../../components/useSettings';
import { hintId, Setting } from '../Setting';
import { NumberField } from '../NumberField';
import { DPI_MAX, DPI_MIN } from '../bounds';
import { addMouse, mouseLabel, parseBounded, radioStep, removeMouse, renameMouse, setDpi, switchMouse } from '../logic';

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
      <Setting id="mice" name="your mice" className="wide">
        <div className="mouse-cards" role="radiogroup" aria-label="mouse" aria-describedby={hintId('mice')}>
          {s.mice.map((m, i) => {
            const on = m.id === s.activeMouseId;
            return (
              <div
                className={on ? 'opt mouse-card on' : 'opt mouse-card'}
                key={m.id}
                data-testid={`mouse-${m.id}`}
                onClick={(e) => {
                  if (!(e.target as Element).closest('input, textarea, button')) select(m.id);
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
                <NameField key={m.name} id={m.id} name={m.name} />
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
                <IconButton
                  label="remove"
                  icon={<DeleteIcon size={14} />}
                  disabled={s.mice.length <= 1}
                  data-testid={`remove-${m.id}`}
                  onClick={() => updateSettings((cur) => removeMouse(cur, m.id))}
                />
              </div>
            );
          })}
        </div>
      </Setting>
      <Setting id="newMouse" name="add a mouse" className="wide">
        <div className="mouse-add">
          <input type="text" aria-label="new name" aria-describedby={hintId('newMouse')} data-testid="new-name" placeholder="name" value={name} onChange={(e) => setName(e.target.value)} />
          <input type="text" aria-label="new dpi" aria-describedby={hintId('newMouse')} data-testid="new-dpi" placeholder="dpi" inputMode="numeric" value={dpi} onChange={(e) => setDpiText(e.target.value)} />
          <Button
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
          </Button>
        </div>
      </Setting>
    </div>
  );
}

/** A field's height to its wrapped lines (border-box: the content and padding, plus the borders). */
function fitHeight(el: HTMLTextAreaElement): void {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}

/**
 * A mouse's name: one line of text that wraps instead of clipping, so a long name shows whole in a
 * phone's card. Enter adds no line and a pasted line break becomes a space; it is saved on blur.
 */
function NameField({ id, name }: { id: string; name: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // a new width wraps the name again (a change of height alone needs nothing)
    let width = -1;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitHeight(el);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // A stored name of exactly `Mouse` (the sentence-case default) shows as `mouse`; it is saved only when edited.
  const shown = mouseLabel(name);
  return (
    <textarea
      ref={ref}
      rows={1}
      className="mouse-name"
      aria-label="name"
      data-player
      data-testid={`name-${id}`}
      defaultValue={shown}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault();
      }}
      onInput={(e) => {
        const el = e.currentTarget;
        if (/[\r\n]/.test(el.value)) el.value = el.value.replace(/[\r\n]+/g, ' ');
        fitHeight(el);
      }}
      onBlur={(e) => {
        if (e.target.value !== shown) updateSettings((cur) => renameMouse(cur, id, e.target.value));
        e.target.value = e.target.value.trim() || 'mouse';
        fitHeight(e.target);
      }}
    />
  );
}
