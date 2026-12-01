import * as THREE from 'three';
import { spineChain } from './Retarget';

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
  /** Chain pull on this player, model-independent world direction × strength 0..1. */
  pull: THREE.Vector3;
  /** Set for one frame. */
  jumped: boolean;
  landed: number;
  climbed: boolean;
  /** Yaw rate rad/s (lean into turns). */
  turnRate: number;
}

type BoneKey =
  | 'hips' | 'spine' | 'spine1' | 'spine2' | 'neck' | 'head'
  | 'lArm' | 'rArm' | 'lFore' | 'rFore'
  | 'lUpLeg' | 'rUpLeg' | 'lLeg' | 'rLeg' | 'lFoot' | 'rFoot';

const BONE_PATTERNS: Record<BoneKey, RegExp> = {
  hips: /hips$/i,
  spine: /spine$/i,
  spine1: /spine0?1$/i,
  spine2: /spine0?2$/i,
  neck: /neck$/i,
  head: /head$/i,
  lArm: /left_?arm$|leftupperarm$|l_upperarm$/i,
  rArm: /right_?arm$|rightupperarm$|r_upperarm$/i,
  lFore: /left_?forearm$|leftlowerarm$|l_forearm$/i,
  rFore: /right_?forearm$|rightlowerarm$|r_forearm$/i,
  lUpLeg: /left_?up_?leg$|leftupperleg$|l_thigh$/i,
  rUpLeg: /right_?up_?leg$|rightupperleg$|r_thigh$/i,
  lLeg: /left_?leg$|leftlowerleg$|l_calf$/i,
  rLeg: /right_?leg$|rightlowerleg$|r_calf$/i,
  lFoot: /left_?foot$/i,
  rFoot: /right_?foot$/i,
};

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/**
 * Animation state machine for a skinned character.
 *
 * Base layer: idle / walk / run clips cross-faded by ground speed, with playback rate matched
 * to the measured stride of each clip so feet don't slide.
 * Overlay layer: physics-driven poses (airborne ascent/descent, landing compression, bracing
 * against chain tension, hanging, stumbling, leaning into turns) blended in with smoothed
 * weights and applied as rotations about model-space axes, so they work on any humanoid rig.
 */
export class CharacterAnimator {
  readonly mixer: THREE.AnimationMixer;
  readonly bones: Partial<Record<BoneKey, THREE.Bone>> = {};
  private readonly actions: Partial<Record<'idle' | 'walk' | 'run', THREE.AnimationAction>> = {};
  /** Ground speed (m/s) at which each clip's feet stay planted at timeScale 1. */
  readonly natural = { walk: 1.4, run: 4.2 };
  private readonly root: THREE.Object3D;
  private readonly w = { air: 0, fall: 0, hang: 0, brace: 0, land: 0, stumble: 0, climb: 0, lean: 0 };
  private loco = { speed: 0 };
  private hipsRest = new THREE.Vector3();
  private hipsScale = 1;
  private hasHipsTrack = false;
  private time = 0;
  private readonly q = new THREE.Quaternion();
  private readonly pq = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();

  constructor(model: THREE.Object3D, clips: THREE.AnimationClip[], root: THREE.Object3D) {
    this.root = root;
    model.traverse((o) => {
      if (!(o as THREE.Bone).isBone || /spine/i.test(o.name)) return;
      for (const [k, re] of Object.entries(BONE_PATTERNS) as [BoneKey, RegExp][]) {
        if (!this.bones[k] && re.test(o.name)) this.bones[k] = o as THREE.Bone;
      }
    });
    // Spine by hierarchy, not by name (rigs number their spine bones in opposite directions).
    const spine = spineChain(model) as THREE.Bone[];
    this.bones.spine = spine[0];
    this.bones.spine1 = spine[1];
    this.bones.spine2 = spine[2];
    this.mixer = new THREE.AnimationMixer(model);
    const find = (re: RegExp) => clips.find((c) => re.test(c.name));
    const map = { idle: find(/idle/i), walk: find(/walk/i), run: find(/run/i) };
    this.hasHipsTrack = clips.some((c) => c.tracks.some((t) => /hips\.position$/i.test(t.name)));
    for (const [k, clip] of Object.entries(map) as ['idle' | 'walk' | 'run', THREE.AnimationClip | undefined][]) {
      if (!clip) continue;
      const c = stripRootMotion(clip);
      const a = this.mixer.clipAction(c);
      a.play();
      a.setEffectiveWeight(k === 'idle' ? 1 : 0);
      this.actions[k] = a;
    }
    const hips = this.bones.hips;
    if (hips) {
      this.hipsRest.copy(hips.position);
      model.updateMatrixWorld(true);
      this.hipsScale = hips.parent ? hips.parent.getWorldScale(new THREE.Vector3()).y : 1;
    }
    this.measureStrides(map.walk, map.run, model);
  }

