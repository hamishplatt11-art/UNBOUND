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
  /** True on the step crouch was pressed (toggles crouch; while sprinting it starts a slide). */
  crouch?: boolean;
  /** True on the step crawl was pressed (toggles going prone). */
  crawl?: boolean;
}

export const NO_INTENT: MoveIntent = { x: 0, z: 0, sprint: false, walk: false, jump: false };

export type MoveState = 'grounded' | 'airborne' | 'stumbling' | 'hanging';
export type Stance = 'stand' | 'crouch' | 'crawl' | 'slide';
export type JumpKind = 'stand' | 'run' | 'leap';
export type LandKind = 'soft' | 'roll' | 'hard';

export interface BodyEvents {
  jumped: boolean;
  jumpKind: JumpKind;
  /** Downward speed at the moment of landing, or 0 if no landing this step. */
  landed: number;
  landKind: LandKind;
  stumbled: boolean;
  climbed: boolean;
  slid: boolean;
}

const PROBE_RADIUS = CHARACTER.radius * 0.88;
const GROUND_TOLERANCE = 0.09;
const COS_MAX_SLOPE = Math.cos((CHARACTER.maxSlope * Math.PI) / 180);

function heightOf(s: Stance): number {
  return s === 'stand' ? CHARACTER.height : s === 'crouch' ? CHARACTER.crouchHeight : CHARACTER.lowHeight;
}

/**
 * Physical player body: a rotation-locked dynamic capsule driven by velocity control.
 *
 * Because it is a real dynamic body, the chain joint pulls on it and it pulls back.
 * The controller can only change velocity as fast as `gripAccel` allows, which is how a
 * planted player "braces": a hanging team-mate's weight is less than the player's grip,
 * but a falling team-mate's momentum can be more, and then both go over the edge.
 *
 * Stances change the capsule's real height (1.8 / 1.2 / 0.7 m), so low gaps can only be passed
 * crouching, crawling or sliding, and standing up is refused while something is overhead.
 */
export class CharacterBody {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly pw: PhysicsWorld;
  private readonly probe: RAPIER.Ball;

  state: MoveState = 'airborne';
  stance: Stance = 'stand';
  /** The stance the player asked for (we stand up automatically once there is room). */
  private want: Stance = 'stand';
  grounded = false;
  groundNormal = { x: 0, y: 1, z: 0 };
  groundCollider: RAPIER.Collider | null = null;
  /** Yaw the character faces, radians (0 = +Z). */
  facing = 0;
  /** Horizontal speed the controller is aiming for (for animation). */
  targetSpeed = 0;
  /** Set by the chain each step: is this player's chain taut and pulling upward on them? */
  chainSupport = false;
  /** 0..1 through the current slide (for animation). */
  slideProgress = 0;
  /** Seconds left of hard-landing recovery (no control). */
  stunT = 0;
  /** Seconds left of a landing roll (momentum kept). */
  rollT = 0;
  readonly events: BodyEvents = { jumped: false, jumpKind: 'stand', landed: 0, landKind: 'soft', stumbled: false, climbed: false, slid: false };

  private half = CHARACTER.height / 2;
  private sinceGrounded = 99;
  private jumpBuffer = 0;
  private stumbleT = 0;
  private stumbleCooldown = 0;
  private jumpCooldown = 0;
  private wasGrounded = false;
  private slideT = 0;
  private slideSpeed = 0;
  private readonly slideDir = { x: 0, z: 1 };
  private lastAirVy = 0;
  private readonly expectedVel = { x: 0, y: 0, z: 0 };
  /** Commanded horizontal velocity while grounded. */
  private readonly cmd = { x: 0, z: 0 };
  private readonly spawn = { x: 0, y: 0, z: 0 };

