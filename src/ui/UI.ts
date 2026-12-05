import type { Settings, QualityPreset } from '../settings/Settings';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T => root.querySelector(sel) as T;

export type MenuAction = 'solo' | 'coop' | 'online' | 'resume' | 'restart' | 'quit' | 'next' | 'replay';

export interface LevelCard {
  id: string;
  name: string;
  blurb: string;
  best: number | null;
}

export interface LobbyView {
  code: string;
  level: string;
  players: { seat: number; name: string; ready: boolean; connected: boolean }[];
  mySeat: number;
  host: boolean;
  canStart: boolean;
}

/**
 * All DOM UI: loading card, main menu, pause menu, settings, controls, credits, HUD,
 * checkpoint toasts and the performance overlay. Plain DOM + CSS, no framework.
 */
export class UI {
  readonly root: HTMLElement;
  onAction: (a: MenuAction) => void = () => undefined;
  onSettings: (s: Settings) => void = () => undefined;
  onHover: () => void = () => undefined;
  /** Level select → play (solo with two characters, or local co-op with 2–4 players). */
  onPlay: (mode: 'solo' | 'coop', level: string, players: number) => void = () => undefined;
  onHost: (name: string, level: string) => void = () => undefined;
  onJoin: (name: string, code: string) => void = () => undefined;
  onReady: (ready: boolean) => void = () => undefined;
  onLobbyLevel: (level: string) => void = () => undefined;
  onLobbyStart: () => void = () => undefined;
  onLobbyLeave: () => void = () => undefined;
  private levelMode: 'solo' | 'coop' = 'solo';
  private levelPick = '';
  private localPlayers = 2;
  private ready = false;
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
    this.bindOnline();
  }

  // ── Level select ─────────────────────────────────────────────────────────────────────
  showLevels(mode: 'solo' | 'coop', levels: LevelCard[], current: string): void {
    this.levelMode = mode;
    this.levelPick = levels.some((l) => l.id === current) ? current : levels[0].id;
    $('#levels-title').textContent = mode === 'solo' ? 'Play' : 'Local co-op';
    $('#levels-players').style.display = mode === 'coop' ? 'flex' : 'none';
    const list = $('#level-list');
    list.innerHTML = levels
      .map(
        (l, i) =>
          `<button class="level-card" data-level="${l.id}"><span class="lv-n">${String(i + 1).padStart(2, '0')}</span><span class="lv-name">${l.name}</span><span class="lv-blurb">${l.blurb}</span><span class="lv-best">${l.best ? 'Best ' + formatTime(l.best) : 'Not finished yet'}</span></button>`,
      )
      .join('');
    const pick = (id: string) => {
      this.levelPick = id;
      list.querySelectorAll<HTMLElement>('.level-card').forEach((b) => b.classList.toggle('sel', b.dataset.level === id));
    };
    list.querySelectorAll<HTMLElement>('.level-card').forEach((b) => {
      b.addEventListener('click', () => pick(b.dataset.level!));
      b.addEventListener('dblclick', () => this.onPlay(this.levelMode, b.dataset.level!, this.localPlayers));
      b.addEventListener('mouseenter', () => this.onHover());
    });
    pick(this.levelPick);
    this.show('levels');
  }

  // ── Online ───────────────────────────────────────────────────────────────────────────
  private bindOnline(): void {
    const name = $<HTMLInputElement>('#net-name');
    const code = $<HTMLInputElement>('#net-code');
    try {
      name.value = localStorage.getItem('unbound.name') ?? '';
    } catch {
      /* storage blocked */
    }
    const join = new URLSearchParams(location.search).get('join');
    if (join) code.value = join.toUpperCase();
    const saveName = () => {
      try {
        localStorage.setItem('unbound.name', name.value.trim());
      } catch {
        /* storage blocked */
      }
      return name.value.trim() || 'Climber';
    };
    $('#net-host').addEventListener('click', () => this.onHost(saveName(), this.levelPick || 'abyss'));
    const doJoin = () => {
      if (code.value.trim().length < 5) return this.netStatus('Enter the 5-letter room code from the host.', true);
      this.onJoin(saveName(), code.value.trim().toUpperCase());
    };
    $('#net-join').addEventListener('click', doJoin);
    code.addEventListener('keydown', (e) => e.key === 'Enter' && doJoin());
    code.addEventListener('input', () => (code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)));
    $('#levels-start').addEventListener('click', () => this.onPlay(this.levelMode, this.levelPick, this.localPlayers));
    this.root.querySelectorAll<HTMLElement>('[data-players]').forEach((b) =>
      b.addEventListener('click', () => {
        this.localPlayers = Number(b.dataset.players);
        this.root.querySelectorAll<HTMLElement>('[data-players]').forEach((o) => o.classList.toggle('sel', o === b));
      }),
    );
    $('#lobby-ready').addEventListener('click', () => {
      this.ready = !this.ready;
      $('#lobby-ready').textContent = this.ready ? 'Not ready' : 'Ready';
      this.onReady(this.ready);
    });
    $('#lobby-start').addEventListener('click', () => !$('#lobby-start').hasAttribute('disabled') && this.onLobbyStart());
    $('#lobby-leave').addEventListener('click', () => this.onLobbyLeave());
    $<HTMLSelectElement>('#lobby-level').addEventListener('change', (e) => this.onLobbyLevel((e.target as HTMLSelectElement).value));
    $('#lobby-copy').addEventListener('click', () => {
      const url = `${location.origin}${location.pathname}?join=${$('#lobby-code').textContent}`;
      void navigator.clipboard?.writeText(url).then(
        () => this.netStatus('Invite link copied.', false, '#lobby-status'),
        () => this.netStatus(url, false, '#lobby-status'),
      );
    });
  }

  showOnline(): void {
    this.netStatus('');
    this.show('online');
  }

  netStatus(text: string, error = false, sel = '#net-status'): void {
    const el = $(sel);
    el.textContent = text;
    el.classList.toggle('error', error);
  }

  netBusy(busy: boolean): void {
    for (const id of ['#net-host', '#net-join']) $(id).toggleAttribute('disabled', busy);
  }

  /** Fill the level dropdown once. */
  lobbyLevels(levels: { id: string; name: string }[]): void {
    $('#lobby-level').innerHTML = levels.map((l) => `<option value="${l.id}">${l.name}</option>`).join('');
  }

  lobby(v: LobbyView): void {
    $('#lobby-code').textContent = v.code;
    $<HTMLSelectElement>('#lobby-level').value = v.level;
    $<HTMLSelectElement>('#lobby-level').disabled = !v.host;
    $('#lobby-list').innerHTML = [0, 1, 2, 3]
      .map((seat) => {
        const p = v.players.find((q) => q.seat === seat && q.connected);
        if (!p) return `<li class="empty"><span>Open</span><i>waiting for a player</i></li>`;
        const me = p.seat === v.mySeat ? ' (you)' : '';
        const state = p.seat === 0 ? 'Host' : p.ready ? 'Ready' : 'Not ready';
        return `<li class="${p.ready || p.seat === 0 ? 'ok' : ''}"><span>${escapeHtml(p.name)}${me}</span><i>${state}</i></li>`;
      })
      .join('');
    $('#lobby-start').style.display = v.host ? '' : 'none';
    $('#lobby-start').toggleAttribute('disabled', !v.canStart);
    $('#lobby-ready').style.display = v.host ? 'none' : '';
    if (v.host) this.netStatus(v.canStart ? '' : 'Waiting for everyone to press Ready…', false, '#lobby-status');
    else this.netStatus('The host starts the game when everyone is ready.', false, '#lobby-status');
  }

  showLobby(): void {
    this.ready = false;
    $('#lobby-ready').textContent = 'Ready';
    this.show('lobby');
  }

  // ── Victory ──────────────────────────────────────────────────────────────────────────
  victory(info: { level: string; time: number; best: number; record: boolean; next: string | null; canAdvance: boolean }): void {
    $('#vic-level').textContent = info.level;
    $('#vic-time').textContent = formatTime(info.time);
    $('#vic-best').textContent = info.record ? 'New best time' : `Best ${formatTime(info.best)}`;
    $('#vic-next').style.display = info.canAdvance && info.next ? '' : 'none';
    $('#vic-next').textContent = info.next ? `Next: ${info.next}` : '';
    $('#vic-replay').style.display = info.canAdvance ? '' : 'none';
    $('#vic-wait').style.display = info.canAdvance ? 'none' : '';
    $('#vic-final').style.display = info.next ? 'none' : '';
    this.show('victory');
  }

  // ── Loading ──────────────────────────────────────────────────────────────────────────
  loading(progress: number, msg: string): void {
    // Later level loads happen behind a fade; the loading card is gone by then.
    const bar = $('#load-bar i');
    if (!bar) return;
    bar.style.width = `${Math.round(progress * 100)}%`;
    $('#load-msg').textContent = msg;
  }

  loadError(msg: string): void {
    if (!$('#loading')) {
      this.toast('Error', msg.split('\n')[0]);
      console.error(msg);
      return;
    }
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
    // Hide tags left over from a bigger team.
    for (let i = items.length; i < this.labels.length; i++) this.labels[i].style.display = 'none';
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

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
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
    <div class="tag-line">Four climbs · Chained together · Up to four players</div>
    <nav>
      <button data-action="solo" class="primary">Play</button>
      <button data-action="coop">Local co-op <span class="note">2–4 players, one screen</span></button>
      <button data-action="online">Online co-op <span class="note">host or join, up to 4</span></button>
      <button data-screen="settings">Settings</button>
      <button data-screen="controls">Controls</button>
      <button data-screen="credits">Credits</button>
    </nav>
  </div>
</section>

<section class="screen" id="levels">
  <div class="panel wide">
    <h2 id="levels-title">Play</h2>
    <div id="level-list"></div>
    <div id="levels-players" class="seg"><span class="k">Players</span>
      <button data-players="2" class="sel">2</button><button data-players="3">3</button><button data-players="4">4</button>
      <span class="fine">P1 keyboard + mouse or pad 1 · P2 arrows or pad 2 · P3/P4 pads 3–4</span></div>
    <div class="row"><button class="back" data-screen="main">Back</button><button class="go" id="levels-start">Start climb</button></div>
  </div>
</section>

<section class="screen" id="online">
  <div class="panel">
    <h2>Online co-op</h2>
    <p class="fine">One player hosts and shares the room code; up to three friends join with it. The host's browser runs the game, so the host should have the steadiest connection.</p>
    <label class="field">Your name<input id="net-name" maxlength="16" placeholder="Climber" autocomplete="nickname"></label>
    <div class="row"><button class="go" id="net-host">Host a game</button></div>
    <h3>Join a friend</h3>
    <label class="field">Room code<input id="net-code" maxlength="5" placeholder="ABCDE" autocomplete="off" spellcheck="false"></label>
    <div class="row"><button class="go" id="net-join">Join</button></div>
    <p id="net-status" class="fine"></p>
    <button class="back" data-screen="main">Back</button>
  </div>
</section>

<section class="screen" id="lobby">
  <div class="panel">
    <h2>Lobby</h2>
    <div class="code-row"><span class="k">Room code</span><span id="lobby-code" class="code"></span><button class="link" id="lobby-copy">Copy invite link</button></div>
    <ol id="lobby-list"></ol>
    <label class="field">Level<select id="lobby-level"></select></label>
    <p id="lobby-status" class="fine"></p>
    <div class="row"><button class="back" id="lobby-leave">Leave</button><button class="go" id="lobby-ready">Ready</button><button class="go" id="lobby-start">Start</button></div>
  </div>
</section>

<section class="screen" id="victory">
  <div class="menu-col">
    <div class="tag-line">Climb complete</div>
    <div class="wordmark big" id="vic-level"></div>
    <div class="vic-time"><span id="vic-time" class="v"></span> <span id="vic-best" class="k"></span></div>
    <p id="vic-final" class="fine">That was the last climb. You're out — unbound.</p>
    <nav>
      <button data-action="next" id="vic-next" class="primary">Next level</button>
      <button data-action="replay" id="vic-replay">Climb it again</button>
      <span id="vic-wait" class="fine">Waiting for the host to pick the next climb…</span>
      <button data-action="quit">Main menu</button>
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
      <tr><th></th><th>Player 1 / online</th><th>Player 2 (local)</th><th>Controller (P3/P4: pads 3–4)</th></tr>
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
      <li>All surface textures (rock, cliff, snow, metal, grating, concrete, brick, sandstone, marble, planks) and the HDR environment: Poly Haven (CC0).</li>
      <li>Online play: PeerJS (MIT) over WebRTC.</li>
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
