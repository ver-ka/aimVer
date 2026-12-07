import type { CrosshairSettings } from '../store';

export interface CrosshairRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
  opacity: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Coordinates are exact and symmetric about the mount centre (0, 0). Odd sizes
// therefore land on half pixels; their rasterisation is left to the browser.
export function crosshairRects(s: CrosshairSettings): CrosshairRect[] {
  const all: { x: number; y: number; w: number; h: number; opacity: number }[] = [];

  if (s.inner.on) {
    const { length: l, thickness: t, offset: o, opacity } = s.inner;
    all.push(
      { x: o, y: -t / 2, w: l, h: t, opacity },
      { x: -o - l, y: -t / 2, w: l, h: t, opacity },
      { x: -t / 2, y: -o - l, w: t, h: l, opacity },
      { x: -t / 2, y: o, w: t, h: l, opacity },
    );
  }
  if (s.dot.on) {
    const { size, opacity } = s.dot;
    all.push({ x: -size / 2, y: -size / 2, w: size, h: size, opacity });
  }

  const shapes = all.filter((r) => r.w > 0 && r.h > 0);
  const out: CrosshairRect[] = [];
  if (s.outline.on) {
    const g = s.outline.thickness;
    for (const r of shapes) {
      out.push({ x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g, fill: '#000', opacity: s.outline.opacity });
    }
  }
  for (const r of shapes) out.push({ ...r, fill: s.color });
  return out;
}

/** Elements whose computed position was checked. */
const positioned = new WeakSet<HTMLElement>();
/** What each element shows: the settings it was built from, and the svg that holds them. */
const shown = new WeakMap<HTMLElement, { json: string; svg: SVGSVGElement }>();

export function mountCrosshair(el: HTMLElement, s: CrosshairSettings): void {
  const json = JSON.stringify(s);
  const prev = shown.get(el);
  // The svg must still be the element's only child: a re-render of the parent, or cleared children,
  // would leave the memory saying "shown" over a blank crosshair.
  const intact = prev !== undefined && el.firstChild === prev.svg && el.lastChild === prev.svg;
  if (intact && prev.json === json) return;
  if (!intact) positioned.delete(el);
  if (!positioned.has(el)) {
    const position = getComputedStyle(el).position;
    if (position === 'static' || position === '') el.style.position = 'relative';
    positioned.add(el);
  }
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '1');
  svg.setAttribute('height', '1');
  svg.setAttribute('shape-rendering', 'crispEdges');
  Object.assign(svg.style, {
    position: 'absolute',
    left: '50%',
    top: '50%',
    overflow: 'visible',
    pointerEvents: 'none',
  });
  for (const r of crosshairRects(s)) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(r.x));
    rect.setAttribute('y', String(r.y));
    rect.setAttribute('width', String(r.w));
    rect.setAttribute('height', String(r.h));
    rect.setAttribute('fill', r.fill);
    rect.setAttribute('fill-opacity', String(r.opacity));
    svg.appendChild(rect);
  }
  el.replaceChildren(svg);
  shown.set(el, { json, svg });
}
