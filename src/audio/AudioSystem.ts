import * as THREE from 'three';

export interface Volumes {
  master: number;
  music: number;
  effects: number;
  ambience: number;
}

/**
 * Spatial audio on the Web Audio API.
 *
 * PHASE 0 NOTE: every sound here is synthesised at runtime (filtered noise and resonators) as a
 * placeholder. They are wired to the real gameplay events (footsteps per stride, chain impacts by
 * link speed, tension creaks, landings, lava) so licensed recordings can replace them one-for-one.
 * See docs/ASSETS.md.
 */
export class AudioSystem {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly busses: Record<'music' | 'effects' | 'ambience', GainNode>;
  private readonly noise: AudioBuffer;
  private started = false;
  private lavaGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private ambienceKind: 'lava' | 'wind' = 'lava';
  private lastChain = 0;

  constructor() {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(this.ctx.destination);
    const bus = () => {
      const g = this.ctx.createGain();
      g.connect(this.master);
      return g;
    };
    this.busses = { music: bus(), effects: bus(), ambience: bus() };
    // 2 s of white noise shared by every noise-based sound.
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  setVolumes(v: Volumes): void {
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(v.master, t, 0.05);
    this.busses.music.gain.setTargetAtTime(v.music, t, 0.05);
    this.busses.effects.gain.setTargetAtTime(v.effects, t, 0.05);
    this.busses.ambience.gain.setTargetAtTime(v.ambience, t, 0.05);
  }

  /** Browsers only allow audio after a user gesture. */
  start(): void {
    if (this.started) return;
    this.started = true;
    void this.ctx.resume();
    this.startAmbience();
  }

  setListener(cam: THREE.Camera): void {
    const l = this.ctx.listener;
    const p = cam.getWorldPosition(new THREE.Vector3());
    const f = cam.getWorldDirection(new THREE.Vector3());
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(p.x, t);
      l.positionY.setValueAtTime(p.y, t);
      l.positionZ.setValueAtTime(p.z, t);
      l.forwardX.setValueAtTime(f.x, t);
      l.forwardY.setValueAtTime(f.y, t);
      l.forwardZ.setValueAtTime(f.z, t);
      l.upX.setValueAtTime(0, t);
      l.upY.setValueAtTime(1, t);
      l.upZ.setValueAtTime(0, t);
    }
  }

  private panner(pos: THREE.Vector3): PannerNode {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 2;
    p.rolloffFactor = 1.2;
    p.positionX.value = pos.x;
    p.positionY.value = pos.y;
    p.positionZ.value = pos.z;
    return p;
  }

