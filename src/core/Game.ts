import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { CHAIN, PHYSICS } from './config';
import { FixedStep } from './FixedStep';
import { Interpolator } from './Interpolator';
import { Simulation } from '../gameplay/Simulation';
import { RouteBot } from '../gameplay/RouteBot';
import { setClimbPath, type CharacterBody, type JumpKind, type LandKind, type MoveIntent } from '../characters/CharacterBody';
import { CharacterVisual } from '../characters/CharacterVisual';
import { ChainVisual } from '../chain/ChainVisual';
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { Input, LAYOUT_P1, LAYOUT_P2, type PlayerControls } from '../input/Input';
import { Renderer } from '../rendering/Renderer';
import { MaterialLibrary } from '../rendering/Materials';
import { Environment } from '../environment/Environment';
import { Kit, type Level } from '../levels/Kit';
import { LEVELS, levelById, type LevelDef } from '../levels';
import { AudioSystem } from '../audio/AudioSystem';
import { UI, type MenuAction } from '../ui/UI';
import { loadSettings, saveSettings, PRESETS, type Settings } from '../settings/Settings';
import type { Rapier } from '../physics/PhysicsWorld';
import type { AnimInput } from '../animation/CharacterAnimator';
import { EMOTES, type ClipMeta } from '../animation/CharacterAnimator';
import { blendFrames, captureFrame, EventCounters, type Frame, type PlayerFrame } from '../net/Frame';
import { NetClient, NetHost, type NetInput } from '../net/Net';

/** menu: attract mode · solo: one person, two characters · coop: 2–4 on one screen · host/client: online. */
type Mode = 'menu' | 'solo' | 'coop' | 'host' | 'client';

const NAMES = ['Reyes', 'Kade', 'Mara', 'Okafor'];
const TINTS: (number | null)[] = [null, 0xcdb89a, 0x9fb0a0, 0xb0a090];
/** Hosts that can't serve .glb/.hdr get glTF JSON models and a JPEG environment (tools/build-artifact.sh). */
const PACKED = import.meta.env.VITE_PACKED === '1';
const MODEL_EXT = PACKED ? 'json' : 'glb';
/** Meshy-generated, Meshy-rigged character (the project's own asset). */
const CHARACTER_URL = `${import.meta.env.BASE_URL}assets/characters/reyes.${MODEL_EXT}`;
/** All animation clips, retargeted onto the Meshy rig offline by tools/retarget-anims.mjs. */
const ANIMS_URL = `${import.meta.env.BASE_URL}assets/animations/reyes_anims.json`;
const HDR_URL = `${import.meta.env.BASE_URL}assets/hdri/burnt_warehouse_1k.${PACKED ? 'jpg' : 'hdr'}`;
/** Online clients draw the world this far behind the newest host frame, to interpolate smoothly. */
const NET_DELAY = 0.1;
/** Host sends a frame every N fixed steps (60 Hz / 2 = 30 Hz). */
const NET_SEND_EVERY = 2;

interface PlayerView {
  visual: CharacterVisual;
  /** Body centre as drawn this frame. */
  proxy: THREE.Object3D;
  stride: number;
  lastFacing: number;
  /** Button edges waiting for the next fixed step (so a press is never lost between steps). */
  pending: { jump: boolean; crouch: boolean; crawl: boolean; pull: boolean };
  anim: { jumped: JumpKind | null; landed: number; landKind: LandKind; climbed: boolean };
  /** Emote wheel: open state and the accumulated aim vector. */
  wheel: { open: boolean; x: number; y: number; sel: number };
  /** Event counters already acted on. */
  seen: PlayerFrame['e'] | null;
}

/** What the host knows about each remote player's input. */
interface Remote {
  input: NetInput;
  seen: { j: number; c: number; k: number; p: number; r: number; em: number };
}

/**
 * Wires everything together and runs the frame loop:
 *   input → fixed-rate simulation steps (60 Hz) → frame capture → interpolation → animation →
 *   camera → render. Online, the host runs the simulation and streams frames; clients send
 *   inputs and draw the frames they receive through the same render path.
 */
export class Game {
  private readonly R: Rapier;
  private readonly ui: UI;
  private readonly container: HTMLElement;
  private scene = new THREE.Scene();
  private sim!: Simulation;
  private renderer!: Renderer;
  private cam!: ThirdPersonCamera;
  private input!: Input;
  private audio!: AudioSystem;
  private mats!: MaterialLibrary;
  private def: LevelDef = LEVELS[0];
  private level!: Level;
  private env: Environment | null = null;
  private caveEnv: THREE.Texture | null = null;
  private interp = new Interpolator();
  private readonly loop = new FixedStep(PHYSICS.hz, PHYSICS.maxStepsPerFrame);
  private views: PlayerView[] = [];
  private chainViews: { visual: ChainVisual; draw: THREE.Vector3[]; wasTaut: boolean }[] = [];
  private decor: { visual: ChainVisual; top: THREE.Vector3; length: number; phase: number }[] = [];
  private decorGroup = new THREE.Group();
  private debugLines: THREE.LineSegments | null = null;
  private settings: Settings = loadSettings();
  private mode: Mode = 'menu';
  private paused = false;
  private loading = false;
  private active = 0;
  /** Which player this machine controls online (camera owner). */
  private me = 0;
  private names: string[] = NAMES.slice(0, 2);
  private connected: boolean[] = [];
  private checkpoint = 0;
  private runTime = 0;
  private best = 0;
  private finished = 0;
  private respawnSeq = 0;
  private respawning = false;
  private counters = new EventCounters();
  private prev: Frame | null = null;
  private curr: Frame | null = null;
  private stepCount = 0;
  /** What the HUD/UI has already shown (works the same for host frames and client frames). */
  private shown: { cp: number; rs: number | null; fin: number } = { cp: 0, rs: null, fin: 0 };
  private lastDrawn: Frame | null = null;
  private net: { host: NetHost | null; client: NetClient | null } = { host: null, client: null };
  private remotes = new Map<number, Remote>();
  /** Online client: frames from the host, oldest first, and the time being drawn. */
  private buffer: Frame[] = [];
  private renderT: number | null = null;
  private myInput: NetInput = { x: 0, z: 0, sprint: false, walk: false, j: 0, c: 0, k: 0, p: 0, r: 0, em: 0, ek: 0 };
  private lastSend = 0;
  private autopilot: RouteBot | null = null;
  private last = performance.now();
  private frameTimes: number[] = [];
  private gltf!: GLTF;
  private inFlight = 0;
  private failed: string[] = [];
  /** Test hook: a stand-alone character driven by a scripted AnimInput, and a fixed camera. */
  private preview: { visual: CharacterVisual; input: AnimInput; pos: THREE.Vector3 } | null = null;
  private debugCam: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  private animMeta: Record<string, ClipMeta> = {};
  private characterYaw = 0;
  private menuOrbit = 0;
  private readonly tmp = new THREE.Vector3();

  constructor(R: Rapier, container: HTMLElement, ui: UI) {
    this.R = R;
    this.container = container;
    this.ui = ui;
  }

