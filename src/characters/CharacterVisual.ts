import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CHARACTER } from '../core/config';
import type { MaterialLibrary } from '../rendering/Materials';
import { CharacterAnimator, type AnimInput, type ClipMeta } from '../animation/CharacterAnimator';

/**
 * The rendered player: a skinned human model, its animation controller and the steel waist
 * restraint the chain is shackled to. Driven entirely by the physics body's state.
 */
export class CharacterVisual {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly animator: CharacterAnimator;
  private readonly ring = new THREE.Object3D();

  constructor(gltf: GLTF, mats: MaterialLibrary, tint: THREE.ColorRepresentation | null, modelYaw = 0, meta: Record<string, ClipMeta> = {}) {
    this.model = cloneSkinned(gltf.scene);
    // Some rigs are authored facing -Z; gameplay forward is +Z.
    this.model.rotation.y = modelYaw;
    // Normalise height to the gameplay capsule.
    this.model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.model);
    const h = box.max.y - box.min.y || 1;
    const s = CHARACTER.height / h;
    this.model.scale.multiplyScalar(s);
    this.model.position.y = -box.min.y * s;
    this.root.add(this.model);

    this.model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        if (tint !== null) {
          const mats2 = (Array.isArray(m.material) ? m.material : [m.material]).map((mm) => {
            const c = (mm as THREE.MeshStandardMaterial).clone();
            if (c.color) c.color.multiply(new THREE.Color(tint));
            return c;
          });
          m.material = Array.isArray(m.material) ? mats2 : mats2[0];
        }
      }
    });

    this.animator = new CharacterAnimator(this.model, gltf.animations, this.root, meta);
    this.buildRestraint(mats);
  }

  /** A riveted steel band around the hips with a forged D-ring the chain is shackled to. */
  private buildRestraint(mats: MaterialLibrary): void {
    const hips = this.animator.bones.hips;
    if (!hips) return;
    this.animator.poseRest();
    this.root.updateMatrixWorld(true);

    const steel = mats.pbr('rusty_metal_02', { envMapIntensity: 1.1, color: 0x8d8680 });
    const belt = new THREE.Group();
    const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.028, 10, 48), steel);
    band.rotation.x = Math.PI / 2;
    band.scale.set(0.185, 0.14, 1.6);
    belt.add(band);
    // Rivets
    const rivetGeo = new THREE.SphereGeometry(0.008, 6, 4);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const r = new THREE.Mesh(rivetGeo, steel);
      r.position.set(Math.sin(a) * 0.196, 0, Math.cos(a) * 0.15);
      belt.add(r);
    }
    // Front lock plate + D-ring.
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.025), steel);
    plate.position.set(0, 0, 0.158);
    belt.add(plate);
    const dring = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.008, 8, 20), steel);
    dring.position.set(0, -0.035, 0.172);
    belt.add(dring);
    this.ring.position.set(0, -0.06, 0.175);
    belt.add(this.ring);
    belt.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });

    // Place the belt at the hips in model space, then parent it to the hips bone so it follows
    // the pelvis through every animation without drifting.
    const hipsPos = hips.getWorldPosition(new THREE.Vector3());
    const desired = new THREE.Matrix4().compose(
      new THREE.Vector3(hipsPos.x, hipsPos.y - 0.03, hipsPos.z),
      this.root.quaternion,
      new THREE.Vector3(1, 1, 1),
    );
    const local = hips.matrixWorld.clone().invert().multiply(desired);
    belt.matrixAutoUpdate = false;
    belt.matrix.copy(local);
    hips.add(belt);
  }

  /** World position of the D-ring the visual chain hangs from. */
  ringWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.ring.getWorldPosition(out);
  }

  update(dt: number, feet: THREE.Vector3, input: AnimInput): void {
    this.root.position.copy(feet);
    this.root.rotation.set(0, input.facing, 0);
    this.animator.update(dt, input);
  }
}
