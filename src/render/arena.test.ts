import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_DISPLAY, MAP_THEMES, type DisplaySettings } from '../store';
import { theme } from '../theme';
import { lowLatencyContext, markerColour, outlineScale } from './arena';
import { deltaE2000 } from './colour';
import { resolveDisplay } from './display';

function display(map: Partial<DisplaySettings['map']>): ReturnType<typeof resolveDisplay> {
  return resolveDisplay({ ...DEFAULT_DISPLAY, map: { ...DEFAULT_DISPLAY.map, ...map } });
}

describe('outlineScale', () => {
  it('grows the hull by 4% of the radius per width step', () => {
    expect(outlineScale(1, 1)).toBeCloseTo(1.04, 12);
    expect(outlineScale(1, 2)).toBeCloseTo(1.08, 12);
    expect(outlineScale(0.5, 4)).toBeCloseTo(0.58, 12);
    expect(outlineScale(0, 3)).toBe(0);
  });
});

describe('markerColour', () => {
  it('is the blue on the default arena', () => {
    expect(markerColour(resolveDisplay(DEFAULT_DISPLAY))).toBe(theme.blue);
  });

  it('is the accent when the walls are too close to the blue', () => {
    expect(markerColour(display({ walls: theme.blue, accent: '#ff0000' }))).toBe('#ff0000');
    expect(markerColour(display({ walls: '#5faeee', accent: '#00ff00' }))).toBe('#00ff00');
  });

  it('keeps the blue when it stands out, whatever the accent', () => {
    expect(markerColour(display({ theme: 'dark', accent: '#ff0000' }))).toBe(theme.blue);
  });

  it('stands out from the walls on every theme', () => {
    for (const t of MAP_THEMES) {
      const d = display({ theme: t });
      expect(deltaE2000(markerColour(d), d.map.walls), t).toBeGreaterThanOrEqual(20);
    }
  });
});

describe('lowLatencyContext', () => {
  it('asks for an opaque, desynchronized WebGL2 context with the attributes three expects', () => {
    const gl = {};
    const getContext = vi.fn(() => gl);
    const canvas = { getContext } as unknown as HTMLCanvasElement;
    expect(lowLatencyContext(canvas)).toBe(gl);
    expect(getContext).toHaveBeenCalledWith('webgl2', {
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: true,
      alpha: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
  });

  it('is null when WebGL2 is unavailable or the call throws, leaving three to try', () => {
    expect(lowLatencyContext({ getContext: () => null } as unknown as HTMLCanvasElement)).toBeNull();
    const throws = {
      getContext: () => {
        throw new Error('no');
      },
    } as unknown as HTMLCanvasElement;
    expect(lowLatencyContext(throws)).toBeNull();
  });
});
