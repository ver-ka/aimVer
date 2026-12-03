import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LogWriter, type RunConfig } from '../../../sim';
import { analyzeRun } from '../../../stats';
import { HitMap } from './HitMap';

// The hit map draws in SVG coordinates, where y grows downwards: a click above the target must land
// above the centre (negative cy), a click right of it right of the centre (positive cx).

const cfg: RunConfig = { drill: 'flicks', seed: 1, durationMs: 2000, degPerCount: 0.001 };

/**
 * The one hit dot of a flicks run whose opening centre hit is aimed `dx`, `dy` counts off centre.
 * Drawn as a gridshot analysis: the real offsets, but flicks leaves its opening hit off the map.
 */
function hitDot(dx: number, dy: number): { cx: number; cy: number } {
  const w = new LogWriter(cfg);
  w.move(5, dx, dy);
  w.down(10);
  const html = renderToStaticMarkup(createElement(HitMap, { analysis: { ...analyzeRun(w.finish()), drill: 'gridshot' } }));
  const m = /<circle[^>]*cx="([^"]+)"[^>]*cy="([^"]+)"[^>]*data-testid="hitmap-hit"/.exec(html);
  expect(m).not.toBeNull();
  return { cx: Number(m![1]), cy: Number(m![2]) };
}

describe('hit map orientation', () => {
  it('a click above the target is drawn above the centre', () => {
    // Mouse forward (negative counts) aims up.
    const d = hitDot(0, -100);
    expect(d.cy).toBeLessThan(0);
    expect(Math.abs(d.cx)).toBeLessThan(1e-9);
  });
  it('a click right of the target is drawn right of the centre', () => {
    const d = hitDot(100, 0);
    expect(d.cx).toBeGreaterThan(0);
    expect(Math.abs(d.cy)).toBeLessThan(1e-9);
  });
});
