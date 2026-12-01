import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { CHAIN, PHYSICS, WORLD } from './config';
import { FixedStep } from './FixedStep';
import { Interpolator } from './Interpolator';
import { Simulation } from '../gameplay/Simulation';
import { setClimbPath, type JumpKind, type LandKind, type MoveIntent } from '../characters/CharacterBody';
import { CharacterVisual } from '../characters/CharacterVisual';
import { ChainVisual } from '../chain/ChainVisual';
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { Input, LAYOUT_P1, LAYOUT_P2, type PlayerControls } from '../input/Input';
import { Renderer } from '../rendering/Renderer';
import { MaterialLibrary } from '../rendering/Materials';
import { Lava, Embers } from '../environment/Lava';
import { caveWallGeometry } from '../environment/RockGeometry';
import { buildAbyssTest, type Level } from '../levels/AbyssTest';
import { AudioSystem } from '../audio/AudioSystem';
import { UI, type MenuAction } from '../ui/UI';
import { loadSettings, saveSettings, PRESETS, type Settings } from '../settings/Settings';
import type { Rapier } from '../physics/PhysicsWorld';
import type { AnimInput } from '../animation/CharacterAnimator';
import { EMOTES, type ClipMeta } from '../animation/CharacterAnimator';

type Mode = 'menu' | 'solo' | 'coop';

const NAMES = ['Reyes', 'Kade', 'Mara', 'Okafor'];
/** Hosts that can't serve .glb/.hdr get glTF JSON models and a JPEG environment (tools/build-artifact.sh). */
const PACKED = import.meta.env.VITE_PACKED === '1';
const MODEL_EXT = PACKED ? 'json' : 'glb';
/** Meshy-generated, Meshy-rigged character (the project's own asset). */
const CHARACTER_URL = `${import.meta.env.BASE_URL}assets/characters/reyes.${MODEL_EXT}`;
/** All animation clips, retargeted onto the Meshy rig offline by tools/retarget-anims.mjs. */
const ANIMS_URL = `${import.meta.env.BASE_URL}assets/animations/reyes_anims.json`;
const HDR_URL = `${import.meta.env.BASE_URL}assets/hdri/burnt_warehouse_1k.${PACKED ? 'jpg' : 'hdr'}`;

interface PlayerView {
  visual: CharacterVisual;
  /** Interpolated body centre. */
  proxy: THREE.Object3D;
  stride: number;
  lastFacing: number;
  /** Button edges waiting for the next fixed step (so a press is never lost between steps). */
  pending: { jump: boolean; crouch: boolean; crawl: boolean; pull: boolean };
  anim: { jumped: JumpKind | null; landed: number; landKind: LandKind; climbed: boolean };
  /** Emote wheel: open state and the accumulated aim vector. */
  wheel: { open: boolean; x: number; y: number; sel: number };
}

