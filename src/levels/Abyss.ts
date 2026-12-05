import * as THREE from 'three';
import type { Kit, Level } from './Kit';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Level 1 — The Abyss. The original test course over a lava lake: stepping stones, a beam,
 * a sweeper, a moving grate, broken stairs, a climb, then the collapsed Gallery that teaches
 * slide, crouch, crawl, the long leap and the big drop. Ends on the far gallery floor at a
 * steel lift cage.
 */
export function buildAbyss(k: Kit): Level {
  // Start shelf and a pillar for practising chain wraps.
  k.rock(0, 0, 0, 10, 10, 9);
  k.pillar(-2.8, 0, 1.5, 0.45, 3.4);
  // Stepping stones.
  k.rock(0.4, 0.3, 7.6, 2.6, 2.6, 6, { taper: 0.5 });
  k.rock(-0.6, 0.65, 11.9, 2.4, 2.4, 6, { taper: 0.5 });
  k.rock(1.1, 1.0, 16.4, 3.0, 3.0, 7, { taper: 0.45 });
  // Steel beam bridge.
  k.beam(1.1, 1.0, 17.9 + 3.7, 7.4);
  // Sweeper shelf.
  k.rock(1.1, 1.0, 28.6, 7, 9, 8);
  k.sweeper(1.1, 1.0, 28.6, 2.9, 0.5, 1.05);
  // Moving grate over the lava.
  k.mover(v3(1.1, 0.88, 34.5), v3(1.1, 0.88, 40.2), v3(1.3, 0.12, 1.3), 8, 1.4);
  // Stair shelf, broken staircase, upper shelf and the climb to the summit.
  k.rock(2.6, 1.0, 45.0, 10, 7, 8);
  k.stairs(3.5, 1.0, 45.0, 12, 0.5, 0.25, 2.2, 1, { broken: [4, 9] });
  k.rock(12.6, 4.0, 45.0, 6.2, 7, 10);
  k.rock(13.2, 5.6, 51.9, 7, 6.8, 11);

  // The Gallery.
  k.rock(13.2, 5.6, 65, 6.4, 19.6, 11, { taper: 0.25 });
  k.rock(10.15, 9.0, 65.4, 0.9, 18.2, 3.8, { taper: 0, rough: 0.2 });
  k.rock(16.25, 9.0, 65.4, 0.9, 18.2, 3.8, { taper: 0, rough: 0.2 });
  k.slideGate(13.2, 5.6, 58.5, 5.3, 9.0);
  k.overhead(13.2, 5.6, 61, 65.5, 5.3, 1.35, 9.0);
  k.overhead(13.2, 5.6, 67.5, 72, 5.3, 0.85, 9.0, k.m.rock);
  for (const z of [59.8, 66.4, 73.2]) k.lamp(14.9, 8.2, z);
  k.rock(13.2, 4.6, 81.9, 6.4, 5.8, 9, { taper: 0.4 });
  k.rock(13.4, 0.8, 89.5, 11, 13, 8);
  // Lift cage at the end: the exit.
  k.post(11.2, 0.8, 94.2, 4.2);
  k.post(15.6, 0.8, 94.2, 4.2);
  k.lamp(13.4, 4.4, 94.2, 0xbfe0ff, 30, 12);

  k.prompt(v3(0, 0, -1), 2.6, 'Hold G for the emote wheel · C crouch · Z crawl');
  k.prompt(v3(13.2, 5.6, 56.6), 1.9, 'Too low to walk under — sprint (Shift) and press C to slide');
  k.prompt(v3(13.2, 5.6, 60.2), 1.3, 'Press C to crouch under the slab');
  k.prompt(v3(13.2, 5.6, 66.6), 1.3, 'Press Z to crawl through the rubble');
  k.prompt(v3(13.2, 5.6, 73.9), 1.6, 'Wide gap — sprint and jump for a long leap');
  k.prompt(v3(13.2, 4.6, 83.8), 1.6, 'Long drop — keep running to roll out of it, or you land hard');

  for (const [x, z, h, b] of [
    [-4.2, -3.6, 4.2, 0],
    [4.3, -3.8, 3.6, 0],
    [-2.1, 26.4, 3.1, 1],
    [15.4, 42.2, 3.4, 4],
  ]) k.post(x, b, z, h);

  k.checkpoint('The Pit', v3(0, 0, -1), 0);
  k.checkpoint('Sweeper Shelf', v3(1.1, 1.0, 25.5), 2.2);
  k.checkpoint('Stair Shelf', v3(1.0, 1.0, 45), 3.5);
  k.checkpoint('Summit Shelf', v3(13.2, 5.6, 51.6), 3.2);
  k.checkpoint('The Gallery', v3(13.2, 5.6, 55.4), 1.6);
  k.checkpoint('The Leap', v3(13.2, 4.6, 81.0), 2.2);
  k.checkpoint('Gallery Floor', v3(13.4, 0.8, 88.5), 3.2);

  for (const [x, y, z, l] of [
    [-6.5, 16, 9, 13],
    [6.2, 17, 20, 11.5],
    [-4.8, 18, 37, 15],
    [8.5, 19, 33.5, 9],
    [18.5, 20, 48, 12],
    [7.5, 19, 78, 14],
    [19.5, 18, 88, 10],
  ]) k.decorChain(v3(x, y, z), l);

  return k.done({ at: v3(13.4, 0.8, 93.2), radius: 2.2 }, { center: v3(3, 1, 22), radius: 21, height: 10 });
}
