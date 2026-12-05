import type { Simulation } from '../gameplay/Simulation';
import type { CharacterBody, JumpKind, LandKind, MoveState, Stance } from '../characters/CharacterBody';
import { CHAIN } from '../core/config';

/**
 * A frame is everything the renderer needs to draw one moment of the game: player poses and
 * animation state, chain links, and run state. Local play renders frames captured from the
 * simulation each step; online clients render frames streamed from the host. One render path
 * for both means what a client sees is what the host simulated.
 *
 * Events (jumps, landings, climbs, emotes) are cumulative counters, so a client that misses a
 * frame still notices the event in the next one.
 */
export interface PlayerFrame {
  /** Body centre. */
  p: [number, number, number];
  v: [number, number, number];
  /** Ground-relative horizontal speed (excludes the platform you ride). */
  gs: number;
  f: number;
  ts: number;
  g: 0 | 1;
  st: MoveState;
  sc: Stance;
  h: number;
  sl: number;
  ct: number | null;
  pl: 0 | 1;
  stun: 0 | 1;
  /** Standing on steel (footstep sound). */
  m: 0 | 1;
  /** Event counters: jumps, landings, climbs, slides, emotes. */
  e: { j: number; jk: JumpKind; l: number; lv: number; lk: LandKind; c: number; s: number; em: number; ek: number };
  /** Player is connected (online); disconnected players stand idle. */
  on: 0 | 1;
}

export interface Frame {
  /** Sim time (s). */
  t: number;
  players: PlayerFrame[];
  /** Chain joint points, flat xyz. */
  chains: number[][];
  tension: number[];
  rattle: number[];
  cp: number;
  run: number;
  /** Bumps on every respawn (clients snap instead of interpolating). */
  rs: number;
  /** Finish time, or 0 while running. */
  fin: number;
  level: string;
}

/** Per-player event counters kept on the host between steps. */
export class EventCounters {
  readonly e: PlayerFrame['e'][] = [];

  /** Call once per fixed step, after `sim.step()`. */
  track(sim: Simulation): void {
    sim.players.forEach((p, i) => {
      const c = (this.e[i] ??= { j: 0, jk: 'stand', l: 0, lv: 0, lk: 'soft', c: 0, s: 0, em: 0, ek: 0 });
      const ev = p.events;
      if (ev.jumped) {
        c.j++;
        c.jk = ev.jumpKind;
      }
      if (ev.landed > 0) {
        c.l++;
        c.lv = ev.landed;
        c.lk = ev.landKind;
      }
      if (ev.climbed) c.c++;
      if (ev.slid) c.s++;
    });
  }

  emote(i: number, k: number): void {
    const c = this.e[i];
    if (!c) return;
    c.em++;
    c.ek = k;
  }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

function groundSpeed(p: CharacterBody): number {
  const vel = p.body.linvel();
  let gx = vel.x;
  let gz = vel.z;
  const parent = p.grounded ? p.groundCollider?.parent() : null;
  if (parent?.isKinematic()) {
    const pv = parent.velocityAtPoint(p.feet());
    gx -= pv.x;
    gz -= pv.z;
  }
  return Math.hypot(gx, gz);
}

/** Capture a frame from the authoritative simulation. */
export function captureFrame(
  sim: Simulation,
  counters: EventCounters,
  run: { cp: number; run: number; rs: number; fin: number; level: string; connected: boolean[]; isMetal: (p: CharacterBody) => boolean },
): Frame {
  return {
    t: r3(sim.time),
    players: sim.players.map((p, i) => {
      const t = p.body.translation();
      const v = p.body.linvel();
      return {
        p: [r3(t.x), r3(t.y), r3(t.z)],
        v: [r3(v.x), r3(v.y), r3(v.z)],
        gs: r3(groundSpeed(p)),
        f: r3(p.facing),
        ts: r3(p.targetSpeed),
        g: p.grounded ? 1 : 0,
        st: p.state,
        sc: p.stance,
        h: r3(p.height()),
        sl: r3(p.slideProgress),
        ct: p.climbTime === null ? null : r3(p.climbTime),
        pl: p.pullingT > 0 ? 1 : 0,
        stun: p.stunT > 0 ? 1 : 0,
        m: p.grounded && run.isMetal(p) ? 1 : 0,
        e: { ...counters.e[i] },
        on: run.connected[i] === false ? 0 : 1,
      };
    }),
    chains: sim.chains.map((c) => c.points().flatMap((q) => [r3(q.x), r3(q.y), r3(q.z)])),
    tension: sim.chains.map((c) => r3(c.tension())),
    rattle: sim.chains.map((c) => {
      let e = 0;
      for (const s of c.segments) {
        const lv = s.linvel();
        e += Math.hypot(lv.x, lv.y, lv.z);
      }
      return r3(e / c.segments.length);
    }),
    cp: run.cp,
    run: r3(run.run),
    rs: run.rs,
    fin: run.fin,
    level: run.level,
  };
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
function lerpAngle(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}

/** Blend two frames (positions, facing and chain links); discrete state comes from `b`. */
export function blendFrames(a: Frame, b: Frame, k: number): Frame {
  if (a.rs !== b.rs || a.players.length !== b.players.length || a.level !== b.level) return b;
  return {
    ...b,
    t: lerp(a.t, b.t, k),
    run: lerp(a.run, b.run, k),
    players: b.players.map((pb, i) => {
      const pa = a.players[i];
      return {
        ...pb,
        p: [lerp(pa.p[0], pb.p[0], k), lerp(pa.p[1], pb.p[1], k), lerp(pa.p[2], pb.p[2], k)],
        v: [lerp(pa.v[0], pb.v[0], k), lerp(pa.v[1], pb.v[1], k), lerp(pa.v[2], pb.v[2], k)],
        gs: lerp(pa.gs, pb.gs, k),
        f: lerpAngle(pa.f, pb.f, k),
        h: lerp(pa.h, pb.h, k),
        sl: lerp(pa.sl, pb.sl, k),
        ct: pa.ct !== null && pb.ct !== null ? lerp(pa.ct, pb.ct, k) : pb.ct,
      };
    }),
    chains: b.chains.map((cb, i) => {
      const ca = a.chains[i];
      if (!ca || ca.length !== cb.length) return cb;
      return cb.map((x, j) => lerp(ca[j], x, k));
    }),
  };
}

/** Points per chain in a frame. */
export const CHAIN_POINTS = CHAIN.segments + 1;
