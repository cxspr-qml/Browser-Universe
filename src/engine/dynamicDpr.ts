const MIN_DPR = 1.0;
const MAX_DPR_CAP = 1.5;
const SLOW_FRAME_MS = 16.8;
const FAST_FRAME_MS = 13.5;
const EMA_ALPHA = 0.1;
const SLOW_WINDOW_FRAMES = 24;
const FAST_WINDOW_FRAMES = 90;
const STEP_DOWN = 0.1;
const STEP_UP = 0.05;
const DOWN_COOLDOWN_FRAMES = 36;
const UP_COOLDOWN_FRAMES = 60;

export class DynamicDprScaler {
  private readonly isSoftwareGl: boolean;
  private maxDpr: number;
  private current: number;
  private avgMs = 0;
  private samples = 0;
  private slowFrames = 0;
  private fastFrames = 0;
  private cooldown = 0;

  constructor(initialDpr: number, isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    const safeInitial = Number.isFinite(initialDpr) ? initialDpr : MIN_DPR;
    this.maxDpr = isSoftwareGl ? MIN_DPR : Math.min(MAX_DPR_CAP, Math.max(MIN_DPR, safeInitial));
    this.current = this.maxDpr;
  }

  step(frameMs: number): number | null {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 250) return null;
    if (this.samples === 0) {
      this.avgMs = frameMs;
    } else {
      this.avgMs += (frameMs - this.avgMs) * EMA_ALPHA;
    }
    this.samples++;

    if (this.cooldown > 0) {
      this.cooldown--;
      return null;
    }
    if (this.isSoftwareGl) return null;

    if (this.avgMs > SLOW_FRAME_MS) {
      this.slowFrames++;
      this.fastFrames = 0;
      if (this.slowFrames >= SLOW_WINDOW_FRAMES && this.current > MIN_DPR + 1e-4) {
        const next = Math.max(MIN_DPR, Math.round((this.current - STEP_DOWN) * 100) / 100);
        if (next !== this.current) {
          this.current = next;
          this.slowFrames = 0;
          this.cooldown = DOWN_COOLDOWN_FRAMES;
          return next;
        }
      }
      return null;
    }

    if (this.avgMs < FAST_FRAME_MS) {
      this.fastFrames++;
      this.slowFrames = 0;
      if (this.fastFrames >= FAST_WINDOW_FRAMES && this.current < this.maxDpr - 1e-4) {
        const next = Math.min(this.maxDpr, Math.round((this.current + STEP_UP) * 100) / 100);
        if (next !== this.current) {
          this.current = next;
          this.fastFrames = 0;
          this.cooldown = UP_COOLDOWN_FRAMES;
          return next;
        }
      }
      return null;
    }

    if (this.slowFrames > 0) this.slowFrames--;
    if (this.fastFrames > 0) this.fastFrames--;
    return null;
  }

  getCurrent(): number {
    return this.current;
  }

  setMax(dpr: number): void {
    const safeDpr = Number.isFinite(dpr) ? dpr : MIN_DPR;
    this.maxDpr = this.isSoftwareGl ? MIN_DPR : Math.min(MAX_DPR_CAP, Math.max(MIN_DPR, safeDpr));
    if (this.current > this.maxDpr) {
      this.current = this.maxDpr;
      this.slowFrames = 0;
      this.fastFrames = 0;
      this.cooldown = 0;
    }
  }
}
