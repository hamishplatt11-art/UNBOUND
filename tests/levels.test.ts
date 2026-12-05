import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadRapier, type Rapier } from '../src/physics/PhysicsWorld';
import { Simulation } from '../src/gameplay/Simulation';
import { Kit } from '../src/levels/Kit';
import { LEVELS, type LevelDef } from '../src/levels';
import { Interpolator } from '../src/core/Interpolator';
import { RouteBot } from '../src/gameplay/RouteBot';
import type { MaterialLibrary } from '../src/rendering/Materials';

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
});

/** Materials without textures (no DOM in the test runner). */
const mats = { pbr: () => new THREE.MeshStandardMaterial() } as unknown as MaterialLibrary;

function load(def: LevelDef, players: number) {
  const sim = new Simulation(R);
  const level = def.build(new Kit(sim.pw, mats, new Interpolator(), def.theme));
  sim.movers.push(...level.movers);
  sim.spawnTeam(level.checkpoints[0].spawns.slice(0, players));
  return { sim, level };
}

describe.each(LEVELS.map((l) => [l.name, l] as const))('%s', (_name, def) => {
  it('every checkpoint is solid ground for four players', () => {
    const { sim, level } = load(def, 1);
    for (const cp of level.checkpoints) {
      for (const s of cp.spawns) {
        sim.respawn([s]);
        for (let i = 0; i < 90; i++) sim.step([]);
        const p = sim.players[0];
        expect(p.grounded, `${cp.name} @ ${s.toArray()}`).toBe(true);
        expect(Math.abs(p.feet().y - s.y), `${cp.name} height`).toBeLessThan(0.3);
      }
    }
  });

  it('a bot can run the whole route, start to finish, without dying', () => {
    const { sim, level } = load(def, 1);
    const bot = new RouteBot(def.route(level));
    const p = sim.players[0];
    let deaths = 0;
    const limit = 60 * 240;
    let i = 0;
    for (; i < limit && !bot.done; i++) {
      sim.step([bot.intent(p, sim.time)]);
      if (p.feet().y < def.theme.hazard.killHeight) {
        deaths++;
        break;
      }
      if (bot.stuck > 60 * 6) break;
    }
    const f = p.feet();
    const at = `step ${bot.step}/${def.route(level).length} at (${f.x.toFixed(2)}, ${f.y.toFixed(2)}, ${f.z.toFixed(2)}) t=${sim.time.toFixed(1)}`;
    expect(deaths, `fell: ${at}`).toBe(0);
    expect(bot.done, `did not finish: ${at}`).toBe(true);
    const fin = level.finish;
    expect(Math.hypot(f.x - fin.at.x, f.z - fin.at.z), `finish ${at}`).toBeLessThan(fin.radius);
    console.log(`${def.name}: finished in ${sim.time.toFixed(1)} s of sim time`);
  }, 120_000);
});

