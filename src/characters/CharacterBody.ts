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
  /** True on the step the pull key was pressed (haul a hanging team-mate up). */
  pull?: boolean;
}

/** Hips path of the climb relative to the ledge: [time s, height above ledge top m, distance past the edge m]. */
export type ClimbPath = [number, number, number][];

/** Fallback climb path (used by tests and if the clip data is missing): up the wall, then over. */
function defaultClimbPath(): ClimbPath {
  const out: ClimbPath = [];
  for (let i = 0; i <= 30; i++) {
    const u = i / 30;
    const e = u * u * (3 - 2 * u);
    out.push([u * 1.6, -1.07 + 1.55 * e, -0.3 * Math.sin(Math.PI * Math.min(1, u * 1.4)) + 0.42 * Math.max(0, (u - 0.6) / 0.4)]);
  }
  return out;
}

let CLIMB_PATH: ClimbPath = defaultClimbPath();
/** Install the climb path measured from the climbing animation. */
export function setClimbPath(p: ClimbPath | undefined): void {
  if (p && p.length > 4) CLIMB_PATH = p;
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
  /** Seconds left of "being pulled up" after the last pull. */
  pulledT = 0;
  /** Seconds left of "pulling" (the puller holds still and faces the chain). */
  pullingT = 0;
  private readonly pullFace = { x: 0, z: 1 };
  private readonly pullDir = { x: 0, z: 0 };
  /** Clip time of the climb in progress, or null. */
  climbTime: number | null = null;
  private climb: { t: number; end: number; ledgeY: number; ex: number; ez: number; dx: number; dz: number; sx: number; sy: number; sz: number; t0: number } | null = null;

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
    this.pulledT = Math.max(0, this.pulledT - dt);
    this.pullingT = Math.max(0, this.pullingT - dt);
    if (this.climb) {
      this.stepClimb(dt);
      return;
    }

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
    if (mag === 0 || this.stunT > 0 || this.pullingT > 0) speed = 0;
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
    } else if (!this.grounded && this.stance === 'stand' && this.jumpBuffer > 0 && this.jumpCooldown === 0 && (mag > 0 || this.pulledT > 0)) {
      // Grab a ledge in front of us (or toward whoever is pulling us) and climb it.
      const cx = mag > 0 ? dx : this.pullDir.x;
      const cz = mag > 0 ? dz : this.pullDir.z;
      const l = Math.hypot(cx, cz) > 0.1 ? this.findLedge(cx, cz) : null;
      if (l) {
        this.jumpBuffer = 0;
        this.startClimb(l);
        return;
      }
    }
    // Being hauled up to a lip: climb over automatically.
    if (!this.grounded && this.pulledT > 0 && this.stance === 'stand' && Math.hypot(this.pullDir.x, this.pullDir.z) > 0.1) {
      const l = this.findLedge(this.pullDir.x, this.pullDir.z);
      if (l && l.h <= CHARACTER.climbMaxLedge - 0.1) {
        this.startClimb(l);
        return;
      }
    }
    if (ev.jumped) {
      // (jump already applied above)
    } else if (this.grounded) {
      // Stand still on walkable slopes: follow the ground plane instead of letting gravity slide us.
      const n = this.groundNormal;
      const along = -(nvx * n.x + nvz * n.z) / Math.max(n.y, 0.3);
      // A small downward bias keeps the capsule in contact; a strong upward pull (the chain) is left alone.
      if (nvy <= along + 0.5) nvy = along + py - 0.05;
    }
    nvy = Math.max(nvy, -CHARACTER.terminalVelocity);

    const gs = this.grounded && !ev.jumped ? 0 : this.pulledT > 0 ? CHARACTER.gravityScale * CHARACTER.pulledGravity : CHARACTER.gravityScale;
    this.body.setGravityScale(gs, false);
    this.body.setLinvel({ x: nvx, y: nvy, z: nvz }, true);
    this.expectedVel.x = nvx;
    this.expectedVel.y = nvy;
    this.expectedVel.z = nvz;

    // Face the direction of travel (or the input while braced).
    // With no input the player keeps facing where they were (being dragged doesn't spin them round).
    // A puller faces along the chain.
    const hx = this.stance === 'slide' ? this.slideDir.x : this.pullingT > 0 ? this.pullFace.x : mag > 0 ? dx : 0;
    const hz = this.stance === 'slide' ? this.slideDir.z : this.pullingT > 0 ? this.pullFace.z : mag > 0 ? dz : 0;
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

  /** A team-mate hauled on the chain: velocity along the chain toward them, briefly reduced gravity. */
  applyPull(dir: { x: number; y: number; z: number }): void {
    const v = this.body.linvel();
    const along = v.x * dir.x + v.y * dir.y + v.z * dir.z;
    const add = Math.max(0, Math.min(CHARACTER.pullImpulse, CHARACTER.pullMaxSpeed - along));
    this.body.setLinvel({ x: v.x + dir.x * add, y: v.y + dir.y * add, z: v.z + dir.z * add }, true);
    this.pulledT = CHARACTER.pullHold;
    const h = Math.hypot(dir.x, dir.z);
    if (h > 0.05) {
      this.pullDir.x = dir.x / h;
      this.pullDir.z = dir.z / h;
    }
  }

  /** This player is hauling: hold position and face along the chain. */
  setPulling(face: { x: number; z: number }): void {
    this.pullingT = 0.6;
    const h = Math.hypot(face.x, face.z);
    if (h > 0.05) {
      this.pullFace.x = face.x / h;
      this.pullFace.z = face.z / h;
    }
  }

  get climbing(): boolean {
    return this.climb !== null;
  }

  /**
   * Climb a ledge by following the climbing clip's own hips path (relative to the ledge), so the
   * hands meet the edge at any ledge height. The body is kinematic for the climb.
   */
  private startClimb(l: { h: number; wallDist: number; dx: number; dz: number }): void {
    const t = this.body.translation();
    const feetY = t.y - this.half;
    const ledgeY = feetY + l.h;
    const hipsRel = t.y + 0.08 - ledgeY; // our hips relative to the ledge top
    const path = CLIMB_PATH;
    // Start where the clip's hips are level with ours (or the first frame if we're lower).
    let i0 = 0;
    while (i0 < path.length - 2 && path[i0][1] < hipsRel) i0++;
    const ex = t.x + l.dx * (l.wallDist + CHARACTER.radius * 0);
    const ez = t.z + l.dz * (l.wallDist + CHARACTER.radius * 0);
    this.climb = { t: path[i0][0], t0: path[i0][0], end: path[path.length - 1][0], ledgeY, ex, ez, dx: l.dx, dz: l.dz, sx: t.x, sy: t.y, sz: t.z };
    this.climbTime = this.climb.t;
    this.facing = Math.atan2(l.dx, l.dz);
    this.body.setBodyType(this.pw.R.RigidBodyType.KinematicPositionBased, true);
    this.events.climbed = true;
    this.state = 'airborne';
  }

  private stepClimb(dt: number): void {
    const c = this.climb!;
    c.t = Math.min(c.end, c.t + dt * CHARACTER.climbSpeed);
    this.climbTime = c.t;
    const path = CLIMB_PATH;
    let i = 0;
    while (i < path.length - 2 && path[i + 1][0] < c.t) i++;
    const a = path[i];
    const b = path[i + 1];
    const u = Math.min(1, Math.max(0, (c.t - a[0]) / Math.max(1e-6, b[0] - a[0])));
    const y = a[1] + (b[1] - a[1]) * u;
    const z = a[2] + (b[2] - a[2]) * u;
    // Clip "z" is distance past the edge toward the ledge (negative = out from the wall).
    let px = c.ex + c.dx * (z - CHARACTER.radius * 0.0);
    let py = c.ledgeY + y - 0.08;
    let pz = c.ez + c.dz * (z - CHARACTER.radius * 0.0);
    // Ease in from where we actually were over the first 0.2 s of the climb.
    const blend = Math.min(1, (c.t - c.t0) / (0.2 * CHARACTER.climbSpeed));
    if (blend < 1) {
      const k = blend * blend * (3 - 2 * blend);
      px = c.sx + (px - c.sx) * k;
      py = c.sy + (py - c.sy) * k;
      pz = c.sz + (pz - c.sz) * k;
    }
    this.body.setNextKinematicTranslation({ x: px, y: py, z: pz });
    this.state = 'airborne';
    if (c.t >= c.end) {
      // Done: back to a normal dynamic body, standing on top, keeping a little forward motion.
      this.body.setBodyType(this.pw.R.RigidBodyType.Dynamic, true);
      this.body.setTranslation({ x: px, y: py + 0.03, z: pz }, true);
      this.body.setLinvel({ x: c.dx * 0.8, y: 0, z: c.dz * 0.8 }, true);
      this.cmd.x = c.dx * 0.8;
      this.cmd.z = c.dz * 0.8;
      this.climb = null;
      this.climbTime = null;
      this.sinceGrounded = 0;
      this.wasGrounded = true;
      this.jumpCooldown = 0.3;
    }
  }

  /** Run after `world.step()`: notices yanks the player did not ask for. */
  postStep(): void {
    if (this.climb) {
      this.state = 'airborne';
      return;
    }
    const v = this.body.linvel();
    const jerk = Math.hypot(v.x - this.expectedVel.x, v.z - this.expectedVel.z);
    if (jerk > CHARACTER.stumbleThreshold && this.stumbleCooldown === 0 && this.stance !== 'slide') {
      this.stumbleT = CHARACTER.stumbleTime;
      this.stumbleCooldown = 1.2;
      this.events.stumbled = true;
    }
    if (this.grounded) this.state = this.stumbleT > 0 ? 'stumbling' : 'grounded';
    else if (this.chainSupport && (Math.abs(v.y) < 1.2 || this.pulledT > 0)) this.state = 'hanging';
    else this.state = this.stumbleT > 0 ? 'stumbling' : 'airborne';
  }

  /** A climbable ledge in direction (dx, dz): its height above our feet and how far away the wall is. */
  private findLedge(dx: number, dz: number): { h: number; wallDist: number; dx: number; dz: number } | null {
    const R = this.pw.R;
    const t = this.body.translation();
    const feetY = t.y - this.half;
    // Must be up against something (check at chest and at the hips).
    const range = CHARACTER.radius + 0.45;
    let wallDist = Infinity;
    for (const yo of [0.3, -0.3, -0.7]) {
      const hit = this.pw.world.castRay(new R.Ray({ x: t.x, y: t.y + yo, z: t.z }, { x: dx, y: 0, z: dz }), range, true, undefined, Groups.queryWorld, undefined, this.body);
      if (hit) wallDist = Math.min(wallDist, hit.timeOfImpact);
    }
    if (!Number.isFinite(wallDist)) return null;
    const reach = CHARACTER.climbMaxLedge + 0.1;
    // Natural rock faces bulge out below the lip, so the wall we touch can be up to ~0.6 m in
    // front of the edge: look for the flat top a little further in each time.
    for (const inset of [0.12, 0.3, 0.5, 0.7]) {
      const ox = t.x + dx * (wallDist + inset);
      const oz = t.z + dz * (wallDist + inset);
      const hit = this.pw.world.castRayAndGetNormal(new R.Ray({ x: ox, y: feetY + reach, z: oz }, { x: 0, y: -1, z: 0 }), reach - CHARACTER.climbMinLedge + 0.05, true, undefined, Groups.queryWorld);
      if (!hit || hit.timeOfImpact < 0.02) return null;
      if (hit.normal.y < 0.8) continue;
      const h = reach - hit.timeOfImpact;
      if (h < CHARACTER.climbMinLedge || h > CHARACTER.climbMaxLedge) return null;
      // Room to stand on top?
      const top = { x: ox + dx * 0.3, y: feetY + h + CHARACTER.height / 2 + 0.05, z: oz + dz * 0.3 };
      const shape = new R.Capsule(CHARACTER.height / 2 - CHARACTER.radius, CHARACTER.radius * 0.9);
      if (this.pw.world.intersectionWithShape(top, { x: 0, y: 0, z: 0, w: 1 }, shape, undefined, Groups.queryWorld, undefined, this.body)) return null;
      // The lip is roughly where the flat top starts.
      return { h, wallDist: wallDist + inset - 0.12, dx, dz };
    }
    return null;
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
    if (this.climb) {
      this.body.setBodyType(this.pw.R.RigidBodyType.Dynamic, true);
      this.climb = null;
      this.climbTime = null;
    }
    this.pulledT = this.pullingT = 0;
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