  async init(): Promise<void> {
    const manager = new THREE.LoadingManager();
    manager.onProgress = (_url, loaded, total) => this.ui.loading(0.1 + 0.8 * (loaded / Math.max(1, total)), 'Loading textures and models…');
    manager.onError = (url) => this.failed.push(url);
    // Count in-flight loads ourselves (LoadingManager has no public counter).
    const start = manager.itemStart.bind(manager);
    const end = manager.itemEnd.bind(manager);
    manager.itemStart = (u: string) => {
      this.inFlight++;
      start(u);
    };
    manager.itemEnd = (u: string) => {
      this.inFlight--;
      end(u);
    };

    this.sim = new Simulation(this.R);
    this.cam = new ThirdPersonCamera(this.sim.pw, window.innerWidth / window.innerHeight);
    this.renderer = new Renderer(this.container, this.scene, this.cam.camera);
    this.input = new Input(this.renderer.canvas);
    this.mats = new MaterialLibrary(manager);
    this.mats.anisotropy = Math.min(PRESETS[this.settings.quality].anisotropy, this.renderer.renderer.capabilities.getMaxAnisotropy());
    this.audio = new AudioSystem();
    this.scene.add(this.decorGroup);

    const loadModel = (url: string) =>
      new GLTFLoader(manager).loadAsync(url).catch((e) => {
        throw new Error(`Could not load a character model:\n${url}\n${(e as Error).message ?? e}`);
      });
    const envLoad: Promise<THREE.Texture | null> = (PACKED ? new THREE.TextureLoader(manager).loadAsync(HDR_URL).then((t) => ((t.colorSpace = THREE.SRGBColorSpace), t)) : new HDRLoader(manager).loadAsync(HDR_URL)).catch(() => null);
    const animLoad = new THREE.FileLoader(manager).setResponseType('json').loadAsync(ANIMS_URL).catch((e) => {
      throw new Error(`Could not load the animations:\n${ANIMS_URL}\n${(e as Error).message ?? e}`);
    }) as unknown as Promise<{ clips: THREE.AnimationClipJSON[]; meta: Record<string, ClipMeta>; forward: number }>;
    const [gltf, anims, hdr] = await Promise.all([loadModel(CHARACTER_URL), animLoad, envLoad]);
    const clips = anims.clips.map((c) => THREE.AnimationClip.parse(c));
    this.gltf = { ...gltf, animations: clips };
    this.animMeta = anims.meta;
    setClimbPath(anims.meta.Climbing?.path);
    // The clips face +Z when the source faced +Z; turn the model so gameplay forward (+Z) matches.
    this.characterYaw = anims.forward > 0 ? 0 : Math.PI;
    if (hdr) {
      const pmrem = new THREE.PMREMGenerator(this.renderer.renderer);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      this.caveEnv = pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
      pmrem.dispose();
    }

    this.applySettings(this.settings);
    await this.loadLevel(LEVELS[0].id, 2);
    this.ui.setSettings(this.settings);
    this.ui.lobbyLevels(LEVELS);
    this.bindUI();
    window.addEventListener('resize', () => {
      this.cam.resize(window.innerWidth / window.innerHeight);
      this.renderer.resize();
    });
    this.renderer.renderer.info.autoReset = false;
    this.ui.loading(1, 'Ready');
    this.ui.loaded();
    // An invite link (?join=CODE) opens the online screen with the code filled in.
    if (new URLSearchParams(location.search).get('join')) this.ui.showOnline();
    else this.ui.show('main');
    requestAnimationFrame(this.frame);
  }

  // ── Levels ─────────────────────────────────────────────────────────────────────────────
  /** Throw away the current level and build another: new physics world, scene, players and chains. */
  private async loadLevel(id: string, players: number): Promise<void> {
    this.loading = true;
    this.teardown();
    const def = levelById(id);
    this.def = def;
    const theme = def.theme;
    this.sim = new Simulation(this.R);
    this.interp = new Interpolator();
    this.cam.pw = this.sim.pw;
    this.metalCache.clear();
    this.env = new Environment(theme, this.scene, this.renderer.renderer, this.mats, this.caveEnv, PRESETS[this.settings.quality].embers);
    this.applyShadowQuality();
    this.renderer.renderer.toneMappingExposure = 0.95 * theme.exposure;
    this.audio.setAmbience(theme.ambience);
    this.level = def.build(new Kit(this.sim.pw, this.mats, this.interp, theme));
    this.scene.add(this.level.root);
    this.sim.movers.push(...this.level.movers);
    const online = this.mode === 'client';
    if (!online) this.sim.spawnTeam(this.level.checkpoints[0].spawns.slice(0, players));
    // Clients don't simulate; one step registers the level's colliders for camera collision.
    else this.sim.pw.step();
    this.buildViews(players);
    this.buildDecorChains();
    this.counters = new EventCounters();
    this.checkpoint = 0;
    this.runTime = 0;
    this.best = 0;
    this.finished = 0;
    this.respawnSeq++;
    this.shown = { cp: 0, rs: online ? null : this.respawnSeq, fin: 0 };
    this.buffer = [];
    this.renderT = null;
    this.autopilot = null;
    this.connected = Array.from({ length: players }, () => true);
    this.interp.snap();
    this.prev = this.curr = online ? null : this.capture();
    this.cam.snap();
    await this.waitForLoads();
    if (this.failed.length) {
      const f = this.failed.splice(0);
      throw new Error(`Missing asset files:\n${f.join('\n')}\n\nRun "bash tools/fetch-assets.sh" and reload.`);
    }
    // Warm up shaders on the GPU before showing the level.
    this.renderer.renderer.compile(this.scene, this.cam.camera);
    this.loading = false;
  }

  private waitForLoads(): Promise<void> {
    return new Promise<void>((res) => {
      const check = () => (this.inFlight > 0 ? setTimeout(check, 50) : res());
      check();
    });
  }

