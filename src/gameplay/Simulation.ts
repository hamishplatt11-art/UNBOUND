import { CHAIN } from '../core/config';
import { CharacterBody, NO_INTENT, type MoveIntent } from '../characters/CharacterBody';
import { ChainPhysics } from '../chain/ChainPhysics';
import { PhysicsWorld, type Rapier } from '../physics/PhysicsWorld';

/** Anything in the level that moves on its own (platforms, sweepers...). Stepped before physics. */
export interface Simulated {
  fixedUpdate(time: number, dt: number): void;
  reset?(): void;
  /** Pose at sim time t; lets network clients place movers without running physics. */
  pose?(t: number): { p: { x: number; y: number; z: number }; q: { x: number; y: number; z: number; w: number } };
  /** The visual object for the mover (moved by the client from pose()). */
  object?: { position: { set(x: number, y: number, z: number): unknown }; quaternion: { set(x: number, y: number, z: number, w: number): unknown } };
  body?: { setTranslation(t: { x: number; y: number; z: number }, wake: boolean): void; setRotation(q: { x: number; y: number; z: number; w: number }, wake: boolean): void };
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
    this.applyPulls(intents);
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

  /**
   * Hauling: a grounded player who presses pull while their chain-mate hangs gives the hanging
   * player a tug along the chain (toward the puller, over the lip) and holds still to do it.
   * Spam it to bring them up; stop and they slide back to the end of the chain.
   */
  private applyPulls(intents: readonly MoveIntent[]): void {
    for (const c of this.chains) {
      for (const [puller, hanger, fromA] of [
        [c.a, c.b, true],
        [c.b, c.a, false],
      ] as const) {
        const i = this.players.indexOf(puller);
        if (!intents[i]?.pull || !puller.grounded || puller.climbing) continue;
        // The team-mate must be off the ground below us, held by the chain (hanging or swinging on it).
        if (hanger.grounded || hanger.climbing) continue;
        if (hanger.feet().y > puller.feet().y - 0.3) continue;
        if (hanger.state !== 'hanging' && hanger.pulledT === 0 && c.span() < c.length * 0.7) continue;
        const pts = c.points();
        const n = pts.length - 1;
        // Direction from the hanger's waist a few links up the chain (over the lip it turns horizontal).
        const hp = fromA ? pts[n] : pts[0];
        const up = fromA ? pts[Math.max(0, n - 3)] : pts[Math.min(n, 3)];
        let dx = up.x - hp.x;
        let dy = up.y - hp.y;
        let dz = up.z - hp.z;
        const l = Math.hypot(dx, dy, dz) || 1;
        dx /= l;
        dy /= l;
        dz /= l;
        hanger.applyPull({ x: dx, y: Math.max(dy, 0.35), z: dz });
        const pp = fromA ? pts[0] : pts[n];
        const toward = fromA ? pts[Math.min(n, 3)] : pts[Math.max(0, n - 3)];
        puller.setPulling({ x: toward.x - pp.x, z: toward.z - pp.z });
      }
    }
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
