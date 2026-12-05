import * as THREE from 'three';
import { CAMERA } from '../core/config';
import { Groups, type PhysicsWorld } from '../physics/PhysicsWorld';

/**
 * Orbit camera behind and above the player.
 * - Mouse / right stick rotate it freely; the wheel zooms smoothly.
 * - A sphere is cast from the look target to the desired position against level geometry so the
 *   camera never passes through walls; it pulls in instantly and eases back out.
 * - In shared mode it frames several players at once and backs off as they spread out.
 */
export class ThirdPersonCamera {
  readonly camera: THREE.PerspectiveCamera;
  yaw = Math.PI; // looking toward +Z
  pitch = -0.28;
  private distance: number = CAMERA.distance;
  private wantDistance: number = CAMERA.distance;
  private actualDistance: number = CAMERA.distance;
  private readonly target = new THREE.Vector3();
  private readonly smoothTarget = new THREE.Vector3();
  private initialised = false;
  /** Physics world used for camera collision (swapped when a level loads). */
  pw: PhysicsWorld;
  private readonly probe;
  private shake = 0;

  constructor(pw: PhysicsWorld, aspect: number) {
    this.pw = pw;
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, aspect, 0.05, 600);
    this.probe = new pw.R.Ball(0.18);
  }

  set fov(v: number) {
    this.camera.fov = v;
    this.camera.updateProjectionMatrix();
  }

  look(dx: number, dy: number, zoomSteps: number): void {
    this.yaw -= dx;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy, CAMERA.minPitch, CAMERA.maxPitch);
    if (zoomSteps) this.wantDistance = THREE.MathUtils.clamp(this.wantDistance + zoomSteps * 0.45, CAMERA.minDistance, CAMERA.maxDistance);
  }

  /** Forward and right vectors on the ground plane (for camera-relative movement). */
  basis(): { fx: number; fz: number; rx: number; rz: number } {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    return { fx, fz, rx: -fz, rz: fx };
  }

  addShake(amount: number): void {
    this.shake = Math.min(0.35, this.shake + amount);
  }

  /** `focus` are the players to keep in view; the first one is the camera's owner. */
  update(dt: number, focus: THREE.Vector3[], shared: boolean): void {
    const k = (r: number) => 1 - Math.exp(-r * dt);
    // Look target: owner (or the group centre), at chest height.
    if (shared && focus.length > 1) {
      this.target.set(0, 0, 0);
      for (const f of focus) this.target.add(f);
      this.target.multiplyScalar(1 / focus.length);
      let spread = 0;
      for (const f of focus) spread = Math.max(spread, f.distanceTo(this.target));
      this.distance = THREE.MathUtils.clamp(this.wantDistance + spread * 1.1, CAMERA.minDistance, CAMERA.maxDistance + 4);
    } else {
      this.target.copy(focus[0]);
      this.distance = this.wantDistance;
    }
    this.target.y += CAMERA.height;
    if (!this.initialised) {
      this.smoothTarget.copy(this.target);
      this.initialised = true;
    }
    // Follow tighter horizontally than vertically so jumps don't bounce the view.
    this.smoothTarget.x += (this.target.x - this.smoothTarget.x) * k(14);
    this.smoothTarget.z += (this.target.z - this.smoothTarget.z) * k(14);
    this.smoothTarget.y += (this.target.y - this.smoothTarget.y) * k(7);

    const cp = Math.cos(this.pitch);
    const dir = new THREE.Vector3(Math.sin(this.yaw) * cp, -Math.sin(this.pitch), Math.cos(this.yaw) * cp);

    // Collision: cast a small sphere from the target toward the camera.
    let allowed = this.distance;
    const hit = this.pw.world.castShape(this.smoothTarget, { x: 0, y: 0, z: 0, w: 1 }, dir, this.probe, 0, this.distance, true, undefined, Groups.queryWorld);
    if (hit) allowed = Math.max(0.35, hit.time_of_impact - 0.05);
    if (allowed < this.actualDistance) this.actualDistance = allowed; // snap in
    else this.actualDistance += (allowed - this.actualDistance) * k(3); // ease out

    this.camera.position.copy(this.smoothTarget).addScaledVector(dir, this.actualDistance);
    this.camera.lookAt(this.smoothTarget);
    if (this.shake > 0.001) {
      const s = this.shake * this.shake;
      this.camera.rotation.x += (Math.random() - 0.5) * s * 0.08;
      this.camera.rotation.y += (Math.random() - 0.5) * s * 0.08;
      this.shake *= Math.exp(-dt * 7);
    }
  }

  snap(): void {
    this.initialised = false;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
