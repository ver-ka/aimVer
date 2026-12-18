import { constants, PerformanceObserver } from 'node:perf_hooks';
import { getHeapSpaceStatistics } from 'node:v8';
import { BackSide, Color, DynamicDrawUsage, SRGBColorSpace, Matrix4, Vector3, type Camera, type InstancedMesh, type PerspectiveCamera, type Material, type Mesh, type Object3D, type Scene, type SphereGeometry } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verticalFovDeg } from '../sens';
import { DEFAULT_PARAMS, EYE, aimDir, type Vec3, type Target } from '../sim';
import { DEFAULT_DISPLAY, MAP_THEMES, type DisplaySettings } from '../store';
import { theme } from '../theme';
import { arenaDrawn, createArena, GOLD, HEALTH_FLOOR, healthColour, healthShade, drawInfo, lowLatencyContext, markerColour, outlineScale, PX_PER_STEP, pxToWorldOf, type ArenaHooks } from './arena';
import { deltaE2000 } from './colour';
import { DETAIL_LEVELS } from './detail';
import { POP_MS, popScale } from './pop';
import { MISS_MS, MISS_POOL, MISS_PX, missOpacity } from './miss';
import { resolveDisplay } from './display';

/** One mesh in a scissored draw, as it was at that draw. */
interface WarmDraw {
  material: Material;
  /** The sphere level (width segments), or null for any other geometry. */
  level: number | null;
  instanced: boolean;
  /** The mesh's world position at that draw, from `matrixWorld` as three's culling reads it. */
  world: [number, number, number];
}

// No GPU here: the renderer is a stub, everything else is real three.
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    /** Per scissored draw (the warm-up): the materials of every visible mesh. */
    /** Every setSize call, as [width, height]. */
    static sizes: [number, number][] = [];
    static compiled: Set<import('three').Material>[] = [];
    /** Per scissored draw: every visible mesh, its material, sphere level and whether it is instanced. */
    static warmDraws: WarmDraw[][] = [];
    /** The renderer made last, for the tests that set what it reports. */
    static last: FakeRenderer | null = null;
    /** The scene of the latest render, for the tests that look at every object in it. */
    static scene: import('three').Scene | null = null;
    /** The camera of the latest render. */
    static camera: import('three').Camera | null = null;
    info = { render: { calls: 0, triangles: 0 } };
    /** What `getContext().getExtension` answers; the timer test sets it. */
    static ext: unknown = null;
    /** What `getContext().getContextAttributes()` answers: what the browser granted. */
    static attrs: { desynchronized?: boolean } | null = {};
    /** How many times `getContextAttributes` was called. */
    static attrCalls = 0;
    begun = 0;
    ended = 0;
    private scissor = false;
    /** What the renderer was made with (canvas, context, antialias, ...). */
    params: Record<string, unknown>;
    constructor(params: Record<string, unknown> = {}) {
      this.params = params;
      FakeRenderer.last = this;
    }
    setScissorTest(on: boolean): void {
      this.scissor = on;
    }
    setScissor(): void {}
    render(scene: import('three').Scene, camera: import('three').Camera): void {
      FakeRenderer.scene = scene;
      FakeRenderer.camera = camera;
      // As three's render does (WebGLRenderer.js:1667,1671): world matrices first, the scene's and then a parentless camera's.
      if (scene.matrixWorldAutoUpdate === true) scene.updateMatrixWorld();
      if (camera.parent === null && camera.matrixWorldAutoUpdate === true) camera.updateMatrixWorld();
      if (!this.scissor) return;
      const seen = new Set<import('three').Material>();
      const draws: WarmDraw[] = [];
      scene.traverseVisible((o) => {
        const mesh = o as import('three').Mesh;
        const m = mesh.material;
        if (!m) return;
        for (const x of Array.isArray(m) ? m : [m]) {
          seen.add(x);
          const g = mesh.geometry as import('three').SphereGeometry;
          draws.push({ material: x, level: g.type === 'SphereGeometry' ? g.parameters.widthSegments : null, instanced: (o as import('three').InstancedMesh).isInstancedMesh === true, world: [o.matrixWorld.elements[12], o.matrixWorld.elements[13], o.matrixWorld.elements[14]] });
        }
      });
      FakeRenderer.compiled.push(seen);
      FakeRenderer.warmDraws.push(draws);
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
        getContextAttributes: () => (FakeRenderer.attrCalls++, FakeRenderer.attrs),
      };
    }
    setPixelRatio(): void {}
    setSize(w: number, h: number): void {
      FakeRenderer.sizes.push([w, h]);
    }
    dispose(): void {}
  }
  return { ...three, WebGLRenderer: FakeRenderer, __compiled: FakeRenderer.compiled, __sizes: FakeRenderer.sizes, __warmDraws: FakeRenderer.warmDraws, __renderer: () => FakeRenderer.last, __scene: () => FakeRenderer.scene, __camera: () => FakeRenderer.camera, __setExt: (e: unknown) => (FakeRenderer.ext = e), __setAttrs: (a: { desynchronized?: boolean } | null) => (FakeRenderer.attrs = a), __attrCalls: () => FakeRenderer.attrCalls };
});

function display(map: Partial<DisplaySettings['map']>): ReturnType<typeof resolveDisplay> {
  return resolveDisplay({ ...DEFAULT_DISPLAY, map: { ...DEFAULT_DISPLAY.map, ...map } });
}

