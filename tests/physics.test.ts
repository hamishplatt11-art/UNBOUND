import { beforeAll, describe, expect, it } from 'vitest';
import { CHAIN, CHARACTER } from '../src/core/config';
import { FixedStep } from '../src/core/FixedStep';
import { NO_INTENT, type MoveIntent } from '../src/characters/CharacterBody';
import { loadRapier, type Rapier } from '../src/physics/PhysicsWorld';
import { Simulation } from '../src/gameplay/Simulation';

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
});

const run = (x: number, z: number, extra: Partial<MoveIntent> = {}): MoveIntent => ({ ...NO_INTENT, x, z, ...extra });

/** Flat floor 40×40 with its top at y = 0. */
function floorSim(): Simulation {
  const sim = new Simulation(R);
  sim.pw.addStaticCuboid(20, 1, 20, { x: 0, y: -1, z: 0 });
  return sim;
}

function stepFor(sim: Simulation, seconds: number, intents: MoveIntent[] | ((t: number) => MoveIntent[])): void {
  const n = Math.round(seconds / sim.pw.dt);
  for (let i = 0; i < n; i++) sim.step(typeof intents === 'function' ? intents(sim.time) : intents);
}

function finite(sim: Simulation): boolean {
  const all = [...sim.players.map((p) => p.body), ...sim.chains.flatMap((c) => c.segments)];
  return all.every((b) => {
    const t = b.translation();
    return Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.z);
  });
}

describe('character movement', () => {
  it('stands on the floor without sinking or drifting', () => {
    const sim = floorSim();
    sim.spawnTeam([{ x: 0, y: 0.05, z: 0 }]);
    stepFor(sim, 4, [NO_INTENT]);
    const f = sim.players[0].feet();
    expect(f.y).toBeGreaterThan(-0.05);
    expect(f.y).toBeLessThan(0.08);
    expect(Math.hypot(f.x, f.z)).toBeLessThan(0.02);
    expect(sim.players[0].grounded).toBe(true);
  });

  it('reaches run and sprint speed and stops again', () => {
    const sim = floorSim();
    sim.spawnTeam([{ x: 0, y: 0.02, z: -15 }]);
    stepFor(sim, 1.2, [run(0, 1)]);
    const v1 = sim.players[0].body.linvel();
    expect(v1.z).toBeCloseTo(CHARACTER.runSpeed, 1);
    stepFor(sim, 1.2, [run(0, 1, { sprint: true })]);
    expect(sim.players[0].body.linvel().z).toBeCloseTo(CHARACTER.sprintSpeed, 1);
    stepFor(sim, 0.6, [NO_INTENT]);
    expect(Math.abs(sim.players[0].body.linvel().z)).toBeLessThan(0.05);
  });

  it('jumps about 1.1 m and lands back on the floor', () => {
    const sim = floorSim();
    sim.spawnTeam([{ x: 0, y: 0.02, z: 0 }]);
    stepFor(sim, 0.5, [NO_INTENT]);
    sim.step([run(0, 0, { jump: true })]);
    expect(sim.players[0].events.jumped).toBe(true);
    let peak = 0;
    let landed = 0;
    for (let i = 0; i < 120; i++) {
      sim.step([NO_INTENT]);
      peak = Math.max(peak, sim.players[0].feet().y);
      if (sim.players[0].events.landed > 0) landed = sim.players[0].events.landed;
    }
    expect(peak).toBeGreaterThan(CHARACTER.jumpHeight - 0.12);
    expect(peak).toBeLessThan(CHARACTER.jumpHeight + 0.12);
    expect(landed).toBeGreaterThan(3);
    expect(sim.players[0].grounded).toBe(true);
    expect(sim.players[0].feet().y).toBeGreaterThan(-0.05);
  });

  it('accepts a buffered jump pressed just before landing', () => {
    const sim = floorSim();
    sim.spawnTeam([{ x: 0, y: 1.2, z: 0 }]);
    let jumped = false;
    for (let i = 0; i < 90 && !jumped; i++) {
      const f = sim.players[0].feet().y;
      // Press jump once while still ~0.3 m in the air.
      const press = f < 0.32 && f > 0.15 && !sim.players[0].grounded;
      sim.step([run(0, 0, { jump: press })]);
      jumped = sim.players[0].events.jumped || jumped;
      if (press) {
        for (let k = 0; k < 10 && !jumped; k++) {
          sim.step([NO_INTENT]);
          jumped = sim.players[0].events.jumped;
        }
      }
    }
    expect(jumped).toBe(true);
  });

  it('rides a moving platform', async () => {
    const sim = floorSim();
    const body = sim.pw.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 1, 0));
    sim.pw.world.createCollider(R.ColliderDesc.cuboid(1.5, 0.15, 1.5).setFriction(1), body);
    sim.movers.push({
      fixedUpdate(t, dt) {
        body.setNextKinematicTranslation({ x: Math.sin((t + dt) * 0.8) * 3, y: 1, z: 0 });
      },
    });
    sim.spawnTeam([{ x: 0, y: 1.2, z: 0 }]);
    stepFor(sim, 3, [NO_INTENT]);
    const p = sim.players[0].feet();
    const plat = body.translation();
    expect(Math.abs(p.x - plat.x)).toBeLessThan(0.35);
    expect(p.y).toBeGreaterThan(1.05);
  });
});

