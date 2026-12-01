import type RAPIER from '@dimforge/rapier3d-compat';
import { CHARACTER } from '../core/config';
import { Groups, type PhysicsWorld } from '../physics/PhysicsWorld';

/** What a player (or the network, or a test) wants the character to do this step. */
export interface MoveIntent {
  /** World-space desired direction on the XZ plane. Length 0..1 (analogue sticks give partial values). */
  x: number;
  z: number;
  sprint: boolean;
  walk: boolean;
  /** True on the step the jump button went down. */
  jump: boolean;
}

export const NO_INTENT: MoveIntent = { x: 0, z: 0, sprint: false, walk: false, jump: false };

export type MoveState = 'grounded' | 'airborne' | 'stumbling' | 'hanging';

export interface BodyEvents {
  jumped: boolean;
  /** Downward speed at the moment of landing, or 0 if no landing this step. */
  landed: number;
  stumbled: boolean;
  climbed: boolean;
}

const HALF_HEIGHT = CHARACTER.height / 2 - CHARACTER.radius; // capsule cylinder half-length
const CENTER_TO_FEET = CHARACTER.height / 2;
const PROBE_RADIUS = CHARACTER.radius * 0.88;
const GROUND_TOLERANCE = 0.09;
const COS_MAX_SLOPE = Math.cos((CHARACTER.maxSlope * Math.PI) / 180);

/**
 * Physical player body: a rotation-locked dynamic capsule driven by velocity control.
 *
 * Because it is a real dynamic body, the chain joint pulls on it and it pulls back.
 * The controller can only change velocity as fast as `groundAccel` allows, which is how a
 * planted player "braces": a hanging team-mate's weight is less than the player's grip,
 * but a falling team-mate's momentum can be more, and then both go over the edge.
 */
export class CharacterBody {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly pw: PhysicsWorld;
  private readonly probe: RAPIER.Ball;

  state: MoveState = 'airborne';
  grounded = false;
  groundNormal = { x: 0, y: 1, z: 0 };
  groundCollider: RAPIER.Collider | null = null;
  /** Yaw the character faces, radians (0 = +Z). */
  facing = 0;
  /** Horizontal speed the controller is aiming for (for animation). */
  targetSpeed = 0;
  /** Set by the chain each step: is this player's chain taut and pulling upward on them? */
  chainSupport = false;
  readonly events: BodyEvents = { jumped: false, landed: 0, stumbled: false, climbed: false };

  private sinceGrounded = 99;
  private jumpBuffer = 0;
  private stumbleT = 0;
  private jumpCooldown = 0;
  private wasGrounded = false;
  private readonly expectedVel = { x: 0, y: 0, z: 0 };
  /** Commanded horizontal velocity while grounded. */
  private readonly cmd = { x: 0, z: 0 };
  private readonly spawn = { x: 0, y: 0, z: 0 };

  constructor(pw: PhysicsWorld, feet: { x: number; y: number; z: number }) {
    this.pw = pw;
    const R = pw.R;
    this.spawn = { ...feet };
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(feet.x, feet.y + CENTER_TO_FEET, feet.z)
      .lockRotations()
      .setGravityScale(CHARACTER.gravityScale)
      .setCcdEnabled(true)
      .setCanSleep(false);
    this.body = pw.world.createRigidBody(desc);
    const volume = Math.PI * CHARACTER.radius ** 2 * (2 * HALF_HEIGHT) + (4 / 3) * Math.PI * CHARACTER.radius ** 3;
    this.collider = pw.world.createCollider(
      R.ColliderDesc.capsule(HALF_HEIGHT, CHARACTER.radius)
        .setDensity(CHARACTER.mass / volume)
        .setFriction(0)
        .setFrictionCombineRule(R.CoefficientCombineRule.Min)
        .setRestitution(0)
        .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
        .setCollisionGroups(Groups.character),
      this.body,
    );
    this.probe = new R.Ball(PROBE_RADIUS);
  }

  /** Feet position (bottom of the capsule). */
  feet(): { x: number; y: number; z: number } {
    const t = this.body.translation();
    return { x: t.x, y: t.y - CENTER_TO_FEET, z: t.z };
  }

  mass(): number {
    return this.body.mass();
  }

