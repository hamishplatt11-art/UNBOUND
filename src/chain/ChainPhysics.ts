import type RAPIER from '@dimforge/rapier3d-compat';
import { CHAIN } from '../core/config';
import type { CharacterBody } from '../characters/CharacterBody';
import { Groups, type PhysicsWorld } from '../physics/PhysicsWorld';

/** Toggled by tests to compare stability. */
export let CHAIN_CCD = false;
export function setChainCcd(v: boolean): void {
  CHAIN_CCD = v;
}

type V3 = { x: number; y: number; z: number };

/**
 * The physical chain between two players.
 *
 * Two layers work together:
 * 1. A chain of capsule rigid bodies joined by ball joints. These collide with the level, so the
 *    chain drapes over edges, hangs under gravity and wraps around pillars.
 * 2. A rope joint directly between the two waist anchors with the chain's full length. Characters
 *    weigh ~70 kg and a segment ~1.3 kg; pushing a 70 kg load through a series of light bodies is
 *    what makes naive chains stretch and explode, so the rope joint carries the straight-line load
 *    between the equal-mass bodies and guarantees the chain can never exceed its length.
 *
 * When the chain is wrapped around something, the path through the segments is longer than the
 * straight line, so the segments go taut first and transmit the pull around the obstacle.
 */
export class ChainPhysics {
  readonly a: CharacterBody;
  readonly b: CharacterBody;
  readonly segments: RAPIER.RigidBody[] = [];
  readonly segLen: number;
  readonly length: number;
  private readonly pw: PhysicsWorld;
  private readonly joints: RAPIER.ImpulseJoint[] = [];
  private rope!: RAPIER.ImpulseJoint;
  private readonly anchor: V3 = { x: 0, y: CHAIN.waistOffset, z: 0 };

  constructor(pw: PhysicsWorld, a: CharacterBody, b: CharacterBody, length: number = CHAIN.length) {
    this.pw = pw;
    this.a = a;
    this.b = b;
    this.length = length;
    this.segLen = length / CHAIN.segments;
    this.build();
  }

