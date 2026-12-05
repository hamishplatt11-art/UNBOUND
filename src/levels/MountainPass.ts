import * as THREE from 'three';
import type { Kit, Level } from './Kit';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Level 3 — The Mountain Pass. Out of the mountain at last: snow-capped cliff ledges high above
 * a sea of cloud. Icy stepping rocks, a rope-and-plank bridge, a climb, a slow turning stone
 * bridge, a crouch under an overhang, a cable car, carved stairs and a leap to the summit cairn.
 */
export function buildMountainPass(k: Kit): Level {
  k.rock(0, 0, 0, 10, 10, 14);
  k.rock(0.5, 0.4, 7.5, 3, 3, 10, { taper: 0.5 });
  k.rock(-1, 0.8, 12, 2.6, 2.6, 10, { taper: 0.5 });
  k.plankBridge(-1, 0.8, 17.3, 8, 1.3);
  k.rock(-1, 0.8, 25, 8, 7, 14);
  // Climb 1.7 m.
  k.rock(-1, 2.5, 32, 7, 7, 15);
  // Turning stone bridge.
  k.rotatingDeck(-1, 2.5, 42, 10, 2.2, 0.12);
  k.rock(-1, 2.5, 56, 8, 15, 15);
  // Overhang: crouch under it (walls each side).
  k.overhead(-1, 2.5, 57, 61, 5.0, 1.35, 6.0, k.m.rock);
  for (const s of [-1, 1]) k.rock(-1 + s * 3.4, 6.0, 59, 1.8, 5, 4, { taper: 0, rough: 0.15, cap: false });
  // Cable car.
  k.mover(v3(-1, 2.38, 65), v3(-1, 2.38, 71), v3(1.3, 0.12, 1.3), 10, 2.0, 'grate');
  k.rock(-1, 2.5, 76, 8, 7, 15);
  k.stairs(3, 2.5, 76, 10, 0.6, 0.25, 2.2, 1);
  k.rock(12, 5.0, 76, 6, 7, 16);
  // The summit.
  k.rock(12, 4.4, 88, 9, 11, 16);
  k.pillar(10, 4.4, 91, 0.6, 2.2);
  k.pillar(14, 4.4, 91, 0.6, 2.2);
  k.post(12, 4.4, 92.5, 3.6);

  // Distant peaks (scenery).
  for (const [x, z, w, h] of [[-95, 20, 70, 58], [105, 50, 80, 66], [-90, 120, 90, 80], [100, 150, 70, 54], [10, 210, 120, 96], [-150, 200, 100, 70], [160, 220, 110, 74], [-40, -90, 90, 50]]) k.peak(x, -30, z, w, h, k.m.cap);

  k.prompt(v3(0, 0, -1), 2.6, 'The Mountain Pass — fall into the clouds and you start again');
  k.prompt(v3(-1, 0.8, 27.6), 1.6, 'Jump, then jump again at the lip to climb');
  k.prompt(v3(-1, 2.5, 34.6), 1.6, 'Wait for the stone bridge to line up');
  k.prompt(v3(-1, 2.5, 52.6), 1.6, 'Crouch (C) under the overhang');
  k.prompt(v3(-1, 2.5, 62.6), 1.4, 'Ride the cable car');
  k.prompt(v3(12, 5.0, 78.8), 1.6, 'Sprint and jump for the summit');

  k.checkpoint('Trailhead', v3(0, 0, -1), 0);
  k.checkpoint('Plank Bridge', v3(-1, 0.8, 23), 2.0);
  k.checkpoint('Turning Bridge', v3(-1, 2.5, 33.5), 2.0);
  k.checkpoint('The Overhang', v3(-1, 2.5, 50.5), 2.0);
  k.checkpoint('Cable Station', v3(-1, 2.5, 74), 2.0);
  k.checkpoint('The Summit', v3(12, 4.4, 85), 2.4);

  return k.done({ at: v3(12, 4.4, 90), radius: 2.2 }, { center: v3(-1, 2, 30), radius: 24, height: 12 });
}
