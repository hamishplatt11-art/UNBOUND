import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyBoxUVs } from '../rendering/Materials';
import { Noise3 } from './noise';

export interface RockSpec {
  /** Width (x), depth (z) of the walkable top, and how far the rock extends below it. */
  w: number;
  d: number;
  h: number;
  seed: number;
  /** How much narrower the underside is than the top (0 = straight sides). */
  taper?: number;
  /** Side roughness in metres. */
  rough?: number;
  /** Vertices per metre (default 3 across, 2.5 down); far scenery uses much less. */
  density?: number;
}

/**
 * A rock platform: a flat, fair walking surface on top, broken irregular sides and a jagged
 * tapering underside, the way basalt shelves hang over a lava lake.
 * Geometry is local: the walkable top is at y = 0 and centred on the origin.
 */
export function rockPlatformGeometry(s: RockSpec, worldOffset = new THREE.Vector3()): THREE.BufferGeometry {
  const noise = new Noise3(s.seed);
  const k = s.density ?? 1;
  const segW = Math.max(6, Math.round(s.w * 3 * k));
  const segD = Math.max(6, Math.round(s.d * 3 * k));
  const segH = Math.max(6, Math.round(s.h * 2.5 * k));
  let geo: THREE.BufferGeometry = new THREE.BoxGeometry(s.w, s.h, s.d, segW, segH, segD);
  geo.translate(0, -s.h / 2, 0);
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  geo = mergeVertices(geo, 1e-4);

  const taper = s.taper ?? 0.35;
  const rough = s.rough ?? 0.42;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const hx = s.w / 2;
  const hz = s.d / 2;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const depth = -y; // 0 at the top surface
    const t = Math.min(1, depth / s.h);
    const wx = x + worldOffset.x;
    const wz = z + worldOffset.z;
    const n1 = noise.fbm(wx * 0.6, y * 0.6, wz * 0.6, 4);
    const n2 = noise.fbm(wx * 2.2 + 11, y * 2.2, wz * 2.2 - 7, 3);
    // Taper the underside; jag the bottom.
    const k = 1 - taper * t * t;
    x *= k;
    z *= k;
    if (y < -s.h + 1e-3) y -= s.h * 0.35 * (0.6 + 0.4 * n1) * (1 - (x * x) / (hx * hx + 1e-6) * 0.6);
    // Horizontal roughness grows with depth so the walkable rim stays honest.
    const edge = Math.max(Math.abs(x) / hx, Math.abs(z) / hz);
    const side = Math.max(0, edge - 0.6) / 0.4;
    const amp = (0.03 + rough * Math.min(1, depth * 0.9)) * (0.35 + 0.65 * side);
    const r = Math.hypot(x, z) || 1;
    x += (x / r) * amp * (n1 * 1.4 + n2 * 0.5);
    z += (z / r) * amp * (n1 * 1.4 + n2 * 0.5);
    if (depth > 0.02) y += amp * 0.6 * n2;
    // Top: tiny bumps only, and a rounded lip so edges don't look machined.
    if (depth < 0.02) {
      y += 0.012 * n2;
      if (edge > 0.94) y -= 0.05 * (edge - 0.94) / 0.06;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  applyBoxUVs(geo, 0.38, worldOffset);
  return geo;
}

/** A rough stone column (used as a chain-wrapping pillar). Base at y = 0. */
export function rockPillarGeometry(radius: number, height: number, seed: number, worldOffset = new THREE.Vector3()): THREE.BufferGeometry {
  const noise = new Noise3(seed);
  let geo: THREE.BufferGeometry = new THREE.CylinderGeometry(radius * 0.92, radius * 1.12, height, 28, Math.round(height * 4), false);
  geo.translate(0, height / 2, 0);
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  geo = mergeVertices(geo, 1e-4);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) continue;
    const n = noise.fbm(x * 1.6 + worldOffset.x, y * 0.9, z * 1.6 + worldOffset.z, 4);
    const k = 1 + 0.1 * n;
    pos.setXYZ(i, x * k, y + (y > height - 0.01 ? 0.06 * n : 0), z * k);
  }
  geo.computeVertexNormals();
  applyBoxUVs(geo, 0.6, worldOffset);
  return geo;
}

/** Inward-facing cave wall ring around the play area. */
export function caveWallGeometry(radius: number, height: number, seed: number): THREE.BufferGeometry {
  const noise = new Noise3(seed);
  let geo: THREE.BufferGeometry = new THREE.CylinderGeometry(radius, radius * 1.15, height, 96, 40, true);
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  geo = mergeVertices(geo, 1e-3);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const n = noise.fbm(x * 0.05, y * 0.07, z * 0.05, 5);
    const n2 = noise.fbm(x * 0.25, y * 0.25, z * 0.25, 3);
    const k = 1 + 0.28 * n + 0.05 * n2;
    pos.setXYZ(i, (x / r) * r * k, y, (z / r) * r * k);
  }
  // Flip so the inside faces the camera.
  const idx = geo.getIndex()!;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    idx.setX(i, idx.getX(i + 2));
    idx.setX(i + 2, a);
  }
  geo.computeVertexNormals();
  applyBoxUVs(geo, 0.12);
  return geo;
}