  /**
   * Measure how fast each clip "walks": the fore-aft travel of a foot relative to the hips is one
   * step length; a cycle has two steps. Matching playback rate to real speed removes foot sliding.
   */
  private measureStrides(walk: THREE.AnimationClip | undefined, run: THREE.AnimationClip | undefined, model: THREE.Object3D): void {
    const foot = this.bones.lFoot;
    const hips = this.bones.hips;
    if (!foot || !hips) return;
    const measure = (clip: THREE.AnimationClip | undefined): number | null => {
      if (!clip) return null;
      const mixer = new THREE.AnimationMixer(model);
      const a = mixer.clipAction(stripRootMotion(clip));
      a.play();
      let min = Infinity;
      let max = -Infinity;
      const n = 40;
      const inv = new THREE.Matrix4();
      for (let i = 0; i <= n; i++) {
        mixer.setTime((clip.duration * i) / n);
        model.updateMatrixWorld(true);
        inv.copy(this.root.matrixWorld).invert();
        const f = foot.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
        const h = hips.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
        const dz = f.z - h.z;
        min = Math.min(min, dz);
        max = Math.max(max, dz);
      }
      a.stop();
      mixer.uncacheRoot(model);
      const step = max - min;
      return step > 0.05 ? (2 * step) / clip.duration : null;
    };
    const w = measure(walk);
    const r = measure(run);
    if (w) this.natural.walk = w;
    if (r) this.natural.run = r;
    this.poseRest();
  }

  /** Put the skeleton in the first idle frame (used when attaching props). */
  poseRest(): void {
    for (const a of Object.values(this.actions)) a?.setEffectiveWeight(0);
    this.actions.idle?.setEffectiveWeight(1);
    this.mixer.setTime(0);
  }

