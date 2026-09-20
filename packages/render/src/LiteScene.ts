import * as THREE from "three";
import { TARGET_ANGULAR_RADIUS_DEG } from "@sens/sim";

// The `/sens` route needs correct perspective projection, locked FOV and
// yaw/pitch camera math, but almost no scene — this is that lite variant,
// deliberately independent of the trainer/editor renderer so `/sens` never
// pulls in those chunks.

const TARGET_DISTANCE = 10;
const REFERENCE_ANGULAR_RADIUS_DEG = 0.6;
const SPAWN_POP_MS = 140;

/** Overshoots past 1 then settles — a "pop," not a linear grow. */
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = t - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

/** A soft-edged filled dot, drawn to a canvas and used as a billboard sprite. */
function createDotTexture(colorCss: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const radius = size * 0.28;

  const gradient = ctx.createRadialGradient(center, center, 0, center, center, radius);
  gradient.addColorStop(0, colorCss);
  gradient.addColorStop(0.7, colorCss);
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.fill();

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
  private targetSpawnTime = 0;
  private audioCtx: AudioContext | null = null;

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
    this.referenceTexture = createDotTexture("#ffffff");
    this.referenceSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.referenceTexture, transparent: true, fog: false }),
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

  // The reference marker and the target are never meant to be on screen
  // together — enforced here, not just by caller ordering, so the two
  // can't ever visibly collide regardless of how a caller sequences calls.
  showReferenceDot(visible: boolean): void {
    const wasVisible = this.referenceSprite.visible;
    this.referenceSprite.visible = visible;
    if (visible) {
      this.targetMesh.visible = false;
      if (!wasVisible) this.playSpawnChime(440, this.referenceSprite.position);
    }
  }

  /**
   * Spawn the target at (thetaDeg * ux, thetaDeg * uy) offset from the world
   * reference axis. Where it spawns stays fully random — this only makes
   * the moment it spawns easier to notice (a pop-in and a chime), via cues
   * that work regardless of where on screen it lands.
   */
  spawnTarget(thetaDeg: number, ux: number, uy: number): void {
    const yawRad = (thetaDeg * ux * Math.PI) / 180;
    const pitchRad = (thetaDeg * uy * Math.PI) / 180;
    this.targetDir.set(0, 0, -1).applyEuler(new THREE.Euler(pitchRad, yawRad, 0, "YXZ"));
    this.targetMesh.position.copy(this.targetDir).multiplyScalar(TARGET_DISTANCE);
    this.targetMesh.scale.setScalar(0.15);
    this.targetMesh.visible = true;
    this.referenceSprite.visible = false;
    this.targetSpawnTime = performance.now();
    this.playSpawnChime(880, this.targetMesh.position);
  }

  /** How far right (+1) or left (-1) `worldPos` is relative to the camera's current facing. */
  private panFor(worldPos: THREE.Vector3): number {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const toSource = worldPos.clone().sub(this.camera.position).normalize();
    return Math.max(-1, Math.min(1, toSource.dot(right)));
  }

  /**
   * A quick sine blip — 880Hz for the target, a lower 440Hz for the
   * reference dot so the two are distinguishable by ear. Panned left/right
   * based on the source's actual direction relative to the current view.
   * Deliberately reveals direction by design (left/right only — elevation
   * isn't something humans localize well by ear anyway, so this skips full
   * 3D/HRTF audio rather than half-implementing it).
   */
  private playSpawnChime(frequencyHz: number, worldPos: THREE.Vector3): void {
    try {
      if (!this.audioCtx) this.audioCtx = new AudioContext();
      const ctx = this.audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const panner = ctx.createStereoPanner();
      osc.type = "sine";
      osc.frequency.value = frequencyHz;
      panner.pan.value = this.panFor(worldPos);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
      osc.connect(gain).connect(panner).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.1);
    } catch {
      // Audio unavailable/blocked — non-critical, the visual pop still lands.
    }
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
    if (this.targetMesh.visible) {
      const elapsed = performance.now() - this.targetSpawnTime;
      const t = Math.min(1, elapsed / SPAWN_POP_MS);
      this.targetMesh.scale.setScalar(t < 1 ? Math.max(0, easeOutBack(t)) : 1);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.targetMesh.geometry.dispose();
    (this.targetMesh.material as THREE.Material).dispose();
    this.referenceSprite.material.dispose();
    this.referenceTexture.dispose();
    this.floorGrid.geometry.dispose();
    (this.floorGrid.material as THREE.Material).dispose();
    this.audioCtx?.close();
    this.renderer.dispose();
  }
}
