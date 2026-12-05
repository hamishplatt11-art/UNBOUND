import * as THREE from 'three';
import type { Kit, Level } from './Kit';
import type { Theme } from './Theme';
import { THEMES } from './themes';
import { buildAbyss } from './Abyss';
import { buildFoundry } from './Foundry';
import { buildMountainPass } from './MountainPass';
import { buildSkyRuins } from './SkyRuins';
import { yawOf, type RouteStep } from '../gameplay/RouteBot';

export interface LevelDef {
  id: string;
  name: string;
  blurb: string;
  theme: Theme;
  build(k: Kit): Level;
  /** Authored route a test bot follows start to finish (proves the level can be beaten). */
  route(l: Level): RouteStep[];
}

type V = [number, number, number];
const near = (l: Level, i: number, p: V, tol = 0.35, ahead = 0) => (t: number) => {
  for (const dt of ahead ? [0, ahead] : [0]) {
    const q = l.movers[i].pose!(t + dt).p;
    if (Math.hypot(q.x - p[0], q.y - p[1], q.z - p[2]) >= tol) return false;
  }
  return true;
};
/** Ride mover i from where it is when we board until it reaches `to`. */
const ride = (l: Level, i: number, from: V, to: V, exit: V): RouteStep[] => [
  { to: [to[0], to[1] + 0.12, to[2]], follow: (t) => toV(l.movers[i].pose!(t).p).setY(from[1]), until: near(l, i, to, 0.3), waitUntil: near(l, i, from, 0.3, 0.9) },
  { to: exit },
];
const toV = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);
/** True when a rotating deck's long axis lies along Z (within `tol` rad), heading into alignment. */
const aligned = (l: Level, i: number, tol: number) => (t: number) => {
  const a = yawOf(l.movers[i].pose!(t).q);
  const m = ((a % Math.PI) + Math.PI) % Math.PI;
  return Math.min(m, Math.PI - m) < tol;
};

