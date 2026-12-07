// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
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

describe('symmetry and degenerate shapes', () => {
  const combos: [number, number, number][] = [
    [3, 2, 1],
    [2, 3, 1],
    [2, 2, 3],
    [3, 3, 3],
    [1, 4, 2],
    [4, 5, 3],
  ];
  it.each(combos)('inner thickness %i, dot size %i, outline thickness %i is mirror-symmetric', (t, d, o) => {
    const s = base();
    s.inner.thickness = t;
    s.dot.on = true;
    s.dot.size = d;
    s.outline.thickness = o;
    const r = crosshairRects(s);
    expect(r).toHaveLength(10);
    const key = (x: number, y: number, w: number, h: number, f: string) => `${x},${y},${w},${h},${f}`;
    const set = new Set(r.map((q) => key(q.x, q.y, q.w, q.h, q.fill)));
    for (const q of r) {
      // every rect is centred on both axes of its own midline or mirrored by a partner
      const mx = key(-(q.x + q.w), q.y, q.w, q.h, q.fill);
      const my = key(q.x, -(q.y + q.h), q.w, q.h, q.fill);
      expect(set.has(mx)).toBe(true);
      expect(set.has(my)).toBe(true);
      const horizontal = q.w > q.h;
      const vertical = q.h > q.w;
      if (horizontal) expect(q.y).toBe(-(q.y + q.h));
      if (vertical) expect(q.x).toBe(-(q.x + q.w));
    }
    for (const q of r.filter((x) => x.w === x.h)) {
      expect(q.x).toBe(-(q.x + q.w));
      expect(q.y).toBe(-(q.y + q.h));
    }
  });

  it('odd thickness keeps exact half-pixel coordinates', () => {
    const s = base();
    s.inner.thickness = 3;
    expect(crosshairRects(s)).toContainEqual({ x: 2, y: -1.5, w: 5, h: 3, fill: '#98c379', opacity: 1 });
  });

  it('skips zero-size shapes and their outlines', () => {
    const a = base();
    a.inner.length = 0;
    expect(crosshairRects(a)).toEqual([]);
    const b = base();
    b.inner.thickness = 0;
    expect(crosshairRects(b)).toEqual([]);
    const c = base();
    c.inner.on = false;
    c.dot.on = true;
    c.dot.size = 0;
    expect(crosshairRects(c)).toEqual([]);
  });
});

describe('mountCrosshair', () => {
  it('makes a static element positioned and leaves a positioned one alone', () => {
    const a = document.createElement('div');
    document.body.appendChild(a);
    mountCrosshair(a, base());
    expect(a.style.position).toBe('relative');
    const b = document.createElement('div');
    b.style.position = 'absolute';
    document.body.appendChild(b);
    mountCrosshair(b, base());
    expect(b.style.position).toBe('absolute');
  });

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

  it('a second mount with the same settings keeps the SVG and reads no style', () => {
    const el = document.createElement('div');
    mountCrosshair(el, base());
    const svg = el.children[0];
    const read = vi.spyOn(window, 'getComputedStyle');
    mountCrosshair(el, base());
    expect(el.children[0]).toBe(svg);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it('changed settings rebuild the SVG', () => {
    const el = document.createElement('div');
    mountCrosshair(el, base());
    const svg = el.children[0];
    const s = base();
    s.dot.on = true;
    mountCrosshair(el, s);
    expect(el.children).toHaveLength(1);
    expect(el.children[0]).not.toBe(svg);
    expect(el.querySelectorAll('rect')).toHaveLength(10);
  });

  it('a new element is checked once', () => {
    const read = vi.spyOn(window, 'getComputedStyle');
    const a = document.createElement('div');
    mountCrosshair(a, base());
    const first = read.mock.calls.length;
    expect(first).toBe(1);
    const s = base();
    s.dot.on = true;
    mountCrosshair(a, s); // a rebuild is not a new element
    expect(read.mock.calls.length).toBe(first);
    mountCrosshair(document.createElement('div'), base());
    expect(read.mock.calls.length).toBe(first + 1);
    read.mockRestore();
  });

  it('an SVG removed by someone else is built again, and its position checked again', () => {
    const el = document.createElement('div');
    mountCrosshair(el, base());
    el.replaceChildren(); // a parent re-render, or cleared children
    el.style.position = '';
    mountCrosshair(el, base());
    expect(el.children).toHaveLength(1);
    expect(el.querySelectorAll('rect')).toHaveLength(8);
    expect(el.style.position).toBe('relative');
    // extra children beside the svg count as lost too
    el.appendChild(document.createElement('span'));
    mountCrosshair(el, base());
    expect(el.children).toHaveLength(1);
  });

  it('an element removed from the page and added back keeps its SVG', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    mountCrosshair(el, base());
    const svg = el.children[0];
    el.remove();
    document.body.appendChild(el);
    mountCrosshair(el, base());
    expect(el.children[0]).toBe(svg);
  });
});
