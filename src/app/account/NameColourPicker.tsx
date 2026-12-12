'use client';

import Link from 'next/link';
import { useId, type ReactElement, type ReactNode } from 'react';
import { NAME_COLOURS, type NameColourId } from '../../account/nameColours';
import { CheckIcon } from '../components/icons';
import { nameColourStyle } from '../components/nameColour';

// The supporter's name colour (perk 2): `none`, then the 12 presets in NAME_COLOURS' order, each a chip
// with its swatch and name in the colour of the page's mode. One radio group (the fieldset itself), so
// the arrow keys move the pick; saved with the form. While the player is no supporter the presets are
// shown locked (disabled: no click or key picks them), under them `supporter perk`, a link to /supporter;
// `none` stays open, since clearing a pick is never a perk. A pick stored while not a supporter (lapsed,
// or written straight to the column) stays checked and saved, noted `shows while you're a supporter`:
// the reads show it only while they are. Styles: `.ac-nc*` in ui.css; each choice is an `.opt` chip.

export function NameColourPicker({ value, active, onPick }: { value: NameColourId | null; active: boolean; onPick: (v: NameColourId | null) => void }): ReactElement {
  const legend = useId();
  return (
    <fieldset className="ac-ncs" role="radiogroup" aria-labelledby={legend} data-testid="name-colour-picker">
      <legend className="dhead" id={legend}>
        name colour
      </legend>
      <div className="ac-nc-list">
        <Choice id="none" checked={value === null} disabled={false} onPick={() => onPick(null)}>
          <span className="ac-nc-name">none</span>
        </Choice>
        {NAME_COLOURS.map((c) => (
          <Choice key={c.id} id={c.id} colour={c.id} checked={value === c.id} disabled={!active} onPick={() => onPick(c.id)}>
            <span className="ac-nc-dot" aria-hidden="true" />
            <span className="ac-nc-name is-named">{c.id}</span>
          </Choice>
        ))}
      </div>
      {!active && (
        <div className="ac-nc-aux">
          <Link href="/supporter" data-testid="name-colour-perk">
            supporter perk
          </Link>
          {value !== null && (
            <span className="ac-dim" data-testid="name-colour-note">
              shows while you&apos;re a supporter
            </span>
          )}
        </div>
      )}
    </fieldset>
  );
}

function Choice({
  id,
  colour,
  checked,
  disabled,
  onPick,
  children,
}: {
  /** The choice: `none` or the preset's id. */
  id: string;
  /** The preset this chip shows; none for `none`. */
  colour?: NameColourId;
  checked: boolean;
  disabled: boolean;
  onPick: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <label className={checked ? 'opt ac-nc on' : 'opt ac-nc'} style={nameColourStyle(colour ?? null)} data-testid={`name-colour-${id}`} data-name-colour={id}>
      <input type="radio" name="name-colour" className="ac-nc-in" value={id} checked={checked} disabled={disabled} aria-disabled={disabled || undefined} onChange={onPick} />
      {children}
      <span className="opt-check">
        <CheckIcon size={14} />
      </span>
    </label>
  );
}
