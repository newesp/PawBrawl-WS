/**
 * Decoupled fixed-timestep simulation loop backed by requestAnimationFrame.
 * Clamps frame delta to 100ms and resets accumulator on visibilitychange
 * so tab switching never triggers a catch-up spiral.
 */
export class FixedTimestepLoop {
  private readonly fixedDtSec: number;
  private readonly maxFrameDtSec: number;
  private readonly onFixedUpdate: (dt: number) => void;
  private readonly onRender: (alpha: number, frameDt: number) => void;

  private running = false;
  private rafId: number | null = null;
  private lastTimeMs = 0;
  private accumulatorSec = 0;

  private readonly handleVisibility = (): void => {
    if (document.hidden) {
      this.accumulatorSec = 0;
    } else {
      this.lastTimeMs = performance.now();
    }
  };

  constructor(
    fixedDtSec: number,
    onFixedUpdate: (dt: number) => void,
    onRender: (alpha: number, frameDt: number) => void,
    maxFrameDtSec = 0.1,
  ) {
    this.fixedDtSec = fixedDtSec;
    this.onFixedUpdate = onFixedUpdate;
    this.onRender = onRender;
    this.maxFrameDtSec = maxFrameDtSec;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.accumulatorSec = 0;
    this.lastTimeMs = performance.now();
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    document.removeEventListener('visibilitychange', this.handleVisibility);
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /**
   * Pure accumulator step exposed for unit testing without rAF.
   */
  advance(rawDeltaSec: number): number {
    const clamped = Math.max(0, Math.min(this.maxFrameDtSec, rawDeltaSec));
    this.accumulatorSec += clamped;
    let steps = 0;
    while (this.accumulatorSec >= this.fixedDtSec && steps < 5) {
      this.onFixedUpdate(this.fixedDtSec);
      this.accumulatorSec -= this.fixedDtSec;
      steps += 1;
    }
    const alpha = Math.min(1, this.accumulatorSec / this.fixedDtSec);
    this.onRender(alpha, clamped);
    return steps;
  }

  private readonly frame = (nowMs: number): void => {
    if (!this.running) return;
    const rawDt = (nowMs - this.lastTimeMs) / 1000;
    this.lastTimeMs = nowMs;
    if (!document.hidden) {
      this.advance(rawDt);
    }
    this.rafId = requestAnimationFrame(this.frame);
  };
}
