import * as THREE from 'three';
import { Groups, type PhysicsWorld } from '../physics/PhysicsWorld';
import { applyBoxUVs, type MaterialLibrary } from '../rendering/Materials';
import { rockPillarGeometry, rockPlatformGeometry } from '../environment/RockGeometry';
import { MovingPlatform, Sweeper, RotatingDeck } from '../obstacles/Obstacles';
import type { Simulated } from '../gameplay/Simulation';
import type { Interpolator } from '../core/Interpolator';
import type { Surface, Theme } from './Theme';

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

/** What a built level hands to the game. */
export interface Level {
  root: THREE.Group;
  movers: Simulated[];
  checkpoints: Checkpoint[];
  prompts: Prompt[];
  decorChains: { top: THREE.Vector3; length: number }[];
  /** Reaching here with the whole team finishes the level. */
  finish: { at: THREE.Vector3; radius: number };
  /** Where the main-menu camera orbits. */
  menuView: { center: THREE.Vector3; radius: number; height: number };
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Level-building kit: every level is assembled from these pieces (procedural rock, I-beams,
 * slabs, stairs, sweepers, moving and rotating decks, overhead blocks for crouch/crawl/slide
 * gaps), textured by the level's theme. Each piece creates its visual mesh *and* a matching
 * collider, so what you see is what you stand on.
 */
export class Kit {
  readonly root = new THREE.Group();
  readonly movers: Simulated[] = [];
  readonly checkpoints: Checkpoint[] = [];
  readonly prompts: Prompt[] = [];
  readonly decorChains: { top: THREE.Vector3; length: number }[] = [];
  readonly m: Record<'rock' | 'cap' | 'stone' | 'metal' | 'deck' | 'slab' | 'wall' | 'wood', THREE.MeshStandardMaterial>;
  private readonly pw: PhysicsWorld;
  private readonly interp: Interpolator;
  private seed = 11;

  constructor(pw: PhysicsWorld, mats: MaterialLibrary, interp: Interpolator, theme: Theme) {
    this.pw = pw;
    this.interp = interp;
    const mk = (s: Surface | undefined, fallback: Surface) => {
      const t = s ?? fallback;
      return mats.pbr(t.set, { color: t.tint, normalScale: t.normal ?? 1.2, envMapIntensity: t.env ?? 0.6 });
    };
    this.m = {
      rock: mk(theme.rock, theme.rock),
      cap: mk(theme.cap, theme.rock),
      stone: mk(theme.stone, theme.stone),
      metal: mk(theme.metal, theme.metal),
      deck: mk(theme.deck, theme.deck),
      slab: mk(theme.slab, theme.slab),
      wall: mk(theme.wall, theme.wall),
      wood: mk(theme.wood, theme.deck),
    };
    this.capOn = !!theme.cap;
  }
  private readonly capOn: boolean;

  private add(mesh: THREE.Mesh): THREE.Mesh {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.root.add(mesh);
    return mesh;
  }

  /** Irregular rock shelf; walkable top at `top`, collider = convex hull of the visual. */
  rock(x: number, top: number, z: number, w: number, d: number, h = 7, opts: { taper?: number; rough?: number; mat?: THREE.Material; cap?: boolean; density?: number } = {}): void {
    const off = v3(x, top, z);
    const geo = rockPlatformGeometry({ w, d, h, seed: this.seed++, taper: opts.taper, rough: opts.rough, density: opts.density }, off);
    const mesh = this.add(new THREE.Mesh(geo, opts.mat ?? this.m.rock));
    mesh.position.copy(off);
    const p = geo.getAttribute('position');
    const pts = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      pts[i * 3] = p.getX(i) + x;
      pts[i * 3 + 1] = p.getY(i) + top;
      pts[i * 3 + 2] = p.getZ(i) + z;
    }
    const desc = this.pw.R.ColliderDesc.convexHull(pts);
    if (desc) this.pw.world.createCollider(desc.setFriction(0.9).setCollisionGroups(Groups.world));
    else this.pw.addStaticCuboid(w / 2, h / 2, d / 2, { x, y: top - h / 2, z });
    // Snow (or moss) cap: a thin irregular sheet just proud of the top.
    if (this.capOn && opts.cap !== false) {
      const capGeo = rockPlatformGeometry({ w: w * 0.97, d: d * 0.97, h: 0.14, seed: this.seed++, taper: 0, rough: 0.04 }, off);
      const cap = this.add(new THREE.Mesh(capGeo, this.m.cap));
      cap.position.set(x, top + 0.035, z);
      cap.castShadow = false;
    }
  }

