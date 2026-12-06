import { Color } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PARAMS, EYE, type Target } from '../sim';
import { DEFAULT_DISPLAY, MAP_THEMES, type DisplaySettings } from '../store';
import { theme } from '../theme';
import { arenaDrawn, createArena, drawInfo, lowLatencyContext, markerColour, outlineScale, PX_PER_STEP, pxToWorldOf } from './arena';
import { deltaE2000 } from './colour';
import { resolveDisplay } from './display';

// No GPU here: the renderer is a stub, everything else is real three.
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    /** Per scissored draw (the warm-up): the materials of every visible mesh. */
    static compiled: Set<import('three').Material>[] = [];
    /** The renderer made last, for the tests that set what it reports. */
    static last: FakeRenderer | null = null;
    /** The scene of the latest render, for the tests that look at every object in it. */
    static scene: import('three').Scene | null = null;
    info = { render: { calls: 0, triangles: 0 } };
    /** What `getContext().getExtension` answers; the timer test sets it. */
    static ext: unknown = null;
    begun = 0;
    ended = 0;
    private scissor = false;
    constructor() {
      FakeRenderer.last = this;
    }
    setScissorTest(on: boolean): void {
      this.scissor = on;
    }
    setScissor(): void {}
    render(scene: import('three').Scene): void {
      FakeRenderer.scene = scene;
      if (!this.scissor) return;
      const seen = new Set<import('three').Material>();
      scene.traverseVisible((o) => {
        const m = (o as import('three').Mesh).material;
        if (m) for (const x of Array.isArray(m) ? m : [m]) seen.add(x);
      });
      FakeRenderer.compiled.push(seen);
    }
    getContext() {
      return {
        getExtension: () => FakeRenderer.ext,
        createQuery: () => ({}),
        deleteQuery() {},
        beginQuery: () => this.begun++,
        endQuery: () => this.ended++,
        getQueryParameter: () => false,
        getParameter: () => false,
      };
    }
    setPixelRatio(): void {}
    setSize(): void {}
    dispose(): void {}
  }
  return { ...three, WebGLRenderer: FakeRenderer, __compiled: FakeRenderer.compiled, __renderer: () => FakeRenderer.last, __scene: () => FakeRenderer.scene, __setExt: (e: unknown) => (FakeRenderer.ext = e) };
});

function display(map: Partial<DisplaySettings['map']>): ReturnType<typeof resolveDisplay> {
  return resolveDisplay({ ...DEFAULT_DISPLAY, map: { ...DEFAULT_DISPLAY.map, ...map } });
}

describe('outlineScale', () => {
  /** On-screen rim of a hull, in CSS pixels. */
  const rimPx = (r: number, dist: number, width: number, k: number) => (outlineScale(r, width, dist, k) - r) / (dist * k);
  const k = pxToWorldOf(70.53, 900);

  it('adds PX_PER_STEP screen pixels a width step', () => {
    for (const w of [1, 2, 3, 4]) expect(rimPx(0.5, 12, w, k)).toBeCloseTo(w * PX_PER_STEP, 9);
    expect(rimPx(0.5, 12, 2, k)).toBeGreaterThanOrEqual(2);
    expect(rimPx(0.5, 12, 2, k)).toBeLessThanOrEqual(2.5);
  });

  it('gives gridshot and precision targets the same pixel thickness', () => {
    const grid = DEFAULT_PARAMS.gridshot;
    const prec = DEFAULT_PARAMS.precision;
    for (const w of [1, 2, 3, 4]) {
      expect(rimPx(prec.radius, prec.distance, w, k)).toBeCloseTo(rimPx(grid.radius, grid.distance, w, k), 9);
    }
    // and a precision target's hull still grows in world units with distance
    expect(outlineScale(prec.radius, 2, prec.distance, k)).toBeGreaterThan(outlineScale(prec.radius, 2, 7, k));
  });

  it('pxToWorldOf is one pixel of a canvas this tall at unit distance, and 0 for a hidden canvas', () => {
    expect(pxToWorldOf(90, 1000)).toBeCloseTo(2 / 1000, 12);
    expect(pxToWorldOf(70.53, 0)).toBe(0);
  });
});

