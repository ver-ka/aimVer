import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deltaE76, relativeLuminance } from '../render/colour';
import { cssBlocks, type CssBlock } from './cssBlocks';
import { DARK_THEMES, LIGHT_THEMES, type Theme } from './mode';

// The palettes of globals.css, one block per theme, each held to the contrast rule: text tokens at 4.5:1
// and the control edge at 3:1 on every ground, and the podium's three colours apart.

const TOKENS = ['--bg', '--bg2', '--bg3', '--line', '--edge', '--fg', '--dim', '--hi', '--silver', '--red', '--green', '--yellow', '--blue', '--purple', '--cyan', '--orange'];
/** The tokens that carry information as text. */
const INKS = ['--fg', '--dim', '--hi', '--silver', '--red', '--green', '--yellow', '--blue', '--purple', '--cyan', '--orange'];
const GROUNDS = ['--bg', '--bg2', '--bg3'];
const THEMES: readonly Theme[] = [...DARK_THEMES, ...LIGHT_THEMES];
/** The themes this plan adds: none of them may name the play stage. */
const NEW_THEMES: readonly Theme[] = ['ember', 'moss', 'dusk', 'graphite', 'paper', 'mint'];

const blocks = cssBlocks(readFileSync(join(__dirname, 'globals.css'), 'utf8'));

/** A theme's block: ice holds :root, frost [data-mode='light'], every other its [data-theme='<name>']. */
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

describe('palettes', () => {
  it('every theme declares the same 16 tokens and its colour scheme', () => {
    for (const theme of THEMES) {
      const { props } = blockOf(theme);
      const vars = Object.keys(props).filter((k) => k.startsWith('--'));
      expect(vars.sort(), theme).toEqual([...TOKENS].sort());
      for (const k of TOKENS) expect(props[k], `${theme} ${k}`).toMatch(/^#[0-9a-f]{6}$/);
      expect(props['color-scheme'], theme).toBe((DARK_THEMES as readonly Theme[]).includes(theme) ? 'dark' : 'light');
    }
  });

  it('a picker strip of ice or frost shows its own palette: each default block names its data-theme', () => {
    expect(blockOf('ice').selectors).toContain("[data-theme='ice']");
    expect(blockOf('frost').selectors).toContain("[data-theme='frost']");
  });

  it('text tokens clear 4.5:1 and --edge 3:1 on --bg, --bg2 and --bg3, in every theme', () => {
    const low: string[] = [];
    for (const theme of THEMES) {
      const { props } = blockOf(theme);
      for (const ground of GROUNDS) {
        for (const ink of INKS) {
          const r = ratio(props[ink], props[ground]);
          if (r < 4.5) low.push(`${theme} ${ink} on ${ground}: ${r.toFixed(2)}`);
        }
        const r = ratio(props['--edge'], props[ground]);
        if (r < 3) low.push(`${theme} --edge on ${ground}: ${r.toFixed(2)}`);
      }
    }
    expect(low).toEqual([]);
  });

  it("the podium's three colours stay apart", () => {
    const near: string[] = [];
    for (const theme of THEMES) {
      const { props } = blockOf(theme);
      for (const [a, b] of [
        ['--yellow', '--silver'],
        ['--yellow', '--orange'],
        ['--silver', '--orange'],
      ]) {
        const d = deltaE76(props[a], props[b]);
        if (d < 15) near.push(`${theme} ${a} ${b}: ${d.toFixed(1)}`);
      }
    }
    expect(near).toEqual([]);
  });

  it('the play stage keeps ice', () => {
    expect(blockOf('ice').selectors).toContain('[data-sky]');
    for (const theme of NEW_THEMES) expect(blockOf(theme).selectors.some((s) => s.includes('[data-sky')), theme).toBe(false);
  });
});
