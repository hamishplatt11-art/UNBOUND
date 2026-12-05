import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Groups, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { Simulated } from '../gameplay/Simulation';

/**
 * A kinematic platform that travels back and forth between two points with eased ends,
 * so players can read when it will stop. Players ride it via the character controller's
 * ground-velocity compensation.
 */
export class MovingPlatform implements Simulated {
  readonly body: RAPIER.RigidBody;
  readonly object = new THREE.Group();
  private readonly a: THREE.Vector3;
  private readonly b: THREE.Vector3;
  private readonly period: number;
  private readonly pause: number;
  private readonly phase: number;

  constructor(pw: PhysicsWorld, a: THREE.Vector3, b: THREE.Vector3, half: THREE.Vector3, period = 7, pause = 1.2, phase = 0) {
    this.a = a.clone();
    this.b = b.clone();
    this.period = period;
    this.pause = pause;
    this.phase = phase * period;
    const R = pw.R;
    this.body = pw.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(a.x, a.y, a.z));
    pw.world.createCollider(R.ColliderDesc.cuboid(half.x, half.y, half.z).setFriction(1).setCollisionGroups(Groups.world), this.body);
  }

  /** 0..1 travel parameter with a dwell at each end and smooth acceleration. */
  private param(t: number): number {
    const travel = this.period / 2 - this.pause;
    const c = (((t + this.phase) % this.period) + this.period) % this.period;
    const leg = Math.floor(c / (this.period / 2));
    const local = c - leg * (this.period / 2);
    const s = Math.min(1, Math.max(0, (local - this.pause) / travel));
    const e = s * s * (3 - 2 * s);
    return leg === 0 ? e : 1 - e;
  }

  fixedUpdate(time: number, dt: number): void {
    this.body.setNextKinematicTranslation(this.pose(time + dt).p);
  }

  /** Where the platform is at sim time t (pure function of time — network clients use this). */
  pose(t: number): { p: THREE.Vector3; q: THREE.Quaternion } {
    const k = this.param(t);
    return { p: new THREE.Vector3().lerpVectors(this.a, this.b, k), q: new THREE.Quaternion() };
  }
}

/**
 * A rotating arm (an old pipe on a geared hub) that sweeps across a platform at shin/waist height.
 * It is kinematic, so it shoves players and snags the chain physically.
 */
export class Sweeper implements Simulated {
  readonly body: RAPIER.RigidBody;
  readonly object = new THREE.Group();
  private readonly speed: number;

  constructor(pw: PhysicsWorld, center: THREE.Vector3, armLength: number, armHeight: number, speed = 1.1) {
    this.speed = speed;
    this.center = center.clone();
    const R = pw.R;
    this.body = pw.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(center.x, center.y, center.z));
    // Hub
    pw.world.createCollider(R.ColliderDesc.cylinder(armHeight / 2 + 0.15, 0.32).setTranslation(0, armHeight / 2 + 0.15, 0).setCollisionGroups(Groups.world), this.body);
    // Two opposed arms (capsules along X)
    const arm = R.ColliderDesc.capsule(armLength / 2, 0.13)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2))
      .setFriction(0.2)
      .setCollisionGroups(Groups.world);
    pw.world.createCollider(arm.setTranslation(armLength / 2 + 0.3, armHeight, 0), this.body);
    const arm2 = R.ColliderDesc.capsule(armLength / 2, 0.13)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2))
      .setFriction(0.2)
      .setCollisionGroups(Groups.world);
    pw.world.createCollider(arm2.setTranslation(-(armLength / 2 + 0.3), armHeight, 0), this.body);
  }

  private readonly center: THREE.Vector3;

  fixedUpdate(time: number, dt: number): void {
    this.body.setNextKinematicRotation(this.pose(time + dt).q);
  }

  pose(t: number): { p: THREE.Vector3; q: THREE.Quaternion } {
    return { p: this.center.clone(), q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t * this.speed) };
  }
}

/**
 * A long stone or steel deck slowly turning about a central hub. Players ride it like a bridge
 * that is only lined up with the next ledge some of the time.
 */
export class RotatingDeck implements Simulated {
  readonly body: RAPIER.RigidBody;
  readonly object = new THREE.Group();
  private readonly speed: number;
  private readonly center: THREE.Vector3;

  constructor(pw: PhysicsWorld, center: THREE.Vector3, length: number, width: number, speed = 0.25) {
    this.speed = speed;
    this.center = center.clone();
    const R = pw.R;
    this.body = pw.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(center.x, center.y, center.z));
    pw.world.createCollider(R.ColliderDesc.cuboid(width / 2, 0.15, length / 2).setTranslation(0, -0.15, 0).setFriction(1).setCollisionGroups(Groups.world), this.body);
    pw.world.createCollider(R.ColliderDesc.cylinder(3, 0.6).setTranslation(0, -3.3, 0).setCollisionGroups(Groups.world), this.body);
  }

  fixedUpdate(time: number, dt: number): void {
    this.body.setNextKinematicRotation(this.pose(time + dt).q);
  }

  pose(t: number): { p: THREE.Vector3; q: THREE.Quaternion } {
    return { p: this.center.clone(), q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t * this.speed) };
  }
}
