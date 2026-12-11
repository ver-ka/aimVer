import type { CSSProperties } from 'react';
import type { NameColourId } from '../../account/nameColours';

// A supporter's name in their colour. The reads give the colour only while the player is a supporter
// (null otherwise), so a name element takes these as they come: `.is-named` draws it in `--name`, and
// `--name` names the preset's variable, which ui.css defines per mode from NAME_COLOURS (a dark value
// for the dark themes, a light one for the light), so the page's mode picks the value.

/** The style a named element takes: `--name` set to the preset's variable; none without a colour. */
export function nameColourStyle(id: NameColourId | null): CSSProperties | undefined {
  return id === null ? undefined : ({ '--name': `var(--name-${id})` } as CSSProperties);
}

/** The class that draws the name in `--name`: `is-named` with a colour, else none. */
export function nameClass(id: NameColourId | null): string {
  return id === null ? '' : 'is-named';
}
