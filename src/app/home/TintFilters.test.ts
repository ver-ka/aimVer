import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StaticImageData } from 'next/image';
import { cardStyle } from '../components/cardStyle';
import { TINTS, TintFilters, tintId, type Tint } from './TintFilters';

type Rgb = [number, number, number];
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** A 4×5 feColorMatrix applied to an opaque pixel, clamped as the filter clamps. */
function matrix(values: string, px: Rgb): Rgb {
  const m = values.trim().split(/\s+/).map(Number);
  expect(m).toHaveLength(20);
  expect(m.slice(15)).toEqual([0, 0, 0, 1, 0]); // alpha kept
  const v = [...px, 1];
  return [0, 1, 2].map((r) => clamp(m.slice(r * 5, r * 5 + 4).reduce((s, k, i) => s + k * v[i], m[r * 5 + 4]))) as Rgb;
}

// The filters as the page has them: TintFilters rendered to markup, each filter's primitives read back
// and run in order on an opaque pixel, as a browser runs them (named results, each input by name or
// the previous result; flood-color as the theme's colour for its var).
const markup = renderToStaticMarkup(createElement(TintFilters));
type Prim = { tag: string; attrs: Record<string, string> };

function filterOf(id: string): { attrs: Record<string, string>; prims: Prim[] } {
  const m = new RegExp(`<filter ([^>]*id="${id}"[^>]*)>(.*?)</filter>`).exec(markup);
  if (m === null) throw new Error(`no filter ${id}`);
  const attrsOf = (src: string) => Object.fromEntries([...src.matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
  return { attrs: attrsOf(m[1]), prims: [...m[2].matchAll(/<(fe\w+)([^>]*?)\/?>/g)].map((p) => ({ tag: p[1], attrs: attrsOf(p[2]) })) };
}

/** Runs the filter `id` on `px`, with `colours` standing for the CSS colours its floods name (`--accent` → …). */
function run(id: string, px: Rgb, colours: Record<string, Rgb>): Rgb {
  const results: Record<string, Rgb> = {};
  let last: Rgb = px;
  const input = (name: string | undefined) => (name === undefined ? last : name === 'SourceGraphic' ? px : results[name] ?? (() => { throw new Error(`no result ${name}`); })());
  for (const { tag, attrs } of filterOf(id).prims) {
    let out: Rgb;
    if (tag === 'feColorMatrix') {
      expect(attrs.type).toBe('matrix');
      out = matrix(attrs.values, input(attrs.in));
    } else if (tag === 'feFlood') {
      const token = /flood-color:\s*var\((--[a-z]+)\)/.exec(attrs.style ?? '')?.[1];
      if (token === undefined || !(token in colours)) throw new Error(`flood of ${attrs.style}`);
      out = colours[token];
    } else if (tag === 'feComposite') {
      expect(attrs.operator).toBe('arithmetic');
      const [k1, k2, k3, k4] = ['k1', 'k2', 'k3', 'k4'].map((k) => Number(attrs[k] ?? 0));
      const [a, b] = [input(attrs.in), input(attrs.in2)];
      out = [0, 1, 2].map((i) => clamp(k1 * a[i] * b[i] + k2 * a[i] + k3 * b[i] + k4)) as Rgb;
    } else {
      throw new Error(`unexpected primitive ${tag}`);
    }
    if (attrs.result) results[attrs.result] = out;
    last = out;
  }
  return last;
}

/** The filter for card colour `t` in a mode, run with `c` as that colour. */
const tint = (px: Rgb, c: Rgb, light: boolean, t: Tint = 'accent') => run(tintId(t, light), px, { [`--${t}`]: c });

const near = (a: Rgb, b: Rgb) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6));

const ICE_BLUE: Rgb = [0x5c / 255, 0xc2 / 255, 0xff / 255];
const EMBER_ORANGE: Rgb = [0xf5 / 255, 0x9a / 255, 0x55 / 255];
const RED: Rgb = [1, 0, 0];
const GREYS: Rgb[] = [[0, 0, 0], [0.1, 0.1, 0.1], [0.137, 0.137, 0.137], [0.5, 0.5, 0.5], [1, 1, 1]];

// The home cards' art: a pure red marker over pure greys, recoloured by one filter per card colour and mode.
describe('the tint filter', () => {
  it('one filter per card colour and mode, each worked in sRGB over the box it draws', () => {
    for (const t of TINTS) {
      for (const light of [false, true]) {
        const { attrs, prims } = filterOf(tintId(t, light));
        expect(attrs['color-interpolation-filters']).toBe('sRGB');
        expect([attrs.x, attrs.y, attrs.width, attrs.height]).toEqual(['0', '0', '1', '1']);
        expect(prims.length).toBeGreaterThan(0);
      }
    }
    expect(markup).toContain('aria-hidden="true"');
  });

  it("each filter's flood is its own colour's var, so a tool's art takes the text colour and a drill's the accent", () => {
    for (const t of TINTS) for (const light of [false, true]) near(tint([1, 0, 0], ICE_BLUE, light, t), ICE_BLUE);
  });

  it('dark: the marker becomes the colour, each grey stays itself', () => {
    for (const c of [ICE_BLUE, EMBER_ORANGE]) {
      near(tint(RED, c, false), c);
      for (const g of GREYS) near(tint(g, c, false), g);
    }
  });

  it('light: the marker becomes the colour, each grey turns to its inverse', () => {
    for (const c of [ICE_BLUE, EMBER_ORANGE]) {
      near(tint(RED, c, true), c);
      for (const g of GREYS) near(tint(g, c, true), [1 - g[0], 1 - g[1], 1 - g[2]]);
    }
  });

  it('an edge part marker and part grey comes out the same part colour and part grey, nothing clamped on the way', () => {
    for (const light of [false, true]) {
      for (const share of [0.1, 0.25, 0.5, 0.9]) {
        const grey: Rgb = [0.137, 0.137, 0.137];
        const edge = [0, 1, 2].map((i) => share * RED[i] + (1 - share) * grey[i]) as Rgb;
        const base = light ? grey.map((x) => 1 - x) : grey;
        near(tint(edge, ICE_BLUE, light), [0, 1, 2].map((i) => share * ICE_BLUE[i] + (1 - share) * base[i]) as Rgb);
      }
    }
  });
});

describe('cardStyle', () => {
  const still = { src: '/s.webp', width: 640, height: 360 } as StaticImageData;

  it("a card with a still in a tinted colour wears that colour's dark and light filters on its art", () => {
    for (const t of TINTS) {
      expect(cardStyle(`var(--${t})`, still)).toEqual({
        '--c': `var(--${t})`,
        '--still': 'url(/s.webp)',
        '--tint': `url(#${tintId(t, false)})`,
        '--tint-light': `url(#${tintId(t, true)})`,
      });
    }
    expect(tintId('accent', false)).toBe('tint-accent');
    expect(tintId('accent', true)).toBe('tint-accent-light');
  });

  it('no filter for a colour without one, and neither still nor filter without a still', () => {
    expect(cardStyle('var(--line)', still)).toEqual({ '--c': 'var(--line)', '--still': 'url(/s.webp)' });
    expect(cardStyle('var(--accent)')).toEqual({ '--c': 'var(--accent)' });
  });
});
