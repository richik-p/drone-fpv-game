/**
 * Fixed-timestep accumulator. The display calls `advance` once per frame with
 * the real elapsed time and runs the returned number of physics ticks, so the
 * simulation advances in identical 1 ms steps whatever the frame rate.
 */
export class FixedStepper {
  readonly dt: number;
  /** Longest frame that is simulated in full (s). Longer stalls are dropped, not caught up. */
  maxFrame = 0.05;
  private accumulator = 0;

  constructor(dt = 0.001) {
    this.dt = dt;
  }

  /** Number of physics ticks to run for a frame that took `frameSeconds`. */
  advance(frameSeconds: number): number {
    if (!(frameSeconds > 0)) return 0;
    this.accumulator += Math.min(frameSeconds, this.maxFrame);
    const n = Math.floor(this.accumulator / this.dt + 1e-9);
    this.accumulator -= n * this.dt;
    if (this.accumulator < 0) this.accumulator = 0;
    return n;
  }

  /** Fraction of a tick left over, for interpolating the rendered pose (0..1). */
  get alpha(): number {
    return this.accumulator / this.dt;
  }

  reset(): void {
    this.accumulator = 0;
  }
}
