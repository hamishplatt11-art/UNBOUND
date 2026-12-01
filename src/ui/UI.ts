import type { Settings, QualityPreset } from '../settings/Settings';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T => root.querySelector(sel) as T;

export type MenuAction = 'solo' | 'coop' | 'resume' | 'restart' | 'quit';

/**
 * All DOM UI: loading card, main menu, pause menu, settings, controls, credits, HUD,
 * checkpoint toasts and the performance overlay. Plain DOM + CSS, no framework.
 */
export class UI {
  readonly root: HTMLElement;
  onAction: (a: MenuAction) => void = () => undefined;
  onSettings: (s: Settings) => void = () => undefined;
  onHover: () => void = () => undefined;
  private settings!: Settings;
  private toastTimer = 0;
  private readonly labels: HTMLElement[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = TEMPLATE;
    root.querySelectorAll<HTMLElement>('[data-action]').forEach((b) =>
      b.addEventListener('click', () => {
        if (b.hasAttribute('disabled')) return;
        this.onAction(b.dataset.action as MenuAction);
      }),
    );
    root.querySelectorAll<HTMLElement>('[data-screen]').forEach((b) => b.addEventListener('click', () => this.show(b.dataset.screen!)));
    root.querySelectorAll<HTMLElement>('button').forEach((b) => b.addEventListener('mouseenter', () => !b.hasAttribute('disabled') && this.onHover()));
    this.bindSettings();
  }

  // ── Loading ──────────────────────────────────────────────────────────────────────────
  loading(progress: number, msg: string): void {
    $('#load-bar i').style.width = `${Math.round(progress * 100)}%`;
    $('#load-msg').textContent = msg;
  }

  loadError(msg: string): void {
    $('#loading').classList.add('error');
    $('#load-msg').textContent = msg;
  }

  loaded(): void {
    const el = $('#loading');
    el.classList.add('done');
    // Remove it after the fade so it can never sit invisibly on top of the menu.
    setTimeout(() => el.remove(), 1000);
  }

  // ── Screens ──────────────────────────────────────────────────────────────────────────
  show(screen: string | null): void {
    this.root.querySelectorAll<HTMLElement>('.screen').forEach((s) => s.classList.toggle('on', s.id === screen));
    this.root.classList.toggle('menu-open', !!screen);
    if (screen === 'pause') $('#pause-back').dataset.screen = 'pause';
  }

  /** Settings / controls / credits "Back" goes to whichever menu opened them. */
  setBackTarget(screen: 'main' | 'pause'): void {
    this.root.querySelectorAll<HTMLElement>('.back').forEach((b) => (b.dataset.screen = screen));
  }

  hud(on: boolean): void {
    $('#hud').classList.toggle('on', on);
  }

  // ── HUD ──────────────────────────────────────────────────────────────────────────────
  /** Contextual move prompt (e.g. "Sprint, then C to slide"). */
  prompt(text: string): void {
    const el = $('#prompt');
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('on', !!text);
  }

  setHud(altitude: number, best: number, time: number, checkpoint: string, tension: number, hint: string): void {
    $('#alt').textContent = `${altitude.toFixed(1)} m`;
    $('#best').textContent = `${best.toFixed(1)} m`;
    $('#timer').textContent = formatTime(time);
    $('#cp').textContent = checkpoint;
    const t = $('#tension');
    t.classList.toggle('on', tension > 0.97);
    $('#hint').textContent = hint;
  }

