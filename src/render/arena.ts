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
import { EYE, PARAM_BOUNDS, type Aim, type Target } from '../sim';
import { theme } from '../theme';
import { BLOCKS, LOW, PILLAR } from './blocks';
import { deltaE2000 } from './colour';
import { THEMES, type ResolvedDisplay } from './display';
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
  dispose(): void;
}

/** Optional observers, for the browser tests. */
export interface ArenaHooks {
  /** Each `setDisplay`, with what it was given. */
  onDisplay?(d: ResolvedDisplay): void;
  /** Each pop that starts drawing. */
  onPop?(): void;
}

/** The outline hull's scale for a target of radius `r`: `width` (1-4) adds 4% of r a step. */
export function outlineScale(r: number, width: number): number {
  return r * (1 + 0.04 * width);
}

/** ΔE2000 below which the turn check marker's blue is lost against the walls. */
const MARKER_CONTRAST = 20;

/** The turn check marker's colour: its blue, or the map's accent where the blue would not stand out from the walls. */
export function markerColour(d: ResolvedDisplay): string {
  return deltaE2000(theme.blue, d.map.walls) < MARKER_CONTRAST ? d.map.accent : theme.blue;
}

/** Target meshes: the most live targets any drill's parameters allow. */
const POOL = Math.max(PARAM_BOUNDS.gridshot.live.max, PARAM_BOUNDS.precision.live.max);
/** Ring thickness as a share of its outer radius. */
const POP_INNER = 0.78;
const DEG = Math.PI / 180;
const WALL_Z = -18;
/** Turn check marker width in world units: about 0.2 degrees seen from the eye. */
const MARKER_W = 0.06;
/**
 * The WebGL2 context, asked for as a low-latency canvas: `desynchronized` lets Chromium present
 * frames without waiting on the page compositor where the platform allows it, and an opaque buffer
 * (alpha false) keeps that path open. The scene's background colour fills every frame. Null when
 * WebGL2 is unavailable; three then makes its own attempt and reports the failure as before.
 */
export function lowLatencyContext(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  try {
    return canvas.getContext('webgl2', {
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: true,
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
  const flat = (color: string) =>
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
  const wall = new Mesh(own(new PlaneGeometry(24, 9)), wallMat);
  wall.position.set(0, 4.5, WALL_Z);
  scene.add(wall);
  const [wallGrid, wallGridMat] = gridHelper(24, 12);
  wallGrid.rotation.x = Math.PI / 2;
  wallGrid.position.set(0, 4.5, WALL_Z + 0.02);
  wallGrid.scale.z = 9 / 24;
  scene.add(wallGrid);
  const planeGeo = own(new PlaneGeometry(10.4, 5.6));
  const frameMat = own(new LineBasicMaterial({ color: theme.blue }));
  const frame = new LineSegments(own(new EdgesGeometry(planeGeo)), frameMat);
  frame.position.set(0, 2.85, WALL_Z + 0.04);
  scene.add(frame);

  // turn check marker: straight ahead of the eye at rest, floor to wall top, unlit; hidden until asked for
  const markerMat = own(new MeshBasicMaterial({ color: theme.blue }));
  const marker = new Mesh(own(new PlaneGeometry(MARKER_W, 9)), markerMat);
  marker.position.set(EYE.x, 4.5, WALL_Z + 0.06);
  marker.visible = false;
  scene.add(marker);

  // pillars and blocks, one material per kind
  const scenery = new Group();
  const pillarMat = flat(PILLAR);
  const lowMat = flat(LOW);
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
  const placeHull = (i: number): void => {
    const m = pool[i];
    const h = hulls[i];
    h.visible = m.visible && outlineWidth > 0;
    if (!h.visible) return;
    h.position.copy(m.position);
    h.scale.setScalar(outlineScale(m.scale.x, outlineWidth));
  };
  let hitEffect = true;

  // hit pops: flat rings facing the eye, each with its own material for its own opacity
  const popGeo = own(new RingGeometry(POP_INNER, 1, 48));
  const popTimes = new PopTimes(POP_POOL);
  const popR = new Float64Array(POP_POOL);
  const pops: Mesh[] = [];
  const popMats: MeshBasicMaterial[] = [];
  for (let i = 0; i < POP_POOL; i++) {
    const mat = own(new MeshBasicMaterial({ color: theme.red, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide }));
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

  return {
    setDisplay(d) {
      paint(litMat.color, d.target);
      paint(flatMat.color, d.target);
      for (let i = 0; i < POP_POOL; i++) paint(popMats[i].color, d.target);
      const targetMat = d.flat ? flatMat : litMat;
      for (let i = 0; i < POOL; i++) pool[i].material = targetMat;
      if (d.outline) paint(hullMat.color, d.outline.colour);
      outlineWidth = d.outline ? d.outline.width : 0;
      for (let i = 0; i < POOL; i++) placeHull(i);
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
      hooks.onDisplay?.(d);
    },
    pop(x, y, z, r) {
      if (!hitEffect) return;
      const i = popTimes.claim(performance.now());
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
    },
    render(aim) {
      camera.rotation.set(aim.pitch * DEG, aim.yaw * DEG, 0);
      updatePops(performance.now());
      renderer.render(scene, camera);
    },
    resize() {
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      const { w, h } = renderSize(cssW, cssH, window.devicePixelRatio || 1);
      renderer.setSize(w, h, false);
      camera.aspect = aspectOf(cssW, cssH);
      camera.updateProjectionMatrix();
    },
    setVerticalFov(deg) {
      camera.fov = deg;
      camera.updateProjectionMatrix();
    },
    setMarker(visible) {
      marker.visible = visible;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
}
