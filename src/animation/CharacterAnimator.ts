import * as THREE from 'three';
import { spineChain } from './Retarget';
import type { JumpKind, LandKind, Stance } from '../characters/CharacterBody';

/** Gameplay timing measured from each source clip by tools/retarget-anims.mjs. */
export interface ClipMeta {
  duration: number;
  takeoff?: number;
  land?: number;
  impact?: number;
  recovered?: number;
  slideStart?: number;
  slideEnd?: number;
  path?: [number, number, number][];
}

/** What the animation system needs to know each frame. Comes from the physics body, never the reverse. */
export interface AnimInput {
  facing: number;
  /** Horizontal speed over the ground (m/s), relative to any moving platform. */
  speed: number;
  /** Speed the player is asking for (lets the walk start before the body is fully moving). */
  targetSpeed: number;
  vy: number;
  grounded: boolean;
  hanging: boolean;
  stumbling: boolean;
  stance: Stance;
  slideProgress: number;
  stunned: boolean;
  /** Chain pull on this player, world direction × strength 0..1. */
  pull: THREE.Vector3;
  /** Set for one frame. */
  jumped: JumpKind | null;
  landed: number;
  landKind: LandKind;
  climbed: boolean;
  /** Yaw rate rad/s (lean into turns). */
  turnRate: number;
  /** Climb clip time while climbing a ledge, else null. */
  climbTime: number | null;
  /** Hauling a team-mate up the chain. */
  pulling: boolean;
}

export const EMOTES = [
  { id: 'Belly_Dance', label: 'Belly dance', loop: true },
  { id: 'Macarena_Dance', label: 'Macarena', loop: true },
  { id: 'Front_Flip', label: 'Front flip', loop: false },
  { id: 'Jumping', label: 'Flip jump', loop: false },
  { id: 'Hard_Landing', label: 'Hero landing', loop: false },
] as const;
export type EmoteId = (typeof EMOTES)[number]['id'];

type BoneKey = 'hips' | 'spine' | 'spine1' | 'spine2' | 'neck' | 'head' | 'lArm' | 'rArm' | 'lFore' | 'rFore' | 'lUpLeg' | 'rUpLeg' | 'lLeg' | 'rLeg' | 'lFoot' | 'rFoot';

const BONE_PATTERNS: Partial<Record<BoneKey, RegExp>> = {
  hips: /hips$/i,
  neck: /neck$/i,
  head: /head$/i,
  lArm: /left_?arm$/i,
  rArm: /right_?arm$/i,
  lFore: /left_?forearm$/i,
  rFore: /right_?forearm$/i,
  lUpLeg: /left_?up_?leg$/i,
  rUpLeg: /right_?up_?leg$/i,
  lLeg: /left_?leg$/i,
  rLeg: /right_?leg$/i,
  lFoot: /left_?foot$/i,
  rFoot: /right_?foot$/i,
};

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

type OverrideKind = 'jump' | 'fall' | 'land' | 'slide' | 'emote' | 'hang' | 'climb' | 'pull';

interface Override {
  kind: OverrideKind;
  action: THREE.AnimationAction;
  weight: number;
  target: number;
  fadeIn: number;
  fadeOut: number;
  /** Driven by gameplay phase (time set manually) rather than played. */
  manual: boolean;
  age: number;
  meta: ClipMeta;
  jumpV0?: number;
}

/**
 * Animation state machine for a skinned character.
 *
 * Base layer (cross-faded by stance): standing idle/walk/run blended by speed, crouched walk, low
 * crawl. Playback rate follows real ground speed using each clip's measured stride, so feet don't
 * slide; at zero speed the crouch/crawl clips hold their pose.
 *
 * Action layer (one at a time, faded in and out): jumps, falls, landings, slides and emotes.
 * Jumps and slides are *driven by gameplay phase*: the clip time is set from vertical velocity
 * (0 at take-off → apex → landing) or slide progress, so the motion always matches the physics
 * whatever the jump height. Landings start at the clip's measured impact frame.
 *
 * Procedural layer: bracing against chain tension, hanging, stumbling, leaning into turns.
 */
