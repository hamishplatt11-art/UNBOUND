// Offline animation pipeline: Mixamo FBX clips → retargeted onto the Meshy character rig → one JSON.
//
//   node --experimental-strip-types tools/retarget-anims.mjs
//
// Reads every assets-src/animations/*.fbx, retargets it onto the skeleton inside
// public/assets/characters/reyes.glb (same rig as every Meshy auto-rigged character), handles
// root motion per clip, measures gameplay timing from the source motion (take-off and landing
// frames from foot height, impact frames, slide phases) and writes
// public/assets/animations/reyes_anims.json.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { retargetClips, canonical } from '../src/animation/Retarget.ts';

const SRC = 'assets-src/animations';
const TARGET = 'public/assets/characters/reyes.glb';
const OUT = 'public/assets/animations/reyes_anims.json';
const FPS = 30;

/**
 * How each clip's root (hips) translation is handled. The physics capsule moves the character, so
 * horizontal root motion is always removed. `clampY` also removes upward hips motion (jumps: the
 * capsule already rises). `keepY` keeps it (crouches, crawls, landings, in-place flips).
 */
const ROOT = {
  Idle: 'keepY', Walking: 'keepY', Running: 'keepY', Crouched_Walking: 'keepY', Low_Crawl: 'keepY',
  Jump: 'clampY', Running_Jump: 'clampY', Jumping: 'clampY',
  Front_Flip: 'keepY', Hard_Landing: 'keepY', Falling_To_Roll: 'keepY', Sprint_To_Backslide: 'keepY',
  Belly_Dance: 'keepY', Macarena_Dance: 'keepY',
  Pulling_A_Rope: 'keepY',
  // The physics capsule carries these through space; the hips stay at standing height over the feet.
  Floating: 'fixY', Climbing: 'fixY',
};

/** Trim long clips to their usable loop (seconds). Pulling_A_Rope has a wind-up/down at each end. */
const TRIM = { Pulling_A_Rope: [1.47, 13.26] };

// ── Target skeleton from the GLB's node graph (no textures needed) ──────────────────────────
function loadTargetSkeleton(path) {
  const b = readFileSync(path);
  const len = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + len).toString());
  const joints = new Set(j.skins?.flatMap((s) => s.joints) ?? []);
  const objs = j.nodes.map((n, i) => {
    const o = joints.has(i) ? new THREE.Bone() : new THREE.Object3D();
    o.name = THREE.PropertyBinding.sanitizeNodeName(n.name ?? `node${i}`);
    if (n.translation) o.position.fromArray(n.translation);
    if (n.rotation) o.quaternion.fromArray(n.rotation);
    if (n.scale) o.scale.fromArray(n.scale);
    return o;
  });
  j.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => objs[i].add(objs[c])));
  const root = new THREE.Group();
  for (const i of j.scenes[j.scene ?? 0].nodes) root.add(objs[i]);
  root.updateMatrixWorld(true);
  return root;
}

function findBone(root, key) {
  let found = null;
  root.traverse((o) => {
    if (!found && canonical(o.name) === key) found = o;
  });
  return found;
}

/** Per-frame lowest foot/toe height and hips height (root space), sampled from the source. */
function sampleMotion(src, clip) {
  const mixer = new THREE.AnimationMixer(src);
  const a = mixer.clipAction(clip);
  a.setLoop(THREE.LoopOnce, 1);
  a.clampWhenFinished = true;
  a.play();
  const bones = ['lefttoebase', 'righttoebase', 'leftfoot', 'rightfoot'].map((k) => findBone(src, k)).filter(Boolean);
  const hips = findBone(src, 'hips');
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const frames = Math.round(clip.duration * FPS) + 1;
  const out = [];
  const v = new THREE.Vector3();
  for (let f = 0; f < frames; f++) {
    const t = Math.min(clip.duration - 1e-4, f / FPS);
    mixer.setTime(t);
    src.updateMatrixWorld(true);
    let foot = Infinity;
    for (const b of bones) foot = Math.min(foot, v.setFromMatrixPosition(b.matrixWorld).applyMatrix4(inv).y);
    const hp = v.setFromMatrixPosition(hips.matrixWorld).applyMatrix4(inv).clone();
    const hand = findBone(src, 'lefthand');
    const hz = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld).applyMatrix4(inv).z;
    out.push({ t, foot, hips: hp.y, hipsZ: hp.z, handZ: hz });
  }
  a.stop();
  mixer.uncacheRoot(src);
  return out;
}

