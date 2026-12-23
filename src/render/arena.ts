import {
  BackSide,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  EdgesGeometry,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
  type Material,
  type TypedArray,
} from 'three';
import { CLUSTERS_WAVES, EYE, PARAM_BOUNDS, WALL, type Aim, type Target, type Vec3 } from '../sim';
import type { RenderScale } from '../store/performance';
import { theme } from '../theme';
import { LOW, PILLAR } from './blocks';
import { deltaE2000 } from './colour';
import { DETAIL_LEVELS, edgeStretch, heightSegments, projectedRadiusPx, sphereDetail } from './detail';
import { THEMES, type ResolvedDisplay } from './display';
import { createGpuTimer } from './gpuTimer';
import { sceneryGeometries } from './scenery';
import { MISS_MS, MISS_POOL, MISS_PX, missOpacity, missSpot, type MissSpot } from './miss';
import { POP_POOL, PopTimes, popOpacity, popScale } from './pop';
import { NoWebGLError } from './noWebgl';
import { aspectOf, renderSize } from './view';

/** The gold target's colour, the same on every theme. */
export const GOLD = '#f2c14e';

/** A target with no health left is drawn at this share of its colour (each sRGB channel); at full health, all of it. */
export const HEALTH_FLOOR = 0.35;

/** The share of a target's colour drawn at `health` (0..1, clamped; NaN as 0): HEALTH_FLOOR at 0, 1 at 1, straight between. */
export function healthShade(health: number): number {
  const h = health >= 1 ? 1 : health > 0 ? health : 0;
  return HEALTH_FLOOR + (1 - HEALTH_FLOOR) * h;
}

const rgb = { r: 0, g: 0, b: 0 };

/** `base` as drawn at `health`, written into `out` and returned: each sRGB channel times healthShade(health). Allocation-free. */
export function healthColour(base: Color, health: number, out: Color): Color {
  base.getRGB(rgb, SRGBColorSpace);
  const k = healthShade(health);
  return out.setRGB(rgb.r * k, rgb.g * k, rgb.b * k, SRGBColorSpace);
}
const FOG_NEAR = 22;
const FOG_FAR = 60;

export interface Arena {
  /**
   * Places the targets in instanced meshes, one per sphere level (spec B2). Writes and uploads
   * nothing when the targets are as last written; a resize, fov or outline change rewrites them itself.
   * Allocation-free.
   */
  setTargets(targets: readonly Target[]): void;
  /** A brief expanding, fading ring at a destroyed target's position, drawn by the next renders. Allocation-free. */
  pop(x: number, y: number, z: number, r: number): void;
  /** Marks a missed shot along `dir` (a unit vector from the eye) where it lands; nothing with miss marks off. Allocation-free. */
  miss(dir: Vec3): void;
  /** Ends every live miss mark at once (a run's end); true when one was drawn, so a render is needed to wipe it. Allocation-free. */
  clearMarks(): boolean;
  render(aim: Aim): void;
  /**
   * Whether a render now would differ from the last one: true before the first render, after a
   * `setTargets` that wrote, a `setDisplay`, a `resize` or `setRenderScale` that changed the buffer size or aspect, a
   * `setVerticalFov`, a `setMarker` that changed it, a `pop`, a `miss`, a `clearMarks` that ended a drawn mark,
   * or a restored WebGL context, and while a hit ring or miss mark drawn by the last render may still be
   * live (or has just ended and must be wiped).
   * The playlist's pause draws only when this says so. Allocation-free.
   */
  needsRender(): boolean;
  /** Reads canvas client size and devicePixelRatio; the drawing buffer is that times the render scale. */
  resize(): void;
  /**
   * The drawing buffer's share of the canvas's device pixels (spec C): 1, 0.75 or 0.5; 1 until set. A
   * change resizes at once, as `resize` does; the canvas's CSS size, the aspect and the outline's width
   * in CSS pixels stay, and sphere detail follows the smaller buffer. Set at page load and each run
   * start, and live by the settings preview.
   */
  setRenderScale(scale: RenderScale): void;
  setVerticalFov(deg: number): void;
  /** Shows or hides the turn check's marker: a thin vertical bar in front of the back wall at yaw 0. Allocation-free. */
  setMarker(visible: boolean): void;
  /**
   * Draws targets and map as `d` says: colours, lit or flat targets, outlines, hit effect, grids and
   * scenery. Called at idle and at run start, never per frame; allocation-free when the values are
   * unchanged.
   */
  setDisplay(d: ResolvedDisplay): void;
  /**
   * Arcade only: while set, each target is coloured per instance, GOLD for ids it says are gold and the
   * theme's target colour for the rest. Null (the default) restores the plain, uncoloured look. Render-only.
   */
  setGold(isGold: ((id: number) => boolean) | null): void;
  /**
   * Switchtrack: while set, each target's colour (the theme's, or gold) is shaded by its health, read as
   * `health(i)` (0..1) for the i-th target given to setTargets, from all of it at 1 to HEALTH_FLOOR of it
   * at 0 (healthColour). Read at every setTargets: a health change rewrites the colours even when no
   * target moved. Null (the default) restores the plain look. Render-only.
   */
  setHealth(health: ((index: number) => number) | null): void;
  /** Arcade fog attack: the scene fog's near and far, in world units. */
  setFog(near: number, far: number): void;
  /** Puts the scene fog back to its normal 22 / 60. */
  resetFog(): void;
  /** Fills `out` from the last render's `renderer.info.render` and answers it. Allocation-free. */
  drawInfo(out: DrawInfo): DrawInfo;
  /** Mean GPU ms per frame since the last call, or null; the first call starts the timing. Null without the timer extension. */
  gpuMs(now: number): number | null;
  /** Whether the browser made the context desynchronized (`getContextAttributes().desynchronized`), which is what it granted, not what was asked. */
  desynchronized(): boolean;
  dispose(): void;
}

