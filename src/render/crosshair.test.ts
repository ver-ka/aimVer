// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type CrosshairSettings } from '../store';
import { crosshairRects, mountCrosshair } from './crosshair';

const base = (): CrosshairSettings => structuredClone(DEFAULT_SETTINGS.crosshair);

describe('crosshairRects', () => {
  it('default gives 4 lines and 4 outlines, no dot', () => {
    const r = crosshairRects(base());
    expect(r).toHaveLength(8);
    expect(r.filter((x) => x.fill === '#000')).toHaveLength(4);
    expect(r.filter((x) => x.fill !== '#000')).toHaveLength(4);
  });

  it('draws outlines first', () => {
    const r = crosshairRects(base());
    expect(r.slice(0, 4).every((x) => x.fill === '#000')).toBe(true);
  });

  it('right-hand line is x 2, y -1, 5 by 2', () => {
    const r = crosshairRects(base()).filter((x) => x.fill !== '#000');
    expect(r).toContainEqual({ x: 2, y: -1, w: 5, h: 2, fill: '#98c379', opacity: 1 });
  });

  it('outline grows the line by its thickness on every side', () => {
    const r = crosshairRects(base()).filter((x) => x.fill === '#000');
    expect(r).toContainEqual({ x: 1, y: -2, w: 7, h: 4, fill: '#000', opacity: 0.5 });
  });

  it('places the four lines symmetrically about the centre', () => {
    const r = crosshairRects(base()).filter((x) => x.fill !== '#000');
    expect(r).toContainEqual({ x: -7, y: -1, w: 5, h: 2, fill: '#98c379', opacity: 1 });
    expect(r).toContainEqual({ x: -1, y: -7, w: 2, h: 5, fill: '#98c379', opacity: 1 });
    expect(r).toContainEqual({ x: -1, y: 2, w: 2, h: 5, fill: '#98c379', opacity: 1 });
  });

  it('dot adds a centred 2x2 rect', () => {
    const s = base();
    s.dot.on = true;
    const r = crosshairRects(s);
    expect(r).toContainEqual({ x: -1, y: -1, w: 2, h: 2, fill: '#98c379', opacity: 1 });
    expect(r).toHaveLength(10);
  });

  it('inner off and dot off gives nothing', () => {
    const s = base();
    s.inner.on = false;
    expect(crosshairRects(s)).toEqual([]);
  });

  it('outline off removes every #000 rect', () => {
    const s = base();
    s.outline.on = false;
    s.dot.on = true;
    const r = crosshairRects(s);
    expect(r).toHaveLength(5);
    expect(r.some((x) => x.fill === '#000')).toBe(false);
  });

  it('carries the configured colour and opacity', () => {
    const s = base();
    s.color = '#ff00ff';
    s.inner.opacity = 0.7;
    s.dot.on = true;
    s.dot.opacity = 0.4;
    const r = crosshairRects(s).filter((x) => x.fill !== '#000');
    expect(r.every((x) => x.fill === '#ff00ff')).toBe(true);
    expect(r.filter((x) => x.opacity === 0.7)).toHaveLength(4);
    expect(r.filter((x) => x.opacity === 0.4)).toHaveLength(1);
  });
});

describe('mountCrosshair', () => {
  it('mounting twice leaves exactly one svg child', () => {
    const el = document.createElement('div');
    mountCrosshair(el, base());
    mountCrosshair(el, base());
    expect(el.children).toHaveLength(1);
    expect(el.children[0].tagName).toBe('svg');
  });

  it('builds an SVG-namespaced, crisp, click-through svg with one rect per crosshair rect', () => {
    const el = document.createElement('div');
    mountCrosshair(el, base());
    const svg = el.children[0] as SVGElement;
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(svg.getAttribute('shape-rendering')).toBe('crispEdges');
    expect(svg.style.pointerEvents).toBe('none');
    expect(svg.style.overflow).toBe('visible');
    expect(svg.querySelectorAll('rect')).toHaveLength(8);
    expect(svg.querySelector('rect')?.namespaceURI).toBe('http://www.w3.org/2000/svg');
  });
});
