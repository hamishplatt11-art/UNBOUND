import * as THREE from 'three';
import type { MoveIntent } from '../characters/CharacterBody';
import type { CharacterBody } from '../characters/CharacterBody';

/**
 * One leg of an authored route through a level. Used by the automated level tests (a bot runs
 * every level start to finish in the headless simulation) — proof that each level is beatable.
 */
export interface RouteStep {
  /** Walk/run to here (feet). */
  to: [number, number, number];
  sprint?: boolean;
  /** Jump when the feet pass within 0.45 m (horizontally) of this point. */
  jumpAt?: [number, number, number];
  /** After the jump, keep pressing jump in the air to grab and climb the ledge ahead. */
  climb?: boolean;
  /** Sprint and press crouch here to slide. */
  slideAt?: [number, number, number];
  /** Hold this stance for the whole step (crouch walk / crawl). */
  stance?: 'crouch' | 'crawl';
  /** Stand still until this is true (sim time) — e.g. a platform has arrived. */
  waitUntil?: (t: number) => boolean;
  /** Steer to a moving point instead of `to` (riding a platform); the step ends when `until` is true. */
  follow?: (t: number) => THREE.Vector3;
  until?: (t: number) => boolean;
  tol?: number;
}

const tmp = new THREE.Vector3();

/** Drives one character along a route with the same MoveIntents a player would send. */
export class RouteBot {
  step = 0;
  private jumped = false;
  private slid = false;
  private airPress = 0;
  private started = false;
  private want: 'stand' | 'crouch' | 'crawl' = 'stand';
  stuck = 0;
  private last = new THREE.Vector3();

  constructor(private readonly route: RouteStep[]) {}

  get done(): boolean {
    return this.step >= this.route.length;
  }

  intent(p: CharacterBody, t: number): MoveIntent {
    const it: MoveIntent = { x: 0, z: 0, sprint: false, walk: false, jump: false };
    const s = this.route[this.step];
    if (!s) return it;
    const f = p.feet();
    const feet = tmp.set(f.x, f.y, f.z);
    // Stance is a toggle, so track what we last asked for and send one edge per change.
    const desired = s.stance ?? 'stand';
    if (desired !== this.want && p.grounded && p.stance !== 'slide') {
      if (desired === 'crouch' || (desired === 'stand' && this.want === 'crouch')) it.crouch = true;
      else it.crawl = true;
      this.want = desired;
    }
    if (s.waitUntil && !this.started) {
      // Hold position at the start of the step.
      if (!s.waitUntil(t)) return it;
      this.started = true;
    }
    const target = s.follow && !(s.until?.(t) ?? false) ? s.follow(t) : new THREE.Vector3(...s.to);
    const dx = target.x - feet.x;
    const dz = target.z - feet.z;
    const d = Math.hypot(dx, dz);
    const tol = s.tol ?? 0.45;
    const following = s.follow && !(s.until?.(t) ?? false);
    if (d > (following ? 0.25 : 0.05)) {
      const k = following ? Math.min(1, d / 0.8) : 1;
      it.x = (dx / d) * k;
      it.z = (dz / d) * k;
    }
    it.sprint = !!s.sprint && !s.stance;
    if (s.jumpAt && !this.jumped && p.grounded) {
      const ja = s.jumpAt;
      if (Math.hypot(ja[0] - feet.x, ja[2] - feet.z) < 0.45) {
        it.jump = true;
        this.jumped = true;
      }
    }
    if (s.climb && this.jumped && !p.grounded && !p.climbing) {
      if (++this.airPress % 4 === 0) it.jump = true;
    }
    if (s.slideAt && !this.slid && p.grounded) {
      it.sprint = true;
      const sa = s.slideAt;
      if (Math.hypot(sa[0] - feet.x, sa[2] - feet.z) < 0.5) {
        it.crouch = true;
        this.slid = true;
      }
    }
    if (s.slideAt && this.slid) it.sprint = true;
    // Step complete?
    const arrived = !following && d < tol && Math.abs(target.y - feet.y) < 0.6 && p.grounded && !p.climbing && (p.stance === desired || !!s.slideAt);
    if (arrived) {
      this.step++;
      this.started = false;
      this.jumped = false;
      this.slid = false;
      this.airPress = 0;
      this.stuck = 0;
    }
    if (feet.distanceTo(this.last) < 0.002 && !s.waitUntil && !following) this.stuck++;
    else this.stuck = 0;
    this.last.copy(feet);
    return it;
  }
}

/** Yaw angle of a quaternion about +Y. */
export function yawOf(q: { x: number; y: number; z: number; w: number }): number {
  return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
}