export const LEVELS: LevelDef[] = [
  {
    id: 'abyss',
    name: 'The Abyss',
    blurb: 'The prison pit over the lava lake. Learn the chain.',
    theme: THEMES.abyss,
    build: buildAbyss,
    route: (l) => [
      { to: [0.3, 0, 4.3] },
      { to: [0.4, 0.3, 7.6], jumpAt: [0.33, 0, 4.4] },
      { to: [-0.3, 0.3, 8.6] },
      { to: [-0.6, 0.65, 11.9], jumpAt: [-0.35, 0.3, 8.75] },
      { to: [0.2, 0.65, 12.9] },
      { to: [1.1, 1.0, 16.4], jumpAt: [0.3, 0.65, 13.1] },
      { to: [1.1, 1.0, 24.4] },
      { to: [1.1, 1.0, 26.5] },
      { to: [-2.3, 1.0, 29], sprint: true },
      { to: [1.1, 1.0, 32.9] },
      ...ride(l, 1, [1.1, 0.88, 34.5], [1.1, 0.88, 40.2], [1.4, 1.0, 43.0]),
      { to: [3.3, 1.0, 45.0] },
      { to: [9.8, 4.0, 45.0] },
      { to: [12.6, 4.0, 47.9] },
      { to: [12.8, 5.6, 49.4], jumpAt: [12.7, 4.0, 48.1], climb: true },
      { to: [13.2, 5.6, 56.0] },
      { to: [13.2, 5.6, 60.4], slideAt: [13.2, 5.6, 57.7], tol: 1.6 },
      { to: [13.2, 5.6, 66.6], stance: 'crouch' },
      { to: [13.2, 5.6, 66.8], stance: 'crawl' },
      { to: [13.2, 5.6, 72.8], stance: 'crawl' },
      { to: [13.2, 5.6, 73.4] },
      { to: [13.2, 4.6, 81.4], sprint: true, jumpAt: [13.2, 5.6, 74.5] },
      { to: [13.4, 0.8, 90.0], sprint: true },
      { to: [13.4, 0.8, 93.0] },
    ],
  },
  {
    id: 'foundry',
    name: 'The Foundry',
    blurb: 'A dead steelworks over molten slag. Twin beams, ducts and the drop-hammer.',
    theme: THEMES.foundry,
    build: buildFoundry,
    route: (l) => [
      { to: [0, 0, 4.4] },
      { to: [0, 0.3, 7.4], jumpAt: [0, 0, 4.5] },
      { to: [-0.3, 0.3, 8.3] },
      { to: [-0.4, 0.6, 12.0], jumpAt: [-0.32, 0.3, 8.4] },
      { to: [-0.2, 0.6, 12.9] },
      { to: [0, 0.9, 16.6], jumpAt: [-0.15, 0.6, 13.0] },
      { to: [-0.8, 0.9, 18.2] },
      { to: [-0.8, 0.9, 25.4] },
      { to: [-0.8, 0.9, 26.4] },
      { to: [-3.4, 0.9, 30.5], sprint: true },
      { to: [0, 0.9, 35.6] },
      ...ride(l, 1, [0, 0.78, 37.4], [0, 0.78, 42.8], [0, 0.9, 46.0]),
      { to: [0, 0.9, 51.5] },
      { to: [0, 0.9, 57.3], stance: 'crouch' },
      { to: [0, 0.9, 57.5], stance: 'crawl' },
      { to: [0, 0.9, 63.0], stance: 'crawl' },
      { to: [0, 0.9, 63.4] },
      { to: [1.5, 0.9, 65.5] },
      { to: [3.6, 0.9, 65.5] },
      { to: [10.6, 3.9, 65.5] },
      { to: [13, 3.9, 69.0] },
      { to: [13, 5.5, 70.6], jumpAt: [13, 3.9, 69.1], climb: true },
      { to: [13, 5.5, 72.6] },
      { to: [13, 5.5, 79.6], slideAt: [13, 5.5, 75.6], tol: 1.6 },
      { to: [13, 5.5, 80.6] },
      { to: [13, 4.6, 91.0], sprint: true, jumpAt: [13, 5.5, 86.1] },
      { to: [13, 4.6, 93.2] },
    ],
  },
  {
    id: 'mountain',
    name: 'The Mountain Pass',
    blurb: 'Out into the open: snow ledges above a sea of cloud.',
    theme: THEMES.mountain,
    build: buildMountainPass,
    route: (l) => [
      { to: [0.4, 0, 4.4] },
      { to: [0.5, 0.4, 7.5], jumpAt: [0.42, 0, 4.5] },
      { to: [-0.1, 0.4, 8.7] },
      { to: [-1, 0.8, 12], jumpAt: [-0.2, 0.4, 8.8] },
      { to: [-1, 0.8, 21.8] },
      { to: [-1, 0.8, 28.2] },
      { to: [-1, 2.5, 29.6], jumpAt: [-1, 0.8, 28.3], climb: true },
      { to: [-1, 2.5, 35.2] },
      { to: [-1, 2.5, 38.4], sprint: true, jumpAt: [-1, 2.5, 35.2], waitUntil: (t) => aligned(l, 0, 0.08)(t + 1.2), tol: 0.8 },
      { to: [-1, 2.5, 50.0], sprint: true, jumpAt: [-1, 2.5, 46.3] },
      { to: [-1, 2.5, 55.5] },
      { to: [-1, 2.5, 62.0], stance: 'crouch' },
      { to: [-1, 2.5, 62.4] },
      { to: [-1, 2.5, 63.2] },
      ...ride(l, 0 + 1, [-1, 2.38, 65], [-1, 2.38, 71], [-1, 2.5, 74.0]),
      { to: [2.6, 2.5, 76] },
      { to: [9.6, 5.0, 76] },
      { to: [12, 5.0, 77.2] },
      { to: [12, 4.4, 85], sprint: true, jumpAt: [12, 5.0, 79.1] },
      { to: [12, 4.4, 89.4] },
    ],
  },
  {
    id: 'ruins',
    name: 'The Sky Ruins',
    blurb: 'A broken temple floating at sunset. The top of the climb.',
    theme: THEMES.ruins,
    build: buildSkyRuins,
    route: (l) => [
      { to: [0.6, 0, 4.4] },
      { to: [0.8, 0.4, 7], jumpAt: [0.65, 0, 4.5] },
      { to: [0.2, 0.4, 7.6] },
      { to: [-0.8, 0.8, 10.6], jumpAt: [0.15, 0.4, 7.7] },
      { to: [-0.2, 0.8, 11.3] },
      { to: [0.6, 1.2, 14.2], jumpAt: [-0.15, 0.8, 11.4] },
      { to: [0.3, 1.2, 15.0] },
      { to: [0, 1.2, 16.8], sprint: true },
      { to: [-3.3, 1.2, 19.5], sprint: true },
      { to: [0, 1.2, 23.6], sprint: true },
      { to: [0, 1.2, 33.0] },
      { to: [0, 1.2, 35.6] },
      { to: [0, 1.2, 39.8], stance: 'crawl' },
      { to: [0, 1.2, 39.7] },
      ...ride(l, 1, [0, 1.08, 41.5], [0, 3.08, 49.5], [0, 3.2, 52.6]),
      { to: [0, 3.2, 53.2] },
      { to: [0, 3.2, 57.6], slideAt: [0, 3.2, 54.4], tol: 1.4 },
      { to: [0, 3.2, 58.7] },
      { to: [0, 5.0, 60.2], jumpAt: [0, 3.2, 58.75], climb: true },
      { to: [0, 5.0, 67.0] },
      { to: [0, 4.2, 72.0], sprint: true, jumpAt: [0, 5.0, 67.6] },
      { to: [2.6, 4.2, 74] },
      { to: [8.6, 6.7, 74] },
      { to: [11.6, 6.7, 74] },
    ],
  },
];

export const levelById = (id: string): LevelDef => LEVELS.find((l) => l.id === id) ?? LEVELS[0];