export class CharacterAnimator {
  readonly mixer: THREE.AnimationMixer;
  readonly bones: Partial<Record<BoneKey, THREE.Bone>> = {};
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly meta: Record<string, ClipMeta>;
  /** Ground speed (m/s) at which each locomotion clip's feet stay planted at timeScale 1. */
  readonly natural: Record<string, number> = { Walking: 1.4, Running: 4.2, Crouched_Walking: 1.0, Low_Crawl: 0.6 };
  private readonly root: THREE.Object3D;
  private readonly stanceW = { stand: 1, crouch: 0, crawl: 0 };
  private overrides: Override[] = [];
  private readonly w = { hang: 0, brace: 0, land: 0, stumble: 0, climb: 0, lean: 0 };
  private locoSpeed = 0;
  private airTime = 0;
  private time = 0;
  emote: EmoteId | null = null;
  /** Overlay bones that no clip animates: restored to rest each frame so overlays can't accumulate. */
  private readonly unanimated: { bone: THREE.Bone; rest: THREE.Quaternion; restPos: THREE.Vector3 }[] = [];
  private readonly q = new THREE.Quaternion();
  private readonly pq = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();

  constructor(model: THREE.Object3D, clips: THREE.AnimationClip[], root: THREE.Object3D, meta: Record<string, ClipMeta>) {
    this.root = root;
    this.meta = meta;
    model.traverse((o) => {
      if (!(o as THREE.Bone).isBone || /spine/i.test(o.name)) return;
      for (const [k, re] of Object.entries(BONE_PATTERNS) as [BoneKey, RegExp][]) {
        if (!this.bones[k] && re.test(o.name)) this.bones[k] = o as THREE.Bone;
      }
    });
    const spine = spineChain(model) as THREE.Bone[];
    this.bones.spine = spine[0];
    this.bones.spine1 = spine[1];
    this.bones.spine2 = spine[2];

    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of clips) {
      const a = this.mixer.clipAction(clip);
      const loop = /^(Idle|Walking|Running|Crouched_Walking|Low_Crawl|Belly_Dance|Macarena_Dance|Floating|Pulling_A_Rope)$/.test(clip.name);
      a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      a.clampWhenFinished = !loop;
      a.enabled = true;
      a.setEffectiveWeight(0);
      a.play();
      this.actions.set(clip.name, a);
    }
    this.actions.get('Idle')?.setEffectiveWeight(1);
    const animated = new Set(clips.flatMap((c) => c.tracks.map((t) => t.name.split('.')[0])));
    for (const b of new Set(Object.values(this.bones))) {
      if (b && !animated.has(b.name)) {
        this.unanimated.push({ bone: b, rest: b.quaternion.clone(), restPos: b.position.clone() });
        console.warn(`[animation] no clip animates bone "${b.name}"`);
      }
    }
    for (const k of ['Walking', 'Running', 'Crouched_Walking', 'Low_Crawl']) {
      const clip = this.actions.get(k)?.getClip();
      const v = clip ? this.measureStride(clip, model) : null;
      if (v) this.natural[k] = v;
    }
    this.poseRest();
  }

  /**
   * How fast a clip "travels": the fore-aft range of a foot relative to the hips is one step;
   * a cycle has two. Matching playback rate to real speed removes foot sliding.
   */
  private measureStride(clip: THREE.AnimationClip, model: THREE.Object3D): number | null {
    const foot = this.bones.lFoot;
    const hips = this.bones.hips;
    if (!foot || !hips) return null;
    const mixer = new THREE.AnimationMixer(model);
    const a = mixer.clipAction(clip);
    a.play();
    let min = Infinity;
    let max = -Infinity;
    const inv = new THREE.Matrix4();
    for (let i = 0; i <= 40; i++) {
      mixer.setTime((clip.duration * i) / 40);
      model.updateMatrixWorld(true);
      inv.copy(this.root.matrixWorld).invert();
      const f = foot.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
      const h = hips.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
      min = Math.min(min, f.z - h.z);
      max = Math.max(max, f.z - h.z);
    }
    a.stop();
    mixer.uncacheAction(clip, model);
    const step = max - min;
    return step > 0.05 ? (2 * step) / clip.duration : null;
  }

  /** Put the skeleton in the first idle frame (used when attaching props). */
  poseRest(): void {
    for (const a of this.actions.values()) a.setEffectiveWeight(0);
    this.actions.get('Idle')?.setEffectiveWeight(1);
    this.mixer.setTime(0);
  }

  /** Drop every action and overlay (after a respawn). */
  reset(): void {
    for (const o of this.overrides) o.action.setEffectiveWeight(0);
    this.overrides = [];
    this.emote = null;
    this.airTime = 0;
    this.locoSpeed = 0;
    for (const k of Object.keys(this.w) as (keyof typeof this.w)[]) this.w[k] = 0;
    this.stanceW.stand = 1;
    this.stanceW.crouch = this.stanceW.crawl = 0;
  }

  has(name: string): boolean {
    return this.actions.has(name);
  }

  // ── Action layer ───────────────────────────────────────────────────────────────────────
  private push(kind: OverrideKind, clip: string, opts: { fadeIn?: number; fadeOut?: number; manual?: boolean; start?: number; timeScale?: number } = {}): Override | null {
    const action = this.actions.get(clip);
    if (!action) return null;
    for (const o of this.overrides) o.target = 0;
    // Re-use the entry if this clip is already active (e.g. falling → falling).
    let o = this.overrides.find((x) => x.action === action);
    if (!o) {
      o = { kind, action, weight: 0, target: 1, fadeIn: 0.12, fadeOut: 0.2, manual: false, age: 0, meta: this.meta[clip] ?? { duration: action.getClip().duration } };
      this.overrides.push(o);
    }
    o.kind = kind;
    o.target = 1;
    o.age = 0;
    o.manual = !!opts.manual;
    o.fadeIn = opts.fadeIn ?? 0.12;
    o.fadeOut = opts.fadeOut ?? 0.2;
    action.reset();
    action.paused = o.manual;
    action.timeScale = opts.timeScale ?? 1;
    action.time = opts.start ?? 0;
    action.enabled = true;
    action.setEffectiveWeight(o.weight);
    return o;
  }

  private current(): Override | undefined {
    return this.overrides.find((o) => o.target > 0);
  }

  private release(o: Override | undefined): void {
    if (o) o.target = 0;
  }

  playEmote(id: EmoteId): boolean {
    const a = this.actions.get(id);
    if (!a) return false;
    const loop = EMOTES.find((e) => e.id === id)?.loop ?? false;
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    a.clampWhenFinished = !loop;
    this.emote = id;
    this.push('emote', id, { fadeIn: 0.25, fadeOut: 0.3, start: 0 });
    return true;
  }

  stopEmote(): void {
    const o = this.current();
    if (o?.kind === 'emote') this.release(o);
    this.emote = null;
  }

  update(dt: number, s: AnimInput): void {
    this.time += dt;
    const k = (rate: number) => 1 - Math.exp(-rate * dt);
    let cur = this.current();

    // ── Events → action layer ────────────────────────────────────────────────────────────
    if (s.jumped) {
      this.emote = null;
      const clip = s.jumped === 'stand' ? 'Jump' : 'Running_Jump';
      const o = this.push('jump', clip, { manual: true, fadeIn: 0.08, start: this.meta[clip]?.takeoff ?? 0 });
      if (o) o.jumpV0 = Math.max(3, s.vy);
      this.airTime = 0;
    }
    if (s.landed > 0) {
      cur = this.current();
      if (s.landKind === 'roll') this.push('land', 'Falling_To_Roll', { start: this.meta.Falling_To_Roll?.impact ?? 0, timeScale: 1.15, fadeIn: 0.06 });
      else if (s.landKind === 'hard') this.push('land', 'Hard_Landing', { start: this.meta.Hard_Landing?.impact ?? 0, fadeIn: 0.06 });
      else {
        if (cur?.kind === 'jump' && cur.meta.land !== undefined) {
          // Soft landing: let the jump clip play its own landing for a moment, then hand back.
          cur.manual = false;
          cur.action.paused = false;
          cur.action.time = cur.meta.land;
          cur.action.timeScale = s.speed > 1 ? 1.6 : 1.1;
          cur.age = 0;
        } else if (cur?.kind === 'fall') this.release(cur);
        this.w.land = Math.min(1, this.w.land + THREE.MathUtils.clamp((s.landed - 2) / 7, 0.2, 0.8));
      }
      this.airTime = 0;
    }
    if (s.climbed) this.w.climb = 1;

    // Climbing a ledge: the clip is driven by the physics climb time.
    cur = this.current();
    if (s.climbTime !== null) {
      if (cur?.kind !== 'climb') this.push('climb', 'Climbing', { manual: true, fadeIn: 0.12, fadeOut: 0.3, start: s.climbTime });
    } else if (cur?.kind === 'climb') {
      this.release(cur);
      this.airTime = 0;
    }
    // Hanging off the chain: the floating/dangling loop.
    cur = this.current();
    if (s.hanging && s.climbTime === null) {
      if (cur?.kind !== 'hang') this.push('hang', 'Floating', { fadeIn: 0.3, fadeOut: 0.25, start: Math.random() * 2 });
    } else if (cur?.kind === 'hang') this.release(cur);
    // Hauling on the chain.
    cur = this.current();
    if (s.pulling && s.grounded) {
      if (cur?.kind !== 'pull') this.push('pull', 'Pulling_A_Rope', { fadeIn: 0.15, fadeOut: 0.35, start: 0, timeScale: 1.3 });
    } else if (cur?.kind === 'pull') this.release(cur);

    cur = this.current();
    // Airborne without a jump (walked off an edge, knocked off) or a fall that outlasts the jump arc.
    if (!s.grounded && !s.hanging && s.climbTime === null) {
      this.airTime += dt;
      if ((!cur || cur.kind === 'land' || cur.kind === 'emote' || cur.kind === 'slide') && this.airTime > 0.18 && s.vy < -2) this.push('fall', 'Falling_To_Roll', { manual: true, fadeIn: 0.25, start: 0 });
      else if (cur?.kind === 'jump' && cur.manual && cur.jumpV0 && s.vy < -cur.jumpV0 * 1.25) this.push('fall', 'Falling_To_Roll', { manual: true, fadeIn: 0.3, start: 0 });
    }

    // Slides.
    cur = this.current();
    if (s.stance === 'slide') {
      if (cur?.kind !== 'slide') this.push('slide', 'Sprint_To_Backslide', { manual: true, fadeIn: 0.1, fadeOut: 0.25, start: this.meta.Sprint_To_Backslide?.slideStart ?? 0 });
    } else if (cur?.kind === 'slide') this.release(cur);

    // Emotes end when the player moves, jumps or leaves the ground.
    cur = this.current();
    if (cur?.kind === 'emote' && (s.targetSpeed > 0.1 || !s.grounded)) this.stopEmote();

    // ── Drive the active action ──────────────────────────────────────────────────────────
    cur = this.current();
    if (cur) {
      cur.age += dt;
      const m = cur.meta;
      const a = cur.action;
      if (cur.kind === 'jump' && cur.manual) {
        const v0 = cur.jumpV0 ?? 5.8;
        const phase = THREE.MathUtils.clamp((v0 - s.vy) / (2 * v0), 0, 0.97);
        const t0 = m.takeoff ?? 0;
        a.time = t0 + phase * ((m.land ?? m.duration) - t0);
      } else if (cur.kind === 'jump') {
        // Post-landing recovery from the jump clip: short, then back to locomotion.
        if (cur.age > (s.speed > 1 ? 0.18 : 0.45)) this.release(cur);
      } else if (cur.kind === 'fall') {
        // Hold the airborne frames at the start of the roll clip, with a little flail.
        a.time = Math.max(0, (m.impact ?? 0.06) - 0.02) * (0.5 + 0.5 * Math.sin(this.time * 5));
        if (s.grounded) this.release(cur);
      } else if (cur.kind === 'slide') {
        const a0 = m.slideStart ?? 0;
        const a1 = m.slideEnd ?? m.duration;
        a.time = a0 + THREE.MathUtils.clamp(s.slideProgress, 0, 1) * (a1 - a0);
      } else if (cur.kind === 'land') {
        const end = m.recovered ?? m.duration;
        const canCut = !s.stunned && s.targetSpeed > 0.1 && cur.age > 0.25;
        if (a.time >= end - 0.05 || canCut || !s.grounded) this.release(cur);
      } else if (cur.kind === 'climb') {
        a.time = Math.min(s.climbTime ?? a.time, a.getClip().duration - 0.001);
      } else if (cur.kind === 'emote') {
        if (a.loop === THREE.LoopOnce && a.time >= a.getClip().duration - 0.02) this.stopEmote();
      }
    }

    // Fade weights; drop finished overrides.
    let overW = 0;
    for (const o of this.overrides) {
      const up = o.target > o.weight;
      const rate = 1 / Math.max(0.01, up ? o.fadeIn : o.fadeOut);
      o.weight = up ? Math.min(o.target, o.weight + rate * dt) : Math.max(o.target, o.weight - rate * dt);
      overW += o.weight;
    }
    this.overrides = this.overrides.filter((o) => {
      if (o.weight <= 0 && o.target === 0) {
        o.action.setEffectiveWeight(0);
        return false;
      }
      return true;
    });
    const scale = overW > 1 ? 1 / overW : 1;
    for (const o of this.overrides) o.action.setEffectiveWeight(o.weight * scale);
    const baseW = Math.max(0, 1 - Math.min(1, overW));

    // ── Base layer: stance cross-fade + speed blends ─────────────────────────────────────
    const st = s.stance === 'slide' ? 'crawl' : s.stance;
    for (const key of ['stand', 'crouch', 'crawl'] as const) this.stanceW[key] += ((st === key ? 1 : 0) - this.stanceW[key]) * k(9);
    const sw = this.stanceW.stand + this.stanceW.crouch + this.stanceW.crawl || 1;

    // Dragged by the chain without asking to move: feet stay planted (a skid), no walk cycle.
    const dragged = s.targetSpeed === 0 && s.pull.length() > 0.25;
    const groundSpeed = !s.grounded ? this.locoSpeed : dragged ? 0 : Math.max(s.speed, s.targetSpeed > 0 ? Math.min(s.targetSpeed, s.speed + 0.5) : 0);
    this.locoSpeed += (groundSpeed - this.locoSpeed) * k(s.grounded ? 12 : 3);
    const v = this.locoSpeed;
    const nw = this.natural.Walking;
    const nr = this.natural.Running;
    let wi = 0;
    let ww = 0;
    let wr = 0;
    if (v < 0.15) wi = 1;
    else if (v < nw) {
      const t = (v - 0.15) / (nw - 0.15);
      wi = 1 - t;
      ww = t;
    } else if (v < nr) {
      const t = (v - nw) / (nr - nw);
      ww = 1 - t;
      wr = t;
    } else wr = 1;
    const stand = (this.stanceW.stand / sw) * baseW;
    const idle = this.actions.get('Idle');
    const walk = this.actions.get('Walking');
    const run = this.actions.get('Running');
    idle?.setEffectiveWeight(wi * stand);
    walk?.setEffectiveWeight(ww * stand);
    run?.setEffectiveWeight(wr * stand);
    if (walk && run) {
      // Walk and run share a phase so the cross-fade doesn't scissor the legs.
      const ratio = THREE.MathUtils.clamp(v / nw, 0.55, 1.9);
      const rr = THREE.MathUtils.clamp(v / nr, 0.6, 1.7);
      const blend = wr / Math.max(1e-3, ww + wr);
      const phaseRate = THREE.MathUtils.lerp(ratio / walk.getClip().duration, rr / run.getClip().duration, blend);
      walk.timeScale = phaseRate * walk.getClip().duration;
      run.timeScale = phaseRate * run.getClip().duration;
      if (ww > 0 && wr > 0) run.time = (walk.time / walk.getClip().duration) * run.getClip().duration;
    }
    for (const [name, key] of [
      ['Crouched_Walking', 'crouch'],
      ['Low_Crawl', 'crawl'],
    ] as const) {
      const a = this.actions.get(name);
      if (!a) continue;
      a.setEffectiveWeight((this.stanceW[key] / sw) * baseW);
      // Hold the pose when still; otherwise play at the rate that matches the ground speed.
      a.timeScale = v < 0.08 ? 0 : THREE.MathUtils.clamp(v / this.natural[name], 0.3, 2);
    }

    for (const u of this.unanimated) {
      u.bone.quaternion.copy(u.rest);
      u.bone.position.copy(u.restPos);
    }
    this.mixer.update(dt);

    // ── Procedural layer ─────────────────────────────────────────────────────────────────
    const w = this.w;
    w.hang += ((s.hanging ? 1 : 0) - w.hang) * k(6);
    const pullStrength = s.pull.length();
    w.brace += ((s.grounded && s.stance === 'stand' && !this.current() ? Math.min(1, Math.max(0, pullStrength - 0.15) * 1.2) : 0) - w.brace) * k(5);
    w.stumble += ((s.stumbling && s.stance === 'stand' ? 1 : 0) - w.stumble) * k(10);
    w.lean += (THREE.MathUtils.clamp(s.turnRate * 0.08 * Math.min(1, v / 3), -0.25, 0.25) * (s.stance === 'stand' ? 1 : 0) - w.lean) * k(6);
    w.land *= Math.exp(-dt * 6);
    w.climb *= Math.exp(-dt * 3);
    this.applyOverlay(s);
  }

  /** Rotate a bone about a model-space axis (handles any rig's local bone orientation). */
  private rot(b: THREE.Bone | undefined, modelAxis: THREE.Vector3, angle: number): void {
    if (!b || Math.abs(angle) < 1e-4 || !b.parent) return;
    this.axis.copy(modelAxis).applyQuaternion(this.root.quaternion);
    b.parent.getWorldQuaternion(this.pq).invert();
    this.axis.applyQuaternion(this.pq).normalize();
    this.q.setFromAxisAngle(this.axis, angle);
    b.quaternion.premultiply(this.q);
    b.updateMatrixWorld(true);
  }

  private applyOverlay(s: AnimInput): void {
    const B = this.bones;
    const w = this.w;
    this.root.updateMatrixWorld(true);

    // Small landing compression (big landings use clips).
    if (w.land > 0.01) {
      this.rot(B.lUpLeg, X, -0.35 * w.land);
      this.rot(B.rUpLeg, X, -0.35 * w.land);
      this.rot(B.lLeg, X, 0.6 * w.land);
      this.rot(B.rLeg, X, 0.6 * w.land);
      this.rot(B.spine, X, 0.2 * w.land);
    }
    // Bracing: knees bent a little, lean back away from the chain's pull, hands toward the chain.
    if (w.brace > 0.01 && s.pull.lengthSq() > 1e-6) {
      const local = this.tmp.copy(s.pull).setY(0);
      if (local.lengthSq() > 1e-6) {
        local.normalize().applyQuaternion(this.root.quaternion.clone().invert());
        const axis = new THREE.Vector3().crossVectors(local, Y).normalize();
        this.rot(B.lUpLeg, X, -0.18 * w.brace);
        this.rot(B.rUpLeg, X, -0.18 * w.brace);
        this.rot(B.lLeg, X, 0.3 * w.brace);
        this.rot(B.rLeg, X, 0.3 * w.brace);
        this.rot(B.spine, axis, 0.14 * w.brace);
        this.rot(B.spine1, axis, 0.06 * w.brace);
        this.rot(B.lArm, X, -0.35 * w.brace);
        this.rot(B.rArm, X, -0.35 * w.brace);
        this.rot(B.lFore, X, -0.45 * w.brace);
        this.rot(B.rFore, X, -0.45 * w.brace);
      }
    }
    // Stumble: a short off-balance lurch (arms out a little), not a windmill.
    if (w.stumble > 0.01) {
      this.rot(B.spine, X, 0.12 * w.stumble);
      this.rot(B.lArm, Z, 0.45 * w.stumble);
      this.rot(B.rArm, Z, -0.45 * w.stumble);
    }
    // Lean into turns.
    if (Math.abs(w.lean) > 0.005) this.rot(B.spine, Z, -w.lean);
  }
}
