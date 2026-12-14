import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deltaE76, relativeLuminance } from '../render/colour';
import { skyTone, THEMES as MAP_THEMES } from '../render/display';
import { cssBlocks, type CssBlock } from './cssBlocks';
import { DARK_THEMES, LIGHT_THEMES, type Theme } from './mode';
import { BADGE_COLOUR } from './u/parts/badgeColour';

// The palettes of globals.css, one block per theme, each held to the contrast rule: text tokens at 4.5:1
// and the control edge at 3:1 on every ground, and the podium's three colours apart.

const TOKENS = ['--bg', '--bg2', '--bg3', '--line', '--edge', '--fg', '--dim', '--hi', '--silver', '--red', '--green', '--yellow', '--blue', '--purple', '--cyan', '--orange'];
/** The tokens that carry information as text. */
const INKS = ['--fg', '--dim', '--hi', '--silver', '--red', '--green', '--yellow', '--blue', '--purple', '--cyan', '--orange'];
const GROUNDS = ['--bg', '--bg2', '--bg3'];
const THEMES: readonly Theme[] = [...DARK_THEMES, ...LIGHT_THEMES];

const blocks = cssBlocks(readFileSync(join(__dirname, 'globals.css'), 'utf8'));
const uiBlocks = cssBlocks(readFileSync(join(__dirname, 'ui.css'), 'utf8'));

/** A theme's block: ice holds :root, frost [data-mode='light'], every other its [data-theme='<name>']. */
function blockOf(theme: Theme): CssBlock {
  const selector = theme === 'ice' ? ':root' : theme === 'frost' ? "[data-mode='light']" : `[data-theme='${theme}']`;
  const block = blocks.find((b) => b.selectors.includes(selector));
  if (block === undefined) throw new Error(`no block for ${theme}`);
  return block;
}

/**
 * The token a theme's --accent is on the page's root, as globals.css resolves it: the last accent rule
 * naming the theme, else the root's (ice and frost, the defaults, are marked by no data-theme).
 */
function tokenOf(theme: Theme, prop: '--accent' | '--tool'): string {
  const rules = blocks.filter((b) => prop in b.props);
  const rule = rules.filter((b) => b.selectors.includes(`[data-theme='${theme}']`)).at(-1) ?? rules.filter((b) => b.selectors.includes(':root')).at(-1);
  if (rule === undefined) throw new Error(`no ${prop} rule`);
  const token = /^var\((--[a-z]+)\)$/.exec(rule.props[prop])?.[1];
  if (token === undefined) throw new Error(`${prop} is not a token: ${rule.props[prop]}`);
  return token;
}
const accentTokenOf = (theme: Theme) => tokenOf(theme, '--accent');

/** A theme's --accent, as the colour its token is in the theme's block. */
const accentOf = (theme: Theme) => blockOf(theme).props[accentTokenOf(theme)];

/**
 * A theme's filled-control colour and the text on it: the --accent-fill and --on-accent its accent rule
 * sets, else the root's (the accent and the page's --bg).
 */
function fillProp(theme: Theme, prop: '--accent-fill' | '--on-accent'): string {
  const own = blocks.filter((b) => prop in b.props && b.selectors.includes(`[data-theme='${theme}']`)).at(-1);
  if (own !== undefined) return own.props[prop];
  const root = blocks.filter((b) => prop in b.props && b.selectors.includes(':root')).at(-1);
  expect(root?.props[prop]).toBe(prop === '--accent-fill' ? 'var(--accent)' : 'var(--bg)');
  return prop === '--accent-fill' ? accentOf(theme) : blockOf(theme).props['--bg'];
}
const fillOf = (theme: Theme) => fillProp(theme, '--accent-fill');
const onAccentOf = (theme: Theme) => fillProp(theme, '--on-accent');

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

  it("the stage inherits the page's palette", () => {
    // A selector list that declares a theme's colours (--bg among them) may not name the play stage.
    const declaring = blocks.filter((b) => '--bg' in b.props);
    expect(declaring.length).toBe(THEMES.length);
    for (const b of declaring) expect(b.selectors.some((s) => s.includes('[data-sky')), b.selectors.join(', ')).toBe(false);
  });
});

