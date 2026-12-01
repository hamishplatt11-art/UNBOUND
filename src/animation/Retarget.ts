import * as THREE from 'three';

/**
 * Retargets humanoid animation clips from one skeleton to another with different bone names,
 * proportions, rest pose (T-pose vs A-pose) and facing direction.
 *
 * Method:
 *  1. Bones are matched by a canonical name (mixamorig prefixes stripped, Spine01 → spine1 …).
 *  2. The target is put into a *reference pose* that matches the source rest pose: the hips frame
 *     is aligned (facing + up), then every limb/spine bone is rotated so it points the same way as
 *     its source counterpart. This removes the T-pose/A-pose difference.
 *  3. For every frame, each source bone's rotation *relative to its rest pose* (in model space) is
 *     applied to the target's reference pose, then converted back to local bone rotations.
 *  4. Hips height/translation is scaled by the ratio of hip heights.
 *
 * Everything is computed relative to each model's root, so armature scale (Meshy exports in cm)
 * and root rotations cancel out.
 */
export function canonical(name: string): string {
  return name
    .replace(/^mixamorig[:_]?/i, '')
    .toLowerCase()
    .replace(/[_\s.]/g, '')
    .replace(/^spine0(\d)$/, 'spine$1');
}

const CHAINS: [string, string][] = [
  ['hips', 'spine'],
  ['spine', 'spine1'],
  ['spine1', 'spine2'],
  ['spine2', 'neck'],
  ['neck', 'head'],
  ['leftshoulder', 'leftarm'],
  ['leftarm', 'leftforearm'],
  ['leftforearm', 'lefthand'],
  ['rightshoulder', 'rightarm'],
  ['rightarm', 'rightforearm'],
  ['rightforearm', 'righthand'],
  ['leftupleg', 'leftleg'],
  ['leftleg', 'leftfoot'],
  ['leftfoot', 'lefttoebase'],
  ['rightupleg', 'rightleg'],
  ['rightleg', 'rightfoot'],
  ['rightfoot', 'righttoebase'],
];

/**
 * Spine bones in hierarchy order from the hips up. Naming can't be trusted: Mixamo counts up
 * (Spine → Spine1 → Spine2) but Meshy counts down (Spine02 → Spine01 → Spine).
 */
export function spineChain(root: THREE.Object3D): THREE.Object3D[] {
  let hips: THREE.Object3D | undefined;
  root.traverse((o) => {
    if (!hips && /hips$/i.test(o.name)) hips = o;
  });
  const out: THREE.Object3D[] = [];
  let cur = hips;
  while (cur) {
    const next: THREE.Object3D | undefined = cur.children.find((c) => /spine/i.test(c.name));
    if (!next) break;
    out.push(next);
    cur = next;
  }
  return out;
}

function boneMap(root: THREE.Object3D): Map<string, THREE.Object3D> {
  const m = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    if (((o as THREE.Bone).isBone || /hips/i.test(o.name)) && !/spine/i.test(o.name)) {
      const k = canonical(o.name);
      if (!m.has(k)) m.set(k, o);
    }
  });
  spineChain(root)
    .slice(0, 3)
    .forEach((b, i) => m.set(i === 0 ? 'spine' : `spine${i}`, b));
  return m;
}

/** World matrix of `o` relative to `root`. */
function rel(root: THREE.Object3D, o: THREE.Object3D, out = new THREE.Matrix4()): THREE.Matrix4 {
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  return out.multiplyMatrices(inv, o.matrixWorld);
}

function relPos(root: THREE.Object3D, o: THREE.Object3D): THREE.Vector3 {
  return new THREE.Vector3().setFromMatrixPosition(rel(root, o));
}

function relQuat(root: THREE.Object3D, o: THREE.Object3D): THREE.Quaternion {
  const q = new THREE.Quaternion();
  rel(root, o).decompose(new THREE.Vector3(), q, new THREE.Vector3());
  return q;
}

/** Set a bone's world (root-relative) rotation by solving its local rotation. */
function setRelQuat(root: THREE.Object3D, o: THREE.Object3D, q: THREE.Quaternion): void {
  const parent = o.parent!;
  const pq = parent === root ? new THREE.Quaternion() : relQuat(root, parent);
  o.quaternion.copy(pq.invert().multiply(q));
  o.updateMatrixWorld(true);
}

