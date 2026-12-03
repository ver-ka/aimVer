import { describe, expect, it, vi } from 'vitest';
import { lowLatencyContext } from './arena';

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
