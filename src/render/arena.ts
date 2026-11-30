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
import { EYE, type Aim, type Target } from '../sim';
import { theme } from '../theme';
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
  dispose(): void;
}

/** Target meshes: the most live targets any drill's parameters allow (12). Targets beyond it are not drawn. */
const POOL = 12;
/** Ring thickness as a share of its outer radius. */
const POP_INNER = 0.78;
const DEG = Math.PI / 180;
const WALL_Z = -18;
// Low block colours from the approved spike; not theme tokens.
const BLOCK = '#3b4048';
const BLOCK2 = '#4b5263';

// x, y, z, w, h, d, colour
const BLOCKS: readonly (readonly [number, number, number, number, number, number, string])[] = [
  [-8, 3, -5, 1.2, 6, 1.2, BLOCK],
  [8, 3, -5, 1.2, 6, 1.2, BLOCK],
  [-8, 3, -11, 1.2, 6, 1.2, BLOCK],
  [8, 3, -11, 1.2, 6, 1.2, BLOCK],
  [-8, 3, -17, 1.2, 6, 1.2, BLOCK],
  [8, 3, -17, 1.2, 6, 1.2, BLOCK],
  [-4.5, 0.5, -8, 2, 1, 2, BLOCK2],
  [5, 0.75, -12, 1.5, 1.5, 1.5, BLOCK2],
  [-2, 0.35, -15, 3, 0.7, 1.4, BLOCK2],
];

export function createArena(canvas: HTMLCanvasElement): Arena {
  const renderer = new WebGLRenderer({
    canvas,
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
    dispose() {
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
}