  /** Distant mountain peak (scenery only, no collider): a rock turned upside down so its jagged
   * underside becomes the summit. Base hidden below the cloud sea. */
  peak(x: number, base: number, z: number, w: number, h: number, mat?: THREE.Material): void {
    const geo = rockPlatformGeometry({ w, d: w * 0.9, h, seed: this.seed++, taper: 0.8, rough: 3.5, density: 0.2 }, v3(x, 0, z));
    const m = new THREE.Mesh(geo, mat ?? this.m.wall);
    m.rotation.x = Math.PI;
    m.position.set(x, base, z);
    m.receiveShadow = true;
    this.root.add(m);
  }

  /** Rough stone column (chain-wrapping pillar); base at y, collider cylinder. */
  pillar(x: number, base: number, z: number, r: number, h: number, mat?: THREE.Material): void {
    const at = v3(x, base, z);
    const m = this.add(new THREE.Mesh(rockPillarGeometry(r, h, this.seed++, at), mat ?? this.m.stone));
    m.position.copy(at);
    this.pw.world.createCollider(this.pw.R.ColliderDesc.cylinder(h / 2, r * 1.04).setTranslation(x, base + h / 2, z).setFriction(0.6).setCollisionGroups(Groups.world));
  }

  /** Flat-topped slab (deck, floor, plinth) with box UVs; walkable top at `top`. */
  slab(x: number, top: number, z: number, w: number, d: number, h: number, mat?: THREE.Material, rotY = 0): THREE.Mesh {
    const g = new THREE.BoxGeometry(w, h, d, Math.max(1, Math.round(w)), 1, Math.max(1, Math.round(d)));
    g.translate(0, -h / 2, 0);
    applyBoxUVs(g, 0.5, v3(x, top, z));
    const m = this.add(new THREE.Mesh(g, mat ?? this.m.slab));
    m.position.set(x, top, z);
    m.rotation.y = rotY;
    const q = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), rotY);
    this.pw.addStaticCuboid(w / 2, h / 2, d / 2, { x, y: top - h / 2, z }, rotY ? q : undefined, 0.9);
    return m;
  }

  /** Steel I-beam you can walk along (narrow bridge). Runs along Z unless rotY is set. */
  beam(x: number, top: number, z: number, len: number, rotY = 0, flange = 0.36): void {
    const b = iBeam(flange, 0.42, len, this.m.metal);
    b.position.set(x, top, z);
    b.rotation.y = rotY;
    this.root.add(b);
    const q = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), rotY);
    this.pw.addStaticCuboid(flange / 2, 0.21, len / 2, { x, y: top - 0.21, z }, rotY ? q : undefined, 0.8);
  }

  /** Wooden plank bridge (a deck of planks on two rails). Runs along Z unless rotY is set. */
  plankBridge(x: number, top: number, z: number, len: number, width = 1.3, rotY = 0): void {
    const g = new THREE.Group();
    const planks = Math.round(len / 0.32);
    const plankGeo = new THREE.BoxGeometry(width, 0.07, 0.29);
    applyBoxUVs(plankGeo, 1.2);
    for (let i = 0; i < planks; i++) {
      const p = new THREE.Mesh(plankGeo, this.m.wood);
      p.position.set((Math.sin(i * 7.3) * 0.03), -0.035 - Math.abs(Math.sin(i * 3.1)) * 0.015, -len / 2 + 0.16 + i * (len / planks));
      p.rotation.y = Math.sin(i * 5.7) * 0.03;
      p.castShadow = p.receiveShadow = true;
      g.add(p);
    }
    const railGeo = new THREE.BoxGeometry(0.1, 0.14, len);
    applyBoxUVs(railGeo, 1.2);
    for (const s of [-1, 1]) {
      const r = new THREE.Mesh(railGeo, this.m.wood);
      r.position.set((s * width) / 2, -0.12, 0);
      r.castShadow = true;
      g.add(r);
    }
    g.position.set(x, top, z);
    g.rotation.y = rotY;
    this.root.add(g);
    const q = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), rotY);
    this.pw.addStaticCuboid(width / 2, 0.06, len / 2, { x, y: top - 0.06, z }, rotY ? q : undefined, 0.9);
  }

  /** Vertical steel post (set dressing with a collider). */
  post(x: number, base: number, z: number, h: number): void {
    const p = iBeam(0.24, 0.26, h, this.m.metal);
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, base + h / 2, z);
    this.root.add(p);
    this.pw.world.createCollider(this.pw.R.ColliderDesc.cuboid(0.13, h / 2, 0.13).setTranslation(x, base + h / 2, z).setCollisionGroups(Groups.world));
  }

  /** Rotating arm at shin/waist height on a hub: jump it. */
  sweeper(x: number, top: number, z: number, arm: number, height: number, speed: number): void {
    const sw = new Sweeper(this.pw, v3(x, top, z), arm, height, speed);
    this.movers.push(sw);
    sw.object.add(sweeperVisual(arm, height, this.m.metal));
    this.root.add(sw.object);
    this.interp.add(sw.body, sw.object);
  }

  /** Platform that travels between two points (half = half-extents). */
  mover(a: THREE.Vector3, b: THREE.Vector3, half: THREE.Vector3, period: number, pause: number, style: 'grate' | 'wood' | 'stone' = 'grate', phase = 0): void {
    const mp = new MovingPlatform(this.pw, a, b, half, period, pause, phase);
    this.movers.push(mp);
    mp.object.add(style === 'grate' ? gratePlatform(half, this.m.metal, this.m.deck) : solidPlatform(half, style === 'wood' ? this.m.wood : this.m.stone));
    this.root.add(mp.object);
    this.interp.add(mp.body, mp.object);
  }

  /** A long deck slowly turning about its centre (ride it across). */
  rotatingDeck(x: number, top: number, z: number, len: number, width: number, speed: number, mat?: THREE.Material): void {
    const rd = new RotatingDeck(this.pw, v3(x, top, z), len, width, speed);
    this.movers.push(rd);
    const g = new THREE.BoxGeometry(width, 0.3, len, 1, 1, Math.round(len));
    g.translate(0, -0.15, 0);
    applyBoxUVs(g, 0.5);
    const m = new THREE.Mesh(g, mat ?? this.m.stone);
    m.castShadow = m.receiveShadow = true;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, 6, 16), this.m.stone);
    hub.position.y = -3.3;
    hub.castShadow = true;
    rd.object.add(m, hub);
    this.root.add(rd.object);
    this.interp.add(rd.body, rd.object);
  }

  /**
   * Solid mass over a corridor from `clearance` above the floor up to `top`: the low gap under it
   * can only be passed by crouching (≈1.35 m), crawling (≈0.85 m) or sliding (≈0.95 m).
   */
  overhead(x: number, floor: number, z0: number, z1: number, span: number, clearance: number, top: number, mat?: THREE.Material, rotY = 0): void {
    const bottom = floor + clearance;
    const g = new THREE.BoxGeometry(span, top - bottom, z1 - z0, 6, 4, 4);
    applyBoxUVs(g, 0.5, v3(x, bottom, z0));
    const m = this.add(new THREE.Mesh(g, mat ?? this.m.slab));
    m.position.set(x, (top + bottom) / 2, (z0 + z1) / 2);
    m.rotation.y = rotY;
    const q = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), rotY);
    this.pw.addStaticCuboid(span / 2, (top - bottom) / 2, (z1 - z0) / 2, { x, y: (top + bottom) / 2, z: (z0 + z1) / 2 }, rotY ? q : undefined, 0.6);
  }

  /** Low girder you must slide (or crawl) under, with rubble above it. */
  slideGate(x: number, floor: number, z: number, span: number, top: number): void {
    const gb = floor + 0.95 + 0.42;
    this.overhead(x, floor, z - 0.3, z + 0.3, span, 0.95 + 0.42, top);
    const girder = iBeam(0.36, 0.42, span + 0.6, this.m.metal);
    girder.rotation.y = Math.PI / 2;
    girder.position.set(x, gb, z);
    this.root.add(girder);
    this.pw.addStaticCuboid(span / 2, 0.21, 0.18, { x, y: gb - 0.21, z });
  }

  /** Steps rising along +X (dir 1) or -X (dir -1) from (x0, y0); ramp collider under them. */
  stairs(x0: number, y0: number, z: number, steps: number, run: number, rise: number, width: number, dir: 1 | -1 = 1, opts: { mat?: THREE.Material; broken?: number[] } = {}): void {
    for (let i = 0; i < steps; i++) {
      const broken = opts.broken?.includes(i);
      const w = broken ? width * 0.6 : width;
      const g = new THREE.BoxGeometry(run + 0.02, rise * (i + 1) + 0.4, w, 2, 2, 2);
      g.translate(0, -(rise * (i + 1) + 0.4) / 2, 0);
      applyBoxUVs(g, 0.5, v3(i * 3.1, 0, z));
      const m = this.add(new THREE.Mesh(g, opts.mat ?? this.m.slab));
      m.position.set(x0 + dir * run * (i + 0.5), y0 + rise * (i + 1), z + (broken ? -(width - w) / 2 : 0));
    }
    const ang = Math.atan2(rise * steps, run * steps);
    const along = v3(dir * Math.cos(ang), Math.sin(ang), 0);
    const p1 = v3(x0 + dir * run * steps, y0 + rise * steps + rise / 2, z);
    const p0 = v3(x0, y0 + rise / 2, z).addScaledVector(along, -0.6);
    const len = p0.distanceTo(p1);
    const q = new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), dir * ang);
    const n = v3(0, 1, 0).applyQuaternion(q);
    const c = p0.clone().add(p1).multiplyScalar(0.5).addScaledVector(n, -0.15);
    this.pw.addStaticCuboid(len / 2, 0.15, width / 2, c, q, 0.9);
  }

  /** Warm work lamp (point light + bulb + cage). */
  lamp(x: number, y: number, z: number, color = 0xffb06a, intensity = 22, distance = 10): void {
    const lamp = new THREE.PointLight(color, intensity, distance, 2);
    lamp.position.set(x, y, z);
    this.root.add(lamp);
    const c = new THREE.Color(color).multiplyScalar(4);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: c }));
    bulb.position.set(x, y, z);
    this.root.add(bulb);
    const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.16, 8, 1, true), this.m.metal);
    cage.position.set(x, y, z);
    this.root.add(cage);
  }

  /** A broken arch (two columns and a lintel) — Sky Ruins set dressing with colliders. */
  arch(x: number, base: number, z: number, span: number, h: number, rotY = 0, broken = false): void {
    const g = new THREE.Group();
    const colGeo = new THREE.BoxGeometry(0.9, h, 0.9, 1, Math.round(h), 1);
    applyBoxUVs(colGeo, 0.6);
    for (const s of [-1, 1]) {
      const c = new THREE.Mesh(colGeo, this.m.stone);
      c.position.set((s * span) / 2, h / 2, 0);
      c.castShadow = c.receiveShadow = true;
      g.add(c);
    }
    if (!broken) {
      const lg = new THREE.BoxGeometry(span + 1.4, 0.8, 1.1);
      applyBoxUVs(lg, 0.6);
      const l = new THREE.Mesh(lg, this.m.stone);
      l.position.set(0, h + 0.4, 0);
      l.castShadow = true;
      g.add(l);
    }
    g.position.set(x, base, z);
    g.rotation.y = rotY;
    this.root.add(g);
    const q = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), rotY);
    for (const s of [-1, 1]) {
      const off = v3((s * span) / 2, h / 2, 0).applyQuaternion(q);
      this.pw.addStaticCuboid(0.45, h / 2, 0.45, { x: x + off.x, y: base + off.y, z: z + off.z }, rotY ? q : undefined);
    }
  }

  checkpoint(name: string, at: THREE.Vector3, radius: number, facing: 1 | -1 = 1): void {
    const s = (dx: number, dz: number) => v3(at.x + dx, at.y + 0.02, at.z + dz * facing);
    this.checkpoints.push({ name, at, radius, spawns: [s(-0.8, 0), s(0.8, 0), s(-1.6, -0.9), s(1.6, -0.9)] });
  }

  prompt(at: THREE.Vector3, radius: number, text: string): void {
    this.prompts.push({ at, radius, text });
  }

  decorChain(top: THREE.Vector3, length: number): void {
    this.decorChains.push({ top, length });
  }

  done(finish: { at: THREE.Vector3; radius: number }, menuView: Level['menuView']): Level {
    return { root: this.root, movers: this.movers, checkpoints: this.checkpoints, prompts: this.prompts, decorChains: this.decorChains, finish, menuView };
  }
}

/** Rusted steel I-beam along local +Z, top flange at y = 0. */
export function iBeam(flange: number, depth: number, length: number, mat: THREE.Material): THREE.Mesh {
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
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
  return g;
}

function solidPlatform(half: THREE.Vector3, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(half.x * 2, half.y * 2, half.z * 2, 2, 1, 2);
  applyBoxUVs(geo, 0.6);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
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
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
  return g;
}
