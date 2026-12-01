/**
 * Fixed-timestep accumulator. Rendering calls `advance(frameSeconds)` once per frame; the
 * simulation callback runs a whole number of fixed steps, and `alpha` says how far the
 * renderer is between the previous and the current simulation state (for interpolation).
 */
export class FixedStep {
  readonly dt: number;
  readonly maxSteps: number;
  private acc = 0;
  alpha = 0;
  /** Simulated seconds dropped because the frame took too long (debug metric). */
  dropped = 0;

  constructor(hz: number, maxSteps = 5) {
    this.dt = 1 / hz;
    this.maxSteps = maxSteps;
  }

  /** Returns the number of steps that were run. */
  advance(frameSeconds: number, step: (dt: number) => void): number {
    // Ignore absurd gaps (tab in background, breakpoint) instead of fast-forwarding.
    this.acc += Math.min(Math.max(frameSeconds, 0), 0.25);
    let n = 0;
    while (this.acc >= this.dt - 1e-9 && n < this.maxSteps) {
      step(this.dt);
      this.acc = Math.max(0, this.acc - this.dt);
      n++;
    }
    if (n === this.maxSteps && this.acc >= this.dt) {
      this.dropped += this.acc;
      this.acc = this.acc % this.dt;
    }
    this.alpha = this.acc / this.dt;
    return n;
  }

  reset(): void {
    this.acc = 0;
    this.alpha = 0;
  }
}
