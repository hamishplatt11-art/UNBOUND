import * as THREE from 'three';
import { CHAIN } from '../core/config';

/** One forged oval link: a round wire bent into a stadium, long axis along local Z. */
export function linkGeometry(wire = CHAIN.linkWire, innerR = CHAIN.linkInnerRadius, straight = CHAIN.linkStraight): THREE.BufferGeometry {
  const r = innerR + wire; // centre-line radius of the bends
  const half = straight / 2;
  class Stadium extends THREE.Curve<THREE.Vector3> {
    constructor() {
      super();
    }
    getPoint(u: number, target = new THREE.Vector3()): THREE.Vector3 {
      // Perimeter split into two arcs and two straights.
      const arc = Math.PI * r;
      const total = 2 * arc + 2 * straight;
      let d = u * total;
      if (d < straight) return target.set(r, 0, -half + d);
      d -= straight;
      if (d < arc) {
        const a = d / r;
        return target.set(Math.cos(a) * r, 0, half + Math.sin(a) * r);
      }
      d -= arc;
      if (d < straight) return target.set(-r, 0, half - d);
      d -= straight;
      const a = Math.PI + d / r;
      return target.set(Math.cos(a) * r, 0, -half + Math.sin(a) * r);
    }
  }
  const g = new THREE.TubeGeometry(new Stadium(), 40, wire, 8, true);
  return g;
}

/** Distance between consecutive link centres when the chain is pulled straight. */
export const LINK_PITCH = 2 * CHAIN.linkInnerRadius + CHAIN.linkStraight;

/**
 * Renders a chain as interlocking 3D links laid along a smooth curve through the physics
 * joint points, alternating 90° so each link threads through its neighbours. One instanced
 * draw call per chain. The frame is parallel-transported along the curve so links never
 * flip or twist unnaturally.
 */
export class ChainVisual {
  readonly mesh: THREE.InstancedMesh;
  readonly count: number;
  private readonly curve: THREE.CatmullRomCurve3;
  private readonly ctrl: THREE.Vector3[];
  private readonly m = new THREE.Matrix4();
  private readonly t = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly prevN = new THREE.Vector3(1, 0, 0);
  private readonly samples: THREE.Vector3[];

  constructor(length: number, controlPoints: number, material: THREE.Material, geometry?: THREE.BufferGeometry) {
    this.count = Math.max(2, Math.round(length / LINK_PITCH));
    this.mesh = new THREE.InstancedMesh(geometry ?? linkGeometry(), material, this.count);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.ctrl = Array.from({ length: controlPoints }, () => new THREE.Vector3());
    this.curve = new THREE.CatmullRomCurve3(this.ctrl, false, 'centripetal');
    this.samples = Array.from({ length: this.count + 1 }, () => new THREE.Vector3());
  }

  /** Lay the links along the given points (start → end). */
  update(points: ArrayLike<{ x: number; y: number; z: number }>): void {
    for (let i = 0; i < this.ctrl.length; i++) {
      const p = points[i];
      this.ctrl[i].set(p.x, p.y, p.z);
    }
    this.curve.updateArcLengths();
    const pts = this.curve.getSpacedPoints(this.count);
    for (let i = 0; i <= this.count; i++) this.samples[i].copy(pts[i]);

    // Seed the transported normal perpendicular to the first tangent.
    this.t.subVectors(this.samples[1], this.samples[0]).normalize();
    if (Math.abs(this.prevN.dot(this.t)) > 0.95) this.prevN.set(0, 1, 0);
    this.n.copy(this.prevN).addScaledVector(this.t, -this.prevN.dot(this.t)).normalize();
    this.prevN.copy(this.n);

    const pos = new THREE.Vector3();
    for (let i = 0; i < this.count; i++) {
      const a = this.samples[i];
      const c = this.samples[i + 1];
      pos.addVectors(a, c).multiplyScalar(0.5);
      this.t.subVectors(c, a);
      const len = this.t.length();
      if (len < 1e-6) this.t.set(0, -1, 0);
      else this.t.multiplyScalar(1 / len);
      // Parallel transport: remove the tangent component from the previous normal.
      this.n.addScaledVector(this.t, -this.n.dot(this.t));
      if (this.n.lengthSq() < 1e-8) this.n.set(1, 0, 0).addScaledVector(this.t, -this.t.x);
      this.n.normalize();
      this.b.crossVectors(this.t, this.n);
      if (i % 2 === 0) this.m.makeBasis(this.n, this.b, this.t);
      else this.m.makeBasis(this.b, this.n.clone().negate(), this.t);
      this.m.setPosition(pos);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
