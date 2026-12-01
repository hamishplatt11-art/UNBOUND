/**
 * Every gameplay tuning number lives here so playtest changes stay in one place.
 * Units are SI: metres, seconds, kilograms.
 */
export const PHYSICS = {
  /** Fixed simulation rate. Rendering runs at whatever the display allows. */
  hz: 60,
  /** Never simulate more than this many steps in one rendered frame (spiral-of-death guard). */
  maxStepsPerFrame: 5,
  gravity: 9.81,
  solverIterations: 8,
} as const;

export const CHARACTER = {
  height: 1.8,
  radius: 0.3,
  mass: 72,
  /** Characters fall a little heavier than raw g so jumps read as weighty, not floaty. */
  gravityScale: 1.55,
  walkSpeed: 2.0,
  runSpeed: 4.5,
  sprintSpeed: 6.0,
  jumpHeight: 1.1,
  /** Horizontal acceleration while grounded (m/s²); also how hard a standing player braces. */
  groundAccel: 32,
  groundDecel: 38,
  /**
   * How hard a planted player can push against outside forces (the chain) while holding their
   * commanded velocity. Separate from groundAccel so hauling strength doesn't make walking twitchy.
   */
  gripAccel: 50,
  airAccel: 7,
  coyoteTime: 0.12,
  jumpBuffer: 0.15,
  terminalVelocity: 42,
  /** Steepest walkable slope, degrees. */
  maxSlope: 50,
  /** Seconds of reduced control after being yanked by the chain. */
  stumbleTime: 0.45,
  /** A sudden velocity change bigger than this (m/s) that the player did not ask for causes a stumble. */
  stumbleThreshold: 4.2,
  turnRate: 11,
  /** Capsule heights per stance (metres). Low = crawling or sliding. */
  crouchHeight: 1.2,
  lowHeight: 0.7,
  crouchSpeed: 1.6,
  crawlSpeed: 0.85,
  /** Sliding: needs at least this ground speed to start (i.e. sprinting), then decelerates. */
  slideMinSpeed: 4.8,
  slideSpeed: 7.0,
  slideDecel: 3.2,
  slideTime: 1.0,
  slideSteer: 1.4,
  /** Landings faster than this (m/s, ≈ a 2.7 m drop) are heavy: a roll if moving, otherwise a hard landing. */
  heavyLanding: 9.0,
  rollMinSpeed: 2.6,
  rollTime: 0.7,
  /** Seconds of no control after a hard landing. */
  hardLandingStun: 0.9,
  /** Ground speed thresholds that pick the jump style (animation only — the physics jump is the same). */
  runJumpSpeed: 1.2,
  leapJumpSpeed: 5.2,
  /** Pulling a hanging team-mate up (spam the pull key): velocity added per press along the chain. */
  pullImpulse: 1.5,
  pullMaxSpeed: 3.0,
  /** Gravity scale on a player being actively pulled (each press holds them for pullHold seconds). */
  pulledGravity: 0.25,
  pullHold: 0.35,
  /** Ledge climbing: highest ledge you can grab (above the feet) and clip playback speed. */
  climbMaxLedge: 2.15,
  climbMinLedge: 0.45,
  climbSpeed: 1.6,
} as const;

export const CHAIN = {
  /** Straight-line length of the chain between two waist restraints. */
  length: 4.2,
  segments: 14,
  segmentRadius: 0.04,
  /** Mass of one physics segment (kg). 14 × 1.3 kg ≈ 18 kg of heavy steel chain. */
  segmentMass: 1.3,
  linearDamping: 0.3,
  angularDamping: 1.5,
  friction: 0.12,
  /** Fraction of the length at which the HUD and audio treat the chain as taut. */
  tautRatio: 0.97,
  /** Height of the waist anchor above the body centre (body centre is 0.9 m above the feet). */
  waistOffset: 0.08,
  /** Visual link dimensions. Pitch is the distance between consecutive link centres. */
  linkWire: 0.0095,
  linkInnerRadius: 0.017,
  linkStraight: 0.034,
} as const;

export const CAMERA = {
  distance: 4.6,
  minDistance: 2.4,
  maxDistance: 8,
  height: 1.55,
  fov: 68,
  minPitch: -1.2,
  maxPitch: 0.75,
  collisionPadding: 0.22,
} as const;

export const WORLD = {
  /** Anything below this height is lava: the team respawns. */
  killHeight: -5.2,
  lavaHeight: -6,
} as const;