  /** Run before `world.step()`. */
  preStep(intent: MoveIntent, dt: number): void {
    const ev = this.events;
    ev.jumped = false;
    ev.landed = 0;
    ev.stumbled = false;
    ev.climbed = false;

    this.detectGround();
    const v = this.body.linvel();

    if (this.grounded) {
      if (!this.wasGrounded && this.sinceGrounded > 0.08) ev.landed = Math.max(0, -this.lastAirVy);
      this.sinceGrounded = 0;
    } else {
      this.sinceGrounded += dt;
      this.lastAirVy = v.y;
    }
    this.wasGrounded = this.grounded;

    if (intent.jump) this.jumpBuffer = CHARACTER.jumpBuffer;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    this.stumbleT = Math.max(0, this.stumbleT - dt);

    // Desired horizontal velocity.
    let mag = Math.hypot(intent.x, intent.z);
    let dx = 0;
    let dz = 0;
    if (mag > 0.01) {
      dx = intent.x / mag;
      dz = intent.z / mag;
      mag = Math.min(1, mag);
    } else mag = 0;
    let speed: number = intent.walk || mag < 0.45 ? CHARACTER.walkSpeed : intent.sprint ? CHARACTER.sprintSpeed : CHARACTER.runSpeed;
    if (mag < 0.45 && mag > 0) speed = CHARACTER.walkSpeed * (mag / 0.45);
    if (mag === 0) speed = 0;
    this.targetSpeed = speed;

    // Ground (platform) velocity so players ride moving platforms.
    let px = 0;
    let py = 0;
    let pz = 0;
    if (this.grounded && this.groundCollider) {
      const parent = this.groundCollider.parent();
      if (parent && parent.isKinematic()) {
        const f = this.feet();
        const pv = parent.velocityAtPoint(f);
        px = pv.x;
        py = pv.y;
        pz = pv.z;
      }
    }

    const tx = dx * speed + px;
    const tz = dz * speed + pz;

    let nvx: number;
    let nvz: number;
    if (this.grounded) {
      // 1) The commanded velocity ramps at the walking acceleration (this is what movement feels like).
      const accel = (mag > 0 ? CHARACTER.groundAccel : CHARACTER.groundDecel) * (this.stumbleT > 0 ? 0.3 : 1);
      const c = approach2(this.cmd.x, this.cmd.z, tx, tz, accel * dt);
      this.cmd.x = c.x;
      this.cmd.z = c.z;
      // 2) The body tracks it with the (stronger) grip budget: bracing and hauling.
      const grip = CHARACTER.gripAccel * (this.stumbleT > 0 ? 0.3 : 1);
      const b = approach2(v.x, v.z, this.cmd.x, this.cmd.z, grip * dt);
      nvx = b.x;
      nvz = b.z;
    } else {
      const b = approach2(v.x, v.z, tx, tz, CHARACTER.airAccel * dt);
      nvx = b.x;
      nvz = b.z;
      this.cmd.x = nvx;
      this.cmd.z = nvz;
    }

    let nvy = v.y;
    const canJump = (this.grounded || this.sinceGrounded < CHARACTER.coyoteTime) && this.jumpCooldown === 0 && this.stumbleT === 0;
    if (this.jumpBuffer > 0 && canJump) {
      const g = this.pw.world.gravity.y * CHARACTER.gravityScale;
      nvy = Math.sqrt(2 * -g * CHARACTER.jumpHeight) + Math.max(0, py);
      this.jumpBuffer = 0;
      this.jumpCooldown = 0.2;
      this.sinceGrounded = CHARACTER.coyoteTime;
      this.grounded = false;
      ev.jumped = true;
    } else if (!this.grounded && this.jumpBuffer > 0 && mag > 0 && this.jumpCooldown === 0) {
      // Ledge climb: reach up and over an edge in front of us (recovering from a hang).
      const h = this.findLedge(dx, dz);
      if (h !== null) {
        const g = -this.pw.world.gravity.y * CHARACTER.gravityScale;
        nvy = Math.sqrt(2 * g * (h + 0.25));
        nvx = dx * 2.2;
        nvz = dz * 2.2;
        this.jumpBuffer = 0;
        this.jumpCooldown = 0.6;
        ev.climbed = true;
      }
    } else if (this.grounded) {
      // Stand still on walkable slopes: follow the ground plane instead of letting gravity slide us.
      const n = this.groundNormal;
      const along = -(nvx * n.x + nvz * n.z) / Math.max(n.y, 0.3);
      // A small downward bias keeps the capsule in contact; a strong upward pull (the chain) is left alone.
      if (nvy <= along + 0.5) nvy = along + py - 0.05;
    }
    nvy = Math.max(nvy, -CHARACTER.terminalVelocity);

    this.body.setGravityScale(this.grounded && !ev.jumped ? 0 : CHARACTER.gravityScale, false);
    this.body.setLinvel({ x: nvx, y: nvy, z: nvz }, true);
    this.expectedVel.x = nvx;
    this.expectedVel.y = nvy;
    this.expectedVel.z = nvz;

    // Face the direction of travel (or the input while braced).
    const hx = mag > 0 ? dx : nvx - px;
    const hz = mag > 0 ? dz : nvz - pz;
    if (Math.hypot(hx, hz) > 0.4) {
      const want = Math.atan2(hx, hz);
      this.facing = turnToward(this.facing, want, CHARACTER.turnRate * dt);
    }
  }

