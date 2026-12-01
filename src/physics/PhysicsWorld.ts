import RAPIER from '@dimforge/rapier3d-compat';
import { PHYSICS } from '../core/config';

export type Rapier = typeof RAPIER;

/** Collision layers (bit flags). */
export const Layer = {
  WORLD: 1 << 0,
  CHARACTER: 1 << 1,
  CHAIN: 1 << 2,
  SENSOR: 1 << 3,
} as const;

/** Rapier packs membership in the high 16 bits and the filter in the low 16 bits. */
export function groups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export const Groups = {
  world: groups(Layer.WORLD, 0xffff),
  character: groups(Layer.CHARACTER, Layer.WORLD | Layer.CHARACTER),
  chain: groups(Layer.CHAIN, Layer.WORLD),
  /** For scene queries: hit only level geometry. */
  queryWorld: groups(0xffff, Layer.WORLD),
  /** For ground checks: level geometry and other players' heads. */
  queryGround: groups(0xffff, Layer.WORLD | Layer.CHARACTER),
} as const;

let initPromise: Promise<Rapier> | null = null;

/** Loads the Rapier WASM module once. */
export function loadRapier(): Promise<Rapier> {
  if (!initPromise) initPromise = RAPIER.init().then(() => RAPIER);
  return initPromise;
}

/**
 * Owns the Rapier world. Gameplay code steps it at a fixed rate only,
 * so the simulation is identical whatever the display refresh rate is.
 */
export class PhysicsWorld {
  readonly R: Rapier;
  readonly world: RAPIER.World;
  readonly dt = 1 / PHYSICS.hz;
  /** Number of fixed steps taken since creation. */
  tick = 0;

  constructor(R: Rapier) {
    this.R = R;
    this.world = new R.World({ x: 0, y: -PHYSICS.gravity, z: 0 });
    this.world.timestep = this.dt;
    this.world.numSolverIterations = PHYSICS.solverIterations;
  }

  step(): void {
    this.world.step();
    this.tick++;
  }

  /** Static fixed collider helper for level geometry. */
  addStaticCuboid(hx: number, hy: number, hz: number, pos: { x: number; y: number; z: number }, rot?: { x: number; y: number; z: number; w: number }, friction = 0.9): RAPIER.Collider {
    const R = this.R;
    const desc = R.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(pos.x, pos.y, pos.z)
      .setFriction(friction)
      .setCollisionGroups(Groups.world);
    if (rot) desc.setRotation(rot);
    return this.world.createCollider(desc);
  }

  dispose(): void {
    this.world.free();
  }
}
