import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAME_COLOURS } from '../../account/nameColours';
import { cssBlocks } from '../cssBlocks';
import { nameClass, nameColourStyle } from './nameColour';

// A supporter's name in their colour: the element takes `.is-named` and `--name` set to the preset's
// variable; ui.css defines each preset's variable once for the dark themes and once for the light, from
// NAME_COLOURS (held equal here).

const blocks = cssBlocks(readFileSync(join(__dirname, '..', 'ui.css'), 'utf8'));
/** Every declaration of the rules whose one selector is `selector`, later ones winning. */
const propsOf = (selector: string) => Object.assign({}, ...blocks.filter((b) => b.selectors.length === 1 && b.selectors[0] === selector).map((b) => b.props)) as Record<string, string>;

describe('nameColourStyle', () => {
  it('no colour sets nothing', () => {
    expect(nameColourStyle(null)).toBeUndefined();
    expect(nameClass(null)).toBe('');
  });

  it("a colour sets --name to its preset's variable, and the class that draws it", () => {
    expect(nameColourStyle('teal')).toEqual({ '--name': 'var(--name-teal)' });
    for (const c of NAME_COLOURS) expect(nameColourStyle(c.id)).toEqual({ '--name': `var(--name-${c.id})` });
    expect(nameClass('teal')).toBe('is-named');
  });
});

describe('the name colour variables in ui.css', () => {
  it('the dark themes (:root) take every dark value, the light ([data-mode=light]) every light value, nothing more', () => {
    for (const [selector, mode] of [
      [':root', 'dark'],
      ["[data-mode='light']", 'light'],
    ] as const) {
      const props = propsOf(selector);
      const names = Object.fromEntries(Object.entries(props).filter(([k]) => k.startsWith('--name-')));
      expect(names, selector).toEqual(Object.fromEntries(NAME_COLOURS.map((c) => [`--name-${c.id}`, c[mode]])));
    }
  });

  it('.is-named draws the name in --name, on its own row too', () => {
    const rule = blocks.find((b) => b.selectors.includes('.is-named'));
    expect(rule?.props.color).toBe('var(--name)');
    // the own row's handle is otherwise the board's colour (.lb-me .lb-handle): the name colour wins there
    expect(rule?.selectors).toContain('.lb-me .lb-handle.is-named');
  });
});