describe('healthShade and healthColour', () => {
  it('shade the colour from all of it at full health to HEALTH_FLOOR of it at none, straight between', () => {
    expect(HEALTH_FLOOR).toBe(0.35);
    expect(healthShade(1)).toBe(1);
    expect(healthShade(0)).toBe(0.35);
    expect(healthShade(0.5)).toBeCloseTo(0.675, 12);
    expect(healthShade(2)).toBe(1);
    expect(healthShade(-1)).toBe(0.35);
    expect(healthShade(NaN)).toBe(0.35);
  });

  it('multiply each sRGB channel, into `out`, leaving the base as it was', () => {
    const base = new Color('#e05050');
    const want = base.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
    const out = new Color();
    for (const h of [1, 0.5, 0]) {
      expect(healthColour(base, h, out)).toBe(out);
      const got = out.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
      const k = healthShade(h);
      expect(got.r).toBeCloseTo(want.r * k, 4);
      expect(got.g).toBeCloseTo(want.g * k, 4);
      expect(got.b).toBeCloseTo(want.b * k, 4);
    }
    expect(base.getHexString()).toBe('e05050');
    healthColour(base, 1, out);
    expect(out.getHexString()).toBe('e05050');
  });
});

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
    expect(compiled).toHaveLength(2); // the warm-up's lit draw, then its flat draw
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
    expect(drawn).toEqual({ gridVisible: true, wallGridVisible: true, sceneryVisible: true, targetMaterial: 'lit', visibleTargets: 3, visibleHulls: 0, popsVisible: 0, missesVisible: 0 });
  });

  it('draws flat outlined targets with grids and scenery hidden, a hull only round each live target', () => {
    const { a, drawn } = arena();
    a.setDisplay(resolveDisplay(changed()));
    a.setTargets(targets(3));
    expect(drawn).toEqual({ gridVisible: false, wallGridVisible: false, sceneryVisible: false, targetMaterial: 'flat', visibleTargets: 3, visibleHulls: 3, popsVisible: 0, missesVisible: 0 });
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

  const dirOf = (yaw: number, pitch: number): Vec3 => aimDir({ yaw, pitch }, { x: 0, y: 0, z: 0 });

  it('draws a miss mark only with miss marks on', () => {
    for (const on of [true, false]) {
      const { a, drawn } = arena();
      const d = structuredClone(DEFAULT_DISPLAY);
      d.target.missMarks = on;
      a.setDisplay(resolveDisplay(d));
      a.miss(dirOf(0, 0));
      a.render({ yaw: 0, pitch: 0 });
      expect(drawn.missesVisible, String(on)).toBe(on ? 1 : 0);
    }
  });

  it('keeps needing renders while a mark is live', () => {
    const { a } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    a.render({ yaw: 0, pitch: 0 });
    expect(a.needsRender()).toBe(false);
    a.miss(dirOf(5, 0));
    expect(a.needsRender()).toBe(true);
    a.render({ yaw: 0, pitch: 0 });
    expect(a.needsRender()).toBe(true);
  });

  it('never draws more than MISS_POOL marks', () => {
    const { a, drawn } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    for (let i = 0; i < 12; i++) a.miss(dirOf(i - 6, 0));
    a.render({ yaw: 0, pitch: 0 });
    expect(drawn.missesVisible).toBe(MISS_POOL);
  });

  it('clearMarks ends every live mark: true when one was drawn, then false', () => {
    const { a, drawn } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    a.render({ yaw: 0, pitch: 0 });
    expect(a.clearMarks()).toBe(false);
    a.miss(dirOf(0, 0));
    a.miss(dirOf(5, 0));
    a.render({ yaw: 0, pitch: 0 });
    expect(drawn.missesVisible).toBe(2);
    expect(a.clearMarks()).toBe(true);
    expect(a.needsRender()).toBe(true);
    a.render({ yaw: 0, pitch: 0 });
    expect(drawn.missesVisible).toBe(0);
    expect(a.needsRender()).toBe(false);
    expect(a.clearMarks()).toBe(false);
  });

  it('turning miss marks off hides live marks', () => {
    const { a, drawn } = arena();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    a.miss(dirOf(0, 0));
    a.render({ yaw: 0, pitch: 0 });
    expect(drawn.missesVisible).toBe(1);
    const d = structuredClone(DEFAULT_DISPLAY);
    d.target.missMarks = false;
    a.setDisplay(resolveDisplay(d));
    a.render({ yaw: 0, pitch: 0 });
    expect(drawn.missesVisible).toBe(0);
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

describe('createArena instanced targets', () => {
  /** The probe's view (spec B2's examples): 103 degrees horizontal at 16:9. */
  const FOV = verticalFovDeg(103, 'horizontal', 16 / 9);
  const AHEAD = { yaw: 0, pitch: 0 };
  type Three = { __scene: () => Scene | null; __camera: () => Camera | null; __warmDraws: WarmDraw[][]; __compiled: Set<Material>[] };
  const three = async () => (await import('three')) as unknown as Three;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * An arena on a 1280 × 720 canvas at DPR 1 (`window` stubbed: resize reads devicePixelRatio), at FOV,
   * resized and drawn once, so the renderer stub holds its scene.
   */
  async function sized(hooks: ArenaHooks = {}) {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const canvas = { getContext: () => null, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} } as { clientWidth: number; clientHeight: number };
    const drawn = arenaDrawn();
    const a = createArena(canvas as unknown as HTMLCanvasElement, { drawn, ...hooks });
    a.setVerticalFov(FOV);
    a.resize();
    a.render(AHEAD);
    const scene = (await three()).__scene()!;
    const all: InstancedMesh[] = [];
    scene.traverse((o) => {
      if ((o as InstancedMesh).isInstancedMesh) all.push(o as InstancedMesh);
    });
    const isHull = (m: InstancedMesh) => (m.material as Material).side === BackSide;
    return { a, canvas, drawn, scene, all, targetMeshes: all.filter((m) => !isHull(m)), hullMeshes: all.filter(isHull) };
  }
  const level = (m: InstancedMesh) => (m.geometry as SphereGeometry).parameters.widthSegments;
  /** [level, instance count] of each mesh that draws. */
  const shown = (ms: InstancedMesh[]) => ms.filter((m) => m.visible).map((m) => [level(m), m.count]);
  const versions = (ms: InstancedMesh[]) => ms.map((m) => m.instanceMatrix.version);
  /** A target of radius r at distance d from the eye, `deg` degrees to the right of straight ahead. */
  const at = (id: number, r: number, d: number, deg = 0): Target => ({ id, x: EYE.x + d * Math.sin(deg * DEG_RAD), y: EYE.y, z: EYE.z - d * Math.cos(deg * DEG_RAD), r });
  const DEG_RAD = Math.PI / 180;
  /** Gridshot's size: r 0.5 at distance 12, side by side. */
  const grid = (n: number): Target[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, x: EYE.x + i - 1, y: EYE.y, z: EYE.z - 12, r: 0.5 }));
  /** Clusters wave 3's size: r 0.09 at distance 14. */
  const wave3 = (n: number): Target[] => Array.from({ length: n }, (_, i) => at(i + 1, 0.09, 14, i));
  function outlined(width = 2) {
    const d = structuredClone(DEFAULT_DISPLAY);
    d.target.outline.on = true;
    d.target.outline.width = width;
    return resolveDisplay(d);
  }
  /** The hull scale written for slot `i` of a mesh: the instance matrix's x scale. */
  const scaleAt = (m: InstancedMesh, i: number) => m.instanceMatrix.array[i * 16];

  it("five targets at gridshot's size (r 0.5 at distance 12) draw as one instanced mesh of five", async () => {
    const { a, targetMeshes, drawn } = await sized();
    a.setTargets(grid(5));
    expect(shown(targetMeshes)).toEqual([[32, 5]]);
    expect(drawn.visibleTargets).toBe(5);
    // each instance is its target: position and uniform scale r
    const m = targetMeshes.find((x) => x.visible)!;
    const t = grid(5);
    for (let i = 0; i < 5; i++) {
      const e = m.instanceMatrix.array.slice(i * 16, i * 16 + 16);
      expect(Array.from(e)).toEqual(Array.from(new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, t[i].x, t[i].y, t[i].z, 1])));
    }
  });

  it('mixed sizes draw one mesh per level with the right counts', async () => {
    const { a, targetMeshes, drawn } = await sized();
    a.setTargets([at(1, 0.1, 14), at(2, 1.0, 14)]);
    expect(shown(targetMeshes)).toEqual([
      [16, 1],
      [48, 1],
    ]);
    expect(drawn.visibleTargets).toBe(2);
    // three of one size and two of the other
    a.setTargets([at(1, 0.1, 14), at(2, 1.0, 14), at(3, 0.1, 14, 2), at(4, 1.0, 14, 4), at(5, 0.1, 14, 6)]);
    expect(shown(targetMeshes)).toEqual([
      [16, 3],
      [48, 2],
    ]);
  });

  it("outlined targets: the hull mesh shares the target's level and count", async () => {
    const { a, targetMeshes, hullMeshes, drawn } = await sized();
    a.setTargets(wave3(4));
    expect(shown(targetMeshes)).toEqual([[16, 4]]);
    expect(shown(hullMeshes)).toEqual([]);
    // the hull (R about 5.6 px) misses N = 16's bound, so target and hull both take 24
    a.setDisplay(outlined());
    expect(shown(targetMeshes)).toEqual([[24, 4]]);
    expect(shown(hullMeshes)).toEqual([[24, 4]]);
    expect(drawn).toMatchObject({ visibleTargets: 4, visibleHulls: 4 });
    const hull = hullMeshes.find((m) => m.visible)!;
    const t = wave3(4);
    for (let i = 0; i < 4; i++) {
      expect(scaleAt(hull, i)).toBeCloseTo(outlineScale(0.09, 2, 14, pxToWorldOf(FOV, 720)), 6);
      expect(hull.instanceMatrix.array[i * 16 + 12]).toBeCloseTo(t[i].x, 5);
    }
    // outlines off: back to the target's own level, no hulls
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    expect(shown(targetMeshes)).toEqual([[16, 4]]);
    expect(shown(hullMeshes)).toEqual([]);
  });

  it('instanced meshes are not frustum-culled', async () => {
    const { all, targetMeshes, hullMeshes } = await sized();
    expect(targetMeshes.map(level)).toEqual([...DETAIL_LEVELS]);
    expect(hullMeshes.map(level)).toEqual([...DETAIL_LEVELS]);
    for (const m of all) {
      expect(m.frustumCulled).toBe(false);
      expect(m.instanceMatrix.usage).toBe(DynamicDrawUsage);
      expect(m.instanceMatrix.count).toBe(100);
    }
  });

  it('ArenaDrawn counts instances', () => {
    // guard: today's meaning, the number of targets and hulls drawn
    const canvas = { getContext: () => null, clientWidth: 1440, clientHeight: 900, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
    const drawn = arenaDrawn();
    const a = createArena(canvas, { drawn });
    a.setDisplay(outlined());
    a.setTargets([at(1, 0.1, 14), at(2, 1.0, 14), at(3, 0.5, 12), at(4, 0.09, 14), at(5, 1.5, 4), at(6, 0.05, 16), at(7, 0.3, 8)]);
    expect(drawn).toMatchObject({ visibleTargets: 7, visibleHulls: 7 });
    a.setTargets(grid(2));
    expect(drawn).toMatchObject({ visibleTargets: 2, visibleHulls: 2 });
    a.setTargets([]);
    expect(drawn).toMatchObject({ visibleTargets: 0, visibleHulls: 0 });
  });

  describe('gold and fog', () => {
    const rgb = (m: InstancedMesh, i: number) => [0, 1, 2].map((k) => m.instanceColor!.array[i * 3 + k]);
    const col = (hex: string) => new Color(hex).toArray();
    const close = (a: number[], b: number[]) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], 5));
    const used = (ms: InstancedMesh[]) => ms.find((m) => m.visible)!;

    it('setGold colours gold ids and leaves others the theme colour', async () => {
      const { a, targetMeshes } = await sized();
      a.setGold((id) => id === 2);
      a.setTargets(grid(3));
      const m = used(targetMeshes);
      close(rgb(m, 0), col(resolveDisplay(DEFAULT_DISPLAY).target));
      close(rgb(m, 1), col(GOLD));
      close(rgb(m, 2), col(resolveDisplay(DEFAULT_DISPLAY).target));
    });

    it('without setGold no instanceColor is created', async () => {
      const { a, targetMeshes } = await sized();
      a.setTargets(grid(3));
      a.setFog(6, 16);
      a.resetFog();
      for (const m of targetMeshes) expect(m.instanceColor).toBeNull();
    });

    it('setFog sets scene.fog near and far; resetFog restores 22 and 60', async () => {
      const { a, scene } = await sized();
      const fog = scene.fog as unknown as { near: number; far: number };
      a.setFog(6, 16);
      expect([fog.near, fog.far]).toEqual([6, 16]);
      a.resetFog();
      expect([fog.near, fog.far]).toEqual([22, 60]);
    });

    it('a fog change redraws once, and the same fog again does not', async () => {
      const { a } = await sized();
      a.render(AHEAD);
      expect(a.needsRender()).toBe(false);
      a.setFog(6, 16);
      expect(a.needsRender()).toBe(true);
      a.render(AHEAD);
      a.setFog(6, 16);
      expect(a.needsRender()).toBe(false);
      a.resetFog();
      expect(a.needsRender()).toBe(true);
      a.render(AHEAD);
      a.resetFog();
      expect(a.needsRender()).toBe(false);
    });

    it('setDisplay keeps the gold colour on gold ids and recolours the others', async () => {
      const { a, targetMeshes } = await sized();
      a.setGold((id) => id === 1);
      a.setTargets(grid(2));
      const d = structuredClone(DEFAULT_DISPLAY);
      d.target.colour = '#33aa55';
      a.setDisplay(resolveDisplay(d));
      const m = used(targetMeshes);
      close(rgb(m, 0), col(GOLD));
      close(rgb(m, 1), col(resolveDisplay(d).target));
    });

    it('a gold slot does not leak to the next target at that index', async () => {
      const { a, targetMeshes } = await sized();
      a.setGold((id) => id === 1);
      a.setTargets(grid(2)); // id 1 gold at slot 0
      a.setTargets([{ id: 9, x: EYE.x, y: EYE.y, z: EYE.z - 12, r: 0.5 }, ...grid(2).slice(1)]); // same place, new id
      const m = used(targetMeshes);
      close(rgb(m, 0), col(resolveDisplay(DEFAULT_DISPLAY).target));
      a.setTargets(grid(2).slice(1)); // fewer: slot 0 is now id 2, plain
      close(rgb(m, 0), col(resolveDisplay(DEFAULT_DISPLAY).target));
    });

    it('setGold(null) restores the theme colours', async () => {
      const { a, targetMeshes, all } = await sized();
      const display = resolveDisplay(DEFAULT_DISPLAY);
      a.setDisplay(display);
      a.setGold(() => true);
      a.setTargets(grid(2));
      a.setGold(null);
      const m = used(targetMeshes);
      const mat = m.material as unknown as { color: Color };
      close(mat.color.toArray(), col(display.target));
      for (let i = 0; i < 2; i++) close(rgb(m, i), [1, 1, 1]);
      // and a later setDisplay paints the material straight
      const d = structuredClone(DEFAULT_DISPLAY);
      d.target.colour = '#33aa55';
      a.setDisplay(resolveDisplay(d));
      close(mat.color.toArray(), col(resolveDisplay(d).target));
      expect(all.length).toBeGreaterThan(0);
    });

    it('setHealth shades each target by its index, and a health change rewrites the colours with no target moved', async () => {
      const { a, targetMeshes } = await sized();
      const health = [1, 0.5, 0];
      a.setHealth((i) => health[i]);
      a.setTargets(grid(3));
      const m = used(targetMeshes);
      const plain = new Color(resolveDisplay(DEFAULT_DISPLAY).target);
      const mat = m.material as unknown as { color: Color };
      close(mat.color.toArray(), [1, 1, 1]);
      for (let i = 0; i < 3; i++) close(rgb(m, i), healthColour(plain, health[i], new Color()).toArray());
      const v = m.instanceColor!.version;
      a.render(AHEAD);
      health[0] = 0.25;
      a.setTargets(grid(3));
      expect(m.instanceColor!.version).toBeGreaterThan(v);
      expect(a.needsRender()).toBe(true);
      close(rgb(m, 0), healthColour(plain, 0.25, new Color()).toArray());
      // unchanged health and places: nothing written
      const v2 = m.instanceColor!.version;
      a.setTargets(grid(3));
      expect(m.instanceColor!.version).toBe(v2);
    });

    it('health shades gold too, and setHealth(null) restores the theme colours', async () => {
      const { a, targetMeshes } = await sized();
      const display = resolveDisplay(DEFAULT_DISPLAY);
      a.setDisplay(display);
      a.setGold((id) => id === 2);
      a.setHealth(() => 0);
      a.setTargets(grid(2));
      const m = used(targetMeshes);
      close(rgb(m, 0), healthColour(new Color(display.target), 0, new Color()).toArray());
      close(rgb(m, 1), healthColour(new Color(GOLD), 0, new Color()).toArray());
      a.setHealth(null);
      close(rgb(m, 0), col(display.target));
      close(rgb(m, 1), col(GOLD));
      a.setGold(null);
      const mat = m.material as unknown as { color: Color };
      close(mat.color.toArray(), col(display.target));
      for (let i = 0; i < 2; i++) close(rgb(m, i), [1, 1, 1]);
      // health alone, then off: the plain look again
      a.setHealth(() => 0.5);
      a.setTargets(grid(2));
      close(mat.color.toArray(), [1, 1, 1]);
      a.setHealth(null);
      close(mat.color.toArray(), col(display.target));
      for (let i = 0; i < 2; i++) close(rgb(m, i), [1, 1, 1]);
    });

    it('gold flags are part of the unchanged-set cache', async () => {
      const { a, targetMeshes } = await sized();
      let gold = 1;
      a.setGold((id) => id === gold);
      a.setTargets(grid(2));
      const m = used(targetMeshes);
      const v = m.instanceMatrix.version;
      a.setTargets(grid(2));
      expect(m.instanceMatrix.version).toBe(v);
      gold = 2;
      a.setTargets(grid(2));
      expect(m.instanceMatrix.version).toBeGreaterThan(v);
      close(rgb(m, 1), col(GOLD));
    });
  });

  it('unchanged targets write and upload nothing', async () => {
    const { a, all, targetMeshes } = await sized();
    a.setTargets(grid(5));
    const before = versions(all);
    // a mark in the used range: a write would put the target's scale back over it
    const m = targetMeshes.find((x) => x.visible)!;
    m.instanceMatrix.array[0] = -7;
    a.setTargets(grid(5)); // a new array of equal targets
    expect(versions(all)).toEqual(before);
    expect(m.instanceMatrix.array[0]).toBe(-7);
  });

  it('a moved or removed target rewrites, and its buffer uploads whole (no update ranges, which allocate)', async () => {
    const { a, all, targetMeshes } = await sized();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY)); // the warm-up writes too
    a.setTargets(grid(5));
    const m = targetMeshes.find((x) => x.visible)!;
    const v = m.instanceMatrix.version;
    const moved = grid(5);
    moved[2].x += 0.25;
    a.setTargets(moved);
    expect(m.instanceMatrix.version).toBe(v + 1);
    expect(m.instanceMatrix.updateRanges).toEqual([]);
    expect(m.instanceMatrix.array[2 * 16 + 12]).toBeCloseTo(moved[2].x, 5);
    // a removed target rewrites too: four left
    a.setTargets(moved.slice(0, 4));
    expect(m.instanceMatrix.version).toBe(v + 2);
    expect(m.instanceMatrix.updateRanges).toEqual([]);
    expect(shown(targetMeshes)).toEqual([[32, 4]]);
    // with outlines, hulls too
    a.setDisplay(outlined());
    for (const x of all) expect(x.instanceMatrix.updateRanges).toEqual([]);
  });

  it('moving targets allocate nothing: a window of 25,000 writes with no scavenge, and the young heap not grown', async () => {
    const { a } = await sized();
    a.setDisplay(outlined()); // target and hull meshes both written
    const left = [at(1, 0.5, 12, -1), at(2, 0.09, 14, 3)];
    const right = [at(1, 0.5, 12, 1), at(2, 0.09, 14, 4)];
    const write = (n: number) => {
      for (let i = 0; i < n; i++) a.setTargets(i & 1 ? left : right); // a write each call
    };
    const scavenges: number[] = [];
    const watch = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if ((e as unknown as { detail?: { kind?: number } }).detail?.kind === constants.NODE_PERFORMANCE_GC_MINOR) scavenges.push(e.startTime);
      }
    });
    watch.observe({ entryTypes: ['gc'] });
    const young = () => getHeapSpaceStatistics().find((s) => s.space_name === 'new_space')!.space_used_size;
    const LIMIT = 64 * 1024; // one heap number a write would be 400 KB a window
    // Until V8 has optimized the write path (in the background, later under load), unoptimized code boxes
    // every number it computes. So it measures windows until one is clean, up to 10: an allocation in
    // the write path itself dirties every window.
    write(20_000);
    const windows: { scavenges: number; grown: number }[] = [];
    for (let attempt = 0; attempt < 10; attempt++) {
      const before = young();
      const start = performance.now();
      write(25_000);
      const end = performance.now();
      const grown = young() - before;
      await new Promise((resolve) => setTimeout(resolve, 50)); // gc entries arrive after the loop
      const w = { scavenges: scavenges.filter((t) => t >= start && t <= end).length, grown };
      windows.push(w);
      if (w.scavenges === 0 && w.grown >= 0 && w.grown < LIMIT) break; // young use only falls in a scavenge
    }
    watch.disconnect();
    const last = windows[windows.length - 1];
    const seen = JSON.stringify(windows);
    expect(last.scavenges, seen).toBe(0);
    expect(last.grown, seen).toBeGreaterThanOrEqual(0);
    expect(last.grown, seen).toBeLessThan(LIMIT);
  }, 30_000);

  it('a resize with unchanged targets rewrites the hulls', async () => {
    const { a, canvas, all, hullMeshes } = await sized();
    a.setDisplay(outlined());
    a.setTargets(grid(3));
    const t = grid(3);
    const dist = (i: number) => Math.hypot(t[i].x - EYE.x, t[i].y - EYE.y, t[i].z - EYE.z);
    const hull720 = hullMeshes.find((m) => m.visible)!;
    expect(scaleAt(hull720, 0)).toBeCloseTo(outlineScale(0.5, 2, dist(0), pxToWorldOf(FOV, 720)), 6);
    const before = versions(all);
    canvas.clientHeight = 900; // a taller window: the same rim takes fewer world units
    a.resize();
    expect(versions(all)).not.toEqual(before);
    const hull = hullMeshes.find((m) => m.visible)!;
    for (let i = 0; i < 3; i++) expect(scaleAt(hull, i)).toBeCloseTo(outlineScale(0.5, 2, dist(i), pxToWorldOf(FOV, 900)), 6);
    expect(shown(hullMeshes)).toEqual([[48, 3]]);
  });

  it('a resize to the same size writes nothing', async () => {
    const { a, all } = await sized();
    a.setDisplay(outlined());
    a.setTargets(grid(3));
    const before = versions(all);
    a.resize();
    expect(versions(all)).toEqual(before);
  });

  it('a pixel-ratio or width change with unchanged targets re-picks the level', async () => {
    const { a, canvas, targetMeshes } = await sized();
    a.setTargets(wave3(3));
    expect(shown(targetMeshes)).toEqual([[16, 3]]);
    // the same CSS size on a 2x screen: twice the buffer, a finer level
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    a.resize();
    expect(shown(targetMeshes)).toEqual([[24, 3]]);
    // a square window at 1x: less corner stretch, a coarser level
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    canvas.clientWidth = 720;
    a.resize();
    expect(shown(targetMeshes)).toEqual([[12, 3]]);
  });

  it('a fov or outline change with unchanged targets rewrites', async () => {
    const { a, all, hullMeshes } = await sized();
    a.setDisplay(outlined());
    a.setTargets(grid(3));
    const t = grid(3);
    const d0 = Math.hypot(t[0].x - EYE.x, t[0].y - EYE.y, t[0].z - EYE.z);
    let before = versions(all);
    a.setVerticalFov(FOV - 10);
    expect(versions(all)).not.toEqual(before);
    expect(scaleAt(hullMeshes.find((m) => m.visible)!, 0)).toBeCloseTo(outlineScale(0.5, 2, d0, pxToWorldOf(FOV - 10, 720)), 6);
    before = versions(all);
    a.setVerticalFov(FOV - 10); // the same fov
    expect(versions(all)).toEqual(before);
    a.setDisplay(outlined(4));
    expect(versions(all)).not.toEqual(before);
    expect(scaleAt(hullMeshes.find((m) => m.visible)!, 0)).toBeCloseTo(outlineScale(0.5, 4, d0, pxToWorldOf(FOV - 10, 720)), 6);
    before = versions(all);
    a.setDisplay(outlined(4)); // the same outline
    expect(versions(all)).toEqual(before);
  });

  it('a render scale change re-picks the target level, and the outline keeps its CSS width', async () => {
    const { a, all, targetMeshes, hullMeshes } = await sized();
    a.setTargets(grid(3));
    expect(shown(targetMeshes)).toEqual([[32, 3]]);
    // half the buffer at the same CSS size, no target moved: a coarser level
    const before = versions(all);
    a.setRenderScale(0.5);
    expect(versions(all)).not.toEqual(before);
    expect(shown(targetMeshes)).toEqual([[24, 3]]);
    a.setRenderScale(1);
    expect(shown(targetMeshes)).toEqual([[32, 3]]);
    // outlined, the hull's radius picks the level: 48 at 100%, 24 at 50%
    a.setDisplay(outlined());
    expect(shown(hullMeshes)).toEqual([[48, 3]]);
    a.setRenderScale(0.5);
    expect(shown(targetMeshes)).toEqual([[24, 3]]);
    expect(shown(hullMeshes)).toEqual([[24, 3]]);
    // the rim is CSS pixels: the same world size at 50% (2 CSS pixels, 1 buffer pixel)
    const t = grid(3);
    const dist = (i: number) => Math.hypot(t[i].x - EYE.x, t[i].y - EYE.y, t[i].z - EYE.z);
    const hull = hullMeshes.find((m) => m.visible)!;
    for (let i = 0; i < 3; i++) expect(scaleAt(hull, i)).toBeCloseTo(outlineScale(0.5, 2, dist(i), pxToWorldOf(FOV, 720)), 6);
  });

  it('fullDetail pins every target at 48', async () => {
    const { a, targetMeshes, hullMeshes } = await sized({ fullDetail: true });
    a.setTargets([...wave3(3), at(4, 0.05, 16), at(5, 0.5, 12)]);
    expect(shown(targetMeshes)).toEqual([[48, 5]]);
    a.setDisplay(outlined());
    expect(shown(targetMeshes)).toEqual([[48, 5]]);
    expect(shown(hullMeshes)).toEqual([[48, 5]]);
  });

  it('the warm-up draws every level, lit and flat, every hull level and a ring, and leaves the scene as it was', async () => {
    const t = await three();
    const { a, all, scene, drawn } = await sized();
    a.setTargets(grid(3));
    /** Every instanced mesh's draw state and used instances, and every other mesh's visibility and place. */
    const state = () => {
      const out: unknown[] = all.map((m) => [m.visible, m.count, m.material, Array.from(m.instanceMatrix.array.slice(0, m.count * 16))]);
      scene.traverse((o) => {
        if (!(o as InstancedMesh).isInstancedMesh) out.push([o.visible, o.position.toArray(), o.scale.toArray(), o.quaternion.toArray()]);
      });
      return out;
    };
    const before = state();
    t.__warmDraws.length = 0;
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    expect(t.__warmDraws).toHaveLength(2);
    const [lit, flat] = t.__warmDraws;
    const levels = (draws: WarmDraw[], kind: (d: WarmDraw) => boolean) => draws.filter(kind).map((d) => d.level);
    const isLit = (d: WarmDraw) => d.instanced && d.material.type === 'MeshLambertMaterial';
    const isFlat = (d: WarmDraw) => d.instanced && d.material.type === 'MeshBasicMaterial' && d.material.side !== BackSide;
    const isHull = (d: WarmDraw) => d.instanced && d.material.side === BackSide;
    const isRing = (d: WarmDraw) => !d.instanced && d.material.transparent && d.material.side === 2 && d.material.name !== 'miss mark';
    const isMark = (d: WarmDraw) => !d.instanced && d.material.name === 'miss mark';
    expect(levels(lit, isLit)).toEqual([...DETAIL_LEVELS]);
    expect(levels(lit, isHull)).toEqual([...DETAIL_LEVELS]);
    expect(lit.filter(isRing)).toHaveLength(1);
    expect(lit.filter(isMark)).toHaveLength(1);
    expect(levels(flat, isFlat)).toEqual([...DETAIL_LEVELS]);
    // targets draw only through the instanced meshes
    for (const d of [...lit, ...flat]) if (d.level !== null) expect(d.instanced).toBe(true);
    // the ring is drawn where the warm-up put it (matrixWorld, which three culls by): in front of the camera
    const [ring] = lit.filter(isRing);
    expect(ring.world[0]).toBeCloseTo(EYE.x, 9);
    expect(ring.world[1]).toBeCloseTo(EYE.y, 9);
    expect(ring.world[2]).toBeLessThan(EYE.z - 1);
    expect(state()).toEqual(before);
    expect(drawn).toMatchObject({ targetMaterial: 'lit', visibleTargets: 3, visibleHulls: 0, popsVisible: 0 });
    // once per arena
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    expect(t.__warmDraws).toHaveLength(2);
  });
});

