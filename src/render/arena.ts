import {
  BoxGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Fog,
  GridHelper,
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
import { BLOCKS } from './blocks';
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
  dispose(): void;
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

export function createArena(canvas: HTMLCanvasElement): Arena {
  const context = lowLatencyContext(canvas);
  const renderer = new WebGLRenderer({
    canvas,
    ...(context ? { context } : {}),
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);

  const scene = new Scene();
  scene.background = new Color(theme.bg2);
  scene.fog = new Fog(theme.bg2, 22, 60);

  const camera = new PerspectiveCamera(70.53, 1, 0.1, 100);
  camera.rotation.order = 'YXZ';
  camera.position.set(EYE.x, EYE.y, EYE.z);

  scene.add(new HemisphereLight(theme.hi, theme.bg2, 1.5));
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

  // floor + grid
  const floor = new Mesh(own(new PlaneGeometry(60, 60)), flat(theme.bg));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const grid = new GridHelper(60, 30, theme.line, theme.line);
  grid.position.y = 0.01;
  scene.add(grid);
  own(grid.geometry);
  own(grid.material as LineBasicMaterial);

  // back wall with grid, framed in blue
  const wall = new Mesh(own(new PlaneGeometry(24, 9)), flat(theme.bg));
  wall.position.set(0, 4.5, WALL_Z);
  scene.add(wall);
  const wallGrid = new GridHelper(24, 12, theme.line, theme.line);
  wallGrid.rotation.x = Math.PI / 2;
  wallGrid.position.set(0, 4.5, WALL_Z + 0.02);
  wallGrid.scale.z = 9 / 24;
  scene.add(wallGrid);
  own(wallGrid.geometry);
  own(wallGrid.material as LineBasicMaterial);
  const planeGeo = own(new PlaneGeometry(10.4, 5.6));
  const frame = new LineSegments(
    own(new EdgesGeometry(planeGeo)),
    own(new LineBasicMaterial({ color: theme.blue })),
  );
  frame.position.set(0, 2.85, WALL_Z + 0.04);
  scene.add(frame);

  // turn check marker: straight ahead of the eye at rest, floor to wall top, unlit; hidden until asked for
  const marker = new Mesh(own(new PlaneGeometry(MARKER_W, 9)), own(new MeshBasicMaterial({ color: theme.blue })));
  marker.position.set(EYE.x, 4.5, WALL_Z + 0.06);
  marker.visible = false;
  scene.add(marker);

  // pillars and blocks
  for (const [x, y, z, w, h, d, col] of BLOCKS) {
    const m = new Mesh(own(new BoxGeometry(w, h, d)), flat(col));
    m.position.set(x, y, z);
    scene.add(m);
  }

  // target pool: unit sphere scaled by r, smooth-shaded
  const targetGeo = own(new SphereGeometry(1, 48, 32));
  const targetMat = own(new MeshLambertMaterial({ color: theme.red }));
  const pool: Mesh[] = [];
  for (let i = 0; i < POOL; i++) {
    const m = new Mesh(targetGeo, targetMat);
    m.visible = false;
    scene.add(m);
    pool.push(m);
  }

  // hit pops: flat rings facing the eye, each with its own material for its own opacity
  const popGeo = own(new RingGeometry(POP_INNER, 1, 48));
  const popTimes = new PopTimes(POP_POOL);
  const popR = new Float64Array(POP_POOL);
  const pops: Mesh[] = [];
  const popMats: MeshBasicMaterial[] = [];
  for (let i = 0; i < POP_POOL; i++) {
    const mat = own(new MeshBasicMaterial({ color: theme.hi, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide }));
    const m = new Mesh(popGeo, mat);
    m.visible = false;
    scene.add(m);
    pops.push(m);
    popMats.push(mat);
  }

  const updatePops = (now: number): void => {
    for (let i = 0; i < POP_POOL; i++) {
      const m = pops[i];
      if (!popTimes.live(i, now)) {
        m.visible = false;
        continue;
      }
      const age = popTimes.age(i, now);
      m.visible = true;
      m.scale.setScalar(popR[i] * popScale(age));
      popMats[i].opacity = popOpacity(age);
    }
  };

  return {
    pop(x, y, z, r) {
      const i = popTimes.claim(performance.now());
      popR[i] = r;
      const m = pops[i];
      m.position.set(x, y, z);
      m.lookAt(EYE.x, EYE.y, EYE.z);
    },
    setTargets(targets) {
      // Allocation-free; the radius is applied every call since it varies by drill and parameters.
      for (let i = 0; i < POOL; i++) {
        const m = pool[i];
        const t = i < targets.length ? targets[i] : undefined;
        if (t === undefined) {
          m.visible = false;
          continue;
        }
        m.visible = true;
        m.position.set(t.x, t.y, t.z);
        m.scale.setScalar(t.r);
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
