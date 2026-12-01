import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';

interface Track {
  body: RAPIER.RigidBody;
  object: THREE.Object3D;
  prevP: THREE.Vector3;
  currP: THREE.Vector3;
  prevQ: THREE.Quaternion;
  currQ: THREE.Quaternion;
  offset: THREE.Vector3;
  rotate: boolean;
}

/**
 * Physics runs at a fixed 60 Hz; the screen may refresh at 30, 144 or 240 Hz.
 * This keeps the last two simulated poses of each tracked body and draws a blend between them,
 * so motion is smooth at any refresh rate without changing the simulation.
 */
export class Interpolator {
  private readonly tracks: Track[] = [];

  add(body: RAPIER.RigidBody, object: THREE.Object3D, opts: { offset?: THREE.Vector3; rotate?: boolean } = {}): void {
    const t = body.translation();
    const r = body.rotation();
    const p = new THREE.Vector3(t.x, t.y, t.z);
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    this.tracks.push({ body, object, prevP: p.clone(), currP: p, prevQ: q.clone(), currQ: q, offset: opts.offset ?? new THREE.Vector3(), rotate: opts.rotate ?? true });
  }

  /** Call after every fixed physics step. */
  capture(): void {
    for (const k of this.tracks) {
      k.prevP.copy(k.currP);
      k.prevQ.copy(k.currQ);
      const t = k.body.translation();
      const r = k.body.rotation();
      k.currP.set(t.x, t.y, t.z);
      k.currQ.set(r.x, r.y, r.z, r.w);
    }
  }

  /** Snap (no blend) after teleports. */
  snap(): void {
    this.capture();
    for (const k of this.tracks) {
      k.prevP.copy(k.currP);
      k.prevQ.copy(k.currQ);
    }
  }

  /** Call once per rendered frame. */
  apply(alpha: number): void {
    for (const k of this.tracks) {
      k.object.position.lerpVectors(k.prevP, k.currP, alpha).add(k.offset);
      if (k.rotate) k.object.quaternion.slerpQuaternions(k.prevQ, k.currQ, alpha);
    }
  }
}