/** Draw calls and triangles of one render. */
export interface DrawInfo {
  calls: number;
  triangles: number;
}

/** A `DrawInfo` of zeros, to pass to `Arena.drawInfo`. */
export function drawInfo(): DrawInfo {
  return { calls: 0, triangles: 0 };
}

/** What the arena currently draws, kept up to date in place (never reallocated) for the browser tests. */
export interface ArenaDrawn {
  gridVisible: boolean;
  wallGridVisible: boolean;
  sceneryVisible: boolean;
  /** The material every target mesh uses; 'mixed' would be a bug. */
  targetMaterial: 'lit' | 'flat' | 'mixed';
  /** Targets drawn: the instances of every target mesh. */
  visibleTargets: number;
  /** Outline hulls drawn: the instances of every hull mesh. */
  visibleHulls: number;
  popsVisible: number;
  missesVisible: number;
}

/** A fresh `ArenaDrawn` to pass as `ArenaHooks.drawn`. */
export function arenaDrawn(): ArenaDrawn {
  return { gridVisible: false, wallGridVisible: false, sceneryVisible: false, targetMaterial: 'lit', visibleTargets: 0, visibleHulls: 0, popsVisible: 0, missesVisible: 0 };
}

/** Optional observers, for the browser tests. */
export interface ArenaHooks {
  /** Each `setDisplay`, with what it was given. */
  onDisplay?(d: ResolvedDisplay): void;
  /** Each pop that starts drawing. */
  onPop?(): void;
  /** Written in place after each `setDisplay`, `setTargets` and `render`. */
  drawn?: ArenaDrawn;
  /** Pins every target and hull sphere at 48 × 32, the finest level (the look check's exact set). */
  fullDetail?: boolean;
  /** Dev stills only: the time in ms that hit pops start and age by, in place of `performance.now()` (the look check freezes a ring's age). */
  clock?: () => number;
}

/** What is fixed when the arena's WebGL context is made. */
export interface ArenaOptions {
  /** MSAA (spec C); default true. A context's MSAA cannot change: another value needs a new canvas and arena. */
  antialias?: boolean;
  /** Asks for a desynchronized context (spec D); default false. The browser may ignore it: `Arena.desynchronized()` says what it granted. */
  lowLatency?: boolean;
}

/** Screen pixels (CSS) of outline per width step: width 2 is about 2.3 px. */
export const PX_PER_STEP = 1.15;

/**
 * The outline hull's radius for a target of radius `r` at `dist` from the eye, where one CSS pixel
 * spans `pxToWorld` world units per unit of distance: `width` (1-4) steps of PX_PER_STEP pixels each,
 * so the rim is the same on screen whatever the target's size or distance.
 */
export function outlineScale(r: number, width: number, dist: number, pxToWorld: number): number {
  return r + width * PX_PER_STEP * dist * pxToWorld;
}

/** World units one CSS pixel spans per unit of distance, for a vertical fov and canvas height. */
export function pxToWorldOf(fovDeg: number, cssHeight: number): number {
  return cssHeight > 0 ? (2 * Math.tan((fovDeg * Math.PI) / 360)) / cssHeight : 0;
}

/** ΔE2000 below which the turn check marker's blue is lost against the walls. */
const MARKER_CONTRAST = 20;

/**
 * The turn check marker's colour: its blue, or, where the blue would not stand out from the walls,
 * whichever of the blue, the map's accent, theme.hi and theme.bg differs most from them.
 */
export function markerColour(d: ResolvedDisplay): string {
  const walls = d.map.walls;
  if (deltaE2000(theme.blue, walls) >= MARKER_CONTRAST) return theme.blue;
  let best: string = theme.blue;
  let bestDe = -1;
  for (const c of [theme.blue, d.map.accent, theme.hi, theme.bg]) {
    const de = deltaE2000(c, walls);
    if (de > bestDe) {
      best = c;
      bestDe = de;
    }
  }
  return best;
}

/** Instances per sphere-level mesh: the most live targets any drill's parameters allow (a whole clusters wave). */
const POOL = Math.max(PARAM_BOUNDS.gridshot.live.max, PARAM_BOUNDS.precision.live.max, PARAM_BOUNDS.clusters.total.max / CLUSTERS_WAVES);
/** Ring thickness as a share of its outer radius. */
const POP_INNER = 0.78;
const DEG = Math.PI / 180;
const WALL_Z = WALL.z;
/** Turn check marker width in world units: about 0.2 degrees seen from the eye. */
const MARKER_W = 0.06;
/** Sphere levels: one target mesh and one hull mesh each. */
const LEVELS = DETAIL_LEVELS.length;
/** Index in DETAIL_LEVELS of the finest sphere, 48 × 32: ArenaHooks.fullDetail pins every target there. */
const FINEST = LEVELS - 1;