/** Gameplay timing measured from the motion itself. Units: seconds. */
function measure(name, m, standHips) {
  const ground = Math.min(...m.map((s) => s.foot));
  const tol = standHips * 0.04; // ~4 cm on a person
  const meta = { duration: m[m.length - 1].t };
  const airborne = (s) => s.foot > ground + tol;
  if (/^(Jump|Running_Jump|Jumping|Front_Flip)$/.test(name)) {
    // The longest airborne stretch (ignores small steps in the run-up).
    let best = [0, 0];
    for (let i = 0; i < m.length; ) {
      if (!airborne(m[i])) {
        i++;
        continue;
      }
      let k = i;
      while (k < m.length && airborne(m[k])) k++;
      if (k - i > best[1] - best[0]) best = [i, k];
      i = k;
    }
    meta.takeoff = m[best[0]].t;
    meta.land = m[Math.min(m.length - 1, best[1])].t;
  }
  if (/^(Hard_Landing|Falling_To_Roll)$/.test(name)) {
    // Starts in the air; impact is the first frame a foot reaches the final ground level.
    const i = m.findIndex((s) => s.foot <= ground + tol);
    meta.impact = m[Math.max(0, i)].t;
    // Back on their feet: hips return to 90 % of standing height after the lowest point.
    let lo = i;
    for (let k = i; k < m.length; k++) if (m[k].hips < m[lo].hips) lo = k;
    const up = m.findIndex((s, k) => k > lo && s.hips >= standHips * 0.9);
    meta.recovered = up > 0 ? m[up].t : meta.duration;
  }
  if (name === 'Climbing') {
    // The physics follows the clip's own hips path. Express it relative to the ledge: top = where
    // the feet end up, edge = where the hands grip at the start. Scaled to metres on our rig later.
    const ledgeTop = m[m.length - 1].foot;
    const edgeZ = m[0].handZ;
    meta.path = m.map((s) => [s.t, s.hips - ledgeTop, s.hipsZ - edgeZ]);
  }
  if (name === 'Sprint_To_Backslide') {
    const down = m.findIndex((s) => s.hips < standHips * 0.7);
    let last = down;
    for (let k = down; k < m.length; k++) if (m[k].hips < standHips * 0.45) last = k;
    meta.slideStart = m[Math.max(0, down - 3)].t;
    meta.slideEnd = m[last].t;
  }
  return meta;
}

function fixRoot(clip, mode, hipsName, standLocalY) {
  for (const tr of clip.tracks) {
    if (tr.name !== `${hipsName}.position`) continue;
    const v = tr.values;
    const x0 = v[0];
    const z0 = v[2];
    for (let i = 0; i < v.length; i += 3) {
      v[i] = x0;
      v[i + 2] = z0;
      if (mode === 'clampY') v[i + 1] = Math.min(v[i + 1], standLocalY);
      if (mode === 'fixY') v[i + 1] = standLocalY;
    }
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────────────────
const dst = loadTargetSkeleton(TARGET);
const files = readdirSync(SRC).filter((f) => f.endsWith('.fbx')).sort();
const loader = new FBXLoader();
const result = { version: 1, fps: FPS, source: 'Mixamo FBX supplied by the project owner', clips: [], meta: {} };
let forward = 1;
let standLocalY = null;
let dstStandHips = null;
const dstHips = findBone(dst, 'hips');

// The idle clip defines the standing hips height used for clamping jumps.
const order = files.sort((a, b) => (a.startsWith('Idle') ? -1 : b.startsWith('Idle') ? 1 : 0));
for (const f of order) {
  const name = f.replace(/\.fbx$/, '');
  const buf = readFileSync(`${SRC}/${f}`);
  const src = loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  src.updateMatrixWorld(true);
  const clip = src.animations[0];
  clip.name = name;
  // Drop scale tracks and finger tracks (the Meshy rig has no fingers).
  clip.tracks = clip.tracks.filter((t) => !/\.scale$/.test(t.name) && !/Hand(Thumb|Index|Middle|Ring|Pinky)/.test(t.name));

  if (TRIM[name]) {
    const [a, b] = TRIM[name];
    const fps = 30;
    const sub = THREE.AnimationUtils.subclip(clip, name, Math.round(a * fps), Math.round(b * fps), fps);
    clip.tracks = sub.tracks;
    clip.duration = sub.duration;
  }
  const restHips = new THREE.Vector3().setFromMatrixPosition(findBone(src, 'hips').matrixWorld).applyMatrix4(new THREE.Matrix4().copy(src.matrixWorld).invert()).y;
  const motion = sampleMotion(src, clip);
  const meta = measure(name, motion, restHips);

  const toe = findBone(src, 'lefttoebase');
  const foot = findBone(src, 'leftfoot');
  if (name === 'Idle') forward = Math.sign(new THREE.Vector3().setFromMatrixPosition(toe.matrixWorld).z - new THREE.Vector3().setFromMatrixPosition(foot.matrixWorld).z) || 1;

  const [out] = retargetClips(src, [clip], dst, FPS);
  if (name === 'Idle') {
    const tr = out.tracks.find((t) => t.name === `${dstHips.name}.position`);
    let s = 0;
    for (let i = 1; i < tr.values.length; i += 3) s += tr.values[i];
    standLocalY = s / (tr.values.length / 3);
  }
  fixRoot(out, ROOT[name] ?? 'keepY', dstHips.name, standLocalY ?? Infinity);
  out.optimize();
  result.clips.push(THREE.AnimationClip.toJSON(out));
  if (meta.path) {
    // Source units → metres on our rig (ratio of standing hips heights).
    const k = (dstStandHips ?? 0.98) / restHips;
    meta.path = meta.path.map(([t, y, z]) => [t, y * k, z * k]);
  }
  if (name === 'Idle') dstStandHips = new THREE.Vector3().setFromMatrixPosition(dstHips.matrixWorld).applyMatrix4(new THREE.Matrix4().copy(dst.matrixWorld).invert()).y;
  result.meta[name] = meta;
  console.log(name.padEnd(22), JSON.stringify(meta));
}
result.forward = forward;
mkdirSync('public/assets/animations', { recursive: true });
// Round to 4 decimals to keep the file small.
const json = JSON.stringify(result, (k, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v));
writeFileSync(OUT, json);
console.log(`wrote ${OUT} (${(json.length / 1024).toFixed(0)} KB), forward ${forward}`);
