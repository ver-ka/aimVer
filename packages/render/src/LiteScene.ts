import * as THREE from "three";

// The `/sens` route needs correct perspective projection, locked FOV and
// yaw/pitch camera math, but almost no scene — this is that lite variant,
// deliberately independent of the trainer/editor renderer so `/sens` never
// pulls in those chunks.

const TARGET_DISTANCE = 10;
const TARGET_ANGULAR_RADIUS_DEG = 1.5;
const REFERENCE_ANGULAR_RADIUS_DEG = 0.6;

/** A "+" reticle with a gap at the center, drawn to a canvas and used as a billboard sprite. */
function createCrosshairTexture(colorCss: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const gap = size * 0.14;
  const armLength = size * 0.32;
  const thickness = size * 0.07;

  ctx.strokeStyle = colorCss;
  ctx.lineWidth = thickness;
  ctx.lineCap = "round";

  ctx.beginPath();
  ctx.moveTo(center, center - gap - armLength);
  ctx.lineTo(center, center - gap);
  ctx.moveTo(center, center + gap);
  ctx.lineTo(center, center + gap + armLength);
  ctx.moveTo(center - gap - armLength, center);
  ctx.lineTo(center - gap, center);
  ctx.moveTo(center + gap, center);
  ctx.lineTo(center + gap + armLength, center);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export class LiteScene {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private targetMesh: THREE.Mesh;
  private referenceSprite: THREE.Sprite;
  private referenceTexture: THREE.CanvasTexture;
  private targetDir = new THREE.Vector3(0, 0, -1);

  private floorGrid: THREE.GridHelper;

  constructor(canvas: HTMLCanvasElement, fovDeg: number) {
    this.camera = new THREE.PerspectiveCamera(fovDeg, 1, 0.05, 400);
    this.camera.rotation.order = "YXZ";

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setClearColor(0x0b0c0f, 1);

    // Fog matches the clear color so the grid recedes into the void
    // instead of hard-clipping at the far plane — keeps the "pitch black
    // void" gone without turning it into a busy environment.
    this.scene.fog = new THREE.Fog(0x0b0c0f, 15, 140);

    // A single floor grid, dim and minimal — just enough for depth/motion
    // parallax cues while flicking, monkeytype-style restraint rather than
    // a full environment.
    this.floorGrid = new THREE.GridHelper(500, 100, 0x2a2f3a, 0x1a1e26);
    this.floorGrid.position.y = -1.6;
    this.scene.add(this.floorGrid);

    const targetRadius = TARGET_DISTANCE * Math.tan((TARGET_ANGULAR_RADIUS_DEG * Math.PI) / 180);
    this.targetMesh = new THREE.Mesh(
      new THREE.SphereGeometry(targetRadius, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0xff4d4d, fog: false }),
    );
    this.targetMesh.visible = false;
    this.scene.add(this.targetMesh);

    const refDiameter = 2 * TARGET_DISTANCE * Math.tan((REFERENCE_ANGULAR_RADIUS_DEG * Math.PI) / 180);
    this.referenceTexture = createCrosshairTexture("#7dd3fc");
    this.referenceSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.referenceTexture, transparent: true, depthTest: false, fog: false }),
    );
    this.referenceSprite.scale.set(refDiameter, refDiameter, 1);
    this.referenceSprite.position.set(0, 0, -TARGET_DISTANCE);
    this.referenceSprite.visible = true;
    this.scene.add(this.referenceSprite);
  }

  setFov(fovDeg: number): void {
    this.camera.fov = fovDeg;
    this.camera.updateProjectionMatrix();
  }

  resize(widthPx: number, heightPx: number): void {
    this.renderer.setSize(widthPx, heightPx, false);
    this.camera.aspect = widthPx / heightPx;
    this.camera.updateProjectionMatrix();
  }

  /** Absolute camera orientation, in degrees, relative to the world -Z reference axis. */
  setOrientationDeg(yawDeg: number, pitchDeg: number): void {
    const clampedPitch = Math.max(-89, Math.min(89, pitchDeg));
    this.camera.rotation.set((clampedPitch * Math.PI) / 180, (yawDeg * Math.PI) / 180, 0, "YXZ");
  }

  showReferenceDot(visible: boolean): void {
    this.referenceSprite.visible = visible;
  }

  /** Spawn the target at (thetaDeg * ux, thetaDeg * uy) offset from the world reference axis. */
  spawnTarget(thetaDeg: number, ux: number, uy: number): void {
    const yawRad = (thetaDeg * ux * Math.PI) / 180;
    const pitchRad = (thetaDeg * uy * Math.PI) / 180;
    this.targetDir.set(0, 0, -1).applyEuler(new THREE.Euler(pitchRad, yawRad, 0, "YXZ"));
    this.targetMesh.position.copy(this.targetDir).multiplyScalar(TARGET_DISTANCE);
    this.targetMesh.visible = true;
  }

  hideTarget(): void {
    this.targetMesh.visible = false;
  }

  /** Angular distance in degrees between the current camera forward and the target center. */
  angularErrorToTargetDeg(): number {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const toTarget = this.targetMesh.position.clone().normalize();
    const cos = Math.max(-1, Math.min(1, forward.dot(toTarget)));
    return (Math.acos(cos) * 180) / Math.PI;
  }

  isTargetHit(): boolean {
    return this.targetMesh.visible && this.angularErrorToTargetDeg() <= TARGET_ANGULAR_RADIUS_DEG;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.targetMesh.geometry.dispose();
    (this.targetMesh.material as THREE.Material).dispose();
    this.referenceSprite.material.dispose();
    this.referenceTexture.dispose();
    this.floorGrid.geometry.dispose();
    (this.floorGrid.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
