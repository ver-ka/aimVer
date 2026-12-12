import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { relativeLuminance } from '../render/colour';
import { cssBlocks, type CssBlock } from '../app/cssBlocks';
import { DARK_THEMES, LIGHT_THEMES, type Theme } from '../app/mode';
import { NAME_COLOURS, isNameColourId } from './nameColours';

// The supporter's name colours: each preset's dark value holds 4.5:1 on every ground of every dark theme,
// its light value on every ground of every light theme. The test walks the theme lists, so a new theme is
// held to it at once.

const IDS = ['rose', 'coral', 'peach', 'amber', 'gold', 'lime', 'mint', 'teal', 'sky', 'ice', 'violet', 'lilac'];
const GROUNDS = ['--bg', '--bg2', '--bg3'];
const blocks = cssBlocks(readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8'));

/** A theme's block, as palettes.test.ts finds it: ice :root, frost [data-mode='light'], every other [data-theme='<name>']. */
function blockOf(theme: Theme): CssBlock {
  const selector = theme === 'ice' ? ':root' : theme === 'frost' ? "[data-mode='light']" : `[data-theme='${theme}']`;
  const block = blocks.find((b) => b.selectors.includes(selector));
  if (block === undefined) throw new Error(`no block for ${theme}`);
  return block;
}

const ratio = (a: string, b: string) => {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('name colours', () => {
  it('are the 12 presets, each id once, each value a lowercase hex', () => {
    expect(NAME_COLOURS.map((c) => c.id)).toEqual(IDS);
    for (const c of NAME_COLOURS) {
      expect(c.dark, c.id).toMatch(/^#[0-9a-f]{6}$/);
      expect(c.light, c.id).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('dark values clear 4.5:1 on every dark ground, light values on every light ground', () => {
    const low: string[] = [];
    for (const [themes, mode] of [
      [DARK_THEMES, 'dark'],
      [LIGHT_THEMES, 'light'],
    ] as const) {
      for (const theme of themes) {
        const { props } = blockOf(theme);
        for (const ground of GROUNDS) {
          for (const c of NAME_COLOURS) {
            const r = ratio(c[mode], props[ground]);
            if (r < 4.5) low.push(`${c.id} ${mode} on ${theme} ${ground}: ${r.toFixed(2)}`);
          }
        }
      }
    }
    expect(low).toEqual([]);
  });

  it('isNameColourId takes the ids alone', () => {
    for (const id of IDS) expect(isNameColourId(id)).toBe(true);
    for (const v of ['', 'Rose', 'red', null, undefined, 1, {}, ' rose']) expect(isNameColourId(v)).toBe(false);
  });
});