  toast(title: string, sub: string): void {
    const el = $('#toast');
    $('#toast-title').textContent = title;
    $('#toast-sub').textContent = sub;
    el.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('on'), 2600);
  }

  fade(on: boolean): void {
    $('#fade').classList.toggle('on', on);
  }

  /** Name tags projected above each player. */
  setLabels(items: { name: string; x: number; y: number; visible: boolean }[]): void {
    const host = $('#labels');
    while (this.labels.length < items.length) {
      const el = document.createElement('div');
      el.className = 'tag';
      host.appendChild(el);
      this.labels.push(el);
    }
    items.forEach((it, i) => {
      const el = this.labels[i];
      el.textContent = it.name;
      el.style.display = it.visible ? 'block' : 'none';
      el.style.transform = `translate(${it.x}px, ${it.y}px) translate(-50%, -100%)`;
    });
  }

  /** Radial emote menu. `selected` is the highlighted slot or -1. */
  wheel(labels: string[] | null, selected = -1): void {
    const el = $('#wheel');
    if (!labels) {
      el.classList.remove('on');
      return;
    }
    if (el.childElementCount !== labels.length + 1) {
      el.innerHTML = '<div class="wheel-hub">Emote</div>' + labels.map((l, i) => {
        const a = (i / labels.length) * Math.PI * 2 - Math.PI / 2;
        return `<div class="wheel-item" style="transform:translate(calc(-50% + ${Math.cos(a) * 120}px), calc(-50% + ${Math.sin(a) * 120}px))"><b>${i + 1}</b>${l}</div>`;
      }).join('');
    }
    el.classList.add('on');
    el.querySelectorAll('.wheel-item').forEach((n, i) => n.classList.toggle('sel', i === selected));
  }

  perf(text: string | null): void {
    const el = $('#perf');
    el.style.display = text ? 'block' : 'none';
    if (text) el.textContent = text;
  }

  // ── Settings ─────────────────────────────────────────────────────────────────────────
  setSettings(s: Settings): void {
    this.settings = { ...s };
    const form = $<HTMLFormElement>('#settings-form');
    for (const [k, v] of Object.entries(s)) {
      const el = form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | null;
      if (!el) continue;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = !!v;
      else el.value = String(v);
      const out = form.querySelector<HTMLElement>(`output[for="${k}"]`);
      if (out) out.textContent = fmt(k, Number(v));
    }
  }

  private bindSettings(): void {
    const form = $<HTMLFormElement>('#settings-form');
    form.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement | HTMLSelectElement;
      const k = el.name as keyof Settings;
      let v: unknown;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') v = el.checked;
      else if (el instanceof HTMLInputElement && el.type === 'range') v = Number(el.value);
      else if (k === 'fpsLimit') v = Number(el.value);
      else v = el.value as QualityPreset;
      (this.settings as unknown as Record<string, unknown>)[k] = v;
      const out = form.querySelector<HTMLElement>(`output[for="${k}"]`);
      if (out) out.textContent = fmt(k, Number(v));
      this.onSettings({ ...this.settings });
    });
  }
}

function fmt(k: string, v: number): string {
  if (k === 'fov') return `${v}°`;
  if (k === 'renderScale') return `${Math.round(v * 100)}%`;
  if (['master', 'music', 'effects', 'ambience'].includes(k)) return `${Math.round(v * 100)}`;
  if (k.endsWith('Sensitivity')) return `${v.toFixed(2)}×`;
  return String(v);
}

export function formatTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${String(m).padStart(2, '0')}:${sec.toFixed(1).padStart(4, '0')}`;
}

const TEMPLATE = /* html */ `
<div id="loading">
  <div class="load-card">
    <div class="wordmark">UNBOUND</div>
    <div id="load-bar"><i></i></div>
    <div id="load-msg">Loading…</div>
  </div>
</div>
<div id="fade"></div>
<div id="labels"></div>

<section class="screen" id="main">
  <div class="menu-col">
    <div class="wordmark big">UNBOUND</div>
    <div class="tag-line">Phase 0 · Physics test · The Abyss</div>
    <nav>
      <button data-action="solo" class="primary">Play</button>
      <button data-action="coop">Local co-op <span class="note">two players, one screen</span></button>
      <button disabled>Host game <span class="note">phase 2</span></button>
      <button disabled>Join game <span class="note">phase 2</span></button>
      <button disabled>Characters <span class="note">after Meshy models</span></button>
      <button data-screen="settings">Settings</button>
      <button data-screen="controls">Controls</button>
      <button data-screen="credits">Credits</button>
    </nav>
  </div>
</section>

<section class="screen" id="pause">
  <div class="menu-col">
    <div class="wordmark">Paused</div>
    <nav>
      <button data-action="resume" class="primary">Resume</button>
      <button data-action="restart">Restart from checkpoint</button>
      <button data-screen="settings" id="pause-back">Settings</button>
      <button data-screen="controls">Controls</button>
      <button data-action="quit">Main menu</button>
    </nav>
  </div>
</section>

<section class="screen" id="settings">
  <div class="panel">
    <h2>Settings</h2>
    <form id="settings-form" onsubmit="return false">
      <h3>Graphics</h3>
      <label>Quality preset
        <select name="quality"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="ultra">Ultra</option></select></label>
      <label>Render scale <output for="renderScale"></output><input type="range" name="renderScale" min="0.5" max="1" step="0.05"></label>
      <label>Field of view <output for="fov"></output><input type="range" name="fov" min="55" max="95" step="1"></label>
      <label>Frame-rate limit
        <select name="fpsLimit"><option value="0">Display rate</option><option value="30">30</option><option value="60">60</option><option value="120">120</option></select></label>
      <label class="check"><input type="checkbox" name="showPerf"> Performance overlay (F3)</label>
      <h3>Controls</h3>
      <label>Mouse sensitivity <output for="mouseSensitivity"></output><input type="range" name="mouseSensitivity" min="0.2" max="3" step="0.05"></label>
      <label>Controller sensitivity <output for="padSensitivity"></output><input type="range" name="padSensitivity" min="0.2" max="3" step="0.05"></label>
      <label class="check"><input type="checkbox" name="invertY"> Invert camera Y</label>
      <label class="check"><input type="checkbox" name="reduceShake"> Reduce camera shake</label>
      <h3>Audio</h3>
      <label>Master <output for="master"></output><input type="range" name="master" min="0" max="1" step="0.05"></label>
      <label>Music <output for="music"></output><input type="range" name="music" min="0" max="1" step="0.05"></label>
      <label>Effects <output for="effects"></output><input type="range" name="effects" min="0" max="1" step="0.05"></label>
      <label>Ambience <output for="ambience"></output><input type="range" name="ambience" min="0" max="1" step="0.05"></label>
    </form>
    <button class="back" data-screen="main">Back</button>
  </div>