  private build(): void {
    const { R, world } = this.pw;
    const half = this.segLen / 2;
    const r = CHAIN.segmentRadius;
    const capHalf = Math.max(0.001, half - r);
    const volume = Math.PI * r * r * 2 * capHalf + (4 / 3) * Math.PI * r ** 3;
    const pts = this.restPath();

    for (let i = 0; i < CHAIN.segments; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2, z: (p0.z + p1.z) / 2 };
      const body = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(mid.x, mid.y, mid.z)
          .setRotation(alignY(p0, p1))
          .setLinearDamping(CHAIN.linearDamping)
          .setAngularDamping(CHAIN.angularDamping)
          .setCcdEnabled(CHAIN_CCD)
          .setCanSleep(false),
      );
      world.createCollider(
        R.ColliderDesc.capsule(capHalf, r)
          .setDensity(CHAIN.segmentMass / volume)
          .setFriction(CHAIN.friction)
          .setRestitution(0.05)
          .setCollisionGroups(Groups.chain),
        body,
      );
      this.segments.push(body);
    }

    const up = { x: 0, y: half, z: 0 };
    const down = { x: 0, y: -half, z: 0 };
    this.joints.push(this.joint(this.a.body, this.anchor, this.segments[0], down));
    for (let i = 0; i < this.segments.length - 1; i++) {
      this.joints.push(this.joint(this.segments[i], up, this.segments[i + 1], down));
    }
    this.joints.push(this.joint(this.segments[this.segments.length - 1], up, this.b.body, this.anchor));

    this.rope = world.createImpulseJoint(R.JointData.rope(this.length, this.anchor, this.anchor), this.a.body, this.b.body, true);
    this.rope.setContactsEnabled(true);
  }

  private joint(b1: RAPIER.RigidBody, a1: V3, b2: RAPIER.RigidBody, a2: V3): RAPIER.ImpulseJoint {
    const j = this.pw.world.createImpulseJoint(this.pw.R.JointData.spherical(a1, a2), b1, b2, true);
    j.setContactsEnabled(false);
    return j;
  }

  /** World position of a player's waist anchor. */
  anchorOf(c: CharacterBody): V3 {
    const t = c.body.translation();
    return { x: t.x + this.anchor.x, y: t.y + this.anchor.y, z: t.z + this.anchor.z };
  }

  /**
   * A resting path of exactly `length` between the two anchors: a symmetric V that sags
   * below the midpoint. Used at spawn and on reset so no joint starts out violated.
   */
  private restPath(): V3[] {
    const A = this.anchorOf(this.a);
    const B = this.anchorOf(this.b);
    const d = Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z);
    const halfD = Math.min(d, this.length * 0.999) / 2;
    const sag = Math.sqrt(Math.max(0, (this.length / 2) ** 2 - halfD ** 2));
    const M = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 - sag, z: (A.z + B.z) / 2 };
    const pts: V3[] = [];
    const n = CHAIN.segments;
    for (let i = 0; i <= n; i++) {
      const s = i / n;
      pts.push(s <= 0.5 ? lerp(A, M, s * 2) : lerp(M, B, (s - 0.5) * 2));
    }
    return pts;
  }

  /**
   * Rebuild the chain from scratch between the players' current positions. Used on respawn:
   * Rapier warm-starts joints with last step's impulses, so after a violent event (a fall into
   * lava) merely moving the bodies would let those stale impulses launch the team.
   */
  rebuild(): void {
    this.dispose();
    this.joints.length = 0;
    this.build();
  }

  /** Re-lay the chain between the players after a respawn. */
  reset(): void {
    const pts = this.restPath();
    this.segments.forEach((body, i) => {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      body.setTranslation({ x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2, z: (p0.z + p1.z) / 2 }, true);
      body.setRotation(alignY(p0, p1), true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    });
  }

  /** Straight-line distance between the two waist anchors. */
  span(): number {
    const A = this.anchorOf(this.a);
    const B = this.anchorOf(this.b);
    return Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z);
  }

  /** Length of the path through the physics segments (≥ span when wrapped). */
  pathLength(): number {
    const p = this.points();
    let L = 0;
    for (let i = 1; i < p.length; i++) L += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y, p[i].z - p[i - 1].z);
    return L;
  }

  /** How taut the chain is, 0 (slack) … 1 (at full length). */
  tension(): number {
    return Math.min(1, Math.max(0, this.span() / this.length));
  }

  /**
   * Joint points from anchor A to anchor B (segments + 1 points). Visual links are laid along these.
   * Writes into `out` if supplied to avoid allocation.
   */
  points(out?: V3[]): V3[] {
    const n = this.segments.length;
    const res = out ?? Array.from({ length: n + 1 }, () => ({ x: 0, y: 0, z: 0 }));
    const A = this.anchorOf(this.a);
    copy(res[0], A);
    const half = this.segLen / 2;
    for (let i = 0; i < n - 1; i++) {
      // Shared joint between segment i (+Y end) and i+1 (-Y end): average both for robustness.
      const e1 = endOf(this.segments[i], half);
      const e2 = endOf(this.segments[i + 1], -half);
      res[i + 1].x = (e1.x + e2.x) / 2;
      res[i + 1].y = (e1.y + e2.y) / 2;
      res[i + 1].z = (e1.z + e2.z) / 2;
    }
    copy(res[n], this.anchorOf(this.b));
    return res;
  }

  /** Largest gap between joined segment ends: how far the joint solver is from satisfied. */
  maxJointError(): number {
    const half = this.segLen / 2;
    let err = 0;
    for (let i = 0; i < this.segments.length - 1; i++) {
      const e1 = endOf(this.segments[i], half);
      const e2 = endOf(this.segments[i + 1], -half);
      err = Math.max(err, Math.hypot(e1.x - e2.x, e1.y - e2.y, e1.z - e2.z));
    }
    return err;
  }

  /**
   * Hard length limit. The rope joint is solved iteratively, so a violent fall can overshoot it
   * for a step or two. This projects both players back inside the chain length (mass-weighted,
   * a planted player counts as heavier) and removes the separating velocity, like a real chain
   * snapping taut. Returns the overshoot that was corrected, in metres.
   */
  enforceLength(): number {
    const A = this.a.body.translation();
    const B = this.b.body.translation();
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const dz = B.z - A.z;
    const d = Math.hypot(dx, dy, dz);
    const over = d - this.length;
    if (over <= 0.002 || d < 1e-6) return 0;
    const nx = dx / d;
    const ny = dy / d;
    const nz = dz / d;
    // Inverse "effective masses": grounded players are anchored by their feet.
    const wa = this.a.grounded ? 0.35 : 1;
    const wb = this.b.grounded ? 0.35 : 1;
    const sa = wa / (wa + wb);
    const sb = wb / (wa + wb);
    this.a.body.setTranslation({ x: A.x + nx * over * sa, y: A.y + ny * over * sa, z: A.z + nz * over * sa }, true);
    this.b.body.setTranslation({ x: B.x - nx * over * sb, y: B.y - ny * over * sb, z: B.z - nz * over * sb }, true);
    const va = this.a.body.linvel();
    const vb = this.b.body.linvel();
    const rel = (vb.x - va.x) * nx + (vb.y - va.y) * ny + (vb.z - va.z) * nz;
    if (rel > 0) {
      // Inelastic: share the separating momentum (equal masses).
      this.a.body.setLinvel({ x: va.x + nx * rel * sa, y: va.y + ny * rel * sa, z: va.z + nz * rel * sa }, true);
      this.b.body.setLinvel({ x: vb.x - nx * rel * sb, y: vb.y - ny * rel * sb, z: vb.z - nz * rel * sb }, true);
    }
    return over;
  }

  /**
   * Is this player hanging from the chain? True when the chain leaves their waist going
   * steeply upward (the first segment points up), i.e. the chain is what holds them.
   */
  pullsUp(c: CharacterBody): boolean {
    const atA = c === this.a;
    const seg = atA ? this.segments[0] : this.segments[this.segments.length - 1];
    const far = endOf(seg, atA ? this.segLen / 2 : -this.segLen / 2);
    const w = this.anchorOf(c);
    const dy = far.y - w.y;
    return dy > this.segLen * 0.8;
  }

  /** Clamp runaway segment velocities (numerical-instability guard). */
  sanitize(maxSpeed = 40): void {
    for (const s of this.segments) {
      const v = s.linvel();
      const sp = Math.hypot(v.x, v.y, v.z);
      if (!Number.isFinite(sp)) {
        s.setLinvel({ x: 0, y: 0, z: 0 }, true);
        s.setAngvel({ x: 0, y: 0, z: 0 }, true);
      } else if (sp > maxSpeed) {
        const k = maxSpeed / sp;
        s.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      }
    }
  }

  dispose(): void {
    const w = this.pw.world;
    for (const j of this.joints) w.removeImpulseJoint(j, false);
    w.removeImpulseJoint(this.rope, false);
    for (const s of this.segments) w.removeRigidBody(s);
    this.segments.length = 0;
  }
}

