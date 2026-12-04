import { describe, expect, it } from 'vitest';
import { BANNERS } from '../../account/banners';
import { theme } from '../../theme';
import { ART_IDS, BANNER_H, BANNER_W, bannerSrc, bannerSvg } from './parts/Banner';

const COLOURS = new Set<string>(Object.values(theme));

describe('banner art', () => {
  it('draws every banner of the list', () => {
    expect(ART_IDS).toEqual(BANNERS.map((b) => b.id));
  });

  it.each(ART_IDS)('%s: one sliced SVG of the theme colours alone, no text, no outside reference, the same each time', (id) => {
    const svg = bannerSvg(id);
    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BANNER_W} ${BANNER_H}"`)).toBe(true);
    expect(svg).toContain('preserveAspectRatio="xMidYMid slice"');
    expect(svg.endsWith('</svg>')).toBe(true);
    const colours = [...svg.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
    expect(colours.length).toBeGreaterThan(0);
    for (const c of colours) expect(COLOURS, `${id}: ${c}`).toContain(c);
    expect(svg).not.toMatch(/<text|<image|<script|<foreignObject|href=|url\((?!#)/);
    // Every referenced paint or clip is defined in the drawing.
    for (const [, ref] of svg.matchAll(/url\(#([\w-]+)\)/g)) expect(svg, `${id}: #${ref}`).toContain(`id="${ref}"`);
    expect(new Set([...svg.matchAll(/ id="([\w-]+)"/g)].map((m) => m[1])).size).toBe([...svg.matchAll(/ id="/g)].length);
    expect(bannerSvg(id)).toBe(svg);
    // Small enough to inline as a data URI on every profile and share card.
    expect(bannerSrc(id).length).toBeLessThan(120_000);
    expect(atob(bannerSrc(id).slice('data:image/svg+xml;base64,'.length))).toBe(svg);
  });
});