describe('markerColour', () => {
  const candidates = (d: ReturnType<typeof resolveDisplay>) => [theme.blue, d.map.accent, theme.hi, theme.bg];

  it('is the blue on the default arena', () => {
    expect(markerColour(resolveDisplay(DEFAULT_DISPLAY))).toBe(theme.blue);
  });

  it('is the candidate furthest from the walls when the blue is too close to them', () => {
    for (const d of [display({ walls: theme.blue, accent: '#ff0000' }), display({ walls: '#5faeee', accent: '#00ff00' })]) {
      const want = Math.max(...candidates(d).map((c) => deltaE2000(c, d.map.walls)));
      expect(deltaE2000(markerColour(d), d.map.walls)).toBe(want);
    }
  });

  it('stands out from custom walls near the blue with the aimver accent', () => {
    const d = display({ walls: '#5faeee' });
    expect(d.map.accent).toBe(theme.blue);
    expect(deltaE2000(markerColour(d), d.map.walls)).toBeGreaterThanOrEqual(20);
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

describe('createArena setDisplay', () => {
  function arena() {
    const canvas = { getContext: () => null, clientWidth: 1440, clientHeight: 900, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
    const drawn = arenaDrawn();
    const pops = { n: 0 };
    const a = createArena(canvas, { drawn, onPop: () => pops.n++ });
    return { a, drawn, pops };
  }
  const targets = (n: number): Target[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, x: EYE.x + i - 1, y: EYE.y, z: EYE.z - 12, r: 0.5 }));

  /** Flat, outlined, white room, grid and scenery off. */
  function changed(): DisplaySettings {
    const d = structuredClone(DEFAULT_DISPLAY);
    d.target.shading = 'flat';
    d.target.outline.on = true;
    d.map.theme = 'white room';
    d.map.gridOn = false;
    d.map.scenery = false;
    return d;
  }

  it('draws every material a run can show once up front (hit ring, outline, lit and flat targets), leaving the scene as it was', async () => {
    const compiled = ((await import('three')) as unknown as { __compiled: Set<import('three').Material>[] }).__compiled;
    compiled.length = 0;
    const { a, drawn } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    expect(compiled).toHaveLength(1);
    const types = [...compiled[0]].map((m) => `${m.type}:${m.transparent ? 't' : 'o'}:${m.side}`);
    expect(types).toContain('MeshLambertMaterial:o:0'); // lit targets
    expect(types).toContain('MeshBasicMaterial:t:2'); // hit ring (DoubleSide)
    expect(types).toContain('MeshBasicMaterial:o:1'); // outline hull (BackSide)
    expect(types).toContain('MeshBasicMaterial:o:0'); // flat targets
    a.setTargets(targets(3));
    expect(drawn).toEqual({ gridVisible: true, wallGridVisible: true, sceneryVisible: true, targetMaterial: 'lit', visibleTargets: 3, visibleHulls: 0, popsVisible: 0 });
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    expect(compiled).toHaveLength(1);
  });

  it('every hit ring material is single-pass and double-sided', async () => {
    const three = (await import('three')) as unknown as { __scene: () => import('three').Scene | null };
    const { a } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    const rings: import('three').Material[] = [];
    three.__scene()!.traverse((o) => {
      const m = (o as import('three').Mesh).material as import('three').Material | undefined;
      if (m && m.type === 'MeshBasicMaterial' && m.transparent && m.side === 2) rings.push(m);
    });
    expect(rings.length).toBeGreaterThan(1);
    for (const m of rings) expect(m.forceSinglePass).toBe(true);
  });

  it('the warm-up compiles a single-pass ring', async () => {
    const compiled = ((await import('three')) as unknown as { __compiled: Set<import('three').Material>[] }).__compiled;
    compiled.length = 0;
    const { a } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    const ring = (m: import('three').Material): boolean => m.type === 'MeshBasicMaterial' && m.transparent && m.side === 2;
    expect(compiled.some((set) => [...set].some((m) => ring(m) && m.forceSinglePass))).toBe(true);
    expect(compiled.some((set) => [...set].some((m) => ring(m) && !m.forceSinglePass))).toBe(false);
  });

  it('puts targets placed before the warm-up back where they were', async () => {
    const compiled = ((await import('three')) as unknown as { __compiled: Set<import('three').Material>[] }).__compiled;
    compiled.length = 0;
    const { a, drawn } = arena();
    a.setTargets(targets(3));
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    expect(compiled).toHaveLength(1);
    expect(drawn).toMatchObject({ visibleTargets: 3, visibleHulls: 0, popsVisible: 0 });
  });

  it('render is wrapped in the timer\'s begin and end when the context has the extension', async () => {
    const three = (await import('three')) as unknown as { __renderer: () => { begun: number; ended: number }; __setExt: (e: unknown) => void };
    three.__setExt({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 });
    try {
      const { a } = arena();
      const r = three.__renderer();
      expect(a.gpuMs(performance.now())).toBeNull();
      a.render({ yaw: 0, pitch: 0 });
      expect(r.begun).toBe(1);
      expect(r.ended).toBe(1);
    } finally {
      three.__setExt(null);
    }
  });

  it('has no gpu time without the extension, and never queries', async () => {
    const three = (await import('three')) as unknown as { __renderer: () => { begun: number } };
    const { a } = arena();
    expect(a.gpuMs(0)).toBeNull();
    a.render({ yaw: 0, pitch: 0 });
    expect(three.__renderer().begun).toBe(0);
  });

  it('drawInfo copies the last render\'s calls and triangles', async () => {
    const three = (await import('three')) as unknown as { __renderer: () => { info: { render: { calls: number; triangles: number } } } };
    const { a } = arena();
    const out = drawInfo();
    expect(out).toEqual({ calls: 0, triangles: 0 });
    three.__renderer().info.render.calls = 7;
    three.__renderer().info.render.triangles = 1234;
    expect(a.drawInfo(out)).toBe(out);
    expect(out).toEqual({ calls: 7, triangles: 1234 });
  });

  it('draws the defaults: lit targets, grids and scenery, no outlines', () => {
    const { a, drawn } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    a.setTargets(targets(3));
    expect(drawn).toEqual({ gridVisible: true, wallGridVisible: true, sceneryVisible: true, targetMaterial: 'lit', visibleTargets: 3, visibleHulls: 0, popsVisible: 0 });
  });

  it('draws flat outlined targets with grids and scenery hidden, a hull only round each live target', () => {
    const { a, drawn } = arena();
    a.setDisplay(resolveDisplay(changed()));
    a.setTargets(targets(3));
    expect(drawn).toEqual({ gridVisible: false, wallGridVisible: false, sceneryVisible: false, targetMaterial: 'flat', visibleTargets: 3, visibleHulls: 3, popsVisible: 0 });
    a.setTargets(targets(1));
    expect(drawn.visibleHulls).toBe(1);
    // and back
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    expect(drawn).toMatchObject({ gridVisible: true, wallGridVisible: true, sceneryVisible: true, targetMaterial: 'lit', visibleHulls: 0 });
  });

  it('draws hit pops only with the hit effect on', () => {
    for (const on of [true, false]) {
      const { a, drawn, pops } = arena();
      const d = structuredClone(DEFAULT_DISPLAY);
      d.target.hitEffect = on;
      a.setDisplay(resolveDisplay(d));
      a.pop(EYE.x, EYE.y, EYE.z - 12, 0.5);
      a.render({ yaw: 0, pitch: 0 });
      expect(drawn.popsVisible, String(on)).toBe(on ? 1 : 0);
      expect(pops.n).toBe(on ? 1 : 0);
    }
  });

  it('sets no colour when given the same display again', () => {
    const { a } = arena();
    a.setDisplay(resolveDisplay(changed()));
    const set = vi.spyOn(Color.prototype, 'set');
    const setRGB = vi.spyOn(Color.prototype, 'setRGB');
    const setHex = vi.spyOn(Color.prototype, 'setHex');
    try {
      a.setDisplay(resolveDisplay(changed()));
      expect(set).not.toHaveBeenCalled();
      expect(setRGB).not.toHaveBeenCalled();
      expect(setHex).not.toHaveBeenCalled();
      // a changed colour is set
      const d = changed();
      d.map.walls = '#123456';
      a.setDisplay(resolveDisplay(d));
      expect(set).toHaveBeenCalledWith('#123456');
    } finally {
      set.mockRestore();
      setRGB.mockRestore();
      setHex.mockRestore();
    }
  });
});

describe('lowLatencyContext', () => {
  it('asks for an opaque, vsynced WebGL2 context (no desynchronized: it tears on Windows) with the attributes three expects', () => {
    const gl = {};
    const getContext = vi.fn(() => gl);
    const canvas = { getContext } as unknown as HTMLCanvasElement;
    expect(lowLatencyContext(canvas)).toBe(gl);
    expect(getContext).toHaveBeenCalledWith('webgl2', {
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: false,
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