function lerp(a: V3, b: V3, t: number): V3 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

function copy(o: V3, v: V3): void {
  o.x = v.x;
  o.y = v.y;
  o.z = v.z;
}

/** World position of a point at local (0, y, 0) on a body. */
function endOf(body: RAPIER.RigidBody, y: number): V3 {
  const t = body.translation();
  const q = body.rotation();
  // Rotate (0, y, 0) by quaternion q.
  const x2 = q.x * 2;
  const y2 = q.y * 2;
  const z2 = q.z * 2;
  const vx = (q.x * y2 - q.w * z2) * y;
  const vy = (1 - (q.x * x2 + q.z * z2)) * y;
  const vz = (q.y * z2 + q.w * x2) * y;
  return { x: t.x + vx, y: t.y + vy, z: t.z + vz };
}

/** Quaternion rotating +Y onto the direction p0 → p1. */
function alignY(p0: V3, p1: V3): { x: number; y: number; z: number; w: number } {
  let dx = p1.x - p0.x;
  let dy = p1.y - p0.y;
  let dz = p1.z - p0.z;
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l;
  dy /= l;
  dz /= l;
  // q = rotation from (0,1,0) to d
  if (dy < -0.99999) return { x: 1, y: 0, z: 0, w: 0 };
  const w = 1 + dy;
  const q = { x: dz, y: 0, z: -dx, w };
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}