describe('chain physics', () => {
  it('hangs with slack when players stand close, without exploding', () => {
    const sim = floorSim();
    sim.spawnTeam([
      { x: -0.7, y: 0.02, z: 0 },
      { x: 0.7, y: 0.02, z: 0 },
    ]);
    stepFor(sim, 3, [NO_INTENT, NO_INTENT]);
    const c = sim.chains[0];
    const pts = c.points();
    const lowest = Math.min(...pts.map((p) => p.y));
    expect(finite(sim)).toBe(true);
    expect(c.span()).toBeLessThan(1.6);
    expect(lowest).toBeLessThan(0.15); // slack lies on the floor
    expect(c.maxJointError()).toBeLessThan(0.03);
    // Settled: no buzzing. (A hanging chain may still sway very slightly.)
    const speeds = c.segments.map((s) => Math.hypot(s.linvel().x, s.linvel().y, s.linvel().z));
    expect(speeds.reduce((a, b) => a + b, 0) / speeds.length).toBeLessThan(0.15);
    expect(Math.max(...speeds)).toBeLessThan(0.6);
  });

  it('never stretches past its length, at any render frame rate', () => {
    for (const fps of [30, 60, 144, 240]) {
      const sim = floorSim();
      sim.spawnTeam([
        { x: 0, y: 0.02, z: 0 },
        { x: 0, y: 0.02, z: 2 },
      ]);
      const loop = new FixedStep(60, 5);
      let maxSpan = 0;
      let maxErr = 0;
      for (let f = 0; f < fps * 4; f++) {
        loop.advance(1 / fps, () => {
          sim.step([run(0, -1, { sprint: true }), run(0, 1, { sprint: true })]);
          maxSpan = Math.max(maxSpan, sim.chains[0].span());
          maxErr = Math.max(maxErr, sim.chains[0].maxJointError());
        });
      }
      expect(finite(sim)).toBe(true);
      expect(maxSpan).toBeLessThan(CHAIN.length * 1.02);
      expect(maxErr).toBeLessThan(0.12);
      expect(sim.chains[0].pathLength()).toBeLessThan(CHAIN.length * 1.06);
    }
  });

  it('is deterministic: the same inputs give the same result whatever the frame rate', () => {
    const final = [30, 75, 144].map((fps) => {
      const sim = floorSim();
      sim.spawnTeam([
        { x: 0, y: 0.02, z: 0 },
        { x: 1, y: 0.02, z: 1 },
      ]);
      const loop = new FixedStep(60, 8);
      let simTime = 0;
      while (simTime < 3 - 1e-9) {
        loop.advance(1 / fps, () => {
          if (simTime >= 3 - 1e-9) return;
          sim.step(sim.pw.tick < 90 ? [run(1, 0), NO_INTENT] : [NO_INTENT, run(0, 1, { jump: sim.pw.tick === 120 })]);
          simTime += sim.pw.dt;
        });
      }
      return { tick: sim.pw.tick, p: sim.players[1].body.translation() };
    });
    expect(final[1].tick).toBe(final[0].tick);
    expect(final[2].tick).toBe(final[0].tick);
    expect(final[1].p.x).toBeCloseTo(final[0].p.x, 5);
    expect(final[2].p.z).toBeCloseTo(final[0].p.z, 5);
  });

  /** Ledge 0..20 in x at height 0; a drop to y = -30 beyond x = 0. */
  function ledgeSim(): Simulation {
    const sim = new Simulation(R);
    sim.pw.addStaticCuboid(10, 1, 10, { x: -10, y: -1, z: 0 });
    return sim;
  }

  it('lets a planted player hold a hanging team-mate', () => {
    const sim = ledgeSim();
    sim.spawnTeam([
      { x: -2.5, y: 0.02, z: 0 },
      { x: 1.2, y: 0.5, z: 0 }, // past the edge: falls immediately
    ]);
    stepFor(sim, 4, [NO_INTENT, NO_INTENT]);
    const a = sim.players[0].feet();
    const b = sim.players[1].feet();
    expect(finite(sim)).toBe(true);
    expect(a.x).toBeLessThan(-0.4); // A still on the ledge
    expect(sim.players[0].grounded).toBe(true);
    expect(b.y).toBeLessThan(-0.5); // B hangs below the lip
    expect(b.y).toBeGreaterThan(-CHAIN.length - 1.5);
    expect(sim.players[1].state).toBe('hanging');
  });

  it('lets the planted player haul a hanging team-mate back up', () => {
    const sim = ledgeSim();
    sim.spawnTeam([
      { x: -2.5, y: 0.02, z: 0 },
      { x: 1.2, y: 0.5, z: 0 },
    ]);
    stepFor(sim, 3, [NO_INTENT, NO_INTENT]);
    // A walks away from the edge; B tries to climb back toward the ledge.
    stepFor(sim, 5, [run(-1, 0), run(-1, 0, { jump: true })]);
    const b = sim.players[1].feet();
    expect(finite(sim)).toBe(true);
    expect(b.y).toBeGreaterThan(-0.3);
    expect(b.x).toBeLessThan(0);
  });

  it('a hard fall can drag the planted player, but nothing explodes', () => {
    const sim = ledgeSim();
    sim.spawnTeam([
      { x: -0.6, y: 0.02, z: 0 },
      { x: 2.5, y: 3.5, z: 0 },
    ]);
    let maxSpan = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 240; i++) {
      sim.step([NO_INTENT, NO_INTENT]);
      maxSpan = Math.max(maxSpan, sim.chains[0].span());
      for (const p of sim.players) {
        const v = p.body.linvel();
        maxSpeed = Math.max(maxSpeed, Math.hypot(v.x, v.y, v.z));
      }
    }
    expect(finite(sim)).toBe(true);
    expect(maxSpan).toBeLessThan(CHAIN.length * 1.03);
    expect(maxSpeed).toBeLessThan(CHARACTER.terminalVelocity + 1);
  });

  it('wraps around a pillar: the path through the segments gets longer than the straight line', () => {
    const sim = floorSim();
    sim.pw.addStaticCuboid(0.35, 2, 0.35, { x: 0, y: 2, z: 1.2 });
    sim.spawnTeam([
      { x: -0.9, y: 0.02, z: 0 },
      { x: 0.9, y: 0.02, z: 0 },
    ]);
    stepFor(sim, 1, [NO_INTENT, NO_INTENT]);
    // B walks around the far side of the pillar while A stays put.
    const path = (t: number): MoveIntent[] => {
      if (t < 2.2) return [NO_INTENT, run(0, 1, { walk: true })];
      if (t < 4.0) return [NO_INTENT, run(-1, 0, { walk: true })];
      return [NO_INTENT, run(0, -1, { walk: true })];
    };
    stepFor(sim, 4.8, path);
    const c = sim.chains[0];
    expect(finite(sim)).toBe(true);
    expect(c.pathLength()).toBeGreaterThan(c.span() + 0.4);
    // No segment is inside the pillar.
    for (const s of c.segments) {
      const t = s.translation();
      const inside = Math.abs(t.x) < 0.3 && Math.abs(t.z - 1.2) < 0.3 && t.y < 4;
      expect(inside).toBe(false);
    }
  });
});

