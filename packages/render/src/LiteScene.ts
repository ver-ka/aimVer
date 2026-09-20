import * as THREE from "three";

// The `/sens` route needs correct perspective projection, locked FOV and
// yaw/pitch camera math, but almost no scene — this is that lite variant,
// deliberately independent of the trainer/editor renderer so `/sens` never
// pulls in those chunks.

const TARGET_DISTANCE = 10;
const TARGET_ANGULAR_RADIUS_DEG = 1.5;
const REFERENCE_ANGULAR_RADIUS_DEG = 0.4;

export class LiteScene {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private targetMesh: THREE.Mesh;
  private referenceMesh: THREE.Mesh;
  private targetDir = new THREE.Vector3(0, 0, -1);

  constructor(canvas: HTMLCanvasElement, fovDeg: number) {
    this.camera = new THREE.PerspectiveCamera(fovDeg, 1, 0.05, 100);
    this.camera.rotation.order = "YXZ";

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setClearColor(0x0b0c0f, 1);

    const targetRadius = TARGET_DISTANCE * Math.tan((TARGET_ANGULAR_RADIUS_DEG * Math.PI) / 180);
    this.targetMesh = new THREE.Mesh(
      new THREE.SphereGeometry(targetRadius, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0xff4d4d }),
    );
    this.targetMesh.visible = false;
    this.scene.add(this.targetMesh);

    const refRadius = TARGET_DISTANCE * Math.tan((REFERENCE_ANGULAR_RADIUS_DEG * Math.PI) / 180);
    this.referenceMesh = new THREE.Mesh(
      new THREE.SphereGeometry(refRadius, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x7dd3fc }),
    );
    this.referenceMesh.position.set(0, 0, -TARGET_DISTANCE);
    this.referenceMesh.visible = true;
    this.scene.add(this.referenceMesh);

    const ambient = new THREE.AmbientLight(0xffffff, 1);
    this.scene.add(ambient);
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
    this.referenceMesh.visible = visible;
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
    this.referenceMesh.geometry.dispose();
    (this.referenceMesh.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