  constructor(pw: PhysicsWorld, feet: { x: number; y: number; z: number }) {
    this.pw = pw;
    const R = pw.R;
    this.spawn = { ...feet };
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(feet.x, feet.y + this.half, feet.z)
      .lockRotations()
      .setGravityScale(CHARACTER.gravityScale)
      .setCcdEnabled(true)
      .setCanSleep(false);
    this.body = pw.world.createRigidBody(desc);
    this.collider = pw.world.createCollider(
      R.ColliderDesc.capsule(this.half - CHARACTER.radius, CHARACTER.radius)
        .setDensity(densityFor(CHARACTER.height))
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
    return { x: t.x, y: t.y - this.half, z: t.z };
  }

  /** Current capsule height. */
  height(): number {
    return this.half * 2;
  }

  mass(): number {
    return this.body.mass();
  }

  /** Is there room to stand at height h with the feet where they are? */
  private fits(h: number): boolean {
    const f = this.feet();
    const R = this.pw.R;
    const shape = new R.Capsule(Math.max(0.01, h / 2 - CHARACTER.radius), CHARACTER.radius * 0.95);
    const hit = this.pw.world.intersectionWithShape({ x: f.x, y: f.y + h / 2 + 0.02, z: f.z }, { x: 0, y: 0, z: 0, w: 1 }, shape, undefined, Groups.queryWorld, undefined, this.body);
    return !hit;
  }

  /** Change the capsule height keeping the feet in place. Returns false if blocked overhead. */
  private setStance(s: Stance): boolean {
    if (s === this.stance) return true;
    const h = heightOf(s);
    if (h > this.half * 2 + 1e-3 && !this.fits(h)) return false;
    const f = this.feet();
    this.collider.setHalfHeight(Math.max(0.01, h / 2 - CHARACTER.radius));
    this.collider.setDensity(densityFor(h));
    this.half = h / 2;
    this.body.setTranslation({ x: f.x, y: f.y + this.half, z: f.z }, true);
    this.stance = s;
    return true;
  }

  /** Run before `world.step()`. */
  preStep(intent: MoveIntent, dt: number): void {
    const ev = this.events;
    ev.jumped = false;
    ev.landed = 0;
    ev.stumbled = false;
    ev.climbed = false;
    ev.slid = false;

    this.detectGround();
    const v = this.body.linvel();
    const hSpeed = Math.hypot(v.x, v.z);

    if (this.grounded) {
      if (!this.wasGrounded && this.sinceGrounded > 0.08) {
        ev.landed = Math.max(0, -this.lastAirVy);
        ev.landKind = 'soft';
        if (ev.landed >= CHARACTER.heavyLanding && this.stance === 'stand') {
          if (hSpeed >= CHARACTER.rollMinSpeed) {
            ev.landKind = 'roll';
            this.rollT = CHARACTER.rollTime;
          } else {
            ev.landKind = 'hard';
            this.stunT = CHARACTER.hardLandingStun;
          }
        }
      }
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
    this.stumbleCooldown = Math.max(0, this.stumbleCooldown - dt);
    this.stunT = Math.max(0, this.stunT - dt);
    this.rollT = Math.max(0, this.rollT - dt);

    // ── Stance requests ────────────────────────────────────────────────────────────────
    if (intent.crouch && this.stance !== 'slide') {
      if (this.stance === 'stand' && this.grounded && hSpeed >= CHARACTER.slideMinSpeed && this.stunT === 0) this.startSlide(v.x, v.z, hSpeed);
      else this.want = this.want === 'crouch' ? 'stand' : 'crouch';
    }
    if (intent.crawl && this.stance !== 'slide') this.want = this.want === 'crawl' ? 'stand' : 'crawl';
    if (this.stance === 'slide') {
      this.slideT -= dt;
      this.slideSpeed = Math.max(0, this.slideSpeed - CHARACTER.slideDecel * dt);
      this.slideProgress = 1 - Math.max(0, this.slideT) / CHARACTER.slideTime;
      if (this.slideT <= 0 || this.slideSpeed < 2 || this.sinceGrounded > 0.15) this.endSlide();
    }
    if (this.stance !== 'slide' && this.stance !== this.want) {
      // Stand up as far as the space allows.
      const order: Stance[] = this.want === 'stand' ? ['stand', 'crouch', 'crawl'] : this.want === 'crouch' ? ['crouch', 'crawl'] : ['crawl'];
      for (const s of order) if (this.setStance(s)) break;
    }

    // ── Desired horizontal velocity ────────────────────────────────────────────────────
    let mag = Math.hypot(intent.x, intent.z);
    let dx = 0;
    let dz = 0;
    if (mag > 0.01) {
      dx = intent.x / mag;
      dz = intent.z / mag;
      mag = Math.min(1, mag);
    } else mag = 0;
    let speed: number;
    if (this.stance === 'crouch') speed = CHARACTER.crouchSpeed * (intent.walk ? 0.6 : 1) * Math.min(1, mag / 0.45);
    else if (this.stance === 'crawl') speed = CHARACTER.crawlSpeed * Math.min(1, mag / 0.45);
    else {
      speed = intent.walk || mag < 0.45 ? CHARACTER.walkSpeed : intent.sprint ? CHARACTER.sprintSpeed : CHARACTER.runSpeed;
      if (mag < 0.45 && mag > 0) speed = CHARACTER.walkSpeed * (mag / 0.45);
    }
    if (mag === 0 || this.stunT > 0) speed = 0;
    this.targetSpeed = speed;

    // Ground (platform) velocity so players ride moving platforms.
    let px = 0;
    let py = 0;
    let pz = 0;
    if (this.grounded && this.groundCollider) {
      const parent = this.groundCollider.parent();
      if (parent && parent.isKinematic()) {
        const pv = parent.velocityAtPoint(this.feet());
        px = pv.x;
        py = pv.y;
        pz = pv.z;
      }
    }

    let tx = dx * speed + px;
    let tz = dz * speed + pz;
    if (this.stance === 'slide') {
      // Slight steering toward the stick.
      if (mag > 0) {
        const cur = Math.atan2(this.slideDir.x, this.slideDir.z);
        const a = turnToward(cur, Math.atan2(dx, dz), CHARACTER.slideSteer * dt);
        this.slideDir.x = Math.sin(a);
        this.slideDir.z = Math.cos(a);
      }
      tx = this.slideDir.x * this.slideSpeed + px;
      tz = this.slideDir.z * this.slideSpeed + pz;
      this.cmd.x = tx;
      this.cmd.z = tz;
    } else if (this.rollT > 0 && mag === 0) {
      // Rolling out of a landing keeps its momentum for a moment.
      tx = this.cmd.x;
      tz = this.cmd.z;
    }

    let nvx: number;
    let nvz: number;
    if (this.grounded) {
      const ctrl = this.stumbleT > 0 ? 0.3 : 1;
      // 1) The commanded velocity ramps at the walking acceleration (this is what movement feels like).
      if (this.stance !== 'slide') {
        const accel = (mag > 0 ? CHARACTER.groundAccel : CHARACTER.groundDecel) * ctrl;
        const c = approach2(this.cmd.x, this.cmd.z, tx, tz, accel * dt);
        this.cmd.x = c.x;
        this.cmd.z = c.z;
      }
      // 2) The body tracks it with the (stronger) grip budget: bracing and hauling.
      const b = approach2(v.x, v.z, this.cmd.x, this.cmd.z, CHARACTER.gripAccel * ctrl * dt);
      nvx = b.x;
      nvz = b.z;
    } else if (mag === 0) {
      // No stick input in the air: keep momentum, with a little drag so swings settle.
      const drag = Math.exp(-0.6 * dt);
      nvx = v.x * drag;
      nvz = v.z * drag;
      this.cmd.x = nvx;
      this.cmd.z = nvz;
    } else {
      const b = approach2(v.x, v.z, tx, tz, CHARACTER.airAccel * dt);
      nvx = b.x;
      nvz = b.z;
      this.cmd.x = nvx;
      this.cmd.z = nvz;
    }

    let nvy = v.y;
    const canJump = (this.grounded || this.sinceGrounded < CHARACTER.coyoteTime) && this.jumpCooldown === 0 && this.stumbleT === 0 && this.stunT === 0;
    if (this.jumpBuffer > 0 && canJump && this.stance === 'crawl') {
      // Jump while prone: get up to a crouch instead.
      this.jumpBuffer = 0;
      this.want = 'crouch';
    } else if (this.jumpBuffer > 0 && canJump && (this.stance === 'stand' || this.setStance('stand'))) {
      if (this.stance === 'stand') {
        this.want = 'stand';
        this.slideT = 0;
        const g = this.pw.world.gravity.y * CHARACTER.gravityScale;
        nvy = Math.sqrt(2 * -g * CHARACTER.jumpHeight) + Math.max(0, py);
        const hs = Math.hypot(nvx - px, nvz - pz);
        ev.jumpKind = hs >= CHARACTER.leapJumpSpeed ? 'leap' : hs >= CHARACTER.runJumpSpeed ? 'run' : 'stand';
        this.jumpBuffer = 0;
        this.jumpCooldown = 0.2;
        this.sinceGrounded = CHARACTER.coyoteTime;
        this.grounded = false;
        ev.jumped = true;
      }
    } else if (!this.grounded && this.stance === 'stand' && this.jumpBuffer > 0 && mag > 0 && this.jumpCooldown === 0) {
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
    // With no input the player keeps facing where they were (being dragged doesn't spin them round).
    const hx = this.stance === 'slide' ? this.slideDir.x : mag > 0 ? dx : 0;
    const hz = this.stance === 'slide' ? this.slideDir.z : mag > 0 ? dz : 0;
    if (Math.hypot(hx, hz) > 0.4 && this.stunT === 0) {
      const want = Math.atan2(hx, hz);
      this.facing = turnToward(this.facing, want, CHARACTER.turnRate * dt);
    }
  }

  private startSlide(vx: number, vz: number, sp: number): void {
    if (!this.setStance('slide')) return;
    this.slideDir.x = vx / sp;
    this.slideDir.z = vz / sp;
    this.slideSpeed = Math.max(sp, CHARACTER.slideSpeed);
    this.slideT = CHARACTER.slideTime;
    this.slideProgress = 0;
    this.want = 'stand';
    this.events.slid = true;
  }

  private endSlide(): void {
    this.slideT = 0;
    this.slideProgress = 1;
    // Stand if there's room, otherwise stay as low as the space requires.
    for (const s of ['stand', 'crouch', 'crawl'] as Stance[]) {
      if (s === 'crawl') {
        this.stance = 'crawl'; // same capsule height as a slide: always fits
        this.want = 'stand';
        return;
      }
      if (this.setStance(s)) {
        this.want = 'stand';
        return;
      }
    }
  }

  /** Run after `world.step()`: notices yanks the player did not ask for. */
  postStep(): void {
    const v = this.body.linvel();
    const jerk = Math.hypot(v.x - this.expectedVel.x, v.z - this.expectedVel.z);
    if (jerk > CHARACTER.stumbleThreshold && this.stumbleCooldown === 0 && this.stance !== 'slide') {
      this.stumbleT = CHARACTER.stumbleTime;
      this.stumbleCooldown = 1.2;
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
    const feetY = t.y - this.half;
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
    const maxToi = this.half - PROBE_RADIUS + GROUND_TOLERANCE;
    const hit = this.pw.world.castShape(t, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: -1, z: 0 }, this.probe, 0, Math.max(0.02, maxToi), true, undefined, Groups.queryGround, undefined, this.body);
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

  /** Put the body back at a spawn point with no velocity, standing. */
  reset(feet = this.spawn): void {
    this.collider.setHalfHeight(CHARACTER.height / 2 - CHARACTER.radius);
    this.collider.setDensity(densityFor(CHARACTER.height));
    this.half = CHARACTER.height / 2;
    this.stance = this.want = 'stand';
    this.body.setTranslation({ x: feet.x, y: feet.y + this.half, z: feet.z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.sinceGrounded = 99;
    this.stumbleT = this.stunT = this.rollT = this.slideT = 0;
    this.jumpBuffer = 0;
    this.cmd.x = 0;
    this.cmd.z = 0;
    this.state = 'airborne';
  }
}

/** Density that keeps the body at CHARACTER.mass whatever the capsule height. */
function densityFor(h: number): number {
  const r = CHARACTER.radius;
  const cyl = Math.max(0.02, h - 2 * r);
  const volume = Math.PI * r * r * cyl + (4 / 3) * Math.PI * r ** 3;
  return CHARACTER.mass / volume;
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