describe('fixed step loop', () => {
  it('runs a whole number of steps and reports interpolation alpha', () => {
    const loop = new FixedStep(60, 5);
    let n = 0;
    for (let i = 0; i < 144; i++) loop.advance(1 / 144, () => n++);
    expect(n).toBe(60);
    expect(loop.alpha).toBeGreaterThanOrEqual(0);
    expect(loop.alpha).toBeLessThan(1);
  });

  it('caps catch-up steps after a long stall', () => {
    const loop = new FixedStep(60, 5);
    let n = 0;
    loop.advance(2, () => n++);
    expect(n).toBe(5);
  });
});

describe('stances, sliding and landings', () => {
  /** Floor plus a low ceiling slab spanning z = 4..6 whose underside is at `clearance`. */
  function gateSim(clearance: number): Simulation {
    const sim = floorSim();
    sim.pw.addStaticCuboid(5, 0.5, 1, { x: 0, y: clearance + 0.5, z: 5 });
    return sim;
  }

  it('crouching lowers the capsule and refuses to stand under a low ceiling', () => {
    const sim = gateSim(1.35);
    sim.spawnTeam([{ x: 0, y: 0.02, z: 0 }]);
    const p = sim.players[0];
    sim.step([run(0, 0, { crouch: true })]);
    expect(p.stance).toBe('crouch');
    expect(p.height()).toBeCloseTo(1.2, 2);
    stepFor(sim, 3, [run(0, 1)]); // walk crouched under the slab
    expect(p.feet().z).toBeGreaterThan(4.2);
    expect(p.feet().z).toBeLessThan(5.8);
    sim.step([run(0, 0, { crouch: true })]); // ask to stand: refused, still under the slab
    stepFor(sim, 0.2, [NO_INTENT]);
    expect(p.stance).toBe('crouch');
    stepFor(sim, 2, [run(0, 1)]); // walk out: stands up automatically
    expect(p.feet().z).toBeGreaterThan(6.3);
    expect(p.stance).toBe('stand');
  });

  it('a standing player cannot pass a 1.35 m gap', () => {
    const sim = gateSim(1.35);
    sim.spawnTeam([{ x: 0, y: 0.02, z: 0 }]);
    stepFor(sim, 3, [run(0, 1)]);
    expect(sim.players[0].feet().z).toBeLessThan(4);
  });

  it('sprint + crouch slides under a 0.95 m gap that crouching cannot pass', () => {
    const sim = gateSim(0.95);
    sim.spawnTeam([{ x: 0, y: 0.02, z: -6 }]);
    const p = sim.players[0];
    stepFor(sim, 1.4, [run(0, 1, { sprint: true })]);
    sim.step([run(0, 1, { sprint: true, crouch: true })]);
    expect(p.events.slid).toBe(true);
    expect(p.stance).toBe('slide');
    stepFor(sim, 1.3, [run(0, 1, { sprint: true })]);
    expect(p.feet().z).toBeGreaterThan(5.5);
    stepFor(sim, 1, [run(0, 1)]);
    expect(p.stance).toBe('stand');
  });

  it('crawls through a 0.85 m tunnel', () => {
    const sim = gateSim(0.85);
    sim.spawnTeam([{ x: 0, y: 0.02, z: 2 }]);
    const p = sim.players[0];
    sim.step([run(0, 0, { crawl: true })]);
    expect(p.stance).toBe('crawl');
    stepFor(sim, 6, [run(0, 1)]);
    expect(p.feet().z).toBeGreaterThan(6.4);
    sim.step([run(0, 0, { crawl: true })]);
    stepFor(sim, 0.3, [NO_INTENT]);
    expect(p.stance).toBe('stand');
  });

  it('a big drop while running rolls; dropping straight down lands hard and stuns', () => {
    const drop = (vx: number) => {
      const sim = floorSim();
      sim.spawnTeam([{ x: 0, y: 4.2, z: 0 }]);
      sim.players[0].body.setLinvel({ x: vx, y: 0, z: 0 }, true);
      for (let i = 0; i < 120; i++) {
        sim.step([vx ? run(1, 0, { sprint: true }) : NO_INTENT]);
        if (sim.players[0].events.landed > 0) return { kind: sim.players[0].events.landKind, v: sim.players[0].events.landed, stun: sim.players[0].stunT };
      }
      return null;
    };
    const roll = drop(5);
    const hard = drop(0);
    expect(roll?.kind).toBe('roll');
    expect(hard?.kind).toBe('hard');
    expect(hard!.stun).toBeGreaterThan(0.5);
  });

  it('picks the jump style from ground speed', () => {
    const kinds: string[] = [];
    for (const [sprint, mag] of [
      [false, 0],
      [false, 1],
      [true, 1],
    ] as const) {
      const sim = floorSim();
      sim.spawnTeam([{ x: 0, y: 0.02, z: -15 }]);
      stepFor(sim, 1.2, [run(0, mag, { sprint })]);
      sim.step([run(0, mag, { sprint, jump: true })]);
      kinds.push(sim.players[0].events.jumpKind);
    }
    expect(kinds).toEqual(['stand', 'run', 'leap']);
  });
});