describe('the accent', () => {
  it("each theme's two colours are its own tokens: the accent it is known by, and the tools' second colour", () => {
    expect(Object.fromEntries(THEMES.map((t) => [t, [accentTokenOf(t), tokenOf(t, '--tool')]]))).toEqual({
      ice: ['--blue', '--purple'],
      catppuccin: ['--orange', '--purple'],
      'tokyo night': ['--blue', '--purple'],
      dracula: ['--purple', '--green'],
      nord: ['--cyan', '--yellow'],
      gruvbox: ['--yellow', '--green'],
      'pink noir': ['--blue', '--cyan'],
      'noir rose': ['--blue', '--silver'],
      nebula: ['--cyan', '--purple'],
      frost: ['--blue', '--purple'],
      paper: ['--red', '--blue'],
      mint: ['--green', '--purple'],
      'pink latte': ['--blue', '--purple'],
      'white dragon': ['--blue', '--silver'],
      sand: ['--orange', '--blue'],
    });
  });

  it('no two themes of a side share an accent colour, and no theme wears one colour for both', () => {
    for (const side of [DARK_THEMES, LIGHT_THEMES] as const) {
      const colours = side.map((t) => accentOf(t));
      expect(new Set(colours).size, side.join(', ')).toBe(side.length);
    }
    for (const t of THEMES) expect(accentTokenOf(t), t).not.toBe(tokenOf(t, '--tool'));
  });

  it("the tools' colour reads as text on every ground (at least 4.5)", () => {
    const low: string[] = [];
    for (const theme of THEMES) {
      const { props } = blockOf(theme);
      const tool = props[tokenOf(theme, '--tool')];
      for (const ground of GROUNDS) {
        const r = ratio(tool, props[ground]);
        if (r < 4.5) low.push(`${theme} on ${ground}: ${r.toFixed(2)}`);
      }
    }
    expect(low).toEqual([]);
  });
});

describe('buttons', () => {
  it('primary buttons read in every theme: --on-accent on --accent-fill is at least 4.5', () => {
    const low: string[] = [];
    for (const theme of THEMES) {
      const r = ratio(onAccentOf(theme), fillOf(theme));
      if (r < 4.5) low.push(`${theme}: ${r.toFixed(2)}`);
    }
    expect(low).toEqual([]);
  });

  it('icon ink in every theme: --accent on --bg, --bg2 and --bg3 is at least 3', () => {
    const low: string[] = [];
    for (const theme of THEMES) {
      const { props } = blockOf(theme);
      for (const ground of GROUNDS) {
        const r = ratio(accentOf(theme), props[ground]);
        if (r < 3) low.push(`${theme} on ${ground}: ${r.toFixed(2)}`);
      }
    }
    expect(low).toEqual([]);
  });

  it('the button rules use tokens only', () => {
    const wanted = ['.btn', '.btn.primary', '.btn-icon', '[data-tip]'];
    for (const head of wanted) {
      const rules = uiBlocks.filter((b) => b.selectors.some((s) => s === head || s.startsWith(head + ':') || s.startsWith(head + '::') || s.startsWith(head + '.') || s.startsWith(head + ' ')));
      expect(rules.length, head).toBeGreaterThan(0);
      for (const b of rules) {
        for (const [k, v] of Object.entries(b.props)) {
          expect(v, `${b.selectors.join(', ')} ${k}`).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|gradient/i);
          expect(k, b.selectors.join(', ')).not.toBe('box-shadow');
        }
      }
    }
  });

  it('badge rules use tokens only', () => {
    for (const head of ['.pf-badges', '.pf-badge', '.pf-tip', '.bdg', '.bdg-tile', '.ac-bdg', '.lb-badge', '.lb-tip']) {
      const rules = uiBlocks.filter((b) => b.selectors.some((s) => s === head || s.startsWith(head + ':') || s.startsWith(head + '::') || s.startsWith(head + '[') || s.startsWith(head + '.') || s.startsWith(head + ' ')));
      expect(rules.length, head).toBeGreaterThan(0);
      for (const b of rules) {
        for (const [k, v] of Object.entries(b.props)) {
          expect(v, `${b.selectors.join(', ')} ${k}`).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|gradient/i);
          expect(k, b.selectors.join(', ')).not.toBe('box-shadow');
        }
      }
    }
  });

  it("a badge's glyph clears 3:1 and a tier's number 4.5:1 on the card or a picked chip, in every theme", () => {
    // the ring is drawn straight on the card (--bg2) or a picked chip (--bg3), with no tile under it
    expect(uiBlocks.find((b) => b.selectors.includes('.bdg-tile'))?.props.background).toBeUndefined();
    const low: string[] = [];
    for (const theme of THEMES) {
      const { props } = blockOf(theme);
      for (const colour of new Set(Object.values(BADGE_COLOUR))) {
        for (const ground of ['--bg2', '--bg3']) {
          const r = ratio(props[`--${colour}`], props[ground]);
          if (r < 4.5) low.push(`${theme} ${colour} on ${ground}: ${r.toFixed(2)}`);
        }
      }
    }
    expect(low).toEqual([]);
  });

  it('a disabled primary is outlined, not filled', () => {
    const rule = uiBlocks.find((b) => b.selectors.includes('.btn.primary:disabled'));
    expect(rule?.props.background).toBe('transparent');
  });
});

