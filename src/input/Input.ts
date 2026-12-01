/**
 * Keyboard, mouse and gamepad input.
 * Produces per-player "raw" controls; the game turns them into camera-relative MoveIntents.
 */
export interface PlayerControls {
  /** Stick / keys, x = right, y = forward, each -1..1. */
  moveX: number;
  moveY: number;
  sprint: boolean;
  walk: boolean;
  jumpPressed: boolean;
  interactPressed: boolean;
  /** Camera look delta this frame (radians-ish units, already scaled by sensitivity). */
  lookX: number;
  lookY: number;
  zoom: number;
}

export interface KeyLayout {
  up: string[];
  down: string[];
  left: string[];
  right: string[];
  jump: string[];
  sprint: string[];
  walk: string[];
  interact: string[];
}

export const LAYOUT_P1: KeyLayout = {
  up: ['KeyW'],
  down: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  jump: ['Space'],
  sprint: ['ShiftLeft'],
  walk: ['ControlLeft', 'AltLeft'],
  interact: ['KeyE'],
};

/** Second keyboard player in local co-op. */
export const LAYOUT_P2: KeyLayout = {
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  jump: ['Enter', 'NumpadEnter', 'Numpad0'],
  sprint: ['ShiftRight'],
  walk: ['ControlRight'],
  interact: ['Slash'],
};

const DEAD = 0.18;

export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private wheel = 0;
  private readonly canvas: HTMLElement;
  private readonly padPrev: boolean[][] = [];
  mouseSensitivity = 0.0022;
  padSensitivity = 2.6;
  invertY = false;
  enabled = true;

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.canvas) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    window.addEventListener('wheel', (e) => {
      if (document.pointerLockElement === this.canvas) this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  requestLock(): void {
    if (!this.locked) {
      try {
        const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        p?.catch?.(() => undefined);
      } catch {
        /* pointer lock unavailable (e.g. sandboxed iframe) */
      }
    }
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  private any(codes: string[], set: Set<string>): boolean {
    return codes.some((c) => set.has(c));
  }

  /** Read one player's controls for this frame. `pad` is a gamepad index or -1. */
  read(layout: KeyLayout | null, pad: number, withMouse: boolean): PlayerControls {
    const c: PlayerControls = { moveX: 0, moveY: 0, sprint: false, walk: false, jumpPressed: false, interactPressed: false, lookX: 0, lookY: 0, zoom: 0 };
    if (layout) {
      c.moveX = (this.any(layout.right, this.down) ? 1 : 0) - (this.any(layout.left, this.down) ? 1 : 0);
      c.moveY = (this.any(layout.up, this.down) ? 1 : 0) - (this.any(layout.down, this.down) ? 1 : 0);
      const l = Math.hypot(c.moveX, c.moveY);
      if (l > 1) {
        c.moveX /= l;
        c.moveY /= l;
      }
      c.sprint = this.any(layout.sprint, this.down);
      c.walk = this.any(layout.walk, this.down);
      c.jumpPressed = this.any(layout.jump, this.pressed);
      c.interactPressed = this.any(layout.interact, this.pressed);
    }
    if (withMouse) {
      c.lookX = this.mouseDX * this.mouseSensitivity;
      c.lookY = this.mouseDY * this.mouseSensitivity * (this.invertY ? -1 : 1);
      c.zoom = this.wheel;
    }
    if (pad >= 0) {
      const gp = navigator.getGamepads?.()[pad];
      if (gp) {
        const ax = (i: number) => {
          const v = gp.axes[i] ?? 0;
          return Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD);
        };
        const btn = (i: number) => !!gp.buttons[i]?.pressed;
        const prev = this.padPrev[pad] ?? [];
        const edge = (i: number) => btn(i) && !prev[i];
        const mx = ax(0);
        const my = -ax(1);
        if (Math.hypot(mx, my) > Math.hypot(c.moveX, c.moveY)) {
          c.moveX = mx;
          c.moveY = my;
        }
        c.sprint ||= btn(10) || btn(5) || btn(7); // L3 / RB / RT
        c.jumpPressed ||= edge(0); // A / Cross
        c.interactPressed ||= edge(2); // X / Square
        c.lookX += ax(2) * this.padSensitivity * (1 / 60);
        c.lookY += ax(3) * this.padSensitivity * (1 / 60) * (this.invertY ? -1 : 1);
        this.padPrev[pad] = gp.buttons.map((b) => b.pressed);
      }
    }
    return c;
  }

  /** Clear per-frame edges and deltas. Call at the end of each rendered frame. */
  endFrame(): void {
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
  }

  connectedPads(): number[] {
    const pads = navigator.getGamepads?.() ?? [];
    const out: number[] = [];
    for (let i = 0; i < pads.length; i++) if (pads[i]) out.push(i);
    return out;
  }
}