/** Writes a translation (x, y, z) and uniform scale s as instance `i`'s matrix, column-major as three's Matrix4. */
function place(a: TypedArray, i: number, x: number, y: number, z: number, s: number): void {
  const o = i * 16;
  a[o] = s;
  a[o + 1] = 0;
  a[o + 2] = 0;
  a[o + 3] = 0;
  a[o + 4] = 0;
  a[o + 5] = s;
  a[o + 6] = 0;
  a[o + 7] = 0;
  a[o + 8] = 0;
  a[o + 9] = 0;
  a[o + 10] = s;
  a[o + 11] = 0;
  a[o + 12] = x;
  a[o + 13] = y;
  a[o + 14] = z;
  a[o + 15] = 1;
}

/**
 * The WebGL2 context: opaque (alpha false; the scene's background colour fills every frame), so the
 * compositor can skip blending the canvas. `desynchronized` only when `opts.lowLatency` asks (spec D):
 * that presents frames outside the compositor's vsync and tears on Windows (owner's report, 2026-12-03),
 * and gained nothing on macOS, so it is off unless the player turns it on.
 * MSAA as `opts.antialias` says, on by default. A canvas keeps the context it was first given, whatever
 * is asked later. Null when WebGL2 is unavailable; three then makes its own attempt and reports the
 * failure as before.
 */
