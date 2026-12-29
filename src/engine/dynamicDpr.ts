const FALLBACK_MIN_DPR = 1.0;
const HIGH_DPR_MIN = 1.15;
const HIGH_DPR_THRESHOLD = 2.0;
const MAX_DPR_CAP = 1.5;
const SLOW_FRAME_MS = 16.8;
const OVERLOAD_FRAME_MS = 20.0;
const FAST_FRAME_MS = 13.5;
const EMA_ALPHA = 0.1;
const SLOW_WINDOW_FRAMES = 24;
const OVERLOAD_WINDOW_FRAMES = 24;
const FAST_WINDOW_FRAMES = 90;
const STEP_DOWN = 0.1;
const STEP_UP = 0.05;
const DOWN_COOLDOWN_FRAMES = 36;
const UP_COOLDOWN_FRAMES = 60;

function readDeviceDpr(fallback: number): number {
  return typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : fallback;
}

export class DynamicDprScaler {
  private readonly isSoftwareGl: boolean;
  private highDprDevice: boolean;
  private maxDpr: number;
  private current: number;
  private avgMs = 0;
  private samples = 0;
  private slowFrames = 0;
  private overloadFrames = 0;
  private fastFrames = 0;
  private cooldown = 0;

  constructor(initialDpr: number, isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    const safeInitial = Number.isFinite(initialDpr) ? initialDpr : FALLBACK_MIN_DPR;
    this.highDprDevice = !isSoftwareGl && Math.max(readDeviceDpr(safeInitial), safeInitial) >= HIGH_DPR_THRESHOLD;
    this.maxDpr = isSoftwareGl ? FALLBACK_MIN_DPR : Math.min(MAX_DPR_CAP, Math.max(FALLBACK_MIN_DPR, safeInitial));
    this.current = this.maxDpr;
  }

  step(frameMs: number): number | null {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 250) return null;
    this.avgMs = this.samples === 0 ? frameMs : this.avgMs + (frameMs - this.avgMs) * EMA_ALPHA;
    this.samples++;
    if (this.cooldown > 0) { this.cooldown--; return null; }
    if (this.isSoftwareGl) return null;

    if (this.avgMs > OVERLOAD_FRAME_MS) {
      this.overloadFrames++;
      this.slowFrames++;
      this.fastFrames = 0;
      if (this.overloadFrames >= OVERLOAD_WINDOW_FRAMES && this.current > FALLBACK_MIN_DPR + 1e-4) {
        const next = Math.max(FALLBACK_MIN_DPR, Math.round((this.current - STEP_DOWN) * 100) / 100);
        if (next !== this.current) {
          this.current = next; this.slowFrames = 0; this.overloadFrames = 0; this.cooldown = DOWN_COOLDOWN_FRAMES;
          return next;
        }
      }
      return null;
    }
    if (this.overloadFrames > 0) this.overloadFrames--;

    if (this.avgMs > SLOW_FRAME_MS) {
      this.slowFrames++;
      this.fastFrames = 0;
      // Hold sharper 1.15x floor on high-DPR displays unless sustained overload (>20ms) hits.
      const floor = this.highDprDevice ? Math.min(this.maxDpr, HIGH_DPR_MIN) : FALLBACK_MIN_DPR;
      if (this.slowFrames >= SLOW_WINDOW_FRAMES && this.current > floor + 1e-4) {
        const next = Math.max(floor, Math.round((this.current - STEP_DOWN) * 100) / 100);
        if (next !== this.current) {
          this.current = next; this.slowFrames = 0; this.cooldown = DOWN_COOLDOWN_FRAMES;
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
          this.current = next; this.fastFrames = 0; this.cooldown = UP_COOLDOWN_FRAMES;
          return next;
        }
      }
      return null;
    }

    if (this.slowFrames > 0) this.slowFrames--;
    if (this.fastFrames > 0) this.fastFrames--;
    return null;
  }

  getCurrent(): number { return this.current; }

  setMax(dpr: number): void {
    const safeDpr = Number.isFinite(dpr) ? dpr : FALLBACK_MIN_DPR;
    this.highDprDevice = !this.isSoftwareGl && Math.max(readDeviceDpr(safeDpr), safeDpr) >= HIGH_DPR_THRESHOLD;
    this.maxDpr = this.isSoftwareGl ? FALLBACK_MIN_DPR : Math.min(MAX_DPR_CAP, Math.max(FALLBACK_MIN_DPR, safeDpr));
    if (this.current > this.maxDpr) {
      this.current = this.maxDpr; this.slowFrames = 0; this.overloadFrames = 0; this.fastFrames = 0; this.cooldown = 0;
    }
  }
}