  private noiseSrc(): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.loopStart = Math.random();
    return s;
  }

  /** Low rumble + random bubble pops from the lava lake. */
  private startAmbience(): void {
    const ctx = this.ctx;
    const src = this.noiseSrc();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 140;
    lp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0.55;
    src.connect(lp).connect(g).connect(this.busses.ambience);
    src.start();
    this.lavaGain = g;
    // Distant wind moan through the cave.
    const wind = this.noiseSrc();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 380;
    bp.Q.value = 3;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 160;
    lfo.connect(lfoG).connect(bp.frequency);
    const wg = ctx.createGain();
    wg.gain.value = 0.05;
    wind.connect(bp).connect(wg).connect(this.busses.ambience);
    wind.start();
    lfo.start();
    this.windGain = wg;
    this.setAmbience(this.ambienceKind);
  }

  /** Underground lava rumble with a faint draught, or open-air wind with no rumble. */
  setAmbience(kind: 'lava' | 'wind'): void {
    this.ambienceKind = kind;
    if (!this.lavaGain || !this.windGain) return;
    const t = this.ctx.currentTime;
    this.lavaGain.gain.setTargetAtTime(kind === 'lava' ? 0.55 : 0, t, 0.6);
    this.windGain.gain.setTargetAtTime(kind === 'lava' ? 0.05 : 0.32, t, 0.6);
  }

  /** Called every frame with a point on the lava near the listener. */
  bubbles(near: THREE.Vector3, dt: number): void {
    if (!this.started) return;
    if (Math.random() < dt * 2.2) {
      const p = near.clone().add(new THREE.Vector3((Math.random() - 0.5) * 30, 0, (Math.random() - 0.5) * 30));
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sine';
      const f0 = 60 + Math.random() * 90;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f0 * 2.4, t + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      o.connect(g).connect(this.panner(p)).connect(this.busses.ambience);
      o.start(t);
      o.stop(t + 0.2);
    }
  }

  /** A footstep on rock or metal. */
  footstep(pos: THREE.Vector3, surface: 'rock' | 'metal', intensity = 1): void {
    if (!this.started) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this.noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = surface === 'metal' ? 1800 + Math.random() * 600 : 520 + Math.random() * 260;
    f.Q.value = surface === 'metal' ? 6 : 1.2;
    const g = ctx.createGain();
    const v = 0.35 * intensity * (0.8 + Math.random() * 0.4);
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (surface === 'metal' ? 0.16 : 0.09));
    src.connect(f).connect(g).connect(this.panner(pos)).connect(this.busses.effects);
    src.start(t);
    src.stop(t + 0.2);
    if (surface === 'metal') this.ring(pos, 420 + Math.random() * 80, 0.06 * intensity, 0.35);
  }

  /** Thud on landing, scaled by impact speed. */
  land(pos: THREE.Vector3, speed: number): void {
    if (!this.started) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.15);
    const g = ctx.createGain();
    const v = Math.min(1, speed / 12);
    g.gain.setValueAtTime(0.7 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.panner(pos)).connect(this.busses.effects);
    o.start(t);
    o.stop(t + 0.22);
    this.footstep(pos, 'rock', 1.3 * v + 0.3);
  }

  /** Metallic link clinks. `energy` comes from how fast the chain's links are moving. */
  chainRattle(pos: THREE.Vector3, energy: number): void {
    if (!this.started || energy < 0.4) return;
    const now = this.ctx.currentTime;
    const gap = 0.035 + 0.12 / (1 + energy);
    if (now - this.lastChain < gap) return;
    this.lastChain = now;
    const v = Math.min(0.5, 0.05 + energy * 0.045);
    for (let i = 0; i < 1 + Math.floor(Math.random() * 3); i++) {
      this.ring(pos, 2400 + Math.random() * 3200, v * (0.6 + Math.random() * 0.4), 0.05 + Math.random() * 0.07, i * 0.012);
    }
  }

  /** Scrape of a body sliding over grit (slides, rolls). */
  slide(pos: THREE.Vector3, amount = 1): void {
    if (!this.started) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this.noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.9;
    f.frequency.setValueAtTime(1400, t);
    f.frequency.exponentialRampToValueAtTime(380, t + 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.32 * amount, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.85);
    src.connect(f).connect(g).connect(this.panner(pos)).connect(this.busses.effects);
    src.start(t);
    src.stop(t + 0.9);
  }

  /** Short groan of steel under load when the chain snaps taut. */
  chainTension(pos: THREE.Vector3, amount: number): void {
    if (!this.started) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this.noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 900;
    f.Q.value = 9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.25 * amount, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    src.connect(f).connect(g).connect(this.panner(pos)).connect(this.busses.effects);
    src.start(t);
    src.stop(t + 0.32);
    this.ring(pos, 260, 0.2 * amount, 0.25);
  }

  /** Damped resonator: the "ting" of metal. */
  private ring(pos: THREE.Vector3, freq: number, vol: number, decay: number, delay = 0): void {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = freq * 2.76;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + decay);
    const p = this.panner(pos);
    o.connect(g);
    o2.connect(g);
    g.connect(p).connect(this.busses.effects);
    o.start(t);
    o2.start(t);
    o.stop(t + decay + 0.02);
    o2.stop(t + decay + 0.02);
  }

  ui(kind: 'hover' | 'click' | 'checkpoint'): void {
    if (!this.started) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f = kind === 'checkpoint' ? 330 : kind === 'click' ? 520 : 760;
    o.frequency.setValueAtTime(f, t);
    if (kind === 'checkpoint') o.frequency.setValueAtTime(f * 1.5, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(kind === 'hover' ? 0.03 : 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + (kind === 'checkpoint' ? 0.8 : 0.12));
    o.connect(g).connect(this.busses.effects);
    o.start(t);
    o.stop(t + 0.85);
  }

  setLavaLevel(v: number): void {
    if (this.lavaGain) this.lavaGain.gain.setTargetAtTime(0.35 + 0.4 * v, this.ctx.currentTime, 0.3);
  }
}