describe('createArena static scene', () => {
  const FOV = verticalFovDeg(103, 'horizontal', 16 / 9);
  type Three = { __scene: () => Scene | null; __camera: () => Camera | null };
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** A displayed arena at 1280 x 720, drawn once, with a ring clock the test sets. */
  async function ready() {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const canvas = { getContext: () => null, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} };
    const clock = { now: 1000 };
    const a = createArena(canvas as unknown as HTMLCanvasElement, { clock: () => clock.now });
    a.setVerticalFov(FOV);
    a.resize();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    a.render({ yaw: 0, pitch: 0 });
    const t = (await import('three')) as unknown as Three;
    const scene = t.__scene()!;
    const objects: Object3D[] = [];
    scene.traverse((o) => objects.push(o));
    return { a, clock, scene, camera: t.__camera()!, objects };
  }
  const rings = (objects: Object3D[]) => objects.filter((o) => !(o as InstancedMesh).isInstancedMesh && (o as Mesh).isMesh && ((o as Mesh).material as Material).transparent);

  it('the scene and every object under it have matrixAutoUpdate off, and the camera keeps it', async () => {
    const { objects, camera } = await ready();
    expect(objects.length).toBeGreaterThan(20);
    for (const o of objects) expect(o.matrixAutoUpdate, `${o.type} ${o.name}`).toBe(false);
    expect(camera.matrixAutoUpdate).toBe(true);
  });

  it('a render with no live ring composes only the camera\'s matrices', async () => {
    const { a, camera } = await ready();
    // The camera composes its own matrix, and its world inverse when its rotation leaves a scale off 1 by rounding (Camera.js:126). Nothing in the scene composes.
    const compose = vi.spyOn(Matrix4.prototype, 'compose');
    a.render({ yaw: 10, pitch: -5 });
    expect(compose.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(compose.mock.calls.length).toBeLessThanOrEqual(2);
    a.setMarker(true);
    a.render({ yaw: 0, pitch: 0 });
    expect(compose.mock.calls.length).toBeLessThanOrEqual(4);
    for (const c of compose.mock.contexts) expect([camera.matrix, camera.matrixWorldInverse]).toContain(c);
  });

  it('every object is drawn where it is placed: its world matrix is its position, rotation and scale', async () => {
    const { a, clock, objects, scene } = await ready();
    a.setMarker(true);
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    a.pop(2, 1, -9, 0.5);
    a.miss(aimDir({ yaw: 10, pitch: 5 }, { x: 0, y: 0, z: 0 }));
    a.miss(aimDir({ yaw: 0, pitch: -30 }, { x: 0, y: 0, z: 0 }));
    a.miss(aimDir({ yaw: 0, pitch: 60 }, { x: 0, y: 0, z: 0 }));
    clock.now += 100;
    a.render({ yaw: 0, pitch: 0 });
    const m = new Matrix4();
    for (const o of objects) {
      if (o === scene || (o as InstancedMesh).isInstancedMesh) continue;
      m.compose(o.position, o.quaternion, o.scale);
      // scene and the scenery group are identity, so a child's world matrix is its own
      expect(o.matrixWorld.elements.map((x, i) => Math.abs(x - m.elements[i]) < 1e-12), `${o.type} ${o.name}`).not.toContain(false);
    }
    const instanced = objects.filter((o) => (o as InstancedMesh).isInstancedMesh);
    expect(instanced.length).toBeGreaterThan(0);
    for (const o of instanced) expect(o.matrixWorld.equals(new Matrix4())).toBe(true);
  });

  it('a live ring updates its matrix each frame', async () => {
    const { a, clock, objects } = await ready();
    a.pop(2, 1, -9, 0.5);
    const live = () => rings(objects).find((r) => r.visible);
    clock.now += 40;
    a.render({ yaw: 0, pitch: 0 });
    const ring = live()!;
    expect(ring).toBeDefined();
    const at = (age: number) => 0.5 * popScale(age);
    /** The ring's x axis length in its world matrix: its scale. */
    const size = () => new Vector3().setFromMatrixColumn(ring.matrixWorld, 0).length();
    expect(new Vector3().setFromMatrixColumn(ring.matrix, 0).length()).toBeCloseTo(at(40), 9);
    expect(size()).toBeCloseTo(at(40), 9);
    expect(ring.matrixWorld.elements[12]).toBeCloseTo(2, 9);
    // it faces the eye: its local z axis (the ring's front) points from it to the eye
    const toEye = new Vector3(EYE.x - 2, EYE.y - 1, EYE.z + 9).normalize();
    const front = new Vector3(0, 0, 1).applyQuaternion(ring.quaternion);
    expect(front.dot(toEye)).toBeCloseTo(1, 9);
    clock.now += 40;
    a.render({ yaw: 0, pitch: 0 });
    expect(size()).toBeCloseTo(at(80), 9);
    expect(size()).not.toBeCloseTo(at(40), 3);
  });

  const marks = (objects: Object3D[]) => objects.filter((o) => (o as Mesh).isMesh && ((o as Mesh).material as Material).name === 'miss mark') as Mesh[];
  const missDir = (yaw: number, pitch: number): Vec3 => aimDir({ yaw, pitch }, { x: 0, y: 0, z: 0 });

  it('a miss mark holds, then fades out by MISS_MS', async () => {
    const { a, clock, objects } = await ready();
    expect(marks(objects)).toHaveLength(MISS_POOL);
    a.miss(missDir(0, 0));
    clock.now += 500;
    a.render({ yaw: 0, pitch: 0 });
    const live = marks(objects).filter((m) => m.visible);
    expect(live).toHaveLength(1);
    expect((live[0].material as Material).opacity).toBeCloseTo(missOpacity(500), 9);
    clock.now += MISS_MS - 500;
    a.render({ yaw: 0, pitch: 0 });
    expect(marks(objects).filter((m) => m.visible)).toHaveLength(0);
    expect(a.needsRender()).toBe(false);
  });

  it('a wall mark faces the eye\'s way, a floor mark lies flat, a sky mark faces the eye', async () => {
    const { a, clock, objects } = await ready();
    const normal = (m: Mesh) => new Vector3(0, 0, 1).transformDirection(m.matrixWorld);
    const shot = (yaw: number, pitch: number): Mesh => {
      for (const m of marks(objects)) m.visible = false;
      a.miss(missDir(yaw, pitch));
      clock.now += 1;
      a.render({ yaw: 0, pitch: 0 });
      // the newest mark: the one most recently placed is the only one aged 1 ms; others are older
      const live = marks(objects).filter((m) => m.visible);
      return live[live.length - 1];
    };
    clock.now += 5000;
    const wall = shot(10, 5);
    expect(normal(wall).z).toBeCloseTo(1, 9);
    clock.now += 5000;
    const floor = shot(0, -30);
    expect(normal(floor).y).toBeCloseTo(1, 9);
    clock.now += 5000;
    const sky = shot(0, 60);
    const p = new Vector3().setFromMatrixPosition(sky.matrixWorld);
    const toEye = new Vector3(EYE.x, EYE.y, EYE.z).sub(p).normalize();
    expect(normal(sky).dot(toEye)).toBeCloseTo(1, 9);
  });

  it('a wall mark is MISS_PX across on screen', async () => {
    const { a, clock, objects, camera } = await ready();
    a.miss(missDir(0, 0));
    clock.now += 1;
    a.render({ yaw: 0, pitch: 0 });
    const m = marks(objects).find((o) => o.visible)!;
    const px = (x: number) => (new Vector3(x, 0, 0).applyMatrix4(m.matrixWorld).project(camera).x * 1280) / 2;
    expect(Math.abs(px(1) - px(-1))).toBeCloseTo(MISS_PX, 0);
  });

  it('scenery is two meshes, one per material, with nine boxes\' triangles between them', async () => {
    const { objects } = await ready();
    const lit = objects.filter((o) => (o as Mesh).isMesh && !(o as InstancedMesh).isInstancedMesh && ((o as Mesh).material as Material).type === 'MeshLambertMaterial') as Mesh[];
    expect(lit).toHaveLength(2);
    expect(new Set(lit.map((m) => m.material)).size).toBe(2);
    const tris = lit.reduce((n, m) => n + m.geometry.index!.count / 3, 0);
    expect(tris).toBe(9 * 12);
    expect(lit[0].parent).toBe(lit[1].parent);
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

  it('the default context attributes are unchanged', () => {
    // guard: with no options, or anti-aliasing not named, exactly the attributes asked for before
    const want = {
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: false,
      alpha: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    };
    for (const call of [(c: HTMLCanvasElement) => lowLatencyContext(c), (c: HTMLCanvasElement) => lowLatencyContext(c, {})]) {
      const getContext = vi.fn(() => ({}));
      call({ getContext } as unknown as HTMLCanvasElement);
      expect(getContext).toHaveBeenCalledTimes(1);
      expect(getContext).toHaveBeenCalledWith('webgl2', want);
    }
  });

  it('low latency asks for desynchronized true and nothing else changes', () => {
    const want = {
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: true,
      alpha: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    };
    const getContext = vi.fn(() => ({}));
    lowLatencyContext({ getContext } as unknown as HTMLCanvasElement, { lowLatency: true });
    expect(getContext).toHaveBeenCalledWith('webgl2', want);
    // with anti-aliasing off too: only those two differ
    const both = vi.fn(() => ({}));
    lowLatencyContext({ getContext: both } as unknown as HTMLCanvasElement, { lowLatency: true, antialias: false });
    expect(both).toHaveBeenCalledWith('webgl2', { ...want, antialias: false });
    // createArena passes it on
    const made = vi.fn(() => ({}));
    createArena({ getContext: made, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement, {}, { lowLatency: true });
    expect(made).toHaveBeenCalledWith('webgl2', want);
  });

  it('off asks for exactly today\'s attributes', () => {
    // guard: lowLatency false or absent, alone or beside antialias, is the attribute set of before the setting
    const today = {
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: false,
      alpha: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    };
    for (const opts of [{ lowLatency: false }, { lowLatency: false, antialias: true }, { antialias: true }, undefined]) {
      const getContext = vi.fn(() => ({}));
      lowLatencyContext({ getContext } as unknown as HTMLCanvasElement, opts);
      expect(getContext).toHaveBeenCalledWith('webgl2', today);
    }
    const made = vi.fn(() => ({}));
    createArena({ getContext: made, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement, {}, { antialias: true, lowLatency: false });
    expect(made).toHaveBeenCalledWith('webgl2', today);
  });

  it('desynchronized() reports what the context was granted, not what was asked', async () => {
    const three = (await import('three')) as unknown as { __setAttrs: (a: { desynchronized?: boolean } | null) => void };
    const canvas = { getContext: () => null, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
    try {
      for (const [granted, want] of [[{ desynchronized: true }, true], [{ desynchronized: false }, false], [{}, false], [null, false]] as const) {
        three.__setAttrs(granted);
        // asked for on, granted whatever the context says
        const a = createArena(canvas, {}, { lowLatency: true });
        expect(a.desynchronized()).toBe(want);
      }
    } finally {
      three.__setAttrs({});
    }
  });

  it('desynchronized() reads the granted value once, not on every call', async () => {
    const three = (await import('three')) as unknown as { __setAttrs: (a: { desynchronized?: boolean } | null) => void; __attrCalls: () => number };
    const canvas = { getContext: () => null, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
    three.__setAttrs({ desynchronized: true });
    try {
      const a = createArena(canvas, {}, { lowLatency: true });
      const after = three.__attrCalls();
      for (let i = 0; i < 20; i++) expect(a.desynchronized()).toBe(true);
      expect(three.__attrCalls()).toBe(after);
    } finally {
      three.__setAttrs({});
    }
  });

  it('anti-aliasing off asks for antialias false, and the renderer gets the same', async () => {
    const three = (await import('three')) as unknown as { __renderer: () => { params: Record<string, unknown> } };
    const gl = {};
    const make = (opts?: { antialias?: boolean }) => {
      const getContext = vi.fn(() => gl);
      const canvas = { getContext, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
      createArena(canvas, {}, opts);
      return getContext;
    };
    const off = make({ antialias: false });
    expect(off).toHaveBeenCalledTimes(1);
    expect(off).toHaveBeenCalledWith('webgl2', expect.objectContaining({ antialias: false, desynchronized: false, alpha: false }));
    expect(three.__renderer().params).toMatchObject({ context: gl, antialias: false });
    // on, and by default: true to both
    for (const opts of [{ antialias: true }, undefined]) {
      const on = make(opts);
      expect(on).toHaveBeenCalledWith('webgl2', expect.objectContaining({ antialias: true }));
      expect(three.__renderer().params).toMatchObject({ context: gl, antialias: true });
    }
    // without WebGL2 three makes the context itself, from the same value
    const none = { getContext: () => null, clientWidth: 1280, clientHeight: 720, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
    createArena(none, {}, { antialias: false });
    expect(three.__renderer().params.antialias).toBe(false);
    expect(three.__renderer().params).not.toHaveProperty('context');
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

describe('createArena needsRender', () => {
  const FOV = verticalFovDeg(103, 'horizontal', 16 / 9);
  const AIM = { yaw: 0, pitch: 0 };
  const one: Target[] = [{ id: 1, x: 0, y: EYE.y, z: EYE.z - 12, r: 0.5 } as Target];
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  type Three = { __camera: () => PerspectiveCamera | null; __sizes: [number, number][] };
  const three = async () => (await import('three')) as unknown as Three;

  /** A displayed arena at 1280 x 720, drawn once. */
  function drawn() {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const listeners = new Map<string, () => void>();
    const canvas = {
      getContext: () => null,
      clientWidth: 1280,
      clientHeight: 720,
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    const clock = { now: 1000 };
    const a = createArena(canvas as unknown as HTMLCanvasElement, { clock: () => clock.now });
    a.setVerticalFov(FOV);
    a.resize();
    a.setDisplay(resolveDisplay(DEFAULT_DISPLAY));
    a.render(AIM);
    return { a, canvas, clock, listeners };
  }

  it('needsRender is true after each kind of change and false after a render', () => {
    const { a, canvas, listeners } = drawn();
    expect(a.needsRender()).toBe(false);
    const changes: [string, () => void][] = [
      ['setTargets', () => a.setTargets(one)],
      ['setDisplay', () => a.setDisplay(resolveDisplay({ ...DEFAULT_DISPLAY, map: { ...DEFAULT_DISPLAY.map, gridOn: false } }))],
      ['resize', () => {
        canvas.clientHeight = 600;
        a.resize();
      }],
      ['setVerticalFov', () => a.setVerticalFov(FOV + 5)],
      ['setMarker', () => a.setMarker(true)],
      ['a restored context', () => listeners.get('webglcontextrestored')!()],
      ['pop', () => a.pop(0, EYE.y, EYE.z - 12, 0.5)],
    ];
    for (const [name, change] of changes) {
      change();
      expect(a.needsRender(), name).toBe(true);
      a.render(AIM);
      // the pop is last: its ring stays live, which the next test covers
      if (name !== 'pop') expect(a.needsRender(), `after ${name}`).toBe(false);
    }
  });

  it('needsRender stays false for calls that change nothing', () => {
    const { a, canvas } = drawn();
    a.setTargets([]);
    a.setMarker(false);
    a.resize(); // the same size
    expect(a.needsRender()).toBe(false);
    a.setTargets(one);
    a.render(AIM);
    a.setTargets(one.map((t) => ({ ...t })));
    expect(a.needsRender()).toBe(false);
    canvas.clientHeight = 721;
    a.resize();
    expect(a.needsRender()).toBe(true);
  });

  it('an unchanged resize does not call setSize and leaves needsRender false', async () => {
    const { a } = drawn();
    const sizes = (await three()).__sizes;
    sizes.length = 0;
    expect(a.needsRender()).toBe(false);
    a.resize();
    a.resize();
    expect(sizes).toEqual([]);
    expect(a.needsRender()).toBe(false);
  });

  it('a changed size calls setSize once and needsRender is true', async () => {
    const { a, canvas } = drawn();
    const sizes = (await three()).__sizes;
    sizes.length = 0;
    canvas.clientHeight = 600;
    a.resize();
    expect(sizes).toEqual([[1280, 600]]);
    expect(a.needsRender()).toBe(true);
    a.render(AIM);
    // the same CSS size on a screen of twice the density: a new buffer
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    a.resize();
    expect(sizes).toEqual([[1280, 600], [2560, 1200]]);
    expect(a.needsRender()).toBe(true);
    a.render(AIM);
    a.resize();
    expect(sizes).toHaveLength(2);
    expect(a.needsRender()).toBe(false);
  });

  it('an aspect change that leaves the buffer size alone updates the projection and not the canvas', async () => {
    const { a, canvas } = drawn();
    const t = await three();
    vi.stubGlobal('window', { devicePixelRatio: 0.4 });
    a.resize(); // 512 x 288
    a.render(AIM);
    t.__sizes.length = 0;
    const before = t.__camera()!.aspect;
    canvas.clientWidth = 1281; // 512.4 rounds to 512
    a.resize();
    expect(t.__sizes).toEqual([]);
    expect(t.__camera()!.aspect).toBeCloseTo(1281 / 720, 9);
    expect(t.__camera()!.aspect).not.toBe(before);
    expect(a.needsRender()).toBe(true);
  });

  it('a render scale change resizes the drawing buffer', async () => {
    const { a, canvas } = drawn();
    const t = await three();
    t.__sizes.length = 0;
    const aspect = t.__camera()!.aspect;
    a.setRenderScale(0.5);
    expect(t.__sizes).toEqual([[640, 360]]);
    expect(a.needsRender()).toBe(true);
    a.render(AIM);
    // the same scale again, and a resize to the same size: nothing
    a.setRenderScale(0.5);
    a.resize();
    expect(t.__sizes).toEqual([[640, 360]]);
    expect(a.needsRender()).toBe(false);
    // a resize keeps the scale
    canvas.clientHeight = 600;
    a.resize();
    expect(t.__sizes.at(-1)).toEqual([640, 300]);
    canvas.clientHeight = 720;
    a.resize();
    a.setRenderScale(0.75);
    a.setRenderScale(1);
    expect(t.__sizes.slice(-3)).toEqual([[640, 360], [960, 540], [1280, 720]]);
    // the CSS size, and with it the aspect, never moved
    expect(t.__camera()!.aspect).toBe(aspect);
    // the scale applies after the dpr cap of 2
    vi.stubGlobal('window', { devicePixelRatio: 3 });
    a.resize();
    expect(t.__sizes.at(-1)).toEqual([2560, 1440]);
    a.setRenderScale(0.5);
    expect(t.__sizes.at(-1)).toEqual([1280, 720]);
  });

  it('needsRender stays true while a ring is live', () => {
    const { a, clock } = drawn();
    a.pop(0, EYE.y, EYE.z - 12, 0.5);
    clock.now += 10;
    a.render(AIM);
    expect(a.needsRender()).toBe(true);
    clock.now += POP_MS - 20;
    a.render(AIM);
    expect(a.needsRender()).toBe(true);
    clock.now += 50; // the ring has ended: one more render wipes it, then nothing is due
    expect(a.needsRender()).toBe(true);
    a.render(AIM);
    expect(a.needsRender()).toBe(false);
  });

  it('a skipped setTargets does not set the flag, and a write does', () => {
    const { a } = drawn();
    a.setTargets(one);
    a.render(AIM);
    a.setTargets(one);
    expect(a.needsRender()).toBe(false);
    a.setTargets([]);
    expect(a.needsRender()).toBe(true);
  });
});