// The ink over the arena: HUD and overlay colours drawn over the map, from two fixed sets chosen by the
// map's sky tone. They hold fixed values (never the page theme's tokens), so a light page theme over a
// dark map reads the same as it does under ice.

type Sky = 'dark' | 'light';
const HUD_INKS = ['--hud-value', '--hud-key', '--hud-word', '--hud-label', '--hud-warn', '--hud-accent'];
/** Overlay texts; their panel is --overlay-bg (the start overlay) or --overlay-veil (the finder's pause). */
const OVERLAY_INKS = ['--overlay-hi', '--overlay-key', '--overlay-fg', '--overlay-dim'];
const PANELS = ['--overlay-bg', '--overlay-veil'];
const SET_VARS = [...HUD_INKS, '--hud-halo', ...OVERLAY_INKS, ...PANELS, '--stage-ground'];

function inkSet(sky: Sky): Record<string, string> {
  const block = blocks.find((b) => b.selectors.includes(`[data-sky='${sky}']`));
  if (block === undefined) throw new Error(`no ink set for a ${sky} sky`);
  return block.props;
}

/** A value with its var() references resolved from a palette block's tokens. */
function resolve(value: string, palette: Record<string, string>): string {
  return value.replace(/var\((--[a-z0-9-]+)\)/g, (_, name: string) => palette[name]);
}

type Rgba = { hex: string; alpha: number };
/** `#rrggbb` or `rgb(r g b / a)` to a colour and its alpha. */
function parseColour(v: string): Rgba {
  if (/^#[0-9a-f]{6}$/.test(v)) return { hex: v, alpha: 1 };
  const m = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(v);
  if (m === null) throw new Error(`not a fixed colour: ${v}`);
  const hex = '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  return { hex, alpha: m[4] === undefined ? 1 : Number(m[4]) };
}

/** A colour at its alpha laid over an opaque hex ground. */
function over(top: Rgba, ground: string): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  const mixed = [0, 1, 2].map((i) => Math.round(ch(top.hex, i) * top.alpha + ch(ground, i) * (1 - top.alpha)));
  return '#' + mixed.map((n) => n.toString(16).padStart(2, '0')).join('');
}

const ICE_PALETTE = blockOf('ice').props;
const FROST_PALETTE = blockOf('frost').props;

