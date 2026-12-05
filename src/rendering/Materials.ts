import * as THREE from 'three';

/** A CC0 PBR texture set on disk: diff (sRGB colour), nor_gl (OpenGL normal), arm (AO/Rough/Metal packed). */
export type TextureSetName =
  | 'dark_rock' | 'rock_face' | 'rusty_metal_02' | 'metal_plate' | 'chipped_concrete' | 'rock_boulder_cracked'
  | 'rusty_corrugated_iron' | 'metal_grate_rusty' | 'rusty_metal_04' | 'snow_02' | 'cliff_side' | 'brown_planks_05'
  | 'large_sandstone_blocks' | 'marble_01' | 'castle_brick_07' | 'mossy_sandstone';

export interface MaterialOptions {
  color?: THREE.ColorRepresentation;
  normalScale?: number;
  roughness?: number;
  metalness?: number;
  /** Multiplies the texture's metal channel (rock sets have none). */
  envMapIntensity?: number;
  repeat?: number;
  side?: THREE.Side;
}

const BASE = `${import.meta.env.BASE_URL}assets/textures/`;

/**
 * Loads texture sets once and hands out materials that share them.
 * Missing files are reported on screen by the loading manager instead of failing silently.
 */
export class MaterialLibrary {
  private readonly loader: THREE.TextureLoader;
  private readonly sets = new Map<string, { map: THREE.Texture; normal: THREE.Texture; arm: THREE.Texture }>();
  anisotropy = 8;

  constructor(manager: THREE.LoadingManager) {
    this.loader = new THREE.TextureLoader(manager);
  }

  private set(name: TextureSetName) {
    let s = this.sets.get(name);
    if (!s) {
      const load = (file: string, srgb: boolean) => {
        const t = this.loader.load(`${BASE}${name}/${file}.jpg`);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = this.anisotropy;
        return t;
      };
      s = { map: load('diff', true), normal: load('nor_gl', false), arm: load('arm', false) };
      this.sets.set(name, s);
    }
    return s;
  }

  /** A physically based material using a texture set (AO in R, roughness in G, metalness in B). */
  pbr(name: TextureSetName, opts: MaterialOptions = {}): THREE.MeshStandardMaterial {
    const s = this.set(name);
    const clone = (t: THREE.Texture) => {
      if (!opts.repeat || opts.repeat === 1) return t;
      const c = t.clone();
      c.repeat.set(opts.repeat, opts.repeat);
      c.needsUpdate = true;
      return c;
    };
    const m = new THREE.MeshStandardMaterial({
      map: clone(s.map),
      normalMap: clone(s.normal),
      aoMap: clone(s.arm),
      roughnessMap: clone(s.arm),
      metalnessMap: clone(s.arm),
      roughness: opts.roughness ?? 1,
      metalness: opts.metalness ?? 1,
      color: opts.color ?? 0xffffff,
      side: opts.side ?? THREE.FrontSide,
      envMapIntensity: opts.envMapIntensity ?? 1,
    });
    m.normalScale.setScalar(opts.normalScale ?? 1);
    m.aoMapIntensity = 1;
    return m;
  }

  setAnisotropy(a: number): void {
    this.anisotropy = a;
    for (const s of this.sets.values()) {
      for (const t of [s.map, s.normal, s.arm]) {
        t.anisotropy = a;
        t.needsUpdate = true;
      }
    }
  }
}

/**
 * Box-projected ("triplanar") UVs from world-space position and normal, so procedural meshes
 * get evenly sized texture with no stretching. `scale` is texture tiles per metre.
 */
export function applyBoxUVs(geo: THREE.BufferGeometry, scale: number, offset = new THREE.Vector3()): void {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offset.x;
    const y = pos.getY(i) + offset.y;
    const z = pos.getZ(i) + offset.z;
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = x;
      v = z;
    } else if (ax >= az) {
      u = z;
      v = y;
    } else {
      u = x;
      v = y;
    }
    uv[i * 2] = u * scale;
    uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