export function lowLatencyContext(canvas: HTMLCanvasElement, opts: ArenaOptions = {}): WebGL2RenderingContext | null {
  try {
    return canvas.getContext('webgl2', {
      antialias: opts.antialias ?? true,
      powerPreference: 'high-performance',
      desynchronized: opts.lowLatency === true,
      alpha: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
  } catch {
    return null;
  }
}

/**
 * A miss mark's × as one outline (so its transparent middle is blended once), in the XY plane, its
 * arms reaching the corners of [-1, 1]²; each bar is MISS_BAR wide.
 */
const MISS_BAR = 0.5;
function crossShape(): Shape {
  const a = MISS_BAR / Math.SQRT2; // the bar's half-width along an axis
  const pts: [number, number][] = [
    [1, 1 - a], [1, 1], [1 - a, 1], [0, a],
    [a - 1, 1], [-1, 1], [-1, 1 - a], [-a, 0],
    [-1, a - 1], [-1, -1], [a - 1, -1], [0, -a],
    [1 - a, -1], [1, -1], [1, a - 1], [a, 0],
  ];
  return new Shape(pts.map(([x, y]) => new Vector2(x, y)));
}

export function createArena(canvas: HTMLCanvasElement, hooks: ArenaHooks = {}, opts: ArenaOptions = {}): Arena {
  const antialias = opts.antialias ?? true;
  const context = lowLatencyContext(canvas, { antialias, lowLatency: opts.lowLatency });
  // The same antialias for three: it uses it when it makes the context itself (no WebGL2 context above).
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      ...(context ? { context } : {}),
      antialias,
      powerPreference: 'high-performance',
    });
  } catch {
    throw new NoWebGLError();
  }
  renderer.setPixelRatio(1);
  const gpuTimer = createGpuTimer(renderer.getContext() as WebGL2RenderingContext);

  // A static scene (spec B3): nothing under it recomputes a matrix unless it moves. Each object is
  // settled where it is placed: matrixAutoUpdate off and updateMatrix() once, which marks its world
  // matrix for the next render (Object3D.js:1171), so the renderer's scene.updateMatrixWorld()
  // (WebGLRenderer.js:1667) computes it once, from the stored matrix, and composes nothing after.
  // The scene is static too: with it auto-updating, updateMatrixWorld forces every child
  // (Object3D.js:1186-1222). Whatever later moves, shows or resizes an object must call updateMatrix().
  const settle = <T extends Object3D>(o: T): T => {
    o.matrixAutoUpdate = false;
    o.updateMatrix();
    return o;
  };
  /**
   * Turns a ring to face the eye. Object3D.lookAt reads the object's own place from matrixWorld,
   * brought up to date by updateWorldMatrix only when matrixWorldNeedsUpdate is set; position.set does
   * not set it, updateMatrix does. So: matrix, world matrix, lookAt, matrix. Allocation-free.
   */
  const faceEye = (o: Object3D): void => {
    o.updateMatrix();
    o.updateWorldMatrix(true, false);
    o.lookAt(EYE.x, EYE.y, EYE.z);
    o.updateMatrix();
  };
  const scene = new Scene();
  scene.matrixAutoUpdate = false;
  const sky = new Color(theme.bg2);
  scene.background = sky;
  const fog = new Fog(theme.bg2, FOG_NEAR, FOG_FAR);
  scene.fog = fog;

  const camera = new PerspectiveCamera(70.53, 1, 0.1, 100);
  camera.rotation.order = 'YXZ';
  camera.position.set(EYE.x, EYE.y, EYE.z);

  // The ground side of the light takes the floor's colour (setDisplay), so lit targets and scenery belong to the room.
  const hemi = new HemisphereLight(theme.hi, THEMES.aimver.floor, 1.5);
  scene.add(settle(hemi));
  const sun = new DirectionalLight(0xffffff, 1.6);
  sun.position.set(4, 9, 6);
  scene.add(settle(sun));

  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(d: T): T => {
    disposables.push(d);
    return d;
  };
  const faceted = (color: string) =>
    own(new MeshLambertMaterial({ color, flatShading: true }));

  // Grid lines are white vertex colours tinted by their material's colour, so a theme can recolour them.
  const gridHelper = (size: number, divisions: number): [GridHelper, LineBasicMaterial] => {
    const g = new GridHelper(size, divisions, 0xffffff, 0xffffff);
    own(g.geometry);
    const mat = own(g.material as LineBasicMaterial);
    mat.color.set(theme.line);
    return [g, mat];
  };

  // Walls and floor are unlit, so they show exactly the theme's colour; a flat plane's lit shade is uniform anyway.
  const unlit = (color: string) => own(new MeshBasicMaterial({ color }));

  // floor + grid
  const floorMat = unlit(THEMES.aimver.floor);
  const floor = new Mesh(own(new PlaneGeometry(60, 60)), floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(settle(floor));
  const [grid, gridMat] = gridHelper(60, 30);
  grid.position.y = 0.01;
  scene.add(settle(grid));

  // back wall with grid, framed in blue
  const wallMat = unlit(THEMES.aimver.walls);
  const wallW = 2 * WALL.halfWidth;
  const wall = new Mesh(own(new PlaneGeometry(wallW, WALL.height)), wallMat);
  wall.position.set(0, WALL.height / 2, WALL_Z);
  scene.add(settle(wall));
  // 2-unit columns across the wall, the same count of rows squeezed to its height.
  const [wallGrid, wallGridMat] = gridHelper(wallW, wallW / 2);
  wallGrid.rotation.x = Math.PI / 2;
  wallGrid.position.set(0, WALL.height / 2, WALL_Z + 0.02);
  wallGrid.scale.z = WALL.height / wallW;
  scene.add(settle(wallGrid));
  const planeGeo = own(new PlaneGeometry(10.4, 5.6));
  const frameMat = own(new LineBasicMaterial({ color: theme.blue }));
  const frame = new LineSegments(own(new EdgesGeometry(planeGeo)), frameMat);
  frame.position.set(0, 2.85, WALL_Z + 0.04);
  scene.add(settle(frame));

  // turn check marker: straight ahead of the eye at rest, floor to wall top, unlit; hidden until asked for
  const markerMat = own(new MeshBasicMaterial({ color: theme.blue }));
  const marker = new Mesh(own(new PlaneGeometry(MARKER_W, WALL.height)), markerMat);
  marker.position.set(EYE.x, WALL.height / 2, WALL_Z + 0.06);
  marker.visible = false;
  scene.add(settle(marker));

  // pillars and low blocks: the nine boxes merged into one mesh per material (spec B5), in world space, at the origin
  const scenery = settle(new Group());
  const pillarMat = faceted(PILLAR);
  const lowMat = faceted(LOW);
  const { pillars, low } = sceneryGeometries();
  scenery.add(settle(new Mesh(own(pillars), pillarMat)), settle(new Mesh(own(low), lowMat)));
  scene.add(scenery);

  // Targets (spec B2): per sphere level, one instanced mesh of unit spheres, each instance placed and
  // scaled by its target's r, smooth-shaded when lit, unlit when flat; and one of outline hulls, a
  // slightly larger sphere per target drawn from the inside, so only its rim shows round the target.
  // Not frustum-culled: the cached bounding sphere would go stale as targets move, and the GPU clips
  // what is off screen. Only levels in use draw (visible = count > 0).
  const litMat = own(new MeshLambertMaterial({ color: theme.red }));
  const flatMat = own(new MeshBasicMaterial({ color: theme.red }));
  const hullMat = own(new MeshBasicMaterial({ color: '#ffffff', side: BackSide }));
  const instanced = (geo: SphereGeometry, mat: Material): InstancedMesh => {
    const m = own(new InstancedMesh(geo, mat, POOL));
    m.instanceMatrix.setUsage(DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    m.visible = false;
    scene.add(settle(m));
    return m;
  };
  /** Per level, in DETAIL_LEVELS order. */
  const targetMeshes: InstancedMesh[] = [];
  const hullMeshes: InstancedMesh[] = [];
  for (const n of DETAIL_LEVELS) {
    const geo = own(new SphereGeometry(1, n, heightSegments(n)));
    targetMeshes.push(instanced(geo, litMat));
    hullMeshes.push(instanced(geo, hullMat));
  }
  let targetMat: Material = litMat;

  /** The targets last written (x, y, z, r) and their number: an unchanged set writes nothing. */
  const keptX = new Float64Array(POOL);
  const keptY = new Float64Array(POOL);
  const keptZ = new Float64Array(POOL);
  const keptR = new Float64Array(POOL);
  const keptId = new Int32Array(POOL);
  /** 1 where the target is gold (only meaningful while `goldOf` is set). */
  const keptGold = new Uint8Array(POOL);
  let kept = 0;
  /** Arcade only: which ids are gold; null for plain runs, which never colour an instance. */
  let goldOf: ((id: number) => boolean) | null = null;
  /** Switchtrack only: each target's health by index; null otherwise. */
  let healthOf: ((index: number) => number) | null = null;
  /** The health each kept target was written with (1 while `healthOf` is unset). */
  const keptHealth = new Float64Array(POOL).fill(1);
  /** Whether instances carry their own colour (gold or health); the material is then white. */
  const coloured = (): boolean => goldOf !== null || healthOf !== null;
  /** Scratch for a shaded instance colour. */
  const shaded = new Color();
  /** The theme's target colour as last set, for the non-gold instances. */
  let targetHex: string = theme.red;
  const goldColour = new Color(GOLD);
  const plainColour = new Color(theme.red);
  const white = new Color('#ffffff');
  /** Instances per level in the write under way. */
  const counts = new Int32Array(LEVELS);

  /** Outline width 1-4, or 0 for none. */
  let outlineWidth = 0;
  // What a target's sphere level and hull scale depend on besides the target, as last written.
  /** See pxToWorldOf; from the fov and the CSS height. */
  let pxToWorld = pxToWorldOf(camera.fov, canvas.clientHeight);
  /** Drawing-buffer height: the canvas's until the first resize. */
  let bufferH = canvas.height;
  /** Drawing-buffer width, as last set (with `bufferH` and `camera.aspect`: the size `resize()` last saw). */
  let bufferW = canvas.width;
  /** The drawing buffer's share of the canvas's device pixels (setRenderScale). */
  let renderScale: RenderScale = 1;
  /** Whether the next render would differ from the last (spec B7); true until the first render. */
  let dirty = true;
  /** Whether the last render drew a live hit ring: the next render must redraw it, or wipe it once it ends. */
  let ringsShown = false;
  /** See edgeStretch; from the fov and the aspect. */
  let stretch = edgeStretch(camera.fov * DEG, camera.aspect);

  /**
   * Draws the first n instances of m (none hides it), and marks its matrices for upload. Allocation-free:
   * three uploads the whole buffer (6.4 KB) when no update range is set. An update range for the used
   * part only would leave garbage on every write in three 0.187 (a range object, the range list grown
   * again after each upload, a sort comparator), and a moving target writes every frame.
   */
  const show = (m: InstancedMesh, n: number): void => {
    m.count = n;
    m.visible = n > 0;
    if (n > 0) m.instanceMatrix.needsUpdate = true;
  };

  /**
   * Writes every kept target, and its hull when outlines are on, into the mesh of its sphere level, and
   * marks each mesh in use for upload. Allocation-free. The level is the coarsest within half a buffer
   * pixel of a true sphere (detail.ts), from the hull's radius when outlines are on, so a target and its
   * hull share it.
   */
  const writeTargets = (): void => {
    counts.fill(0);
    const outlined = outlineWidth > 0;
    const perInstance = coloured();
    const vfov = camera.fov * DEG;
    for (let i = 0; i < kept; i++) {
      const x = keptX[i];
      const y = keptY[i];
      const z = keptZ[i];
      const r = keptR[i];
      const dx = x - EYE.x;
      const dy = y - EYE.y;
      const dz = z - EYE.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const hull = outlined ? outlineScale(r, outlineWidth, dist, pxToWorld) : 0;
      const level = hooks.fullDetail ? FINEST : DETAIL_LEVELS.indexOf(sphereDetail(projectedRadiusPx(outlined ? hull : r, dist, vfov, bufferH), stretch));
      const slot = counts[level]++;
      if (perInstance) {
        const base = keptGold[i] === 1 ? goldColour : plainColour;
        targetMeshes[level].setColorAt(slot, healthOf ? healthColour(base, keptHealth[i], shaded) : base);
      }
      place(targetMeshes[level].instanceMatrix.array, slot, x, y, z, r);
      if (outlined) place(hullMeshes[level].instanceMatrix.array, slot, x, y, z, hull);
    }
    for (let l = 0; l < LEVELS; l++) {
      show(targetMeshes[l], counts[l]);
      if (perInstance && counts[l] > 0 && targetMeshes[l].instanceColor) targetMeshes[l].instanceColor!.needsUpdate = true;
      show(hullMeshes[l], outlined ? counts[l] : 0);
    }
    dirty = true;
    report();
  };

  /**
   * The materials for the colouring now on: white while instances carry the colour (gold or health), so
   * the two multiply to it; else the theme's colour, and the colour buffers (kept once made: they cannot
   * be dropped from a mesh in use) white.
   */
  const recolour = (): void => {
    const on = coloured();
    paint(litMat.color, on ? '#ffffff' : targetHex);
    paint(flatMat.color, on ? '#ffffff' : targetHex);
    if (on) return;
    for (const m of targetMeshes) {
      if (!m.instanceColor) continue;
      for (let i = 0; i < POOL; i++) m.setColorAt(i, white);
      m.instanceColor.needsUpdate = true;
    }
  };

  /** After a resize or fov change: rewrites the targets if their level or hull scale may have moved. */
  const viewChanged = (h: number): void => {
    const px = pxToWorldOf(camera.fov, canvas.clientHeight);
    const k = edgeStretch(camera.fov * DEG, camera.aspect);
    if (h === bufferH && px === pxToWorld && k === stretch) return;
    bufferH = h;
    pxToWorld = px;
    stretch = k;
    writeTargets();
  };
  let hitEffect = true;
  const popNow = (): number => (hooks.clock ? hooks.clock() : performance.now());

  // hit pops: flat rings facing the eye, each with its own material for its own opacity.
  // forceSinglePass: a ring faces the eye, so three's back-face pass draws nothing; one pass skips that
  // draw and the per-frame program lookup and allocation of the two-pass path. It uses the double-sided
  // program, which warm() compiles by drawing the real material.
  const popGeo = own(new RingGeometry(POP_INNER, 1, 48));
  const popTimes = new PopTimes(POP_POOL);
  const popR = new Float64Array(POP_POOL);
  const pops: Mesh[] = [];
  const popMats: MeshBasicMaterial[] = [];
  for (let i = 0; i < POP_POOL; i++) {
    const mat = own(new MeshBasicMaterial({ color: theme.red, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide }));
    mat.forceSinglePass = true;
    const m = new Mesh(popGeo, mat);
    m.visible = false;
    scene.add(settle(m));
    pops.push(m);
    popMats.push(mat);
  }

  // miss marks: flat ×s on the wall or floor (in the sky, facing the eye), with the rings' material flags.
  const markGeo = own(new ShapeGeometry(crossShape()));
  const markTimes = new PopTimes(MISS_POOL, MISS_MS);
  const marks: Mesh[] = [];
  const markMats: MeshBasicMaterial[] = [];
  for (let i = 0; i < MISS_POOL; i++) {
    const mat = own(new MeshBasicMaterial({ color: theme.red, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide }));
    mat.forceSinglePass = true;
    mat.name = 'miss mark';
    const m = new Mesh(markGeo, mat);
    m.visible = false;
    scene.add(settle(m));
    marks.push(m);
    markMats.push(mat);
  }
  let missMarks = true;
  /** Whether the last render drew a live miss mark: the next render must redraw it, or wipe it once it ends. */
  let marksShown = false;
  const spot: MissSpot = { x: 0, y: 0, z: 0, dist: 0, surface: 'sky' };

  /** Shows the live marks at their age; true when any is live. */
  const updateMarks = (now: number): boolean => {
    let anyLive = false;
    for (let i = 0; i < MISS_POOL; i++) {
      const m = marks[i];
      if (!missMarks || !markTimes.live(i, now)) {
        m.visible = false;
        continue;
      }
      anyLive = true;
      m.visible = true;
      markMats[i].opacity = missOpacity(markTimes.age(i, now));
    }
    return anyLive;
  };

  /** Shows the live rings at their age; true when any is live. */
  const updatePops = (now: number): boolean => {
    let anyLive = false;
    for (let i = 0; i < POP_POOL; i++) {
      const m = pops[i];
      if (!hitEffect || !popTimes.live(i, now)) {
        m.visible = false;
        continue;
      }
      const age = popTimes.age(i, now);
      anyLive = true;
      m.visible = true;
      m.scale.setScalar(popR[i] * popScale(age));
      m.updateMatrix();
      popMats[i].opacity = popOpacity(age);
    }
    return anyLive;
  };

  /** The colour each material was last given, so an unchanged display sets nothing (Color.set parses, and allocates). */
  const painted = new Map<Color, string>();
  const paint = (c: Color, hex: string): void => {
    if (painted.get(c) === hex) return;
    painted.set(c, hex);
    c.set(hex);
  };
  let markerWalls = '';
  let markerAccent = '';

  /** Writes what is drawn into hooks.drawn; skipped (nothing computed) without it. Allocation-free. */
  const { drawn } = hooks;
  const report = (): void => {
    if (!drawn) return;
    drawn.gridVisible = grid.visible;
    drawn.wallGridVisible = wallGrid.visible;
    drawn.sceneryVisible = scenery.visible;
    let lit = 0;
    let flats = 0;
    let targets = 0;
    let shownHulls = 0;
    for (let l = 0; l < LEVELS; l++) {
      const m = targetMeshes[l];
      if (m.material === litMat) lit++;
      else if (m.material === flatMat) flats++;
      if (m.visible) targets += m.count;
      if (hullMeshes[l].visible) shownHulls += hullMeshes[l].count;
    }
    drawn.targetMaterial = lit === LEVELS ? 'lit' : flats === LEVELS ? 'flat' : 'mixed';
    drawn.visibleTargets = targets;
    drawn.visibleHulls = shownHulls;
    let shownPops = 0;
    for (let i = 0; i < POP_POOL; i++) if (pops[i].visible) shownPops++;
    drawn.popsVisible = shownPops;
    let shownMarks = 0;
    for (let i = 0; i < MISS_POOL; i++) if (marks[i].visible) shownMarks++;
    drawn.missesVisible = shownMarks;
  };

  /**
   * Draws every material and sphere a run can show once before the run, not on first use: a hit ring
   * first drawn mid-run stalled that frame about 230 ms in Chromium (shader compile and link; slower
   * under ANGLE on Windows), and `renderer.compile` alone did not help, since the browser finishes the
   * work at the first real draw. Every sphere level is put in view, lit with every hull level and a
   * ring, then flat, and drawn into a single pixel (scissor), twice; then everything is put back.
   * Once per arena.
   */
  let warmed = false;
  const warm = (): void => {
    if (warmed) return;
    warmed = true;
    const p = pops[0];
    const ringVisible = p.visible;
    const ringPos = p.position.clone();
    const ringScale = p.scale.clone();
    const ringQuat = p.quaternion.clone();
    const mk = marks[0];
    const markVisible = mk.visible;
    const markPos = mk.position.clone();
    const markScale = mk.scale.clone();
    const markQuat = mk.quaternion.clone();
    const rot = camera.rotation.clone();
    const ahead = EYE.z - 10;
    for (let l = 0; l < LEVELS; l++) {
      targetMeshes[l].material = litMat;
      place(targetMeshes[l].instanceMatrix.array, 0, EYE.x, EYE.y, ahead, 0.5);
      show(targetMeshes[l], 1);
      place(hullMeshes[l].instanceMatrix.array, 0, EYE.x, EYE.y, ahead, 0.55);
      show(hullMeshes[l], 1);
    }
    p.visible = true;
    p.position.set(EYE.x, EYE.y, ahead);
    p.scale.setScalar(0.5);
    faceEye(p); // three culls by matrixWorld, which follows the matrix: without the update the ring would be skipped
    mk.visible = true;
    mk.position.set(EYE.x + 1, EYE.y, ahead);
    mk.scale.setScalar(0.2);
    faceEye(mk);
    camera.rotation.set(0, 0, 0);
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, 1, 1);
    renderer.render(scene, camera);
    for (let l = 0; l < LEVELS; l++) {
      targetMeshes[l].material = flatMat;
      hullMeshes[l].visible = false;
    }
    p.visible = false;
    mk.visible = false;
    renderer.render(scene, camera);
    renderer.setScissorTest(false);
    camera.rotation.copy(rot);
    p.visible = ringVisible;
    p.position.copy(ringPos);
    p.scale.copy(ringScale);
    p.quaternion.copy(ringQuat);
    p.updateMatrix();
    mk.visible = markVisible;
    mk.position.copy(markPos);
    mk.scale.copy(markScale);
    mk.quaternion.copy(markQuat);
    mk.updateMatrix();
    for (let l = 0; l < LEVELS; l++) targetMeshes[l].material = targetMat;
    writeTargets();
  };

  // What the browser granted: read when the arena is made and when a lost context is restored, not per call
  // (getContextAttributes answers a new object each time, and the debug overlay asks four times a second).
  const grantedDesync = (): boolean => (renderer.getContext() as WebGL2RenderingContext).getContextAttributes()?.desynchronized === true;
  let granted = grantedDesync();

  // A lost and restored context comes back blank: the next render must draw, even in a pause.
  const onRestored = (): void => {
    dirty = true;
    granted = grantedDesync();
  };
  canvas.addEventListener?.('webglcontextrestored', onRestored);

  const resize = (): void => {
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    const { w, h } = renderSize(cssW, cssH, window.devicePixelRatio || 1, renderScale);
    const aspect = aspectOf(cssW, cssH);
    // The canvas is touched only when the buffer size really changed: assigning canvas.width or
    // height, even to the same value, may clear the buffer, and a paused frame would stay blank.
    // A real change leaves the next render needed. A new render scale is a new buffer size.
    if (w !== bufferW || h !== bufferH) {
      renderer.setSize(w, h, false);
      bufferW = w;
      dirty = true;
    }
    if (aspect !== camera.aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      dirty = true;
    }
    viewChanged(h);
  };

  return {
    setDisplay(d) {
      dirty = true;
      warm();
      // While gold or health is on the instance colours carry the real colour and the material is white, so they multiply to it.
      if (d.target !== targetHex) {
        targetHex = d.target;
        plainColour.set(d.target);
      }
      paint(litMat.color, coloured() ? '#ffffff' : d.target);
      paint(flatMat.color, coloured() ? '#ffffff' : d.target);
      if (coloured()) writeTargets();
      for (let i = 0; i < POP_POOL; i++) paint(popMats[i].color, d.target);
      targetMat = d.flat ? flatMat : litMat;
      for (let l = 0; l < LEVELS; l++) targetMeshes[l].material = targetMat;
      if (d.outline) paint(hullMat.color, d.outline.colour);
      const width = d.outline ? d.outline.width : 0;
      if (width !== outlineWidth) {
        outlineWidth = width;
        writeTargets();
      }
      hitEffect = d.hitEffect;
      missMarks = d.missMark !== null;
      if (d.missMark !== null) for (let i = 0; i < MISS_POOL; i++) paint(markMats[i].color, d.missMark);

      const { map } = d;
      paint(wallMat.color, map.walls);
      paint(floorMat.color, map.floor);
      paint(hemi.groundColor, map.floor);
      paint(gridMat.color, map.grid);
      paint(wallGridMat.color, map.grid);
      paint(frameMat.color, map.accent);
      paint(sky, map.sky);
      paint(fog.color, map.sky);
      paint(pillarMat.color, map.scenery[0]);
      paint(lowMat.color, map.scenery[1]);
      if (map.walls !== markerWalls || map.accent !== markerAccent) {
        markerWalls = map.walls;
        markerAccent = map.accent;
        paint(markerMat.color, markerColour(d));
      }
      grid.visible = d.gridOn;
      wallGrid.visible = d.gridOn;
      scenery.visible = d.scenery;
      report();
      hooks.onDisplay?.(d);
    },
    setGold(isGold) {
      if (isGold === goldOf) return;
      goldOf = isGold;
      dirty = true;
      if (isGold) for (let i = 0; i < kept; i++) keptGold[i] = isGold(keptId[i]) ? 1 : 0;
      else keptGold.fill(0);
      recolour();
      writeTargets();
    },
    setHealth(health) {
      if (health === healthOf) return;
      healthOf = health;
      dirty = true;
      if (health) for (let i = 0; i < kept; i++) keptHealth[i] = health(i);
      else keptHealth.fill(1);
      recolour();
      writeTargets();
    },
    setFog(near, far) {
      if (fog.near === near && fog.far === far) return;
      fog.near = near;
      fog.far = far;
      dirty = true;
    },
    resetFog() {
      if (fog.near === FOG_NEAR && fog.far === FOG_FAR) return;
      fog.near = FOG_NEAR;
      fog.far = FOG_FAR;
      dirty = true;
    },
    pop(x, y, z, r) {
      if (!hitEffect) return;
      dirty = true;
      const i = popTimes.claim(popNow());
      popR[i] = r;
      const m = pops[i];
      m.position.set(x, y, z);
      faceEye(m);
      hooks.onPop?.();
    },
    miss(dir) {
      if (!missMarks) return;
      dirty = true;
      const i = markTimes.claim(popNow());
      const m = marks[i];
      missSpot(dir, spot);
      m.position.set(spot.x, spot.y, spot.z);
      if (spot.surface === 'sky') faceEye(m);
      else m.rotation.set(spot.surface === 'floor' ? -Math.PI / 2 : 0, 0, 0);
      m.scale.setScalar((MISS_PX / 2) * pxToWorld * spot.dist);
      m.updateMatrix();
    },
    clearMarks() {
      markTimes.reset();
      const shown = marksShown;
      marksShown = false;
      if (shown) dirty = true;
      return shown;
    },
    setTargets(targets) {
      // Allocation-free. Compares with what it last wrote, keeping the new values where they differ: nothing changed, nothing written.
      const n = Math.min(targets.length, POOL);
      let changed = n !== kept;
      for (let i = 0; i < n; i++) {
        const t = targets[i];
        const g = goldOf && goldOf(t.id) ? 1 : 0;
        const h = healthOf ? healthOf(i) : 1;
        const same = t.x === keptX[i] && t.y === keptY[i] && t.z === keptZ[i] && t.r === keptR[i];
        // Plain runs ignore ids, gold and health: only a set that moved writes.
        const colourSame = (!goldOf || g === keptGold[i]) && h === keptHealth[i];
        keptId[i] = t.id;
        if (same && colourSame) continue;
        changed = true;
        keptGold[i] = g;
        keptHealth[i] = h;
        keptX[i] = t.x;
        keptY[i] = t.y;
        keptZ[i] = t.z;
        keptR[i] = t.r;
      }
      if (!changed) return;
      kept = n;
      writeTargets();
    },
    render(aim) {
      camera.rotation.set(aim.pitch * DEG, aim.yaw * DEG, 0);
      const now = popNow();
      ringsShown = updatePops(now);
      marksShown = updateMarks(now);
      report();
      if (gpuTimer) gpuTimer.begin(performance.now());
      renderer.render(scene, camera);
      if (gpuTimer) gpuTimer.end();
      dirty = false;
    },
    needsRender() {
      return dirty || ringsShown || marksShown;
    },
    resize,
    setRenderScale(scale) {
      if (scale === renderScale) return;
      renderScale = scale;
      resize();
    },
    setVerticalFov(deg) {
      dirty = true;
      camera.fov = deg;
      camera.updateProjectionMatrix();
      viewChanged(bufferH);
    },
    setMarker(visible) {
      if (marker.visible !== visible) dirty = true;
      marker.visible = visible;
    },
    drawInfo(out) {
      out.calls = renderer.info.render.calls;
      out.triangles = renderer.info.render.triangles;
      return out;
    },
    gpuMs(now) {
      return gpuTimer ? gpuTimer.read(now) : null;
    },
    desynchronized: () => granted,
    dispose() {
      canvas.removeEventListener?.('webglcontextrestored', onRestored);
      gpuTimer?.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
}