/** Orthonormal frame of the hips: x = right→left across the thighs, y = up the spine. */
function hipsFrame(root: THREE.Object3D, b: Map<string, THREE.Object3D>): THREE.Quaternion {
  const l = relPos(root, b.get('leftupleg')!);
  const r = relPos(root, b.get('rightupleg')!);
  const h = relPos(root, b.get('hips')!);
  const s = relPos(root, b.get('spine1') ?? b.get('spine')!);
  const x = l.sub(r).normalize();
  const y = s.sub(h);
  y.addScaledVector(x, -y.dot(x)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

export function retargetClips(src: THREE.Object3D, clips: THREE.AnimationClip[], dst: THREE.Object3D, fps = 30): THREE.AnimationClip[] {
  src.updateMatrixWorld(true);
  dst.updateMatrixWorld(true);
  const sb = boneMap(src);
  const db = boneMap(dst);
  const keys = [...db.keys()].filter((k) => sb.has(k));
  if (!sb.has('hips') || !db.has('hips') || !sb.has('leftupleg') || !db.has('leftupleg')) throw new Error('Retarget: hips/legs not found');

  // Save target rest so we can restore it.
  const dstRest = new Map<THREE.Object3D, THREE.Quaternion>();
  const dstRestPos = new Map<THREE.Object3D, THREE.Vector3>();
  dst.traverse((o) => {
    dstRest.set(o, o.quaternion.clone());
    dstRestPos.set(o, o.position.clone());
  });

  // ── 1. Source rest (bind) pose, in source-root space ─────────────────────────────────
  const srcRest = new Map<string, THREE.Quaternion>();
  for (const k of keys) srcRest.set(k, relQuat(src, sb.get(k)!));
  const srcHipsRestPos = relPos(src, sb.get('hips')!);
  const srcFrame = hipsFrame(src, sb);

  // ── 2. Target reference pose matching the source rest pose ────────────────────────────
  const dHips = db.get('hips')!;
  const dstFrame = hipsFrame(dst, db);
  const align = srcFrame.clone().multiply(dstFrame.clone().invert());
  setRelQuat(dst, dHips, align.clone().multiply(relQuat(dst, dHips)));
  for (const [a, b] of CHAINS) {
    const ba = db.get(a);
    const bb = db.get(b);
    const sa = sb.get(a);
    const sbb = sb.get(b);
    if (!ba || !bb || !sa || !sbb) continue;
    const want = relPos(src, sbb).sub(relPos(src, sa)).normalize();
    const have = relPos(dst, bb).sub(relPos(dst, ba)).normalize();
    const d = new THREE.Quaternion().setFromUnitVectors(have, want);
    setRelQuat(dst, ba, d.multiply(relQuat(dst, ba)));
  }
  const dstRef = new Map<string, THREE.Quaternion>();
  for (const k of keys) dstRef.set(k, relQuat(dst, db.get(k)!));
  const dstHipsRefPos = relPos(dst, dHips);
  const heightRatio = dstHipsRefPos.y / Math.max(1e-4, srcHipsRestPos.y);

  // Order target bones parent-first so parent world rotations are ready.
  // (Look bones up by object, not by name: spine keys come from the hierarchy, not the names.)
  const keyOf = new Map<THREE.Object3D, string>();
  for (const k of keys) keyOf.set(db.get(k)!, k);
  const ordered: string[] = [];
  dst.traverse((o) => {
    const k = keyOf.get(o);
    if (k) ordered.push(k);
  });

  // ── 3. Bake each clip ────────────────────────────────────────────────────────────────
  const mixer = new THREE.AnimationMixer(src);
  const out: THREE.AnimationClip[] = [];
  for (const clip of clips) {
    const action = mixer.clipAction(clip);
    action.play();
    const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
    const times = new Float32Array(frames);
    const qv = new Map<string, Float32Array>();
    for (const k of ordered) qv.set(k, new Float32Array(frames * 4));
    const hipsPos = new Float32Array(frames * 3);

    for (let f = 0; f < frames; f++) {
      const t = Math.min(clip.duration, (f / (frames - 1)) * clip.duration);
      times[f] = t;
      mixer.setTime(t);
      src.updateMatrixWorld(true);
      // Reset target to reference, then pose parent-first.
      for (const k of ordered) {
        const o = db.get(k)!;
        o.quaternion.copy(dstRest.get(o)!);
      }
      for (const k of ordered) {
        const o = db.get(k)!;
        const sq = relQuat(src, sb.get(k)!);
        const delta = sq.multiply(srcRest.get(k)!.clone().invert());
        setRelQuat(dst, o, delta.multiply(dstRef.get(k)!));
        qv.get(k)!.set([o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], f * 4);
      }
      // Hips translation (root-relative), scaled to the target's proportions.
      const sp = relPos(src, sb.get('hips')!).sub(srcHipsRestPos).multiplyScalar(heightRatio);
      const wantRel = dstHipsRefPos.clone().add(sp);
      const parent = dHips.parent!;
      const inv = rel(dst, parent).invert();
      const lp = wantRel.applyMatrix4(inv);
      hipsPos.set([lp.x, lp.y, lp.z], f * 3);
    }
    action.stop();
    // Keep quaternion tracks continuous (avoid sign flips between frames).
    const tracks: THREE.KeyframeTrack[] = [];
    for (const k of ordered) {
      const v = qv.get(k)!;
      for (let f = 1; f < frames; f++) {
        const d = v[f * 4] * v[f * 4 - 4] + v[f * 4 + 1] * v[f * 4 - 3] + v[f * 4 + 2] * v[f * 4 - 2] + v[f * 4 + 3] * v[f * 4 - 1];
        if (d < 0) for (let c = 0; c < 4; c++) v[f * 4 + c] *= -1;
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${db.get(k)!.name}.quaternion`, times, v));
    }
    tracks.push(new THREE.VectorKeyframeTrack(`${dHips.name}.position`, times, hipsPos));
    out.push(new THREE.AnimationClip(clip.name, clip.duration, tracks));
  }
  mixer.uncacheRoot(src);

  // Restore target rest pose.
  dst.traverse((o) => {
    o.quaternion.copy(dstRest.get(o)!);
    o.position.copy(dstRestPos.get(o)!);
  });
  dst.updateMatrixWorld(true);
  return out;
}