/**
 * Wires everything together and runs the frame loop:
 *   input → fixed-rate simulation steps (60 Hz) → interpolation → animation → camera → render.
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
  private level!: Level;
  private lava!: Lava;
  private embers!: Embers;
  private sun!: THREE.DirectionalLight;
  private readonly interp = new Interpolator();
  private readonly loop = new FixedStep(PHYSICS.hz, PHYSICS.maxStepsPerFrame);
  private views: PlayerView[] = [];
  private chainViews: { visual: ChainVisual; prev: THREE.Vector3[]; curr: THREE.Vector3[]; draw: THREE.Vector3[]; wasTaut: boolean }[] = [];
  private decor: { visual: ChainVisual; top: THREE.Vector3; length: number; phase: number }[] = [];
  private debugLines: THREE.LineSegments | null = null;
  private settings: Settings = loadSettings();
  private mode: Mode = 'menu';
  private paused = false;
  private active = 0;
  private checkpoint = 0;
  private runTime = 0;
  private best = 0;
  private respawning = false;
  private last = performance.now();
  private frameTimes: number[] = [];
  private gltf!: GLTF;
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
    const failed: string[] = [];
    manager.onProgress = (_url, loaded, total) => this.ui.loading(0.1 + 0.8 * (loaded / Math.max(1, total)), 'Loading textures and models…');
    manager.onError = (url) => failed.push(url);
    // Count in-flight loads ourselves (LoadingManager has no public counter).
    let inFlight = 0;
    const start = manager.itemStart.bind(manager);
    const end = manager.itemEnd.bind(manager);
    manager.itemStart = (u: string) => {
      inFlight++;
      start(u);
    };
    manager.itemEnd = (u: string) => {
      inFlight--;
      end(u);
    };

    this.sim = new Simulation(this.R);
    this.cam = new ThirdPersonCamera(this.sim.pw, window.innerWidth / window.innerHeight);
    this.renderer = new Renderer(this.container, this.scene, this.cam.camera);
    this.input = new Input(this.renderer.canvas);
    this.mats = new MaterialLibrary(manager);
    this.mats.anisotropy = Math.min(PRESETS[this.settings.quality].anisotropy, this.renderer.renderer.capabilities.getMaxAnisotropy());
    this.audio = new AudioSystem();

    this.buildAtmosphere();
    this.level = buildAbyssTest(this.sim.pw, this.mats, this.interp);
    this.scene.add(this.level.root);
    this.sim.movers.push(...this.level.movers);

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
      this.scene.environment = pmrem.fromEquirectangular(hdr).texture;
      this.scene.environmentIntensity = 0.32;
      this.scene.environmentRotation.set(0, 1.2, 0);
      hdr.dispose();
      pmrem.dispose();
    }
    // Wait for the textures queued by the level.
    await new Promise<void>((res) => {
      const check = () => (inFlight > 0 ? setTimeout(check, 50) : res());
      check();
    });
    if (failed.length) throw new Error(`Missing asset files:\n${failed.join('\n')}\n\nRun "bash tools/fetch-assets.sh" and reload.`);

    this.spawnTeam(2);
    this.buildDecorChains();
    this.applySettings(this.settings);
    this.ui.setSettings(this.settings);
    this.bindUI();
    window.addEventListener('resize', () => {
      this.cam.resize(window.innerWidth / window.innerHeight);
      this.renderer.resize();
    });
    this.renderer.renderer.info.autoReset = false;
    this.ui.loading(1, 'Ready');
    // Warm up shaders on the GPU before the menu shows.
    this.renderer.renderer.compile(this.scene, this.cam.camera);
    this.ui.loaded();
    this.ui.show('main');
    requestAnimationFrame(this.frame);
  }

  // ── World set-up ───────────────────────────────────────────────────────────────────────
  private buildAtmosphere(): void {
    const s = this.scene;
    s.background = new THREE.Color(0x060303);
    s.fog = new THREE.FogExp2(0x140805, 0.026);

    // Lava glow from below, cold cave air from above.
    s.add(new THREE.HemisphereLight(0x2a3240, 0xff5a1c, 0.55));
    // A shaft of pale light from a crack far above (the only shadow-casting light).
    this.sun = new THREE.DirectionalLight(0xcfd8e6, 1.5);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -16;
    sc.right = sc.top = 16;
    sc.near = 1;
    sc.far = 80;
    s.add(this.sun, this.sun.target);
    // Orange bounce from the lava lake under the route.
    for (const [x, z] of [
      [-4, 6],
      [5, 22],
      [-3, 38],
      [11, 58],
      [14, 84],
    ]) {
      const l = new THREE.PointLight(0xff6a24, 260, 28, 2);
      l.position.set(x, WORLD.lavaHeight + 1.4, z);
      s.add(l);
    }

    this.lava = new Lava(320, WORLD.lavaHeight);
    s.add(this.lava.mesh);
    this.embers = new Embers(PRESETS[this.settings.quality].embers, 38);
    s.add(this.embers.points);

    const wallMat = this.mats.pbr('rock_face', { color: 0x6b605a, normalScale: 1.6, envMapIntensity: 0.3 });
    const wall = new THREE.Mesh(caveWallGeometry(64, 90, 3), wallMat);
    wall.position.set(6, 18, 44);
    wall.receiveShadow = true;
    s.add(wall);

    // Visible light shaft: a soft additive cone along the light direction.
    const shaftGeo = new THREE.CylinderGeometry(2.5, 9, 70, 32, 1, true);
    shaftGeo.translate(0, -35, 0);
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ float edge=pow(abs(dot(vN,vV)),1.6); float fade=smoothstep(0.0,0.35,vUv.y)*smoothstep(1.0,0.7,vUv.y); gl_FragColor=vec4(vec3(0.55,0.62,0.75)*0.05*edge*fade,1.0); }`,
    });
    const shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.set(-6, 52, 20);
    shaft.lookAt(new THREE.Vector3(2, 0, 28));
    shaft.rotateX(Math.PI / 2);
    s.add(shaft);
  }

  private buildDecorChains(): void {
    const mat = this.mats.pbr('rusty_metal_02', { envMapIntensity: 1.2, color: 0x8e857c });
    const big = new THREE.Group();
    for (const d of this.level.decorChains) {
      // Heavy chains: 1.9× scale links.
      const v = new ChainVisual(d.length / 1.9, 6, mat);
      v.mesh.scale.setScalar(1.9);
      big.add(v.mesh);
      this.decor.push({ visual: v, top: d.top.clone().multiplyScalar(1 / 1.9), length: d.length / 1.9, phase: Math.random() * 6 });
    }
    this.scene.add(big);
  }

  private spawnTeam(n: number): void {
    const cp = this.level.checkpoints[0];
    this.sim.spawnTeam(cp.spawns.slice(0, n).map((v) => ({ x: v.x, y: v.y, z: v.z })));
    const tints: (number | null)[] = [null, 0xcdb89a, 0x9fb0a0, 0xb0a090];
    this.sim.players.forEach((p, i) => {
      const visual = new CharacterVisual(this.gltf, this.mats, tints[i], this.characterYaw, this.animMeta);
      this.scene.add(visual.root);
      const proxy = new THREE.Object3D();
      this.interp.add(p.body, proxy, { rotate: false });
      this.views.push({ visual, proxy, stride: 0, lastFacing: 0, pending: { jump: false, crouch: false, crawl: false, pull: false }, anim: { jumped: null, landed: 0, landKind: 'soft', climbed: false }, wheel: { open: false, x: 0, y: 0, sel: -1 } });
    });
    const chainMat = this.mats.pbr('rusty_metal_02', { envMapIntensity: 1.3, color: 0x9b938b });
    for (const c of this.sim.chains) {
      const n = c.segments.length + 1;
      const visual = new ChainVisual(CHAIN.length, n, chainMat);
      this.scene.add(visual.mesh);
      const mk = () => Array.from({ length: n }, () => new THREE.Vector3());
      const cv = { visual, prev: mk(), curr: mk(), draw: mk(), wasTaut: false };
      this.chainViews.push(cv);
    }
    this.captureChains(true);
    this.interp.snap();
  }

  private captureChains(snap = false): void {
    this.sim.chains.forEach((c, i) => {
      const cv = this.chainViews[i];
      const pts = c.points();
      for (let k = 0; k < pts.length; k++) {
        cv.prev[k].copy(snap ? (pts[k] as THREE.Vector3Like) : cv.curr[k]);
        cv.curr[k].set(pts[k].x, pts[k].y, pts[k].z);
      }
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
    this.sun.shadow.mapSize.set(p.shadowMapSize, p.shadowMapSize);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    this.mats.setAnisotropy(Math.min(p.anisotropy, this.renderer.renderer.capabilities.getMaxAnisotropy()));
    this.cam.fov = s.fov;
    this.input.mouseSensitivity = 0.0022 * s.mouseSensitivity;
    this.input.padSensitivity = 2.6 * s.padSensitivity;
    this.input.invertY = s.invertY;
    this.audio.setVolumes(s);
    this.embers.points.geometry.setDrawRange(0, p.embers);
  }
  private applied = false;

  private bindUI(): void {
    this.ui.onSettings = (s) => this.applySettings(s);
    this.ui.onHover = () => this.audio.ui('hover');
    this.ui.onAction = (a: MenuAction) => {
      this.audio.start();
      this.audio.ui('click');
      if (a === 'solo' || a === 'coop') this.startRun(a);
      else if (a === 'resume') this.setPaused(false);
      else if (a === 'restart') {
        this.setPaused(false);
        this.respawn();
      } else if (a === 'quit') {
        this.mode = 'menu';
        this.paused = false;
        this.ui.hud(false);
        this.ui.setBackTarget('main');
        this.ui.show('main');
        document.exitPointerLock?.();
      }
    };
    document.addEventListener('pointerlockchange', () => {
      if (!this.input.locked && this.mode !== 'menu' && !this.paused && this.mode === 'solo') this.setPaused(true);
    });
    this.renderer.canvas.addEventListener('click', () => {
      if (this.mode !== 'menu' && !this.paused) this.input.requestLock();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.mode !== 'menu') this.setPaused(!this.paused);
      if (e.code === 'F3') {
        e.preventDefault();
        this.settings.showPerf = !this.settings.showPerf;
        this.ui.setSettings(this.settings);
      }
      if (e.code === 'F4') {
        e.preventDefault();
        this.toggleDebug();
      }
    });
  }

  private startRun(mode: 'solo' | 'coop'): void {
    this.mode = mode;
    this.paused = false;
    this.checkpoint = 0;
    this.runTime = 0;
    this.best = 0;
    this.active = 0;
    this.respawn(true);
    this.ui.show(null);
    this.ui.setBackTarget('pause');
    this.ui.hud(true);
    this.cam.yaw = Math.PI;
    this.cam.pitch = -0.25;
    this.input.requestLock();
    this.ui.toast('The Abyss', mode === 'solo' ? 'Tab switches character' : 'Player 2: arrow keys + Enter');
  }

  private setPaused(p: boolean): void {
    if (this.mode === 'menu') return;
    this.paused = p;
    this.ui.show(p ? 'pause' : null);
    this.ui.setBackTarget('pause');
    if (p) document.exitPointerLock?.();
    else this.input.requestLock();
  }

  private respawn(silent = false): void {
    const cp = this.level.checkpoints[this.checkpoint];
    this.sim.respawn(cp.spawns.map((v) => ({ x: v.x, y: v.y, z: v.z })));
    this.interp.snap();
    this.captureChains(true);
    this.cam.snap();
    this.views.forEach((v, i) => {
      v.visual.root.rotation.y = this.sim.players[i].facing = 0;
      v.visual.animator.reset();
      v.anim.jumped = null;
      v.anim.landed = 0;
    });
    if (!silent) this.ui.toast(cp.name, 'Respawned');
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
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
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

  /** Slow cinematic orbit over the course behind the main menu; the physics keeps running. */
  private menuFrame(dt: number): void {
    this.menuOrbit += dt * 0.04;
    this.loop.advance(dt, () => {
      this.sim.step([]);
      this.interp.capture();
      this.captureChains();
    });
    this.interp.apply(this.loop.alpha);
    this.updateVisuals(dt);
    const c = this.cam.camera;
    const center = new THREE.Vector3(3, 1, 22);
    const a = -0.9 + Math.sin(this.menuOrbit) * 0.5;
    c.position.set(center.x + Math.sin(a) * 21, 10 + Math.sin(this.menuOrbit * 0.7) * 1.2, center.z - Math.cos(a) * 21);
    c.lookAt(center.x + 4, 0.5, center.z);
    this.updateWorld(dt, center);
  }

  private playFrame(dt: number): void {
    const pads = this.input.connectedPads();
    const n = this.sim.players.length;
    // Controls per player.
    const controls: PlayerControls[] = [];
    if (this.mode === 'solo') {
      const c = this.input.read(LAYOUT_P1, pads[0] ?? -1, true);
      if (this.input.wasPressed('Tab')) this.active = (this.active + 1) % n;
      for (let i = 0; i < n; i++) controls.push(i === this.active ? c : blank());
    } else {
      controls.push(this.input.read(LAYOUT_P1, pads[0] ?? -1, true));
      controls.push(this.input.read(LAYOUT_P2, pads[1] ?? -1, false));
    }
    if (this.paused) for (const c of controls) Object.assign(c, blank());
    if (this.input.wasPressed('KeyR') && !this.paused) this.respawn();

    this.handleEmotes(controls);
    const camOwner = controls[this.mode === 'solo' ? this.active : 0];
    const ownerView = this.views[this.mode === 'solo' ? this.active : 0];
    if (!this.paused && !ownerView.wheel.open) this.cam.look(camOwner.lookX, camOwner.lookY, camOwner.zoom);
    if (this.mode === 'coop' && controls[1] && !this.views[1].wheel.open) this.cam.look(controls[1].lookX, controls[1].lookY, 0);

    controls.forEach((c, i) => {
      const pd = this.views[i].pending;
      pd.jump ||= c.jumpPressed;
      pd.crouch ||= c.crouchPressed;
      pd.crawl ||= c.crawlPressed;
    });
    // Solo: T always hauls — from whichever character is standing while the other hangs.
    if (this.mode === 'solo' && controls[this.active]?.pullPressed) {
      // The puller is whoever is standing; the other is the one being hauled.
      const me = this.sim.players[this.active];
      const puller = me.grounded ? this.active : this.sim.players.findIndex((p, i) => i !== this.active && p.grounded);
      if (puller >= 0) this.views[puller].pending.pull = true;
    } else if (this.mode === 'coop') controls.forEach((c, i) => (this.views[i].pending.pull ||= c.pullPressed));
    const b = this.cam.basis();
    const intents: MoveIntent[] = controls.map((c) => ({
      x: b.rx * c.moveX + b.fx * c.moveY,
      z: b.rz * c.moveX + b.fz * c.moveY,
      sprint: c.sprint,
      walk: c.walk,
      jump: false,
    }));

    if (!this.paused) {
      this.loop.advance(dt, () => {
        intents.forEach((it, i) => {
          const pd = this.views[i].pending;
          it.jump = pd.jump;
          it.crouch = pd.crouch;
          it.crawl = pd.crawl;
          it.pull = pd.pull;
          pd.jump = pd.crouch = pd.crawl = pd.pull = false;
        });
        this.sim.step(intents);
        this.afterStep();
        this.interp.capture();
        this.captureChains();
      });
      this.runTime += dt;
    }
    this.interp.apply(this.loop.alpha);
    this.updateVisuals(dt);

    // Camera looks at the player's chest height whatever their stance.
    const focus = this.views.map((v, i) => {
      const p = this.sim.players[i];
      const f = v.proxy.position.clone();
      f.y -= p.height() / 2;
      return f;
    });
    const camFocus = focus.map((f, i) => {
      const st = this.sim.players[i].stance;
      return f.clone().setY(f.y - (st === 'stand' ? 0 : st === 'crouch' ? 0.35 : 0.7));
    });
    const order = this.mode === 'solo' ? [camFocus[this.active], ...camFocus.filter((_, i) => i !== this.active)] : camFocus;
    this.cam.update(dt, order, this.mode === 'coop');
    this.updateWorld(dt, focus[0]);
    this.updateHud(focus);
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
        const p = this.sim.players[i];
        if (k < 0 || k >= EMOTES.length || !p.grounded || p.stance !== 'stand' || p.stunT > 0) return;
        v.visual.animator.playEmote(EMOTES[k].id);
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

  /** Per fixed step: events, checkpoints, deaths, sounds. */
  private afterStep(): void {
    const players = this.sim.players;
    players.forEach((p, i) => {
      const v = this.views[i];
      const f = p.feet();
      const pos = this.tmp.set(f.x, f.y, f.z);
      if (p.events.jumped) v.anim.jumped = p.events.jumpKind;
      if (p.events.climbed) v.anim.climbed = true;
      if (p.events.slid) this.audio.slide(pos);
      if (p.events.landed > 0) {
        v.anim.landed = Math.max(v.anim.landed, p.events.landed);
        v.anim.landKind = p.events.landKind;
        if (p.events.landed > 2.5) this.audio.land(pos, p.events.landed);
        if (p.events.landKind === 'roll') this.audio.slide(pos, 0.5);
        if (p.events.landed > 9 && !this.settings.reduceShake) this.cam.addShake(p.events.landKind === 'hard' ? 0.22 : 0.12);
      }
      // Footsteps from distance covered.
      if (p.grounded) {
        const vel = p.body.linvel();
        let sx = vel.x;
        let sz = vel.z;
        const parent = p.groundCollider?.parent();
        if (parent?.isKinematic()) {
          const pv = parent.velocityAtPoint(f);
          sx -= pv.x;
          sz -= pv.z;
        }
        const sp = Math.hypot(sx, sz);
        v.stride += sp * this.sim.pw.dt;
        const strideLen = sp > 5 ? 1.05 : sp > 3 ? 0.9 : 0.7;
        if (v.stride > strideLen && sp > 0.4) {
          v.stride = 0;
          const metal = !!parent && (parent.isKinematic() || this.isMetal(p.groundCollider!));
          this.audio.footstep(pos, metal ? 'metal' : 'rock', Math.min(1.2, 0.5 + sp / 8));
        }
      }
    });

    // Death by lava → whole team respawns at the last checkpoint.
    if (!this.respawning && players.some((p) => p.feet().y < WORLD.killHeight)) {
      // Respawn in the same step (so the falling player can't drag the team around for a while),
      // and cover the cut with a short fade.
      this.respawning = true;
      this.ui.fade(true);
      this.respawn();
      setTimeout(() => {
        this.ui.fade(false);
        this.respawning = false;
      }, 350);
    }

    // Checkpoints: any grounded player in range activates the next one.
    const cps = this.level.checkpoints;
    for (let k = this.checkpoint + 1; k < cps.length; k++) {
      const cp = cps[k];
      if (players.some((p) => p.grounded && this.tmp.set(p.feet().x, p.feet().y, p.feet().z).distanceTo(cp.at) < cp.radius + 1.2)) {
        this.checkpoint = k;
        this.ui.toast(cp.name, 'Checkpoint');
        this.audio.ui('checkpoint');
      }
    }

    // Chain sounds.
    this.sim.chains.forEach((c, i) => {
      const cv = this.chainViews[i];
      let e = 0;
      for (const s of c.segments) {
        const lv = s.linvel();
        e += Math.hypot(lv.x, lv.y, lv.z);
      }
      e /= c.segments.length;
      const mid = c.segments[c.segments.length >> 1].translation();
      const at = new THREE.Vector3(mid.x, mid.y, mid.z);
      this.audio.chainRattle(at, e);
      const taut = c.tension() > CHAIN.tautRatio;
      if (taut && !cv.wasTaut) {
        const relV = Math.abs(c.a.body.linvel().y - c.b.body.linvel().y) + 1;
        this.audio.chainTension(at, Math.min(1, relV / 6));
      }
      cv.wasTaut = taut;
    });
  }

  private metalCache = new Map<number, boolean>();
  private isMetal(c: { handle: number; shape: { type: number } }): boolean {
    let m = this.metalCache.get(c.handle);
    if (m === undefined) {
      // Thin cuboids in this level are steel (beam, posts); rocks are convex hulls.
      m = c.shape.type === this.R.ShapeType.Cuboid;
      this.metalCache.set(c.handle, m);
    }
    return m;
  }

  private updateVisuals(dt: number): void {
    const players = this.sim.players;
    players.forEach((p, i) => {
      const v = this.views[i];
      const feet = v.proxy.position.clone();
      feet.y -= p.height() / 2;
      const vel = p.body.linvel();
      let gx = vel.x;
      let gz = vel.z;
      const parent = p.grounded ? p.groundCollider?.parent() : null;
      if (parent?.isKinematic()) {
        const pv = parent.velocityAtPoint(p.feet());
        gx -= pv.x;
        gz -= pv.z;
      }
      // Chain pull on this player for bracing.
      const pull = new THREE.Vector3();
      for (const [ci, c] of this.sim.chains.entries()) {
        if (c.a !== p && c.b !== p) continue;
        const t = c.tension();
        if (t < 0.9) continue;
        const pts = this.chainViews[ci].curr;
        const from = c.a === p ? pts[0] : pts[pts.length - 1];
        const to = c.a === p ? pts[2] : pts[pts.length - 3];
        pull.add(this.tmp.subVectors(to, from).normalize().multiplyScalar((t - 0.9) / 0.1));
      }
      let turn = p.facing - v.lastFacing;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      v.lastFacing = p.facing;
      const input: AnimInput = {
        facing: p.facing,
        speed: Math.hypot(gx, gz),
        targetSpeed: p.targetSpeed,
        vy: vel.y,
        grounded: p.grounded,
        hanging: p.state === 'hanging',
        stumbling: p.state === 'stumbling',
        pull,
        stance: p.stance,
        slideProgress: p.slideProgress,
        stunned: p.stunT > 0,
        jumped: v.anim.jumped,
        landed: v.anim.landed,
        landKind: v.anim.landKind,
        climbed: v.anim.climbed,
        climbTime: p.climbTime,
        pulling: p.pullingT > 0,
        turnRate: dt > 0 ? turn / dt : 0,
      };
      v.anim.jumped = null;
      v.anim.landed = 0;
      v.anim.climbed = false;
      v.visual.update(dt, feet, input);
    });

    // Chain links: interpolate the physics joint points; pin the ends to the D-rings.
    const a = this.loop.alpha;
    this.sim.chains.forEach((c, i) => {
      const cv = this.chainViews[i];
      for (let k = 0; k < cv.draw.length; k++) cv.draw[k].lerpVectors(cv.prev[k], cv.curr[k], a);
      const ia = this.sim.players.indexOf(c.a);
      const ib = this.sim.players.indexOf(c.b);
      this.views[ia].visual.ringWorld(cv.draw[0]);
      this.views[ib].visual.ringWorld(cv.draw[cv.draw.length - 1]);
      cv.visual.update(cv.draw);
    });

    if (this.debugLines) {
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
    this.lava.update(t);
    this.embers.update(dt, t, focus, this.renderer.renderer.getPixelRatio() * window.innerHeight * 0.5);
    // Shadow frustum follows the team for sharp shadows where it matters.
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).add(new THREE.Vector3(-14, 40, -6));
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
    this.audio.bubbles(new THREE.Vector3(focus.x, WORLD.lavaHeight, focus.z), dt);
  }

  private updateHud(focus: THREE.Vector3[]): void {
    const alt = Math.max(...focus.map((f) => f.y));
    this.best = Math.max(this.best, alt);
    const tension = Math.max(0, ...this.sim.chains.map((c) => c.tension()));
    const hanging = this.sim.players.some((p) => p.state === 'hanging');
    const hint = hanging ? (this.mode === 'coop' ? 'Team-mate hanging! Spam T (P2: /) to pull them up — or walk away from the edge' : 'Team-mate hanging! Spam T to pull them up — or walk away from the edge') : '';
    this.ui.setHud(alt, this.best, this.runTime, this.level.checkpoints[this.checkpoint].name, tension, hint);
    // Context prompt for the player the camera follows.
    const me = focus[this.mode === 'solo' ? this.active : 0];
    const pr = this.level.prompts.find((q) => Math.hypot(q.at.x - me.x, q.at.z - me.z) < q.radius && Math.abs(q.at.y - me.y) < 1.5);
    this.ui.prompt(pr?.text ?? '');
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
        const label = `${this.mode === 'solo' && i === this.active ? '▸ ' : ''}${NAMES[i]}`;
        return { name: label, x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, visible: p.z < 1 && d > 1.2 };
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
    this.ui.perf(
      [
        `FPS        ${(1 / avg).toFixed(0)}   (worst ${(worst * 1000).toFixed(1)} ms)`,
        `Frame      ${(avg * 1000).toFixed(2)} ms`,
        `Draw calls ${info.render.calls}   tris ${(info.render.triangles / 1000).toFixed(0)}k`,
        `Geometries ${info.memory.geometries}   textures ${info.memory.textures}`,
        `Bodies     ${bodies}   sim tick ${this.sim.pw.tick}`,
        `Quality    ${this.settings.quality}   dpr ${this.renderer.renderer.getPixelRatio().toFixed(2)}`,
        mem ? `JS heap    ${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : '',
        `Chain      span ${this.sim.chains[0]?.span().toFixed(2)} / ${CHAIN.length} m   joint err ${(this.sim.chains[0]?.maxJointError() * 100).toFixed(1)} cm`,
      ].join('\n'),
    );
  }

  /** Test hook: lets the automated playtest drive and inspect the game. */
  debugApi() {
    return {
      sim: this.sim,
      views: this.views,
      cam: this.cam,
      start: (m: 'solo' | 'coop') => this.startRun(m),
      /** Jump to a checkpoint (testing). */
      warp: (i: number) => {
        this.checkpoint = i;
        this.respawn(true);
      },
      emote: (player: number, k: number) => this.views[player].visual.animator.playEmote(EMOTES[k].id),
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
      state: () => ({
        mode: this.mode,
        checkpoint: this.checkpoint,
        players: this.sim.players.map((p, i) => ({ feet: p.feet(), state: p.state, grounded: p.grounded, stance: p.stance, emote: this.views[i].visual.animator.emote })),
        chain: this.sim.chains.map((c) => ({ span: c.span(), err: c.maxJointError(), path: c.pathLength() })),
        drawCalls: this.renderer.info.render.calls,
      }),
    };
  }
}

function blank(): PlayerControls {
  return { moveX: 0, moveY: 0, sprint: false, walk: false, jumpPressed: false, interactPressed: false, crouchPressed: false, crawlPressed: false, emoteHeld: false, emotePick: 0, pullPressed: false, lookX: 0, lookY: 0, zoom: 0 };
}
