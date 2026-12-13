import { describe, expect, it } from 'vitest';
import type { StaticImageData } from 'next/image';
import { cardStyle } from '../components/DrillCard';
import { BASE, K, TINTS, tintId } from './TintFilters';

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

/** The filter as TintFilters draws it: base, plus k times the flood, each arithmetic composite clamped. */
function tint(px: Rgb, c: Rgb, light: boolean): Rgb {
  const base = matrix(light ? BASE.light : BASE.dark, px);
  const k = matrix(K, px);
  return [0, 1, 2].map((i) => clamp(base[i] + clamp(k[i] * c[i]))) as Rgb;
}

const near = (a: Rgb, b: Rgb) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6));

const ICE_BLUE: Rgb = [0x5c / 255, 0xc2 / 255, 0xff / 255];
const EMBER_ORANGE: Rgb = [0xf5 / 255, 0x9a / 255, 0x55 / 255];
const RED: Rgb = [1, 0, 0];
const GREYS: Rgb[] = [[0, 0, 0], [0.1, 0.1, 0.1], [0.137, 0.137, 0.137], [0.5, 0.5, 0.5], [1, 1, 1]];

// The home cards' art: a pure red marker over pure greys, recoloured by one filter per card colour and mode.
describe('the tint filter', () => {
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
