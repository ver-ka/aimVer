import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from 'three';
import { CLUSTERS_WAVES, EYE, PARAM_BOUNDS, WALL, type Aim, type Target } from '../sim';
import { theme } from '../theme';
import { BLOCKS, LOW, PILLAR } from './blocks';
import { deltaE2000 } from './colour';
import { THEMES, type ResolvedDisplay } from './display';
import { createGpuTimer } from './gpuTimer';
import { POP_POOL, PopTimes, popOpacity, popScale } from './pop';
import { aspectOf, renderSize } from './view';

export interface Arena {
  /** Reuses pooled meshes; never creates per call. */
  setTargets(targets: readonly Target[]): void;
  /** A brief expanding, fading ring at a destroyed target's position, drawn by the next renders. Allocation-free. */
  pop(x: number, y: number, z: number, r: number): void;
  render(aim: Aim): void;
  /** Reads canvas client size and devicePixelRatio. */
  resize(): void;
  setVerticalFov(deg: number): void;
  /** Shows or hides the turn check's marker: a thin vertical bar in front of the back wall at yaw 0. Allocation-free. */
  setMarker(visible: boolean): void;
  /**
   * Draws targets and map as `d` says: colours, lit or flat targets, outlines, hit effect, grids and
   * scenery. Called at idle and at run start, never per frame; allocation-free when the values are
   * unchanged.
   */
  setDisplay(d: ResolvedDisplay): void;
  /** Fills `out` from the last render's `renderer.info.render` and answers it. Allocation-free. */
  drawInfo(out: DrawInfo): DrawInfo;
  /** Mean GPU ms per frame since the last call, or null; the first call starts the timing. Null without the timer extension. */
  gpuMs(now: number): number | null;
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
  visibleTargets: number;
  visibleHulls: number;
  popsVisible: number;
}

/** A fresh `ArenaDrawn` to pass as `ArenaHooks.drawn`. */
export function arenaDrawn(): ArenaDrawn {
  return { gridVisible: false, wallGridVisible: false, sceneryVisible: false, targetMaterial: 'lit', visibleTargets: 0, visibleHulls: 0, popsVisible: 0 };
}

