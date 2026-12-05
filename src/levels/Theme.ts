import type { TextureSetName } from '../rendering/Materials';

/** A textured material slot in a theme: which CC0 set, and a tint multiplier. */
export interface Surface {
  set: TextureSetName;
  tint: number;
  normal?: number;
  env?: number;
}

/**
 * Everything that makes a level look like a place: textures for each kind of surface, sky or cave,
 * fog, light, hazard and ambient particles. Levels reuse the same geometry kit with different themes.
 */
export interface Theme {
  /** Walkable rock and cliffs. */
  rock: Surface;
  /** Optional thin cap on top of rock (snow). */
  cap?: Surface;
  /** Pillars / accent stone. */
  stone: Surface;
  /** Beams, posts, sweepers, chains. */
  metal: Surface;
  /** Moving platform decks. */
  deck: Surface;
  /** Overhead blocks, stairs, slabs. */
  slab: Surface;
  /** Cave walls / far walls. */
  wall: Surface;
  /** Wooden bridges (optional). */
  wood?: Surface;

  background: number;
  fog: { color: number; density: number };
  hemi: { sky: number; ground: number; intensity: number };
  sun: { color: number; intensity: number; offset: [number, number, number] };
  /** Environment reflections: the cave HDRI, or a sky generated in-engine. */
  env: { kind: 'cave' | 'sky'; intensity: number };
  sky?: { turbidity: number; rayleigh: number; mieCoefficient: number; mieDirectionalG: number; elevation: number; azimuth: number };
  exposure: number;
  /** What kills you when you fall. */
  hazard: { kind: 'lava' | 'molten' | 'clouds'; height: number; killHeight: number };
  /** Closed cave around the route (radius/centre in level coordinates). */
  cave?: { center: [number, number, number]; radius: number; height: number };
  particles: 'embers' | 'sparks' | 'snow' | 'dust';
  /** Glow lights over the hazard / set dressing (no shadows). */
  lights: { pos: [number, number, number]; color: number; intensity: number; distance: number }[];
  /** Visible light shaft from above (caves). */
  shaft?: boolean;
  /** Ambient sound bed. */
  ambience: 'lava' | 'wind';
}
