import * as THREE from 'three';
import { Groups, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { MaterialLibrary } from '../rendering/Materials';
import { applyBoxUVs } from '../rendering/Materials';
import { rockPillarGeometry, rockPlatformGeometry } from '../environment/RockGeometry';
import { MovingPlatform, Sweeper } from '../obstacles/Obstacles';
import type { Simulated } from '../gameplay/Simulation';
import type { Interpolator } from '../core/Interpolator';

export interface Checkpoint {
  name: string;
  /** Feet positions for up to four players. */
  spawns: THREE.Vector3[];
  /** Reaching within `radius` of `at` activates it. */
  at: THREE.Vector3;
  radius: number;
}

export interface Prompt {
  at: THREE.Vector3;
  radius: number;
  text: string;
}

export interface Level {
  root: THREE.Group;
  /** Context hints shown when a player stands near them. */
  prompts: Prompt[];
  movers: Simulated[];
  checkpoints: Checkpoint[];
  /** Hanging decorative chains (visual only). */
  decorChains: { top: THREE.Vector3; length: number }[];
}

/**
 * Phase 0 physics test course in The Abyss: an authored route over a lava lake that exercises
 * every system built so far — gaps, a narrow beam, a sweeper, a moving platform, stairs, a ledge
 * that needs a climb, and a stone pillar to wrap the chain around.
 *
 * Route (players head roughly +Z and climb):
 *   Start shelf (y 0) → three stepping stones (gaps 2–2.5 m) → steel beam bridge (0.36 m wide)
 *   → sweeper shelf (y 1) → moving grate over lava → stair shelf (y 1) → broken stairs to y 4
 *   → climb a 1.6 m ledge to the summit shelf (y 5.6).
 */
export function buildAbyssTest(pw: PhysicsWorld, mats: MaterialLibrary, interp: Interpolator): Level {
  const root = new THREE.Group();
  root.name = 'abyss-test';
  const movers: Simulated[] = [];

  const rockMat = mats.pbr('dark_rock', { normalScale: 1.4, envMapIntensity: 0.5 });
  const rockMat2 = mats.pbr('rock_boulder_cracked', { normalScale: 1.4, envMapIntensity: 0.4, color: 0x4e4741 });
  const rust = mats.pbr('rusty_metal_02', { envMapIntensity: 0.6, color: 0x6e625a });
  const plate = mats.pbr('metal_plate', { envMapIntensity: 0.7, color: 0x77716a });
  const concrete = mats.pbr('chipped_concrete', { envMapIntensity: 0.5, color: 0x8c8580 });

  let seed = 11;
  const rock = (x: number, top: number, z: number, w: number, d: number, h = 7, opts: { taper?: number; mat?: THREE.Material; rough?: number } = {}) => {
    const off = new THREE.Vector3(x, top, z);
    const geo = rockPlatformGeometry({ w, d, h, seed: seed++, taper: opts.taper, rough: opts.rough }, off);
    const mesh = new THREE.Mesh(geo, opts.mat ?? rockMat);
    mesh.position.copy(off);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    // Collision: convex hull of the visual rock, so what you see is what you stand on.
    const p = geo.getAttribute('position');
    const pts = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      pts[i * 3] = p.getX(i) + x;
      pts[i * 3 + 1] = p.getY(i) + top;
      pts[i * 3 + 2] = p.getZ(i) + z;
    }
    const desc = pw.R.ColliderDesc.convexHull(pts);
    if (desc) pw.world.createCollider(desc.setFriction(0.9).setCollisionGroups(Groups.world));
    else pw.addStaticCuboid(w / 2, h / 2, d / 2, { x, y: top - h / 2, z });
    return mesh;
  };

  // ── Start shelf and a pillar for practising chain wraps ───────────────────────────────
  rock(0, 0, 0, 10, 10, 9);
  {
    const at = new THREE.Vector3(-2.8, 0, 1.5);
    const geo = rockPillarGeometry(0.45, 3.4, 5, at);
    const m = new THREE.Mesh(geo, rockMat2);
    m.position.copy(at);
    m.castShadow = m.receiveShadow = true;
    root.add(m);
    pw.world.createCollider(pw.R.ColliderDesc.cylinder(1.7, 0.47).setTranslation(at.x, 1.7, at.z).setFriction(0.6).setCollisionGroups(Groups.world));
  }

  // ── Stepping stones ──────────────────────────────────────────────────────────────────
  rock(0.4, 0.3, 7.6, 2.6, 2.6, 6, { taper: 0.5 });
  rock(-0.6, 0.65, 11.9, 2.4, 2.4, 6, { taper: 0.5 });
  rock(1.1, 1.0, 16.4, 3.0, 3.0, 7, { taper: 0.45 });

  // ── Steel beam bridge: rusted I-beam, 0.36 m flange ─────────────────────────────────
  {
    const len = 7.4;
    const z0 = 17.9 + len / 2;
    const beam = iBeam(0.36, 0.42, len, rust);
    beam.position.set(1.1, 1.0, z0);
    root.add(beam);
    pw.addStaticCuboid(0.18, 0.21, len / 2, { x: 1.1, y: 1.0 - 0.21, z: z0 }, undefined, 0.8);
  }

  // ── Sweeper shelf ────────────────────────────────────────────────────────────────────
  rock(1.1, 1.0, 28.6, 7, 9, 8);
  {
    const c = new THREE.Vector3(1.1, 1.0, 28.6);
    const sw = new Sweeper(pw, c, 2.9, 0.5, 1.05);
    movers.push(sw);
    sw.object.add(sweeperVisual(2.9, 0.5, rust));
    root.add(sw.object);
    interp.add(sw.body, sw.object);
  }

  // ── Moving grate over the lava ───────────────────────────────────────────────────────
  {
    const half = new THREE.Vector3(1.3, 0.12, 1.3);
    const a = new THREE.Vector3(1.1, 0.88, 34.5);
    const b = new THREE.Vector3(1.1, 0.88, 40.2);
    const mp = new MovingPlatform(pw, a, b, half, 8, 1.4);
    movers.push(mp);
    mp.object.add(gratePlatform(half, rust, plate));
    root.add(mp.object);
    interp.add(mp.body, mp.object);
  }

  // ── Stair shelf, broken staircase and upper shelves ─────────────────────────────────
  rock(2.6, 1.0, 45.0, 10, 7, 8);
  {
    // Steps climb +X from x = 3.5 to 9.5, rising 3 m. Ramp collider under the steps.
    const steps = 12;
    const run = 6 / steps;
    const rise = 3 / steps;
    for (let i = 0; i < steps; i++) {
      const broken = i === 4 || i === 9;
      const w = broken ? 1.3 : 2.2;
      const g = new THREE.BoxGeometry(run + 0.02, rise * (i + 1) + 0.4, w, 2, 2, 2);
      g.translate(0, -(rise * (i + 1) + 0.4) / 2, 0);
      applyBoxUVs(g, 0.5, new THREE.Vector3(i * 3.1, 0, 0));
      const m = new THREE.Mesh(g, concrete);
      m.position.set(3.5 + run * (i + 0.5), 1.0 + rise * (i + 1), 45.0 + (broken ? -0.45 : 0));
      m.castShadow = m.receiveShadow = true;
      root.add(m);
    }
    // Ramp collider along the average of the step tops (half a riser above the nosing line),
    // extended below the floor at the bottom so there is no lip to catch on.
    const ang = Math.atan2(3, 6);
    const dir = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0);
    const p1 = new THREE.Vector3(9.5, 4.0 + rise / 2, 45.0);
    const p0 = new THREE.Vector3(3.5, 1.0 + rise / 2, 45.0).addScaledVector(dir, -0.6);
    const len = p0.distanceTo(p1);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang);
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const c = p0.clone().add(p1).multiplyScalar(0.5).addScaledVector(n, -0.15);
    pw.addStaticCuboid(len / 2, 0.15, 1.1, c, q, 0.9);
  }
  rock(12.6, 4.0, 45.0, 6.2, 7, 10);
  // Climb: the summit shelf sits 1.6 m above — jump, then press jump again at the lip.
  rock(13.2, 5.6, 51.9, 7, 6.8, 11);

  // ── The Gallery: a collapsed mine gallery that teaches slide, crouch, crawl, leap and big landings ──
  //   corridor floor y 5.6, x 10.6–15.8 between rock walls
  //   z 58.2–58.8  fallen girder, 0.95 m clearance  → only a slide (or a crawl) gets under
  //   z 61–65.5    collapsed slab, 1.35 m clearance → crouch
  //   z 67.5–72    rubble tunnel, 0.85 m clearance  → crawl
  //   z 74.8 → 79  4.2 m gap, 1 m down              → sprint for a long leap
  //   z 84.8       3.8 m drop to the gallery floor  → keep running to roll, or land hard
  const prompts: Prompt[] = [];
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  {
    rock(13.2, 5.6, 65, 6.4, 19.6, 11, { taper: 0.25 });
    rock(10.15, 9.0, 65.4, 0.9, 18.2, 3.8, { taper: 0, rough: 0.2 });
    rock(16.25, 9.0, 65.4, 0.9, 18.2, 3.8, { taper: 0, rough: 0.2 });
    const span = 5.3; // x 10.55 – 15.85
    // Solid "overburden" block from a clearance height up to the wall tops, with a visual face.
    const block = (z0: number, z1: number, clearance: number, mat: THREE.Material) => {
      const bottom = 5.6 + clearance;
      const top = 9.0;
      const g = new THREE.BoxGeometry(span, top - bottom, z1 - z0, 6, 4, 4);
      applyBoxUVs(g, 0.5, new THREE.Vector3(13.2, bottom, z0));
      const m = new THREE.Mesh(g, mat);
      m.position.set(13.2, (top + bottom) / 2, (z0 + z1) / 2);
      m.castShadow = m.receiveShadow = true;
      root.add(m);
      pw.addStaticCuboid(span / 2, (top - bottom) / 2, (z1 - z0) / 2, { x: 13.2, y: (top + bottom) / 2, z: (z0 + z1) / 2 }, undefined, 0.6);
      return bottom;
    };
    // Fallen girder with rubble above it.
    const gb = block(58.2, 58.8, 0.95 + 0.42, concrete);
    const girder = iBeam(0.36, 0.42, span + 0.6, rust);
    girder.rotation.y = Math.PI / 2;
    girder.position.set(13.2, gb, 58.5);
    root.add(girder);
    pw.addStaticCuboid(span / 2, 0.21, 0.18, { x: 13.2, y: gb - 0.21, z: 58.5 });
    // Collapsed slab (crouch).
    block(61, 65.5, 1.35, concrete);
    for (const z of [61.2, 65.3]) {
      const b = iBeam(0.24, 0.3, span, rust);
      b.rotation.y = Math.PI / 2;
      b.position.set(13.2, 5.6 + 1.35, z);
      root.add(b);
    }
    // Rubble tunnel (crawl).
    block(67.5, 72, 0.85, rockMat);
    // Work lamps so the passage reads in the dark.
    for (const z of [59.8, 66.4, 73.2]) {
      const lamp = new THREE.PointLight(0xffb06a, 22, 10, 2);
      lamp.position.set(14.9, 8.2, z);
      root.add(lamp);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.4) }));
      bulb.position.copy(lamp.position);
      root.add(bulb);
      const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.16, 8, 1, true), rust);
      cage.position.copy(lamp.position);
      root.add(cage);
    }
    // Far side of the leap, then the drop to the gallery floor.
    rock(13.2, 4.6, 81.9, 6.4, 5.8, 9, { taper: 0.4 });
    rock(13.4, 0.8, 89.5, 11, 13, 8);
    prompts.push(
      { at: v3(13.2, 5.6, 56.6), radius: 1.9, text: 'Too low to walk under — sprint (Shift) and press C to slide' },
      { at: v3(13.2, 5.6, 60.2), radius: 1.3, text: 'Press C to crouch under the slab' },
      { at: v3(13.2, 5.6, 66.6), radius: 1.3, text: 'Press Z to crawl through the rubble' },
      { at: v3(13.2, 5.6, 73.9), radius: 1.6, text: 'Wide gap — sprint and jump for a long leap' },
      { at: v3(13.2, 4.6, 83.8), radius: 1.6, text: 'Long drop — keep running to roll out of it, or you land hard' },
    );
  }
  prompts.push({ at: v3(0, 0, -1), radius: 2.6, text: 'Hold G for the emote wheel · C crouch · Z crawl' });

  // Old steel gantry posts sticking out of the rock (set dressing that reads as a prison).
  for (const [x, z, h] of [
    [-4.2, -3.6, 4.2],
    [4.3, -3.8, 3.6],
    [-2.1, 26.4, 3.1],
    [15.4, 42.2, 3.4],
  ]) {
    const post = iBeam(0.24, 0.26, h, rust);
    post.rotation.x = -Math.PI / 2;
    post.position.set(x, (x > 14 ? 4.0 : z > 20 ? 1.0 : 0) + h / 2, z);
    root.add(post);
    pw.world.createCollider(pw.R.ColliderDesc.cuboid(0.13, h / 2, 0.13).setTranslation(x, post.position.y, z).setCollisionGroups(Groups.world));
  }

  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const checkpoints: Checkpoint[] = [
    { name: 'The Pit', at: v(0, 0, 0), radius: 0, spawns: [v(-0.8, 0.02, -1), v(0.8, 0.02, -1), v(-1.6, 0.02, -2), v(1.6, 0.02, -2)] },
    { name: 'Sweeper Shelf', at: v(1.1, 1.0, 25.4), radius: 2.2, spawns: [v(0.4, 1.02, 24.7), v(1.8, 1.02, 24.7), v(-0.6, 1.02, 24.6), v(2.8, 1.02, 24.6)] },
    { name: 'Stair Shelf', at: v(1.5, 1.0, 45), radius: 3.5, spawns: [v(0.4, 1.02, 44.2), v(0.4, 1.02, 45.8), v(-1, 1.02, 44.2), v(-1, 1.02, 45.8)] },
    { name: 'Summit Shelf', at: v(13.2, 5.6, 51.9), radius: 3.2, spawns: [v(12.4, 5.62, 51.2), v(14, 5.62, 51.2), v(12.4, 5.62, 52.8), v(14, 5.62, 52.8)] },
    { name: 'The Gallery', at: v(13.2, 5.6, 56.6), radius: 1.6, spawns: [v(12.4, 5.62, 55.6), v(14, 5.62, 55.6), v(12.4, 5.62, 54.6), v(14, 5.62, 54.6)] },
    { name: 'The Leap', at: v(13.2, 4.6, 81.5), radius: 2.2, spawns: [v(12.4, 4.62, 81.2), v(14, 4.62, 81.2), v(12.4, 4.62, 80.2), v(14, 4.62, 80.2)] },
    { name: 'Gallery Floor', at: v(13.4, 0.8, 90), radius: 3.2, spawns: [v(12.6, 0.82, 90), v(14.2, 0.82, 90), v(12.6, 0.82, 91.5), v(14.2, 0.82, 91.5)] },
  ];

  const decorChains = [
    { top: v(-6.5, 16, 9), length: 13 },
    { top: v(6.2, 17, 20), length: 11.5 },
    { top: v(-4.8, 18, 37), length: 15 },
    { top: v(8.5, 19, 33.5), length: 9 },
    { top: v(18.5, 20, 48), length: 12 },
    { top: v(7.5, 19, 78), length: 14 },
    { top: v(19.5, 18, 88), length: 10 },
  ];

  return { root, movers, checkpoints, decorChains, prompts };
}

