import { CHAIN } from '../core/config';
import { CharacterBody, NO_INTENT, type MoveIntent } from '../characters/CharacterBody';
import { ChainPhysics } from '../chain/ChainPhysics';
import { PhysicsWorld, type Rapier } from '../physics/PhysicsWorld';

/** Anything in the level that moves on its own (platforms, sweepers...). Stepped before physics. */
export interface Simulated {
  fixedUpdate(time: number, dt: number): void;
  reset?(): void;
}

/**
 * The authoritative game simulation, independent of rendering, input devices and networking.
 * The browser client, the unit tests and (later) the multiplayer host all drive this same class.
 */
export class Simulation {
  readonly pw: PhysicsWorld;
  readonly players: CharacterBody[] = [];
  readonly chains: ChainPhysics[] = [];
  readonly movers: Simulated[] = [];
  time = 0;

  constructor(R: Rapier) {
    this.pw = new PhysicsWorld(R);
  }

  /** Adds players in a line and chains each one to the previous (A–B–C–D, like the reference game). */
  spawnTeam(feet: { x: number; y: number; z: number }[]): void {
    for (const f of feet) this.players.push(new CharacterBody(this.pw, f));
    for (let i = 1; i < this.players.length; i++) {
      this.chains.push(new ChainPhysics(this.pw, this.players[i - 1], this.players[i], CHAIN.length));
    }
  }

  step(intents: readonly MoveIntent[]): void {
    const dt = this.pw.dt;
    for (const m of this.movers) m.fixedUpdate(this.time, dt);
    this.players.forEach((p, i) => p.preStep(intents[i] ?? NO_INTENT, dt));
    this.pw.step();
    for (const c of this.chains) {
      c.enforceLength();
      c.sanitize();
    }
    this.updateChainSupport();
    for (const p of this.players) p.postStep();
    this.time += dt;
  }

  /** A player is "supported" when a taut chain runs upward from them to a team-mate. */
  private updateChainSupport(): void {
    for (const p of this.players) p.chainSupport = false;
    for (const c of this.chains) {
      if (!c.a.grounded && c.pullsUp(c.a)) c.a.chainSupport = true;
      if (!c.b.grounded && c.pullsUp(c.b)) c.b.chainSupport = true;
    }
  }

  /** Respawn the whole team at the given feet positions. */
  respawn(feet: { x: number; y: number; z: number }[]): void {
    this.players.forEach((p, i) => p.reset(feet[i] ?? feet[0]));
    for (const c of this.chains) c.rebuild();
  }
}
