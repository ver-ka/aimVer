/**
 * A supporter's name colour: 12 presets, each with a value for the dark themes and one for the light
 * themes (no one hex clears 4.5:1 on both). Each dark value clears 4.5:1 on --bg, --bg2 and --bg3 of
 * every dark theme in globals.css, each light value on those of every light theme (nameColours.test.ts).
 * The ids are profiles.name_colour's check (20261204000024_supporter.sql); the reads show the colour only
 * while the player is a supporter. The order is the picker's.
 */
export const NAME_COLOURS = [
  { id: 'rose', dark: '#f28ba8', light: '#b02f55' },
  { id: 'coral', dark: '#f4917a', light: '#a83e25' },
  { id: 'peach', dark: '#f5ab84', light: '#9a4a1a' },
  { id: 'amber', dark: '#f2b350', light: '#8c5300' },
  { id: 'gold', dark: '#e8cf5a', light: '#766000' },
  { id: 'lime', dark: '#b4dc5c', light: '#476e00' },
  { id: 'mint', dark: '#6fe0b0', light: '#0f6f4a' },
  { id: 'teal', dark: '#4fd2cc', light: '#096c68' },
  { id: 'sky', dark: '#6cc4ff', light: '#11669e' },
  { id: 'ice', dark: '#a8dcff', light: '#3a6688' },
  { id: 'violet', dark: '#b49cff', light: '#6340c8' },
  { id: 'lilac', dark: '#dca4f0', light: '#8a3fa8' },
] as const;

export type NameColourId = (typeof NAME_COLOURS)[number]['id'];

const IDS: readonly unknown[] = NAME_COLOURS.map((c) => c.id);

export function isNameColourId(v: unknown): v is NameColourId {
  return IDS.includes(v);
}