  private lastAirVy = 0;

  /** Run after `world.step()`: notices yanks the player did not ask for. */
  postStep(): void {
    const v = this.body.linvel();
    const jerk = Math.hypot(v.x - this.expectedVel.x, v.z - this.expectedVel.z);
    if (jerk > CHARACTER.stumbleThreshold && this.stumbleT === 0) {
      this.stumbleT = CHARACTER.stumbleTime;
      this.events.stumbled = true;
    }
    if (this.grounded) this.state = this.stumbleT > 0 ? 'stumbling' : 'grounded';
    else if (this.chainSupport && Math.abs(v.y) < 1.2) this.state = 'hanging';
    else this.state = this.stumbleT > 0 ? 'stumbling' : 'airborne';
  }

  /** Height of a climbable ledge top above our feet in direction (dx, dz), or null. */
  private findLedge(dx: number, dz: number): number | null {
    const R = this.pw.R;
    const t = this.body.translation();
    const feetY = t.y - CENTER_TO_FEET;
    // Must be up against something.
    const wall = this.pw.world.castRay(new R.Ray(t, { x: dx, y: 0, z: dz }), CHARACTER.radius + 0.4, true, undefined, Groups.queryWorld, undefined, this.body);
    const wallLow = this.pw.world.castRay(new R.Ray({ x: t.x, y: t.y - 0.5, z: t.z }, { x: dx, y: 0, z: dz }), CHARACTER.radius + 0.4, true, undefined, Groups.queryWorld, undefined, this.body);
    if (!wall && !wallLow) return null;
    const reach = 2.25;
    const ox = t.x + dx * (CHARACTER.radius + 0.4);
    const oz = t.z + dz * (CHARACTER.radius + 0.4);
    const hit = this.pw.world.castRayAndGetNormal(new R.Ray({ x: ox, y: feetY + reach, z: oz }, { x: 0, y: -1, z: 0 }), reach - 0.45, true, undefined, Groups.queryWorld);
    if (!hit || hit.normal.y < 0.8 || hit.timeOfImpact < 0.02) return null;
    const h = reach - hit.timeOfImpact;
    return h >= 0.45 && h <= 1.7 ? h : null;
  }

  private detectGround(): void {
    const t = this.body.translation();
    const maxToi = CENTER_TO_FEET - PROBE_RADIUS + GROUND_TOLERANCE;
    const hit = this.pw.world.castShape(
      t,
      { x: 0, y: 0, z: 0, w: 1 },
      { x: 0, y: -1, z: 0 },
      this.probe,
      0,
      maxToi,
      true,
      undefined,
      Groups.queryGround,
      undefined,
      this.body,
    );
    const vy = this.body.linvel().y;
    if (hit && hit.normal1.y >= COS_MAX_SLOPE && vy < 2.5) {
      this.grounded = true;
      this.groundNormal = { x: hit.normal1.x, y: hit.normal1.y, z: hit.normal1.z };
      this.groundCollider = hit.collider;
    } else {
      this.grounded = false;
      this.groundCollider = null;
      this.groundNormal = { x: 0, y: 1, z: 0 };
    }
  }

  /** Put the body back at a spawn point with no velocity. */
  reset(feet = this.spawn): void {
    this.body.setTranslation({ x: feet.x, y: feet.y + CENTER_TO_FEET, z: feet.z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.sinceGrounded = 99;
    this.stumbleT = 0;
    this.jumpBuffer = 0;
    this.cmd.x = 0;
    this.cmd.z = 0;
    this.state = 'airborne';
  }
}

/** Move vector (x, z) toward (tx, tz) by at most maxDelta (as a vector, not per axis). */
function approach2(x: number, z: number, tx: number, tz: number, maxDelta: number): { x: number; z: number } {
  const dx = tx - x;
  const dz = tz - z;
  const d = Math.hypot(dx, dz);
  if (d <= maxDelta || d === 0) return { x: tx, z: tz };
  return { x: x + (dx / d) * maxDelta, z: z + (dz / d) * maxDelta };
}

function turnToward(a: number, b: number, maxDelta: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  if (Math.abs(d) <= maxDelta) return b;
  return a + Math.sign(d) * maxDelta;
}