describe('ink over the arena', () => {
  it('every set defines every ink, as a fixed colour', () => {
    for (const sky of ['dark', 'light'] as const) {
      const set = inkSet(sky);
      for (const v of SET_VARS) {
        expect(set[v], `${sky} ${v}`).toBeDefined();
        expect(() => parseColour(set[v]), `${sky} ${v}`).not.toThrow();
      }
    }
  });

  it('the ink sets do not depend on the page theme', () => {
    for (const sky of ['dark', 'light'] as const) {
      const set = inkSet(sky);
      for (const v of SET_VARS) {
        expect(set[v], `${sky} ${v}`).not.toContain('var(');
        expect(resolve(set[v], FROST_PALETTE), `${sky} ${v}`).toBe(resolve(set[v], ICE_PALETTE));
      }
    }
  });

  it('every ink set has a halo that contrasts with its ink', () => {
    for (const sky of ['dark', 'light'] as const) {
      const set = inkSet(sky);
      for (const v of [...HUD_INKS]) expect(ratio(set[v], set['--hud-halo']), `${sky} ${v}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('over each map, the set its sky tone selects reads on the sky, the walls and the floor', () => {
    const low: string[] = [];
    for (const [name, map] of Object.entries(MAP_THEMES)) {
      const sky = skyTone(map.sky);
      const set = inkSet(sky);
      const grounds = { sky: map.sky, walls: map.walls, floor: map.floor };
      // The grey map is mid-tone: the value clears 4.5:1 on its sky and walls, everything else 3:1.
      const need = (v: string, ground: 'sky' | 'walls' | 'floor') => (name !== 'grey' ? 4.5 : v === '--hud-value' && ground !== 'floor' ? 4.5 : 3);
      for (const v of [...HUD_INKS, ...OVERLAY_INKS]) {
        for (const [g, hex] of Object.entries(grounds) as ['sky' | 'walls' | 'floor', string][]) {
          const r = ratio(set[v], hex);
          if (r < need(v, g)) low.push(`${name} ${v} on ${g}: ${r.toFixed(2)}`);
        }
      }
      // The overlay's text on its panel, the panel at its alpha over each ground.
      for (const panel of PANELS) {
        for (const [g, hex] of Object.entries(grounds)) {
          const ground = over(parseColour(set[panel]), hex);
          for (const v of OVERLAY_INKS) {
            const r = ratio(set[v], ground);
            if (r < 4.5) low.push(`${name} ${v} on ${panel} over ${g}: ${r.toFixed(2)}`);
          }
        }
      }
    }
    expect(low).toEqual([]);
  });

  it('the overlay text reads on its panel over the stage ground, the stage as drawn before the arena', () => {
    const low: string[] = [];
    for (const sky of ['dark', 'light'] as const) {
      const set = inkSet(sky);
      for (const panel of PANELS) {
        const ground = over(parseColour(set[panel]), set['--stage-ground']);
        for (const v of OVERLAY_INKS) {
          const r = ratio(set[v], ground);
          if (r < 4.5) low.push(`${sky} ${v} on ${panel} over the stage ground: ${r.toFixed(2)}`);
        }
      }
    }
    expect(low).toEqual([]);
    expect(inkSet('light')['--stage-ground']).toBe(FROST_PALETTE['--bg2']);
  });

  it("the HUD ink under a dark sky reads on the flashlight's dark", () => {
    // A flashlight run sets the stage's sky dark (PlayClient): its HUD and keys sit on the mask's black.
    const set = inkSet('dark');
    for (const v of HUD_INKS) expect(ratio(set[v], '#000000'), v).toBeGreaterThanOrEqual(4.5);
  });

  it('under a dark sky the ink is what ice showed', () => {
    // Each element used a bare ice token (the stage was ice) when no variable was set, or a fixed colour:
    // Hud.tsx value --hi, label --dim; ui.tsx key --fg, word --dim, warning --yellow, halo --bg2, overlay
    // text --hi / --fg / --dim and key --blue, panel rgba(33, 37, 43, 0.72); ui.css the finder's pause
    // panel ice's --bg2 at 72%; check/turn.ts `big` --blue.
    const today: Record<string, string> = {
      '--hud-value': ICE_PALETTE['--hi'],
      '--hud-key': ICE_PALETTE['--fg'],
      '--hud-word': ICE_PALETTE['--dim'],
      '--hud-label': ICE_PALETTE['--dim'],
      '--hud-warn': ICE_PALETTE['--yellow'],
      '--hud-halo': ICE_PALETTE['--bg2'],
      '--hud-accent': ICE_PALETTE['--blue'],
      '--overlay-hi': ICE_PALETTE['--hi'],
      '--overlay-key': ICE_PALETTE['--blue'],
      '--overlay-fg': ICE_PALETTE['--fg'],
      '--overlay-dim': ICE_PALETTE['--dim'],
      '--overlay-bg': 'rgb(33 37 43 / 0.72)',
      '--overlay-veil': 'rgb(21 27 39 / 0.72)',
      '--stage-ground': ICE_PALETTE['--bg2'],
    };
    expect(Object.keys(today).sort()).toEqual([...SET_VARS].sort());
    const set = inkSet('dark');
    for (const [v, expected] of Object.entries(today)) expect(set[v], v).toBe(expected);
    // the veil is ice's --bg2 at 72%
    expect(parseColour(set['--overlay-veil']).hex).toBe(ICE_PALETTE['--bg2']);
  });

  it('under a light sky the ink is what the stage showed, the labels deeper', () => {
    // Today's set resolved through ice's tokens: --bg for values, keys and words, --line for labels and
    // dim text, --hi for the halo, and a fixed near-white wash. Labels and dim text are deeper than ice's
    // --line so they clear 3:1 on the grey map.
    const set = inkSet('light');
    for (const v of ['--hud-key', '--hud-word', '--hud-warn', '--overlay-hi', '--overlay-key', '--overlay-fg']) expect(set[v], v).toBe(ICE_PALETTE['--bg']);
    // the one deliberate change: the value is deeper than ice's --bg so it clears 4.5:1 on grey's walls
    expect(set['--hud-value']).toBe('#0f1420');
    expect(set['--hud-halo']).toBe(ICE_PALETTE['--hi']);
    expect(parseColour(set['--overlay-bg'])).toEqual({ hex: '#fafafa', alpha: 0.72 });
    expect(parseColour(set['--overlay-veil'])).toEqual({ hex: '#fafafa', alpha: 0.72 });
    for (const v of ['--hud-label', '--overlay-dim']) {
      expect(set[v], v).not.toBe(ICE_PALETTE['--line']);
    }
  });
});

describe('colour-blind marks on light themes', () => {
  const light = (cb: string) => {
    const block = uiBlocks.find((b) => b.selectors.includes(`[data-mode='light'][data-cb='${cb}']`));
    if (block === undefined) throw new Error(`no light marks for ${cb}`);
    return block.props;
  };
  const dark = (cb: string) => uiBlocks.find((b) => b.selectors.includes(`[data-cb='${cb}']`))!.props;

  it('hit and miss are 3:1 on every light theme, and as far apart as the dark pair', () => {
    for (const cb of ['protanopia', 'deuteranopia', 'tritanopia']) {
      const marks = light(cb);
      const wide = deltaE76(dark(cb)['--hit'], dark(cb)['--miss']);
      const apart = deltaE76(marks['--hit'], marks['--miss']);
      expect(Math.abs(apart - wide) / wide, `${cb} apart ${apart.toFixed(1)} vs ${wide.toFixed(1)}`).toBeLessThanOrEqual(0.25);
      for (const theme of LIGHT_THEMES) {
        const bg2 = blockOf(theme).props['--bg2'];
        for (const v of ['--hit', '--miss']) expect(ratio(marks[v], bg2), `${cb} ${v} on ${theme}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