/** Optional observers, for the browser tests. */
export interface ArenaHooks {
  /** Each `setDisplay`, with what it was given. */
  onDisplay?(d: ResolvedDisplay): void;
  /** Each pop that starts drawing. */
  onPop?(): void;
  /** Written in place after each `setDisplay`, `setTargets` and `render`. */
  drawn?: ArenaDrawn;
  /** Pins every sphere at 48 × 32 (the look check's exact set). Until sphere detail varies, every sphere is. */
  fullDetail?: boolean;
  /** Dev stills only: the time in ms that hit pops start and age by, in place of `performance.now()` (the look check freezes a ring's age). */
  clock?: () => number;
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

/** Target meshes: the most live targets any drill's parameters allow (a whole clusters wave). */
const POOL = Math.max(PARAM_BOUNDS.gridshot.live.max, PARAM_BOUNDS.precision.live.max, PARAM_BOUNDS.clusters.total.max / CLUSTERS_WAVES);
/** Ring thickness as a share of its outer radius. */
const POP_INNER = 0.78;
const DEG = Math.PI / 180;
const WALL_Z = WALL.z;
/** Turn check marker width in world units: about 0.2 degrees seen from the eye. */
const MARKER_W = 0.06;
/**
 * The WebGL2 context: opaque (alpha false; the scene's background colour fills every frame), so the
 * compositor can skip blending the canvas. Not `desynchronized`: that presents frames outside the
 * compositor's vsync and tears on Windows (owner's report, 2026-12-03), and gained nothing on macOS.
 * Null when WebGL2 is unavailable; three then makes its own attempt and reports the failure as before.
 */
export function lowLatencyContext(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  try {
    return canvas.getContext('webgl2', {
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: false,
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

export function createArena(canvas: HTMLCanvasElement, hooks: ArenaHooks = {}): Arena {
  const context = lowLatencyContext(canvas);
  const renderer = new WebGLRenderer({
    canvas,
    ...(context ? { context } : {}),
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  const gpuTimer = createGpuTimer(renderer.getContext() as WebGL2RenderingContext);

  const scene = new Scene();
  const sky = new Color(theme.bg2);
  scene.background = sky;
  const fog = new Fog(theme.bg2, 22, 60);
  scene.fog = fog;

  const camera = new PerspectiveCamera(70.53, 1, 0.1, 100);
  camera.rotation.order = 'YXZ';
  camera.position.set(EYE.x, EYE.y, EYE.z);

  // The ground side of the light takes the floor's colour (setDisplay), so lit targets and scenery belong to the room.
  const hemi = new HemisphereLight(theme.hi, THEMES.aimver.floor, 1.5);
  scene.add(hemi);
  const sun = new DirectionalLight(0xffffff, 1.6);
  sun.position.set(4, 9, 6);
  scene.add(sun);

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
  scene.add(floor);
  const [grid, gridMat] = gridHelper(60, 30);
  grid.position.y = 0.01;
  scene.add(grid);

  // back wall with grid, framed in blue
  const wallMat = unlit(THEMES.aimver.walls);
  const wallW = 2 * WALL.halfWidth;
  const wall = new Mesh(own(new PlaneGeometry(wallW, WALL.height)), wallMat);
  wall.position.set(0, WALL.height / 2, WALL_Z);
  scene.add(wall);
  // 2-unit columns across the wall, the same count of rows squeezed to its height.
  const [wallGrid, wallGridMat] = gridHelper(wallW, wallW / 2);
  wallGrid.rotation.x = Math.PI / 2;
  wallGrid.position.set(0, WALL.height / 2, WALL_Z + 0.02);
  wallGrid.scale.z = WALL.height / wallW;
  scene.add(wallGrid);
  const planeGeo = own(new PlaneGeometry(10.4, 5.6));
  const frameMat = own(new LineBasicMaterial({ color: theme.blue }));
  const frame = new LineSegments(own(new EdgesGeometry(planeGeo)), frameMat);
  frame.position.set(0, 2.85, WALL_Z + 0.04);
  scene.add(frame);

  // turn check marker: straight ahead of the eye at rest, floor to wall top, unlit; hidden until asked for
  const markerMat = own(new MeshBasicMaterial({ color: theme.blue }));
  const marker = new Mesh(own(new PlaneGeometry(MARKER_W, WALL.height)), markerMat);
  marker.position.set(EYE.x, WALL.height / 2, WALL_Z + 0.06);
  marker.visible = false;
  scene.add(marker);

  // pillars and blocks, one material per kind
  const scenery = new Group();
  const pillarMat = faceted(PILLAR);
  const lowMat = faceted(LOW);
  for (const [x, y, z, w, h, d, kind] of BLOCKS) {
    const m = new Mesh(own(new BoxGeometry(w, h, d)), kind === 'pillar' ? pillarMat : lowMat);
    m.position.set(x, y, z);
    scenery.add(m);
  }
  scene.add(scenery);

  // target pool: unit sphere scaled by r, smooth-shaded when lit, unlit when flat
  const targetGeo = own(new SphereGeometry(1, 48, 32));
  const litMat = own(new MeshLambertMaterial({ color: theme.red }));
  const flatMat = own(new MeshBasicMaterial({ color: theme.red }));
  // outlines: a slightly larger sphere per target, drawn from the inside, so only its rim shows round the target
  const hullMat = own(new MeshBasicMaterial({ color: '#ffffff', side: BackSide }));
  const pool: Mesh[] = [];
  const hulls: Mesh[] = [];
  for (let i = 0; i < POOL; i++) {
    const m = new Mesh(targetGeo, litMat);
    m.visible = false;
    scene.add(m);
    pool.push(m);
    const h = new Mesh(targetGeo, hullMat);
    h.visible = false;
    scene.add(h);
    hulls.push(h);
  }
  /** Outline width 1-4, or 0 for none. */
  let outlineWidth = 0;
  /** See pxToWorldOf; kept current by resize and setVerticalFov. */
  let pxToWorld = pxToWorldOf(camera.fov, canvas.clientHeight);
  const placeHull = (i: number): void => {
    const m = pool[i];
    const h = hulls[i];
    h.visible = m.visible && outlineWidth > 0;
    if (!h.visible) return;
    const p = m.position;
    const dx = p.x - EYE.x;
    const dy = p.y - EYE.y;
    const dz = p.z - EYE.z;
    h.position.copy(p);
    h.scale.setScalar(outlineScale(m.scale.x, outlineWidth, Math.sqrt(dx * dx + dy * dy + dz * dz), pxToWorld));
  };
  const placeHulls = (): void => {
    for (let i = 0; i < POOL; i++) placeHull(i);
  };
  const updatePxToWorld = (): void => {
    pxToWorld = pxToWorldOf(camera.fov, canvas.clientHeight);
    placeHulls();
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
    scene.add(m);
    pops.push(m);
    popMats.push(mat);
  }

  const updatePops = (now: number): void => {
    for (let i = 0; i < POP_POOL; i++) {
      const m = pops[i];
      if (!hitEffect || !popTimes.live(i, now)) {
        m.visible = false;
        continue;
      }
      const age = popTimes.age(i, now);
      m.visible = true;
      m.scale.setScalar(popR[i] * popScale(age));
      popMats[i].opacity = popOpacity(age);
    }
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
    for (let i = 0; i < POOL; i++) {
      const m = pool[i];
      if (m.material === litMat) lit++;
      else if (m.material === flatMat) flats++;
      if (m.visible) targets++;
      if (hulls[i].visible) shownHulls++;
    }
    drawn.targetMaterial = lit === POOL ? 'lit' : flats === POOL ? 'flat' : 'mixed';
    drawn.visibleTargets = targets;
    drawn.visibleHulls = shownHulls;
    let shownPops = 0;
    for (let i = 0; i < POP_POOL; i++) if (pops[i].visible) shownPops++;
    drawn.popsVisible = shownPops;
  };

  /**
   * Draws every material a run can show once before the run, not on first use: a hit ring first
   * drawn mid-run stalled that frame about 230 ms in Chromium (shader compile and link; slower under
   * ANGLE on Windows), and `renderer.compile` alone did not help, since the browser finishes the work
   * at the first real draw. One lit target, one flat target, an outline and a ring are put in view
   * and drawn into a single pixel (scissor), then everything is put back. Once per arena.
   */
  let warmed = false;
  const warm = (): void => {
    if (warmed) return;
    warmed = true;
    const t0 = pool[0];
    const t1 = pool[1];
    const h = hulls[0];
    const p = pops[0];
    const show = [t0, t1, h, p];
    const visible = show.map((o) => o.visible);
    const pos = show.map((o) => o.position.clone());
    const scale = show.map((o) => o.scale.clone());
    const quat = p.quaternion.clone();
    const mats = [t0.material, t1.material];
    const rot = camera.rotation.clone();
    t0.material = litMat;
    t1.material = flatMat;
    for (const o of show) {
      o.visible = true;
      o.position.set(EYE.x, EYE.y, EYE.z - 10);
      o.scale.setScalar(0.5);
    }
    h.scale.setScalar(0.55);
    p.lookAt(EYE.x, EYE.y, EYE.z);
    camera.rotation.set(0, 0, 0);
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, 1, 1);
    renderer.render(scene, camera);
    renderer.setScissorTest(false);
    camera.rotation.copy(rot);
    t0.material = mats[0];
    t1.material = mats[1];
    for (let i = 0; i < show.length; i++) {
      show[i].visible = visible[i];
      show[i].position.copy(pos[i]);
      show[i].scale.copy(scale[i]);
    }
    p.quaternion.copy(quat);
  };

  return {
    setDisplay(d) {
      warm();
      paint(litMat.color, d.target);
      paint(flatMat.color, d.target);
      for (let i = 0; i < POP_POOL; i++) paint(popMats[i].color, d.target);
      const targetMat = d.flat ? flatMat : litMat;
      for (let i = 0; i < POOL; i++) pool[i].material = targetMat;
      if (d.outline) paint(hullMat.color, d.outline.colour);
      outlineWidth = d.outline ? d.outline.width : 0;
      placeHulls();
      hitEffect = d.hitEffect;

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
    pop(x, y, z, r) {
      if (!hitEffect) return;
      const i = popTimes.claim(popNow());
      popR[i] = r;
      const m = pops[i];
      m.position.set(x, y, z);
      m.lookAt(EYE.x, EYE.y, EYE.z);
      hooks.onPop?.();
    },
    setTargets(targets) {
      // Allocation-free; the radius is applied every call since it varies by drill and parameters.
      for (let i = 0; i < POOL; i++) {
        const m = pool[i];
        const t = i < targets.length ? targets[i] : undefined;
        if (t === undefined) {
          m.visible = false;
          hulls[i].visible = false;
          continue;
        }
        m.visible = true;
        m.position.set(t.x, t.y, t.z);
        m.scale.setScalar(t.r);
        placeHull(i);
      }
      report();
    },
    render(aim) {
      camera.rotation.set(aim.pitch * DEG, aim.yaw * DEG, 0);
      updatePops(popNow());
      report();
      if (gpuTimer) gpuTimer.begin(performance.now());
      renderer.render(scene, camera);
      if (gpuTimer) gpuTimer.end();
    },
    resize() {
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      const { w, h } = renderSize(cssW, cssH, window.devicePixelRatio || 1);
      renderer.setSize(w, h, false);
      camera.aspect = aspectOf(cssW, cssH);
      camera.updateProjectionMatrix();
      updatePxToWorld();
    },
    setVerticalFov(deg) {
      camera.fov = deg;
      camera.updateProjectionMatrix();
      updatePxToWorld();
    },
    setMarker(visible) {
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
    dispose() {
      gpuTimer?.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
}