  update(dt: number, s: AnimInput): void {
    this.time += dt;
    const k = (rate: number) => 1 - Math.exp(-rate * dt);

    // ── Base locomotion blend ──────────────────────────────────────────────────────────
    const groundSpeed = s.grounded ? Math.max(s.speed, s.targetSpeed > 0 ? Math.min(s.targetSpeed, s.speed + 0.6) : 0) : this.loco.speed;
    this.loco.speed += (groundSpeed - this.loco.speed) * k(s.grounded ? 12 : 3);
    const v = this.loco.speed;
    const { walk: nw, run: nr } = this.natural;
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
    const { idle, walk, run } = this.actions;
    idle?.setEffectiveWeight(wi);
    walk?.setEffectiveWeight(ww);
    run?.setEffectiveWeight(wr);
    // Walk and run share a phase so the cross-fade doesn't scissor the legs.
    if (walk && run) {
      const ratio = THREE.MathUtils.clamp(v / nw, 0.55, 1.9);
      const rr = THREE.MathUtils.clamp(v / nr, 0.6, 1.6);
      const blend = wr / Math.max(1e-3, ww + wr);
      const phaseRate = THREE.MathUtils.lerp(ratio / walk.getClip().duration, rr / run.getClip().duration, blend);
      walk.timeScale = phaseRate * walk.getClip().duration;
      run.timeScale = phaseRate * run.getClip().duration;
      if (ww + wr > 0 && Math.abs(walk.time / walk.getClip().duration - run.time / run.getClip().duration) > 0.02 && wr > 0 && ww > 0) {
        run.time = (walk.time / walk.getClip().duration) * run.getClip().duration;
      }
    }
    this.mixer.update(dt);

    // ── Overlay weights (smoothed transitions) ─────────────────────────────────────────
    const w = this.w;
    const airborne = !s.grounded && !s.hanging;
    w.air += ((airborne && s.vy > -3 ? 1 : 0) - w.air) * k(9);
    w.fall += ((airborne && s.vy <= -3 ? 1 : 0) - w.fall) * k(5);
    w.hang += ((s.hanging ? 1 : 0) - w.hang) * k(6);
    const pullStrength = s.pull.length();
    w.brace += ((s.grounded ? Math.min(1, pullStrength) : 0) - w.brace) * k(6);
    w.stumble += ((s.stumbling ? 1 : 0) - w.stumble) * k(10);
    w.lean += (THREE.MathUtils.clamp(s.turnRate * 0.08 * Math.min(1, v / 3), -0.25, 0.25) - w.lean) * k(6);
    if (s.landed > 2) w.land = Math.min(1, w.land + THREE.MathUtils.clamp((s.landed - 2) / 7, 0.25, 1));
    w.land *= Math.exp(-dt * 5.5);
    if (s.climbed) w.climb = 1;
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
    const t = this.time;
    if (B.hips && !this.hasHipsTrack) B.hips.position.y = this.hipsRest.y;

    // Knee/hip bend from a crouch depth (approximate two-bone IK, legs ~0.45 + 0.45 m).
    const crouch = 0.1 * w.brace + 0.22 * w.land + 0.12 * w.air + 0.05 * w.stumble;
    if (crouch > 0.002 && B.hips) {
      const phi = 2 * Math.acos(THREE.MathUtils.clamp(1 - crouch / 0.9, -1, 1));
      const base = this.hasHipsTrack ? B.hips.position.y : this.hipsRest.y;
      B.hips.position.y = base - crouch / this.hipsScale;
      for (const [up, lo] of [
        [B.lUpLeg, B.lLeg],
        [B.rUpLeg, B.rLeg],
      ] as const) {
        this.rot(up, X, -phi / 2);
        this.rot(lo, X, phi);
      }
      this.rot(B.spine, X, phi * 0.18);
    }

    // Airborne ascent: knees tucked, arms out for balance.
    if (w.air > 0.01) {
      this.rot(B.lUpLeg, X, -0.55 * w.air);
      this.rot(B.rUpLeg, X, -0.25 * w.air);
      this.rot(B.lLeg, X, 0.9 * w.air);
      this.rot(B.rLeg, X, 0.5 * w.air);
      this.rot(B.lArm, Z, 0.55 * w.air);
      this.rot(B.rArm, Z, -0.55 * w.air);
    }
    // Falling: arms up and flailing, legs reaching.
    if (w.fall > 0.01) {
      const f = Math.sin(t * 9) * 0.25;
      this.rot(B.lArm, Z, (1.5 + f) * w.fall);
      this.rot(B.rArm, Z, -(1.5 - f) * w.fall);
      this.rot(B.lFore, X, -0.6 * w.fall);
      this.rot(B.rFore, X, -0.6 * w.fall);
      this.rot(B.lUpLeg, X, (-0.35 + f * 0.6) * w.fall);
      this.rot(B.rUpLeg, X, (0.15 - f * 0.6) * w.fall);
      this.rot(B.lLeg, X, 0.5 * w.fall);
      this.rot(B.rLeg, X, 0.3 * w.fall);
      this.rot(B.spine, X, -0.15 * w.fall);
    }
    // Hanging from the chain: both arms up gripping it, legs hanging loose, slight sway.
    if (w.hang > 0.01) {
      const sway = Math.sin(t * 1.7) * 0.08;
      this.rot(B.lArm, X, -2.6 * w.hang);
      this.rot(B.rArm, X, -2.6 * w.hang);
      this.rot(B.lArm, Z, -0.25 * w.hang);
      this.rot(B.rArm, Z, 0.25 * w.hang);
      this.rot(B.lFore, X, -0.5 * w.hang);
      this.rot(B.rFore, X, -0.5 * w.hang);
      this.rot(B.lUpLeg, X, (-0.25 + sway) * w.hang);
      this.rot(B.rUpLeg, X, (-0.05 - sway) * w.hang);
      this.rot(B.lLeg, X, 0.45 * w.hang);
      this.rot(B.rLeg, X, 0.25 * w.hang);
      this.rot(B.spine, X, 0.12 * w.hang);
    }
    // Bracing: lean away from the chain's pull, arms forward to hold it.
    if (w.brace > 0.01 && s.pull.lengthSq() > 1e-6) {
      const local = this.tmp.copy(s.pull).setY(0);
      if (local.lengthSq() > 1e-6) {
        local.normalize().applyQuaternion(this.root.quaternion.clone().invert());
        const axis = new THREE.Vector3().crossVectors(local, Y).normalize();
        this.rot(B.spine, axis, 0.28 * w.brace);
        this.rot(B.spine1, axis, 0.12 * w.brace);
        this.rot(B.lArm, X, -0.9 * w.brace);
        this.rot(B.rArm, X, -0.9 * w.brace);
        this.rot(B.lFore, X, -0.7 * w.brace);
        this.rot(B.rFore, X, -0.7 * w.brace);
      }
    }
    // Stumble: torso pitches and arms windmill briefly.
    if (w.stumble > 0.01) {
      const f = Math.sin(t * 14);
      this.rot(B.spine, X, 0.3 * w.stumble);
      this.rot(B.lArm, Z, (0.9 + f * 0.4) * w.stumble);
      this.rot(B.rArm, Z, -(0.9 - f * 0.4) * w.stumble);
    }
    // Climb over a ledge: arms reach forward/up.
    if (w.climb > 0.01) {
      this.rot(B.lArm, X, -2.0 * w.climb);
      this.rot(B.rArm, X, -2.0 * w.climb);
      this.rot(B.spine, X, 0.35 * w.climb);
    }
    // Lean into turns.
    if (Math.abs(w.lean) > 0.005) this.rot(B.spine, Z, -w.lean);
  }
}

/** Remove horizontal root translation so the physics capsule, not the clip, moves the character. */
function stripRootMotion(clip: THREE.AnimationClip): THREE.AnimationClip {
  const c = clip.clone();
  for (const track of c.tracks) {
    if (/hips\.position$/i.test(track.name)) {
      const v = track.values;
      const x0 = v[0];
      const z0 = v[2];
      for (let i = 0; i < v.length; i += 3) {
        v[i] = x0;
        v[i + 2] = z0;
      }
    }
  }
  return c;
}