  private teardown(): void {
    if (this.level) {
      this.scene.remove(this.level.root);
      this.level.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        }
      });
    }
    this.env?.dispose(this.scene);
    this.env = null;
    for (const v of this.views) this.scene.remove(v.visual.root);
    this.views = [];
    for (const c of this.chainViews) {
      this.scene.remove(c.visual.mesh);
      c.visual.mesh.geometry.dispose();
    }
    this.chainViews = [];
    this.decorGroup.clear();
    this.decor = [];
    if (this.debugLines) this.toggleDebug();
    if (this.sim) this.sim.pw.world.free();
  }

  private buildViews(n: number): void {
    for (let i = 0; i < n; i++) {
      const visual = new CharacterVisual(this.gltf, this.mats, TINTS[i % TINTS.length], this.characterYaw, this.animMeta);
      this.scene.add(visual.root);
      // Online clients see nobody until the first frame arrives.
      visual.root.visible = this.mode !== 'client';
      const proxy = new THREE.Object3D();
      const s = this.level.checkpoints[0].spawns[i];
      proxy.position.set(s.x, s.y + 0.9, s.z);
      this.views.push({ visual, proxy, stride: 0, lastFacing: 0, pending: { jump: false, crouch: false, crawl: false, pull: false }, anim: { jumped: null, landed: 0, landKind: 'soft', climbed: false }, wheel: { open: false, x: 0, y: 0, sel: -1 }, seen: null });
    }
    const chainMat = this.mats.pbr(this.def.theme.metal.set, { envMapIntensity: 1.3, color: 0x9b938b });
    for (let i = 1; i < n; i++) {
      const pts = CHAIN.segments + 1;
      const visual = new ChainVisual(CHAIN.length, pts, chainMat);
      visual.mesh.visible = this.mode !== 'client';
      this.scene.add(visual.mesh);
      this.chainViews.push({ visual, draw: Array.from({ length: pts }, () => new THREE.Vector3()), wasTaut: false });
    }
  }

  private buildDecorChains(): void {
    const mat = this.mats.pbr(this.def.theme.metal.set, { envMapIntensity: 1.2, color: 0x8e857c });
    for (const d of this.level.decorChains) {
      // Heavy chains: 1.9× scale links.
      const v = new ChainVisual(d.length / 1.9, 6, mat);
      v.mesh.scale.setScalar(1.9);
      this.decorGroup.add(v.mesh);
      this.decor.push({ visual: v, top: d.top.clone().multiplyScalar(1 / 1.9), length: d.length / 1.9, phase: Math.random() * 6 });
    }
  }

  private capture(): Frame {
    return captureFrame(this.sim, this.counters, {
      cp: this.checkpoint,
      run: this.runTime,
      rs: this.respawnSeq,
      fin: this.finished,
      level: this.def.id,
      connected: this.connected,
      isMetal: (p: CharacterBody) => {
        const c = p.groundCollider;
        if (!c) return false;
        return !!c.parent()?.isKinematic() || this.isMetal(c);
      },
    });
  }

  // ── Settings / UI ──────────────────────────────────────────────────────────────────────
  private applySettings(s: Settings): void {
    const qualityChanged = s.quality !== this.settings.quality || s.renderScale !== this.renderer.renderScale;
    this.settings = s;
    saveSettings(s);
    const p = PRESETS[s.quality];
    if (qualityChanged || !this.applied) this.renderer.setQuality(s.quality, s.renderScale);
    this.applied = true;
    this.applyShadowQuality();
    this.mats.setAnisotropy(Math.min(p.anisotropy, this.renderer.renderer.capabilities.getMaxAnisotropy()));
    this.cam.fov = s.fov;
    this.input.mouseSensitivity = 0.0022 * s.mouseSensitivity;
    this.input.padSensitivity = 2.6 * s.padSensitivity;
    this.input.invertY = s.invertY;
    this.audio.setVolumes(s);
    this.env?.setParticleCount(p.embers);
  }
  private applied = false;

  private applyShadowQuality(): void {
    if (!this.env) return;
    const p = PRESETS[this.settings.quality];
    const sun = this.env.sun;
    sun.shadow.mapSize.set(p.shadowMapSize, p.shadowMapSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
  }

  private bests(): Record<string, number> {
    try {
      return JSON.parse(localStorage.getItem('unbound.best') ?? '{}') as Record<string, number>;
    } catch {
      return {};
    }
  }

  private bindUI(): void {
    this.ui.onSettings = (s) => this.applySettings(s);
    this.ui.onHover = () => this.audio.ui('hover');
    const cards = () => LEVELS.map((l) => ({ id: l.id, name: l.name, blurb: l.blurb, best: this.bests()[l.id] ?? null }));
    this.ui.onAction = (a: MenuAction) => {
      this.audio.start();
      this.audio.ui('click');
      if (a === 'solo' || a === 'coop') this.ui.showLevels(a, cards(), this.def.id);
      else if (a === 'online') this.ui.showOnline();
      else if (a === 'resume') this.setPaused(false);
      else if (a === 'restart') {
        this.setPaused(false);
        if (this.mode === 'client') this.myInput.r++;
        else this.respawn();
      } else if (a === 'quit') void this.quitToMenu();
      else if (a === 'next' || a === 'replay') {
        const i = LEVELS.indexOf(this.def);
        const id = a === 'next' ? (LEVELS[i + 1] ?? LEVELS[0]).id : this.def.id;
        if (this.mode === 'host' && this.net.host) this.hostStart(id); else if (this.mode === 'solo' || this.mode === 'coop') void this.startRun(this.mode, id, this.views.length);
      }
    };
    this.ui.onPlay = (mode, level, players) => {
      this.audio.start();
      this.audio.ui('click');
      this.names = mode === 'solo' ? NAMES.slice(0, 2) : NAMES.slice(0, players).map((n, i) => `P${i + 1} ${n}`);
      void this.startRun(mode, level, mode === 'solo' ? 2 : players);
    };
    this.ui.onHost = (name, level) => void this.hostGame(name, level);
    this.ui.onJoin = (name, code) => void this.joinGame(name, code);
    this.ui.onReady = (r) => this.net.client?.ready(r);
    this.ui.onLobbyLevel = (id) => this.net.host?.setLevel(id);
    this.ui.onLobbyStart = () => this.net.host && this.hostStart(this.net.host.lobby.level);
    this.ui.onLobbyLeave = () => {
      this.net.host?.close('The host closed the lobby.');
      this.net.client?.leave();
      this.net = { host: null, client: null };
      this.ui.showOnline();
    };
    document.addEventListener('pointerlockchange', () => {
      if (!this.input.locked && !this.paused && this.mode === 'solo' && !this.finished) this.setPaused(true);
    });
    this.renderer.canvas.addEventListener('click', () => {
      if (this.mode !== 'menu' && !this.paused) this.input.requestLock();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.mode !== 'menu' && !this.finished) this.setPaused(!this.paused);
      if (e.code === 'F3') {
        e.preventDefault();
        this.settings.showPerf = !this.settings.showPerf;
        this.ui.setSettings(this.settings);
      }
      if (e.code === 'F4' && this.mode !== 'client') {
        e.preventDefault();
        this.toggleDebug();
      }
    });
  }

  /** Online seat number → player index in the simulation. */
  private seatIndex = new Map<number, number>();

  /** Host: (re)start the online game on a level with whoever is connected. */
  private hostStart(level: string): void {
    const h = this.net.host!;
    const live = h.lobby.players.filter((p) => p.connected);
    h.start(level);
    this.names = live.map((p) => p.name);
    this.seatIndex = new Map(live.map((p, i) => [p.seat, i]));
    void this.startRun('host', level, live.length);
  }

  private async hostGame(name: string, level: string): Promise<void> {
    this.ui.netBusy(true);
    this.ui.netStatus('Opening a room…');
    try {
      const h = await NetHost.open(name, level);
      this.net = { host: h, client: null };
      const refresh = () => {
        if (this.mode === 'menu')
          this.ui.lobby({ code: h.code, level: h.lobby.level, players: h.lobby.players, mySeat: 0, host: true, canStart: h.allReady });
      };
      h.onLobby = refresh;
      h.onError = (msg) => this.ui.netStatus(msg, true, '#lobby-status');
      h.onInput = (seat, i) => this.remoteInput(seat, i);
      h.onLeave = (seat, who) => {
        const idx = this.seatIndex.get(seat);
        if (this.mode === 'host' && idx !== undefined) {
          this.connected[idx] = false;
          this.remotes.delete(idx);
          this.ui.toast(who, 'Left the game');
        }
      };
      this.ui.showLobby();
      refresh();
    } catch (e) {
      this.ui.netStatus((e as Error).message, true);
    } finally {
      this.ui.netBusy(false);
    }
  }

  private async joinGame(name: string, code: string): Promise<void> {
    this.ui.netBusy(true);
    this.ui.netStatus(`Joining ${code}…`);
    try {
      const c = await NetClient.join(code, name);
      this.net = { host: null, client: c };
      const refresh = () => {
        if (this.mode === 'menu' && c.lobby) this.ui.lobby({ code: c.lobby.code, level: c.lobby.level, players: c.lobby.players, mySeat: c.seat, host: false, canStart: false });
      };
      c.onLobby = refresh;
      c.onStart = (level, names, seats) => {
        this.names = names;
        this.me = Math.max(0, seats.indexOf(c.seat));
        void this.startRun('client', level, names.length);
      };
      c.onFrame = (f) => this.receiveFrame(f);
      c.onEnd = (reason) => {
        this.net = { host: null, client: null };
        void this.quitToMenu().then(() => {
          this.ui.showOnline();
          this.ui.netStatus(reason, true);
        });
      };
      this.ui.showLobby();
      refresh();
    } catch (e) {
      this.ui.netStatus((e as Error).message, true);
    } finally {
      this.ui.netBusy(false);
    }
  }

  private remoteInput(seat: number, i: NetInput): void {
    const idx = this.seatIndex.get(seat);
    if (idx === undefined || this.mode !== 'host') return;
    let r = this.remotes.get(idx);
    if (!r) {
      // First input: adopt its counters so presses made before the start don't fire.
      r = { input: i, seen: { j: i.j, c: i.c, k: i.k, p: i.p, r: i.r, em: i.em } };
      this.remotes.set(idx, r);
    }
    r.input = i;
    const pd = this.views[idx]?.pending;
    if (!pd) return;
    if (i.j > r.seen.j) pd.jump = true;
    if (i.c > r.seen.c) pd.crouch = true;
    if (i.k > r.seen.k) pd.crawl = true;
    if (i.p > r.seen.p) pd.pull = true;
    if (i.r > r.seen.r && !this.finished) this.respawn();
    if (i.em > r.seen.em) this.tryEmote(idx, i.ek);
    r.seen = { j: i.j, c: i.c, k: i.k, p: i.p, r: i.r, em: i.em };
  }

  private receiveFrame(f: Frame): void {
    if (this.mode !== 'client' || this.loading || f.level !== this.def.id || f.players.length !== this.views.length) return;
    const last = this.buffer[this.buffer.length - 1];
    if (last && f.t <= last.t && f.rs === last.rs) return;
    if (last && f.rs !== last.rs) this.buffer = [];
    this.buffer.push(f);
    if (this.buffer.length > 40) this.buffer.shift();
  }

  private async startRun(mode: Exclude<Mode, 'menu'>, level: string, players: number): Promise<void> {
    this.ui.show(null);
    this.ui.fade(true);
    this.mode = mode;
    this.paused = false;
    this.active = 0;
    if (mode !== 'client') this.me = 0;
    this.remotes.clear();
    this.stepCount = 0;
    try {
      await this.loadLevel(level, players);
    } catch (e) {
      this.ui.loadError((e as Error).message);
      return;
    }
    this.ui.setBackTarget('pause');
    this.ui.hud(true);
    this.cam.yaw = Math.PI;
    this.cam.pitch = -0.25;
    this.input.requestLock();
    const how =
      mode === 'solo' ? 'Tab switches character' : mode === 'coop' ? (players > 2 ? 'Players 3–4 use gamepads 3–4' : 'Player 2: arrow keys + Enter') : mode === 'host' ? `${players} climbers · you are hosting` : `${players} climbers · online`;
    this.ui.toast(this.def.name, how);
    setTimeout(() => this.ui.fade(false), 120);
  }

  private async quitToMenu(): Promise<void> {
    const was = this.mode;
    this.net.host?.close();
    this.net.client?.leave();
    this.net = { host: null, client: null };
    this.mode = 'menu';
    this.paused = false;
    this.ui.hud(false);
    this.ui.prompt('');
    this.ui.setLabels([]);
    this.ui.setBackTarget('main');
    this.ui.show('main');
    document.exitPointerLock?.();
    // A client has no simulation of its own: build the menu scene again.
    if (was === 'client' || this.views.length !== 2) {
      this.ui.fade(true);
      await this.loadLevel(this.def.id, 2);
      this.ui.fade(false);
    }
  }

  private setPaused(p: boolean): void {
    if (this.mode === 'menu') return;
    this.paused = p;
    this.ui.show(p ? 'pause' : null);
    this.ui.setBackTarget('pause');
    if (p) document.exitPointerLock?.();
    else this.input.requestLock();
  }

  /** Solo and local co-op actually stop the world when paused; online it keeps running. */
  private get frozen(): boolean {
    return this.paused && (this.mode === 'solo' || this.mode === 'coop');
  }

  private respawn(silent = false): void {
    const cp = this.level.checkpoints[this.checkpoint];
    this.sim.respawn(cp.spawns.map((v) => ({ x: v.x, y: v.y, z: v.z })));
    this.respawnSeq++;
    this.interp.snap();
    this.prev = this.curr = this.capture();
    // Silent respawns (level start, test warps) skip the fade and toast.
    if (silent) this.shown.rs = this.respawnSeq;
    this.resetViews();
  }

  private resetViews(): void {
    this.views.forEach((v) => {
      v.visual.animator.reset();
      v.anim.jumped = null;
      v.anim.landed = 0;
    });
    this.cam.snap();
  }

  private toggleDebug(): void {
    if (this.debugLines) {
      this.scene.remove(this.debugLines);
      this.debugLines.geometry.dispose();
      this.debugLines = null;
      return;
    }
    const n = this.sim.chains.reduce((a, c) => a + c.segments.length + 2, 0);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, n) * 2 * 3), 3));
    this.debugLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x40ffd0, depthTest: false, transparent: true }));
    this.debugLines.renderOrder = 999;
    this.debugLines.frustumCulled = false;
    this.scene.add(this.debugLines);
  }

  // ── Frame ──────────────────────────────────────────────────────────────────────────────
  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    let dt = (now - this.last) / 1000;
    const limit = this.settings.fpsLimit;
    if (limit && dt < 1 / limit - 0.002) return;
    this.last = now;
    dt = Math.min(dt, 0.1);
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 120) this.frameTimes.shift();
    if (this.loading) {
      this.input.endFrame();
      return;
    }

    if (this.mode === 'menu') this.menuFrame(dt);
    else this.playFrame(dt);

    if (this.preview) {
      const pv = this.preview;
      pv.visual.update(dt, pv.pos, pv.input);
      pv.input.jumped = null;
      pv.input.landed = 0;
      pv.input.climbed = false;
    }
    if (this.debugCam) {
      this.cam.camera.position.copy(this.debugCam.pos);
      this.cam.camera.lookAt(this.debugCam.look);
    }
    this.renderer.renderer.info.reset();
    this.renderer.render();
    this.audio.setListener(this.cam.camera);
    this.input.endFrame();
    this.updatePerf();
  };

  /** One fixed simulation step with the given intents (host, local play and the menu). */
  private simStep(intents: MoveIntent[]): void {
    this.sim.step(intents);
    this.counters.track(this.sim);
    if (this.mode !== 'menu') this.afterStep();
    if (!this.finished && this.mode !== 'menu') this.runTime += this.sim.pw.dt;
    this.interp.capture();
    this.prev = this.curr;
    this.curr = this.capture();
    if (this.mode === 'host' && this.net.host && ++this.stepCount % NET_SEND_EVERY === 0) this.net.host.frame(this.curr);
  }

  /** Slow cinematic orbit over the course behind the main menu; the physics keeps running. */
  private menuFrame(dt: number): void {
    this.menuOrbit += dt * 0.04;
    this.loop.advance(dt, () => this.simStep([]));
    this.interp.apply(this.loop.alpha);
    const f = this.renderFrame();
    if (f) {
      this.processFrame(f);
      this.updateVisuals(f, dt);
    }
    const c = this.cam.camera;
    const mv = this.level.menuView;
    const a = -0.9 + Math.sin(this.menuOrbit) * 0.5;
    c.position.set(mv.center.x + Math.sin(a) * mv.radius, mv.center.y + mv.height + Math.sin(this.menuOrbit * 0.7) * 1.2, mv.center.z - Math.cos(a) * mv.radius);
    c.lookAt(mv.center.x + 4, mv.center.y - 0.5, mv.center.z);
    this.updateWorld(dt, mv.center);
  }

  /** Controls for each player this machine drives (others get blank controls). */
  private readControls(n: number): PlayerControls[] {
    const pads = this.input.connectedPads();
    const controls: PlayerControls[] = Array.from({ length: n }, blank);
    if (this.mode === 'solo') {
      const c = this.input.read(LAYOUT_P1, pads[0] ?? -1, true);
      if (this.input.wasPressed('Tab')) this.active = (this.active + 1) % n;
      controls[this.active] = c;
    } else if (this.mode === 'coop') {
      controls[0] = this.input.read(LAYOUT_P1, pads[0] ?? -1, true);
      if (n > 1) controls[1] = this.input.read(LAYOUT_P2, pads[1] ?? -1, false);
      if (n > 2) controls[2] = this.input.read(null, pads[2] ?? -1, false);
      if (n > 3) controls[3] = this.input.read(null, pads[3] ?? -1, false);
    } else controls[this.me] = this.input.read(LAYOUT_P1, pads[0] ?? -1, true);
    if (this.finished || this.shown.fin) for (const c of controls) Object.assign(c, blank(), { lookX: c.lookX, lookY: c.lookY, zoom: c.zoom });
    if (this.paused) for (const c of controls) Object.assign(c, blank());
    return controls;
  }

  private playFrame(dt: number): void {
    const n = this.views.length;
    const controls = this.readControls(n);
    const owner = this.mode === 'solo' ? this.active : this.me;
    if (this.input.wasPressed('KeyR') && !this.paused && !this.finished) {
      if (this.mode === 'client') this.myInput.r++;
      else this.respawn();
    }

    this.handleEmotes(controls);
    if (!this.paused && !this.views[owner].wheel.open) this.cam.look(controls[owner].lookX, controls[owner].lookY, controls[owner].zoom);
    if (this.mode === 'coop') for (let i = 1; i < n; i++) if (!this.views[i].wheel.open) this.cam.look(controls[i].lookX, controls[i].lookY, 0);

    const b = this.cam.basis();
    const toIntent = (c: PlayerControls): MoveIntent => ({ x: b.rx * c.moveX + b.fx * c.moveY, z: b.rz * c.moveX + b.fz * c.moveY, sprint: c.sprint, walk: c.walk, jump: false });

    if (this.mode === 'client') {
      // Count presses and send our controls to the host (~30 times a second).
      const c = controls[this.me];
      const mi = this.myInput;
      const it = toIntent(c);
      mi.x = it.x;
      mi.z = it.z;
      mi.sprint = c.sprint;
      mi.walk = c.walk;
      if (c.jumpPressed) mi.j++;
      if (c.crouchPressed) mi.c++;
      if (c.crawlPressed) mi.k++;
      if (c.pullPressed) mi.p++;
      const now = performance.now();
      const edge = c.jumpPressed || c.crouchPressed || c.crawlPressed || c.pullPressed;
      if (edge || now - this.lastSend > 33) {
        this.lastSend = now;
        this.net.client?.input({ ...mi });
      }
      this.clientMovers();
    } else {
      controls.forEach((c, i) => {
        const pd = this.views[i].pending;
        pd.jump ||= c.jumpPressed;
        pd.crouch ||= c.crouchPressed;
        pd.crawl ||= c.crawlPressed;
      });
      // Solo: T always hauls — from whichever character is standing while the other hangs.
      if (this.mode === 'solo' && controls[this.active]?.pullPressed) {
        const me = this.sim.players[this.active];
        const puller = me.grounded ? this.active : this.sim.players.findIndex((p, i) => i !== this.active && p.grounded);
        if (puller >= 0) this.views[puller].pending.pull = true;
      } else controls.forEach((c, i) => (this.views[i].pending.pull ||= c.pullPressed));

      const intents: MoveIntent[] = controls.map(toIntent);
      if (this.mode === 'host') {
        for (const [idx, r] of this.remotes) {
          if (!this.connected[idx] || this.paused) continue;
          const l = Math.hypot(r.input.x, r.input.z);
          const k = l > 1 ? 1 / l : 1;
          intents[idx] = { x: r.input.x * k, z: r.input.z * k, sprint: !!r.input.sprint, walk: !!r.input.walk, jump: false };
        }
      }
      if (!this.frozen) {
        this.loop.advance(dt, () => {
          intents.forEach((it, i) => {
            const pd = this.views[i].pending;
            it.jump = pd.jump;
            it.crouch = pd.crouch;
            it.crawl = pd.crawl;
            it.pull = pd.pull;
            pd.jump = pd.crouch = pd.crawl = pd.pull = false;
          });
          if (this.autopilot) intents[0] = this.autopilot.intent(this.sim.players[0], this.sim.time);
          this.simStep(intents);
        });
      }
      this.interp.apply(this.loop.alpha);
    }

    const f = this.renderFrame(dt);
    if (!f) return;
    this.lastDrawn = f;
    this.processFrame(f);
    this.updateVisuals(f, dt);

    // Camera looks at the player's chest height whatever their stance.
    const focus = f.players.map((p) => new THREE.Vector3(p.p[0], p.p[1] - p.h / 2, p.p[2]));
    const camFocus = focus.map((v, i) => {
      const st = f.players[i].sc;
      return v.clone().setY(v.y - (st === 'stand' ? 0 : st === 'crouch' ? 0.35 : 0.7));
    });
    const order = [camFocus[owner], ...camFocus.filter((_, i) => i !== owner)];
    this.cam.update(dt, this.mode === 'coop' ? camFocus : order, this.mode === 'coop');
    this.updateWorld(dt, focus[owner]);
    this.updateHud(f, focus);
  }

  /** The frame to draw now: blended between fixed steps locally, or from the network buffer. */
  private renderFrame(dt = 0): Frame | null {
    if (this.mode !== 'client') return this.prev && this.curr ? blendFrames(this.prev, this.curr, this.loop.alpha) : this.curr;
    const buf = this.buffer;
    if (!buf.length) return null;
    const newest = buf[buf.length - 1];
    const target = newest.t - NET_DELAY;
    if (this.renderT === null || Math.abs(this.renderT - target) > 0.5) this.renderT = target;
    else {
      this.renderT += dt;
      // Drift gently toward the target delay to absorb jitter without visible speed changes.
      this.renderT += (target - this.renderT) * Math.min(1, dt * 1.5);
    }
    const t = this.renderT;
    while (buf.length > 2 && buf[1].t < t - 0.5) buf.shift();
    if (t <= buf[0].t) return buf[0];
    for (let i = 0; i < buf.length - 1; i++) {
      const a = buf[i];
      const b = buf[i + 1];
      if (t >= a.t && t <= b.t) return blendFrames(a, b, (t - a.t) / Math.max(1e-6, b.t - a.t));
    }
    return newest;
  }

  /** Online client: place platforms and sweepers from the host's clock (they are pure functions of time). */
  private clientMovers(): void {
    const t = this.renderT;
    if (t === null) return;
    for (const m of this.level.movers) {
      if (!m.pose || !m.object) continue;
      const p = m.pose(t);
      m.object.position.set(p.p.x, p.p.y, p.p.z);
      m.object.quaternion.set(p.q.x, p.q.y, p.q.z, p.q.w);
    }
  }

  private tryEmote(i: number, k: number): void {
    const p = this.sim.players[i];
    if (!p || k < 0 || k >= EMOTES.length || !p.grounded || p.stance !== 'stand' || p.stunT > 0) return;
    this.counters.emote(i, k);
  }

  /**
   * Emote wheel: hold G (or LB) and aim with the mouse / right stick, release to play.
   * Number keys play an emote directly. Emotes need the player standing on the ground;
   * moving or jumping cancels them.
   */
  private handleEmotes(controls: PlayerControls[]): void {
    const labels = EMOTES.map((e) => e.label);
    let shown = false;
    controls.forEach((c, i) => {
      const v = this.views[i];
      const w = v.wheel;
      const play = (k: number) => {
        if (k < 0 || k >= EMOTES.length) return;
        if (this.mode === 'client') {
          this.myInput.em++;
          this.myInput.ek = k;
        } else this.tryEmote(i, k);
      };
      if (c.emotePick) play(c.emotePick - 1);
      if (c.emoteHeld) {
        if (!w.open) {
          w.open = true;
          w.x = w.y = 0;
          w.sel = -1;
        }
        w.x += c.lookX * 4;
        w.y += c.lookY * 4;
        const len = Math.hypot(w.x, w.y);
        if (len > 1.2) {
          w.x *= 1.2 / len;
          w.y *= 1.2 / len;
        }
        if (len > 0.3) {
          const n = EMOTES.length;
          const a = Math.atan2(w.y, w.x) + Math.PI / 2;
          w.sel = ((Math.round(a / ((Math.PI * 2) / n)) % n) + n) % n;
        }
        if (!shown) this.ui.wheel(labels, w.sel);
        shown = true;
      } else if (w.open) {
        w.open = false;
        play(w.sel);
      }
    });
    if (!shown) this.ui.wheel(null);
  }

  /** Per fixed step on the simulating machine: deaths, checkpoints, the finish. */
  private afterStep(): void {
    const players = this.sim.players;
    // Death → whole team respawns at the last checkpoint, in the same step.
    if (!this.respawning && !this.finished && players.some((p) => p.feet().y < this.def.theme.hazard.killHeight)) {
      this.respawning = true;
      this.respawn();
      setTimeout(() => (this.respawning = false), 350);
      return;
    }
    // Checkpoints: any grounded player in range activates the next one.
    const cps = this.level.checkpoints;
    for (let k = this.checkpoint + 1; k < cps.length; k++) {
      const cp = cps[k];
      if (players.some((p) => p.grounded && this.tmp.set(p.feet().x, p.feet().y, p.feet().z).distanceTo(cp.at) < cp.radius + 1.2)) this.checkpoint = k;
    }
    // Finish: the whole (connected) team at the exit.
    if (!this.finished) {
      const fin = this.level.finish;
      const team = players.filter((_, i) => this.connected[i] !== false);
      if (team.length && team.every((p) => p.grounded && Math.hypot(p.feet().x - fin.at.x, p.feet().z - fin.at.z) < fin.radius + 0.8 && Math.abs(p.feet().y - fin.at.y) < 1.5)) {
        this.finished = Math.max(0.1, this.runTime);
      }
    }
  }

  /** React to what changed in a frame: animation events, sounds, toasts, respawn fades, the finish. */
  private processFrame(f: Frame): void {
    f.players.forEach((pf, i) => {
      const v = this.views[i];
      if (!v) return;
      v.visual.root.visible = true;
      const e = pf.e;
      const pos = this.tmp.set(pf.p[0], pf.p[1] - pf.h / 2, pf.p[2]);
      const s = v.seen;
      v.seen = { ...e };
      if (!s || !e) return;
      if (e.j > s.j) v.anim.jumped = e.jk;
      if (e.c > s.c) v.anim.climbed = true;
      if (e.s > s.s) this.audio.slide(pos);
      if (e.l > s.l) {
        v.anim.landed = Math.max(v.anim.landed, e.lv);
        v.anim.landKind = e.lk;
        if (e.lv > 2.5) this.audio.land(pos, e.lv);
        if (e.lk === 'roll') this.audio.slide(pos, 0.5);
        const mine = this.mode === 'coop' || i === (this.mode === 'solo' ? this.active : this.me);
        if (e.lv > 9 && mine && !this.settings.reduceShake) this.cam.addShake(e.lk === 'hard' ? 0.22 : 0.12);
      }
      if (e.em > s.em) v.visual.animator.playEmote(EMOTES[e.ek]?.id ?? EMOTES[0].id);
    });
    for (const c of this.chainViews) c.visual.mesh.visible = true;
    if (this.mode === 'menu') return;
    if (f.rs !== this.shown.rs) {
      const first = this.shown.rs === null;
      this.shown.rs = f.rs;
      if (!first) {
        this.ui.fade(true);
        setTimeout(() => this.ui.fade(false), 350);
        if (this.mode === 'client') this.resetViews();
        this.ui.toast(this.level.checkpoints[f.cp]?.name ?? '', 'Respawned');
      }
    }
    if (f.cp !== this.shown.cp) {
      if (f.cp > this.shown.cp) {
        this.ui.toast(this.level.checkpoints[f.cp]?.name ?? '', 'Checkpoint');
        this.audio.ui('checkpoint');
      }
      this.shown.cp = f.cp;
    }
    if (f.fin && !this.shown.fin) {
      this.shown.fin = f.fin;
      const bests = this.bests();
      const prev = bests[this.def.id];
      const record = !prev || f.fin < prev;
      if (record) {
        bests[this.def.id] = f.fin;
        try {
          localStorage.setItem('unbound.best', JSON.stringify(bests));
        } catch {
          /* storage blocked */
        }
      }
      const i = LEVELS.indexOf(this.def);
      this.audio.ui('checkpoint');
      document.exitPointerLock?.();
      this.ui.victory({ level: this.def.name, time: f.fin, best: record ? f.fin : prev!, record, next: LEVELS[i + 1]?.name ?? null, canAdvance: this.mode !== 'client' });
    }
    // Chain sounds from the frame's rattle and tension.
    f.chains.forEach((pts, ci) => {
      const cv = this.chainViews[ci];
      if (!cv) return;
      const m = (pts.length / 3) >> 1;
      const at = new THREE.Vector3(pts[m * 3], pts[m * 3 + 1], pts[m * 3 + 2]);
      this.audio.chainRattle(at, f.rattle[ci] ?? 0);
      const taut = (f.tension[ci] ?? 0) > CHAIN.tautRatio;
      if (taut && !cv.wasTaut) {
        const a = f.players[ci];
        const b = f.players[ci + 1];
        const relV = a && b ? Math.abs(a.v[1] - b.v[1]) + 1 : 1;
        this.audio.chainTension(at, Math.min(1, relV / 6));
      }
      cv.wasTaut = taut;
    });
  }

  private metalCache = new Map<number, boolean>();
  private isMetal(c: { handle: number; shape: { type: number } }): boolean {
    let m = this.metalCache.get(c.handle);
    if (m === undefined) {
      // Thin cuboids are steel or worked stone (beams, decks, slabs); rocks are convex hulls.
      m = c.shape.type === this.R.ShapeType.Cuboid;
      this.metalCache.set(c.handle, m);
    }
    return m;
  }

  private updateVisuals(f: Frame, dt: number): void {
    f.players.forEach((pf, i) => {
      const v = this.views[i];
      if (!v) return;
      v.proxy.position.set(pf.p[0], pf.p[1], pf.p[2]);
      const feet = v.proxy.position.clone();
      feet.y -= pf.h / 2;
      // Chain pull on this player for bracing (chain i-1 ends at player i, chain i starts there).
      const pull = new THREE.Vector3();
      for (const [ci, fromStart] of [
        [i, true],
        [i - 1, false],
      ] as const) {
        const pts = f.chains[ci];
        if (!pts) continue;
        const t = f.tension[ci] ?? 0;
        if (t < 0.9) continue;
        const n = pts.length / 3;
        const a = fromStart ? 0 : n - 1;
        const b = fromStart ? 2 : n - 3;
        this.tmp.set(pts[b * 3] - pts[a * 3], pts[b * 3 + 1] - pts[a * 3 + 1], pts[b * 3 + 2] - pts[a * 3 + 2]).normalize();
        pull.addScaledVector(this.tmp, (t - 0.9) / 0.1);
      }
      let turn = pf.f - v.lastFacing;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      v.lastFacing = pf.f;
      const input: AnimInput = {
        facing: pf.f,
        speed: pf.gs,
        targetSpeed: pf.ts,
        vy: pf.v[1],
        grounded: !!pf.g,
        hanging: pf.st === 'hanging',
        stumbling: pf.st === 'stumbling',
        pull,
        stance: pf.sc,
        slideProgress: pf.sl,
        stunned: !!pf.stun,
        jumped: v.anim.jumped,
        landed: v.anim.landed,
        landKind: v.anim.landKind,
        climbed: v.anim.climbed,
        climbTime: pf.ct,
        pulling: !!pf.pl,
        turnRate: dt > 0 ? turn / dt : 0,
      };
      v.anim.jumped = null;
      v.anim.landed = 0;
      v.anim.climbed = false;
      v.visual.update(dt, feet, input);
      // Footsteps from distance covered.
      if (pf.g && this.mode !== 'menu') {
        v.stride += pf.gs * dt;
        const strideLen = pf.gs > 5 ? 1.05 : pf.gs > 3 ? 0.9 : 0.7;
        if (v.stride > strideLen && pf.gs > 0.4) {
          v.stride = 0;
          this.audio.footstep(feet, pf.m ? 'metal' : 'rock', Math.min(1.2, 0.5 + pf.gs / 8));
        }
      }
    });

    // Chain links: the frame's joint points, with the ends pinned to the D-rings.
    f.chains.forEach((pts, ci) => {
      const cv = this.chainViews[ci];
      if (!cv) return;
      for (let k = 0; k < cv.draw.length; k++) cv.draw[k].set(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]);
      this.views[ci]?.visual.ringWorld(cv.draw[0]);
      this.views[ci + 1]?.visual.ringWorld(cv.draw[cv.draw.length - 1]);
      cv.visual.update(cv.draw);
    });

    if (this.debugLines && this.mode !== 'client') {
      const attr = this.debugLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      let o = 0;
      for (const c of this.sim.chains) {
        const pts = c.points();
        for (let k = 0; k < pts.length - 1; k++) {
          attr.setXYZ(o++, pts[k].x, pts[k].y, pts[k].z);
          attr.setXYZ(o++, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z);
        }
        const A = c.anchorOf(c.a);
        const B = c.anchorOf(c.b);
        attr.setXYZ(o++, A.x, A.y, A.z);
        attr.setXYZ(o++, B.x, B.y, B.z);
      }
      attr.needsUpdate = true;
    }
  }

  private worldTime = 0;
  private updateWorld(dt: number, focus: THREE.Vector3): void {
    this.worldTime += dt;
    const t = this.worldTime;
    this.env?.update(dt, t, focus, this.renderer.renderer.getPixelRatio() * window.innerHeight * 0.5);
    for (const d of this.decor) {
      const n = 6;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < n; k++) {
        const s = k / (n - 1);
        const sway = Math.sin(t * 0.5 + d.phase) * 0.12 * s * s;
        pts.push(new THREE.Vector3(d.top.x + sway, d.top.y - s * d.length, d.top.z + sway * 0.5));
      }
      d.visual.update(pts);
    }
    if (this.def.theme.hazard.kind !== 'clouds') this.audio.bubbles(new THREE.Vector3(focus.x, this.def.theme.hazard.height, focus.z), dt);
  }

  private updateHud(f: Frame, focus: THREE.Vector3[]): void {
    const alt = Math.max(...focus.map((v) => v.y));
    this.best = Math.max(this.best, alt);
    const tension = Math.max(0, ...f.tension);
    const hanging = f.players.some((p) => p.st === 'hanging');
    const pullKey = this.mode === 'coop' ? 'T (P2: /, pads: X)' : 'T';
    const hint = hanging ? `Team-mate hanging! Spam ${pullKey} to pull them up — or walk away from the edge` : '';
    this.ui.setHud(alt, this.best, f.fin || f.run, this.level.checkpoints[f.cp]?.name ?? '', tension, hint);
    // Context prompt for the player the camera follows.
    const owner = this.mode === 'solo' ? this.active : this.me;
    const me = focus[owner];
    const pr = this.level.prompts.find((q) => Math.hypot(q.at.x - me.x, q.at.z - me.z) < q.radius && Math.abs(q.at.y - me.y) < 1.5);
    this.ui.prompt(this.finished || f.fin ? '' : (pr?.text ?? ''));
    // Name tags.
    const cam = this.cam.camera;
    cam.updateMatrixWorld();
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.ui.setLabels(
      this.views.map((v, i) => {
        const p = v.proxy.position.clone();
        p.y += 0.88;
        const d = p.distanceTo(cam.position);
        p.project(cam);
        const left = f.players[i]?.on === 0 ? ' (left)' : '';
        const label = `${this.mode === 'solo' && i === this.active ? '▸ ' : ''}${this.names[i] ?? NAMES[i % 4]}${left}`;
        return { name: label, x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, visible: p.z < 1 && d > 1.2 && !(this.mode !== 'coop' && this.mode !== 'solo' && i === this.me) };
      }),
    );
  }

  private updatePerf(): void {
    if (!this.settings.showPerf) {
      this.ui.perf(null);
      return;
    }
    const ft = this.frameTimes;
    const avg = ft.reduce((a, b) => a + b, 0) / Math.max(1, ft.length);
    const worst = Math.max(...ft);
    const info = this.renderer.info;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const bodies = this.sim.pw.world.bodies.len();
    const netLine =
      this.mode === 'client' && this.net.client
        ? `Net        ${this.net.client.rx.toFixed(0)} frames/s in   buffer ${this.buffer.length}   delay ${this.buffer.length && this.renderT !== null ? ((this.buffer[this.buffer.length - 1].t - this.renderT) * 1000).toFixed(0) : '–'} ms`
        : this.mode === 'host'
          ? `Net        hosting ${this.remotes.size} remote player(s)`
          : '';
    this.ui.perf(
      [
        `FPS        ${(1 / avg).toFixed(0)}   (worst ${(worst * 1000).toFixed(1)} ms)`,
        `Frame      ${(avg * 1000).toFixed(2)} ms`,
        `Draw calls ${info.render.calls}   tris ${(info.render.triangles / 1000).toFixed(0)}k`,
        `Geometries ${info.memory.geometries}   textures ${info.memory.textures}`,
        `Bodies     ${bodies}   sim tick ${this.sim.pw.tick}`,
        `Level      ${this.def.name}   quality ${this.settings.quality}`,
        mem ? `JS heap    ${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : '',
        this.sim.chains[0] ? `Chain      span ${this.sim.chains[0].span().toFixed(2)} / ${CHAIN.length} m   joint err ${(this.sim.chains[0].maxJointError() * 100).toFixed(1)} cm` : '',
        netLine,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }

  /** Test hook: lets the automated playtest drive and inspect the game. */
  debugApi() {
    const self = this;
    return {
      get sim() {
        return self.sim;
      },
      get views() {
        return self.views;
      },
      cam: this.cam,
      levels: LEVELS.map((l) => l.id),
      start: (m: 'solo' | 'coop', level = this.def.id, players = 2) => {
        this.names = m === 'solo' ? NAMES.slice(0, 2) : NAMES.slice(0, players);
        return this.startRun(m, level, players);
      },
      host: (name: string, level = 'abyss') => this.hostGame(name, level),
      join: (name: string, code: string) => this.joinGame(name, code),
      lobbyStart: () => this.ui.onLobbyStart(),
      ready: (r = true) => this.net.client?.ready(r),
      roomCode: () => this.net.host?.code ?? null,
      /** Run the level's test route with player 0 (what the unit test does, but in the browser). */
      autopilot: (on = true) => {
        this.autopilot = on ? new RouteBot(this.def.route(this.level)) : null;
        if (on) this.respawn(true);
      },
      /** Jump to a checkpoint (testing). */
      warp: (i: number) => {
        this.checkpoint = i;
        this.respawn(true);
      },
      emote: (player: number, k: number) => this.tryEmote(player, k),
      /** Spawn/update a preview character driven by a scripted animation input (animation review). */
      preview: (input: Partial<AnimInput> | null, at = { x: 0, y: 0, z: -3 }) => {
        if (!input) {
          if (this.preview) this.scene.remove(this.preview.visual.root);
          this.preview = null;
          return;
        }
        if (!this.preview) {
          const visual = new CharacterVisual(this.gltf, this.mats, null, this.characterYaw, this.animMeta);
          this.scene.add(visual.root);
          const base: AnimInput = { facing: Math.PI / 2, speed: 0, targetSpeed: 0, vy: 0, grounded: true, hanging: false, stumbling: false, stance: 'stand', slideProgress: 0, stunned: false, pull: new THREE.Vector3(), jumped: null, landed: 0, landKind: 'soft', climbed: false, turnRate: 0, climbTime: null, pulling: false };
          this.preview = { visual, input: base, pos: new THREE.Vector3(at.x, at.y, at.z) };
          for (const v of this.views) v.visual.root.visible = false;
          for (const c of this.chainViews) c.visual.mesh.visible = false;
        }
        Object.assign(this.preview.input, input);
        this.preview.pos.set(at.x, at.y, at.z);
      },
      previewEmote: (k: number) => this.preview?.visual.animator.playEmote(EMOTES[k].id),
      debugCam: (pos: number[] | null, look?: number[]) => {
        this.debugCam = pos ? { pos: new THREE.Vector3(...pos), look: new THREE.Vector3(...(look ?? [0, 1, 0])) } : null;
      },
      state: () => {
        const f = this.mode === 'client' ? this.lastDrawn : this.curr;
        return {
          mode: this.mode,
          level: this.def.id,
          loading: this.loading,
          checkpoint: f?.cp ?? this.checkpoint,
          finished: f?.fin ?? 0,
          me: this.me,
          names: this.names,
          time: f?.t ?? 0,
          buffer: this.buffer.length,
          players: (f?.players ?? []).map((p, i) => ({ feet: { x: p.p[0], y: p.p[1] - p.h / 2, z: p.p[2] }, state: p.st, grounded: !!p.g, stance: p.sc, emote: this.views[i]?.visual.animator.emote ?? null, on: p.on })),
          chain: this.mode === 'client' ? [] : this.sim.chains.map((c) => ({ span: c.span(), err: c.maxJointError(), path: c.pathLength() })),
          drawCalls: this.renderer.info.render.calls,
        };
      },
    };
  }
}

function blank(): PlayerControls {
  return { moveX: 0, moveY: 0, sprint: false, walk: false, jumpPressed: false, interactPressed: false, crouchPressed: false, crawlPressed: false, emoteHeld: false, emotePick: 0, pullPressed: false, lookX: 0, lookY: 0, zoom: 0 };
}