describe('pulling a team-mate up and climbing ledges', () => {
  /** Ledge: top y = 0 for x < 0; drop to -30 beyond x = 0. */
  function ledgeSim(): Simulation {
    const sim = new Simulation(R);
    sim.pw.addStaticCuboid(10, 1, 10, { x: -10, y: -1, z: 0 });
    return sim;
  }

  it('spamming pull hauls a hanging team-mate up and over the lip', () => {
    const sim = ledgeSim();
    sim.spawnTeam([
      { x: -2.5, y: 0.02, z: 0 },
      { x: 1.2, y: 0.5, z: 0 },
    ]);
    stepFor(sim, 3, [NO_INTENT, NO_INTENT]);
    const b = sim.players[1];
    expect(b.state).toBe('hanging');
    const startY = b.feet().y;
    let climbed = false;
    let pulling = false;
    for (let i = 0; i < 60 * 8 && !(b.grounded && b.feet().y > -0.2); i++) {
      const press = i % 9 === 0; // ~6.7 presses a second
      sim.step([run(0, 0, { pull: press }), NO_INTENT]);
      climbed ||= b.events.climbed;
      pulling ||= sim.players[0].pullingT > 0;
    }
    expect(finite(sim)).toBe(true);
    expect(pulling).toBe(true);
    expect(b.feet().y).toBeGreaterThan(startY + 1);
    expect(climbed).toBe(true);
    stepFor(sim, 0.5, [NO_INTENT, NO_INTENT]);
    expect(b.grounded).toBe(true);
    expect(b.feet().y).toBeGreaterThan(-0.1);
    expect(b.feet().x).toBeLessThan(0);
  });

  it('without pulling, a hanging team-mate stays hanging', () => {
    const sim = ledgeSim();
    sim.spawnTeam([
      { x: -2.5, y: 0.02, z: 0 },
      { x: 1.2, y: 0.5, z: 0 },
    ]);
    stepFor(sim, 4, [NO_INTENT, NO_INTENT]);
    expect(sim.players[1].feet().y).toBeLessThan(-1);
  });

  it('jump + jump at a 1.6 m wall climbs onto it', () => {
    const sim = floorSim();
    sim.pw.addStaticCuboid(2, 0.8, 4, { x: 0, y: 0.8, z: 3.3 }); // block: top 1.6, near face z = -0.7
    sim.spawnTeam([{ x: 0, y: 0.02, z: -1.5 }]);
    const p = sim.players[0];
    stepFor(sim, 0.6, [run(0, 1)]);
    sim.step([run(0, 1, { jump: true })]);
    let climbed = false;
    for (let i = 0; i < 40; i++) {
      sim.step([run(0, 1, { jump: i === 12 })]);
      climbed ||= p.events.climbed;
    }
    expect(climbed).toBe(true);
    stepFor(sim, 3, [NO_INTENT]);
    expect(p.climbing).toBe(false);
    expect(p.grounded).toBe(true);
    expect(p.feet().y).toBeGreaterThan(1.5);
  });
});
