import { describe, expect, it } from 'vitest';
import { cssBlocks } from './cssBlocks';

describe('cssBlocks', () => {
  it('reads selector lists and declarations, comments stripped, inside a selector list too', () => {
    const css = `/* head */
:root,
/* a note, with a comma and { a brace */
[data-sky] {
  color-scheme: dark;
  --bg: #1b2230; /* trailing */
  --fg:#a9bad0;
}
.a { x: 1 }`;
    expect(cssBlocks(css)).toEqual([
      { selectors: [':root', '[data-sky]'], props: { 'color-scheme': 'dark', '--bg': '#1b2230', '--fg': '#a9bad0' } },
      { selectors: ['.a'], props: { x: '1' } },
    ]);
  });

  it('reads the rules inside an at-rule and keeps no block for the at-rule itself', () => {
    const css = '@media (max-width: 820px) { .a { x: 1 } .b, .c { y: 2; z: 3 } } .d { w: 4 }';
    expect(cssBlocks(css)).toEqual([
      { selectors: ['.a'], props: { x: '1' } },
      { selectors: ['.b', '.c'], props: { y: '2', z: '3' } },
      { selectors: ['.d'], props: { w: '4' } },
    ]);
  });

  it('reads nothing from text with no rules', () => {
    expect(cssBlocks('')).toEqual([]);
    expect(cssBlocks('/* only { a comment } */')).toEqual([]);
  });
});
