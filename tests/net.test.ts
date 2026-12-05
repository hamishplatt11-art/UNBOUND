import { beforeAll, describe, expect, it } from 'vitest';
import { loadRapier, type Rapier } from '../src/physics/PhysicsWorld';
import { Simulation } from '../src/gameplay/Simulation';
import { blendFrames, captureFrame, EventCounters, type Frame } from '../src/net/Frame';
import { NO_INTENT } from '../src/characters/CharacterBody';
import { makeRoomCode } from '../src/net/Net';

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
});

function setup() {
  const sim = new Simulation(R);
  sim.pw.addStaticCuboid(20, 1, 20, { x: 0, y: -1, z: 0 });
  sim.spawnTeam([{ x: 0, y: 0.05, z: 0 }, { x: 1.5, y: 0.05, z: 0 }, { x: 3, y: 0.05, z: 0 }]);
  const counters = new EventCounters();
  const cap = () => captureFrame(sim, counters, { cp: 0, run: sim.time, rs: 1, fin: 0, level: 'test', connected: [true, true, false], isMetal: () => false });
  return { sim, counters, cap };
}

describe('network frames', () => {
  it('capture every player and chain, and survive a JSON round trip', () => {
    const { sim, counters, cap } = setup();
    for (let i = 0; i < 30; i++) {
      sim.step([NO_INTENT, NO_INTENT, NO_INTENT]);
      counters.track(sim);
    }
    const f = cap();
    expect(f.players).toHaveLength(3);
    expect(f.chains).toHaveLength(2);
    expect(f.chains[0]).toHaveLength(15 * 3);
    expect(f.players[2].on).toBe(0);
    const back = JSON.parse(JSON.stringify(f)) as Frame;
    expect(JSON.stringify(back)).toBe(JSON.stringify(f));
    // A frame for 4 players is small enough to send 30 times a second.
    expect(JSON.stringify(f).length).toBeLessThan(4000);
  });

  it('count jumps and landings so a client that misses a frame still sees the event', () => {
    const { sim, counters, cap } = setup();
    for (let i = 0; i < 30; i++) {
      sim.step([NO_INTENT, NO_INTENT, NO_INTENT]);
      counters.track(sim);
    }
    const before = cap().players[0].e;
    sim.step([{ ...NO_INTENT, jump: true }, NO_INTENT, NO_INTENT]);
    counters.track(sim);
    for (let i = 0; i < 90; i++) {
      sim.step([NO_INTENT, NO_INTENT, NO_INTENT]);
      counters.track(sim);
    }
    const after = cap().players[0].e;
    expect(after.j).toBe(before.j + 1);
    expect(after.l).toBeGreaterThan(before.l);
    counters.emote(1, 3);
    expect(cap().players[1].e).toMatchObject({ em: 1, ek: 3 });
  });

  it('blend positions between frames, but snap across a respawn', () => {
    const { sim, counters, cap } = setup();
    sim.step([NO_INTENT, NO_INTENT, NO_INTENT]);
    counters.track(sim);
    const a = cap();
    const b: Frame = JSON.parse(JSON.stringify(a));
    b.players[0].p = [a.players[0].p[0] + 2, a.players[0].p[1], a.players[0].p[2]];
    b.t = a.t + 0.1;
    const mid = blendFrames(a, b, 0.5);
    expect(mid.players[0].p[0]).toBeCloseTo(a.players[0].p[0] + 1, 5);
    expect(mid.t).toBeCloseTo(a.t + 0.05, 5);
    b.rs = a.rs + 1;
    expect(blendFrames(a, b, 0.5).players[0].p[0]).toBe(b.players[0].p[0]);
  });

  it('room codes are 5 unambiguous characters', () => {
    for (let i = 0; i < 50; i++) expect(makeRoomCode()).toMatch(/^[A-HJ-KM-NP-Z2-9]{5}$/);
  });
});