</section>

<section class="screen" id="controls">
  <div class="panel">
    <h2>Controls</h2>
    <table class="keys">
      <tr><th></th><th>Player 1</th><th>Player 2 (co-op)</th><th>Controller</th></tr>
      <tr><td>Move</td><td>W A S D</td><td>Arrow keys</td><td>Left stick</td></tr>
      <tr><td>Camera</td><td>Mouse</td><td>shared</td><td>Right stick</td></tr>
      <tr><td>Jump / climb a ledge</td><td>Space</td><td>Enter</td><td>A / ✕</td></tr>
      <tr><td>Sprint</td><td>Left Shift</td><td>Right Shift</td><td>RB / R2</td></tr>
      <tr><td>Walk</td><td>Left Alt</td><td></td><td>light stick</td></tr>
      <tr><td>Crouch / stand (slide when sprinting)</td><td>C</td><td>Right Ctrl</td><td>B / ○</td></tr>
      <tr><td>Crawl / stand</td><td>Z</td><td>.</td><td>R3</td></tr>
      <tr><td>Pull a hanging team-mate up (spam)</td><td>T</td><td>/</td><td>X / □</td></tr>
      <tr><td>Emote wheel</td><td>Hold G, aim with mouse, release</td><td>Numpad 1–4</td><td>Hold LB + right stick</td></tr>
      <tr><td>Quick emote</td><td>1 – 5</td><td></td><td></td></tr>
      <tr><td>Switch character (solo)</td><td>Tab</td><td></td><td>Y / △</td></tr>
      <tr><td>Zoom</td><td>Mouse wheel</td><td></td><td></td></tr>
      <tr><td>Pause</td><td>Esc</td><td></td><td>Start</td></tr>
      <tr><td>Respawn at checkpoint</td><td>R</td><td></td><td>Back</td></tr>
      <tr><td>Performance / chain debug</td><td>F3 / F4</td><td></td><td></td></tr>
    </table>
    <p class="fine">Team-mate hanging off the chain? Spam T to haul them up hand over hand (or walk away from the edge); they climb over the lip when they reach it. Jump at a ledge up to about 2 m high to climb it.<br>
    Jumping from a standstill, a run or a sprint gives different jumps; a sprinting jump is a long leap. Drops over about 3 m end in a roll if you're moving, or a hard landing that stuns you if you're not.</p>
    <button class="back" data-screen="main">Back</button>
  </div>
</section>

<section class="screen" id="credits">
  <div class="panel">
    <h2>Credits</h2>
    <p>UNBOUND — an original game inspired by the co-operative chained-climbing genre.</p>
    <h3>Assets in this build</h3>
    <ul class="fine">
      <li>Rock, metal and concrete textures and the HDR environment: Poly Haven (CC0).</li>
      <li>Character "Reyes": generated and rigged with Meshy for this project.</li>
      <li>Animations: Mixamo clips supplied by the project owner, retargeted onto the Meshy rig.</li>
      <li>Sound: synthesised at runtime (placeholders).</li>
      <li>Engine: three.js (MIT), Rapier physics (Apache-2.0).</li>
    </ul>
    <button class="back" data-screen="main">Back</button>
  </div>
</section>

<div id="hud">
  <div class="hud-tl">
    <div class="k">Altitude</div><div id="alt" class="v">0.0 m</div>
    <div class="k">Best</div><div id="best" class="v small">0.0 m</div>
  </div>
  <div class="hud-tr">
    <div id="timer" class="v">00:00.0</div>
    <div id="cp" class="k"></div>
  </div>
  <div id="tension">Chain taut</div>
  <div id="hint"></div>
  <div id="toast"><div id="toast-title"></div><div id="toast-sub"></div></div>
  <div id="prompt"></div>
  <div id="wheel"></div>
</div>
<pre id="perf"></pre>
`;
