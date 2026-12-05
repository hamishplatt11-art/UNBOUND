import * as THREE from 'three';
import type { Kit, Level } from './Kit';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Level 2 — The Foundry. A dead steelworks deeper in the mountain, over a pool of molten slag.
 * Grated crucible steps, a twin-beam gantry (one each), a press floor with a fast sweeper,
 * a slag ferry, crouch and crawl ducts, furnace stairs, a climb into the press hall, a slide
 * under the drop-hammer guard and a leap to the pouring floor.
 */
export function buildFoundry(k: Kit): Level {
  const pier = (x: number, z: number, top: number, r = 0.7, h = 1.2) => k.pillar(x, -9, z, r, top + 9 - h + 0.05);
  // Loading floor.
  k.slab(0, 0, 0, 10, 10, 1.2);
  for (const [x, z] of [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]]) pier(x, z, 0);
  // Brick chimneys (set dressing, far from the route).
  for (const [x, z, h] of [[-12, 6, 34], [11, 22, 30], [-13, 44, 36], [21, 60, 32], [-6, 78, 34]]) k.pillar(x, -9, z, 1.6, h);

  // Crucible steps: grated decks.
  k.slab(0, 0.3, 7.4, 2.4, 2.4, 0.5, k.m.deck);
  k.slab(-0.4, 0.6, 12.0, 2.4, 2.4, 0.5, k.m.deck);
  k.slab(0, 0.9, 16.6, 2.6, 2.6, 0.5, k.m.deck);
  for (const [x, z, t] of [[0, 7.4, 0.3], [-0.4, 12, 0.6], [0, 16.6, 0.9]]) pier(x, z, t, 0.5, 0.5);

  // Twin-beam gantry: one beam each.
  k.beam(-0.8, 0.9, 21.4, 8.2);
  k.beam(0.8, 0.9, 21.4, 8.2);

  // Press floor with a fast sweeper.
  k.slab(0, 0.9, 30.5, 8, 11, 1.2);
  pier(-3, 30.5, 0.9);
  pier(3, 30.5, 0.9);
  k.sweeper(0, 0.9, 31, 3.0, 0.5, 1.35);

  // Slag ferry.
  k.mover(v3(0, 0.78, 37.4), v3(0, 0.78, 42.8), v3(1.3, 0.12, 1.3), 9, 1.6);

  // Duct hall: one long floor, brick walls, a crouch duct and a crawl duct.
  k.slab(0, 0.9, 56.1, 8, 23.8, 1.2);
  for (const z of [46, 56, 66]) {
    pier(-3, z, 0.9);
    pier(3, z, 0.9);
  }
  for (const s of [-1, 1]) k.slab(s * 3.4, 4.3, 57.5, 1.6, 11, 3.4, k.m.stone);
  k.overhead(0, 0.9, 53.0, 56.5, 5.2, 1.35, 4.3, k.m.wood);
  k.overhead(0, 0.9, 58.5, 62.0, 5.2, 0.85, 4.3, k.m.wood);
  for (const z of [51.6, 57.5, 63.4]) k.lamp(2.2, 3.7, z, 0xd8e6ff, 18, 9);

  // Furnace stairs up to the upper deck.
  k.stairs(4, 0.9, 65.5, 12, 0.5, 0.25, 2.2, 1);
  k.slab(13, 3.9, 66, 6, 7, 1.4, k.m.deck);
  pier(13, 66, 3.9, 0.7, 1.4);
  // Press hall: climb 1.6 m onto it.
  k.slab(13, 5.5, 78, 6, 17, 3.0, k.m.slab);
  pier(13, 74, 5.5, 1.0, 3);
  pier(13, 83, 5.5, 1.0, 3);
  for (const s of [-1, 1]) k.slab(13 + s * 3.4, 8.9, 77, 1.0, 6, 3.4, k.m.stone);
  k.slideGate(13, 5.5, 77, 5.8, 8.9);
  k.lamp(14.8, 8.1, 72.5, 0xffb06a);
  k.lamp(14.8, 8.1, 80.5, 0xffb06a);

  // The leap to the pouring floor, and the exit.
  k.slab(13, 4.6, 92, 7, 5.6, 1.4, k.m.deck);
  pier(13, 92, 4.6, 1.0, 1.4);
  k.post(10, 4.6, 94.2, 3.8);
  k.post(16, 4.6, 94.2, 3.8);
  k.lamp(13, 8.0, 94.2, 0xbfe0ff, 30, 12);

  k.prompt(v3(0, 0, -1), 2.6, 'The Foundry — mind the slag. One of you on each beam');
  k.prompt(v3(0, 0.9, 34.6), 1.6, 'Wait for the ferry, then step on');
  k.prompt(v3(0, 0.9, 51.8), 1.3, 'C to crouch through the duct');
  k.prompt(v3(0, 0.9, 57.4), 1.3, 'Z to crawl');
  k.prompt(v3(13, 3.9, 68.4), 1.4, 'Jump, then jump again at the lip to climb');
  k.prompt(v3(13, 5.5, 74.6), 1.6, 'Sprint and press C to slide under the guard');
  k.prompt(v3(13, 5.5, 85.6), 1.6, 'Sprint and jump for the pouring floor');

  k.checkpoint('Loading Floor', v3(0, 0, -1), 0);
  k.checkpoint('Press Floor', v3(0, 0.9, 26.6), 1.6);
  k.checkpoint('Duct Hall', v3(0, 0.9, 46.2), 2.4);
  k.checkpoint('Upper Deck', v3(13, 3.9, 64.4), 2.0);
  k.checkpoint('Press Hall', v3(13, 5.5, 71.4), 2.0);
  k.checkpoint('Pouring Floor', v3(13, 4.6, 91), 2.0);

  for (const [x, y, z, l] of [[-6, 18, 12, 12], [6, 19, 28, 14], [-5, 18, 50, 11], [8, 20, 62, 13], [18, 21, 82, 12]]) k.decorChain(v3(x, y, z), l);

  return k.done({ at: v3(13, 4.6, 93.4), radius: 1.8 }, { center: v3(2, 1, 26), radius: 22, height: 11 });
}
