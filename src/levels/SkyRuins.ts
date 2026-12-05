import * as THREE from 'three';
import type { Kit, Level } from './Kit';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Level 4 — The Sky Ruins. Broken temple islands floating at sunset. Marble column tops,
 * a sweeper on the forum, a plank bridge, a crawl under the fallen colonnade, a rising ferry,
 * a slide under the architrave, a climb, the last leap and the temple stairs. Reaching the
 * temple ends the climb.
 */
export function buildSkyRuins(k: Kit): Level {
  k.rock(0, 0, 0, 10, 10, 12, { taper: 0.75 });
  k.arch(0, 0, -3.5, 5, 4.2, 0, false);
  // Column tops.
  k.slab(0.8, 0.4, 7, 1.8, 1.8, 6, k.m.stone);
  k.slab(-0.8, 0.8, 10.6, 1.8, 1.8, 6, k.m.stone);
  k.slab(0.6, 1.2, 14.2, 1.8, 1.8, 6, k.m.stone);
  // The forum, with a sweeper.
  k.rock(0, 1.2, 20, 8, 8, 10, { taper: 0.7 });
  k.sweeper(0, 1.2, 20, 2.9, 0.5, 1.15);
  k.plankBridge(0, 1.2, 28, 8, 1.3);
  // Fallen colonnade: crawl.
  k.rock(0, 1.2, 36, 8, 8, 10, { taper: 0.7 });
  k.overhead(0, 1.2, 36.0, 39.0, 5.2, 0.85, 4.0, k.m.stone);
  for (const s of [-1, 1]) k.slab(s * 3.4, 4.0, 37.5, 1.6, 3, 2.8, k.m.stone);
  // Rising ferry.
  k.mover(v3(0, 1.08, 41.5), v3(0, 3.08, 49.5), v3(1.3, 0.12, 1.3), 10, 2.0, 'stone');
  k.rock(0, 3.2, 55, 8, 8, 10, { taper: 0.7 });
  k.slideGate(0, 3.2, 56, 5.3, 6.4);
  for (const s of [-1, 1]) k.slab(s * 3.4, 6.4, 56, 1.6, 0.8, 3.2, k.m.stone);
  // Climb 1.8 m.
  k.rock(0, 5.0, 63.5, 8, 9, 10, { taper: 0.6 });
  // Last leap.
  k.rock(0, 4.2, 74, 7, 8, 10, { taper: 0.7 });
  k.stairs(3, 4.2, 74, 10, 0.5, 0.25, 2.2, 1, { mat: k.m.stone });
  // The temple.
  k.slab(12, 6.7, 74, 8, 10, 1.2, k.m.deck);
  k.rock(12, 5.5, 74, 9, 11, 9, { taper: 0.8 });
  for (const [x, z, r] of [[8.6, 70, 0], [15.4, 70, 0], [8.6, 78, 0], [15.4, 78, 0]]) k.arch(x, 6.7, z, 0.01, 4.6, r, true);
  k.arch(12, 6.7, 78.6, 5.6, 4.6, 0, false);

  // Floating debris and far islands (scenery).
  for (const [x, y, z, w] of [[-18, -2, 18, 6], [20, 4, 34, 7], [-22, 8, 60, 9], [26, -4, 70, 5], [-10, 12, 96, 12], [30, 10, 100, 10]]) k.rock(x, y, z, w, w, w * 1.3, { taper: 0.8, density: 0.5 });

  k.prompt(v3(0, 0, -1), 2.6, 'The Sky Ruins — the temple is the top');
  k.prompt(v3(0, 1.2, 35.4), 1.4, 'Z to crawl under the fallen columns');
  k.prompt(v3(0, 1.2, 40.2), 1.3, 'Ride the ferry up');
  k.prompt(v3(0, 3.2, 53.2), 1.6, 'Sprint and press C to slide');
  k.prompt(v3(0, 3.2, 58.4), 1.4, 'Jump, then jump again at the lip to climb');
  k.prompt(v3(0, 5.0, 66.6), 1.6, 'Sprint and jump');

  k.checkpoint('Gatehouse', v3(0, 0, -1), 0);
  k.checkpoint('The Forum', v3(0, 1.2, 17.4), 1.6);
  k.checkpoint('Colonnade', v3(0, 1.2, 33.8), 1.8);
  k.checkpoint('Upper Terrace', v3(0, 3.2, 52.6), 1.8);
  k.checkpoint('The Ledge', v3(0, 5.0, 61.2), 2.0);
  k.checkpoint('Temple Steps', v3(0, 4.2, 73.6), 2.0);

  return k.done({ at: v3(12, 6.7, 74), radius: 2.6 }, { center: v3(0, 2, 30), radius: 24, height: 12 });
}