/** Rusted steel I-beam along local +Z, top flange at y = 0. */
function iBeam(flange: number, depth: number, length: number, mat: THREE.Material): THREE.Mesh {
  const t = 0.022;
  const web = 0.014;
  const s = new THREE.Shape();
  const hw = flange / 2;
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(hw, -t);
  s.lineTo(web / 2, -t);
  s.lineTo(web / 2, -depth + t);
  s.lineTo(hw, -depth + t);
  s.lineTo(hw, -depth);
  s.lineTo(-hw, -depth);
  s.lineTo(-hw, -depth + t);
  s.lineTo(-web / 2, -depth + t);
  s.lineTo(-web / 2, -t);
  s.lineTo(-hw, -t);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 1 });
  g.translate(0, 0, -length / 2);
  g.computeVertexNormals();
  applyBoxUVs(g, 1.2);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function gratePlatform(half: THREE.Vector3, frameMat: THREE.Material, plateMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const top = new THREE.BoxGeometry(half.x * 2 - 0.12, 0.04, half.z * 2 - 0.12);
  applyBoxUVs(top, 0.9);
  const plate = new THREE.Mesh(top, plateMat);
  plate.position.y = half.y - 0.03;
  g.add(plate);
  const bar = (w: number, d: number, x: number, z: number) => {
    const b = new THREE.BoxGeometry(w, half.y * 2, d);
    applyBoxUVs(b, 1.5);
    const m = new THREE.Mesh(b, frameMat);
    m.position.set(x, 0, z);
    g.add(m);
  };
  bar(half.x * 2, 0.1, 0, half.z - 0.05);
  bar(half.x * 2, 0.1, 0, -half.z + 0.05);
  bar(0.1, half.z * 2, half.x - 0.05, 0);
  bar(0.1, half.z * 2, -half.x + 0.05, 0);
  bar(0.08, half.z * 2, 0, 0);
  // Hanging support cables up into the dark.
  const cable = new THREE.CylinderGeometry(0.018, 0.018, 30, 6);
  cable.translate(0, 15, 0);
  for (const [x, z] of [
    [half.x - 0.1, half.z - 0.1],
    [-half.x + 0.1, -half.z + 0.1],
  ]) {
    const c = new THREE.Mesh(cable, frameMat);
    c.position.set(x, half.y, z);
    g.add(c);
  }
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return g;
}

function sweeperVisual(arm: number, height: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, height + 0.3, 24), mat);
  hub.position.y = (height + 0.3) / 2;
  g.add(hub);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.1, 24), mat);
  cap.position.y = height + 0.32;
  g.add(cap);
  const pipeGeo = new THREE.CylinderGeometry(0.13, 0.13, arm, 16);
  pipeGeo.rotateZ(Math.PI / 2);
  applyBoxUVs(pipeGeo, 1.6);
  for (const s of [1, -1]) {
    const p = new THREE.Mesh(pipeGeo, mat);
    p.position.set(s * (arm / 2 + 0.3), height, 0);
    g.add(p);
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 16).rotateZ(Math.PI / 2), mat);
    flange.position.set(s * (arm + 0.3), height, 0);
    g.add(flange);
  }
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return g;
}
