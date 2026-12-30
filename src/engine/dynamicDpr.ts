const FALLBACK_MIN_DPR = 1.0;
const HIGH_DPR_THRESHOLD = 2.0;
const MAX_DPR_CAP = 1.5;
const MOBILE_DPR_CAP = 1.25;
const MOBILE_MID_DPR = 1.15;
const SLOW_FRAME_MS = 16.8;
const MOBILE_SLOW_FRAME_MS = 15.8;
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

function isMobileOrHighDpr(deviceDpr: number): boolean {
  if (deviceDpr >= HIGH_DPR_THRESHOLD) return true;
  if (typeof window === 'undefined') return false;
  const w = window.innerWidth || 0;
  const h = window.innerHeight || 0;
  const portrait = w > 0 && h > 0 && w < h;
  const tabletOrPhone = w > 0 && h > 0 && Math.max(w, h) <= 1024;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return portrait || tabletOrPhone || coarse;
}

export class DynamicDprScaler {
  private readonly isSoftwareGl: boolean;
  private mobileOrHighDpr: boolean;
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
    this.mobileOrHighDpr = !isSoftwareGl && isMobileOrHighDpr(Math.max(readDeviceDpr(safeInitial), safeInitial));
    const cap = this.mobileOrHighDpr ? MOBILE_DPR_CAP : MAX_DPR_CAP;
    this.maxDpr = isSoftwareGl ? FALLBACK_MIN_DPR : Math.min(cap, Math.max(FALLBACK_MIN_DPR, safeInitial));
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
        const next = this.mobileOrHighDpr
          ? FALLBACK_MIN_DPR
          : Math.max(FALLBACK_MIN_DPR, Math.round((this.current - STEP_DOWN) * 100) / 100);
        if (next !== this.current) {
          this.current = next; this.slowFrames = 0; this.overloadFrames = 0; this.cooldown = DOWN_COOLDOWN_FRAMES;
          return next;
        }
      }
      return null;
    }
    if (this.overloadFrames > 0) this.overloadFrames--;

    const slowThreshold = this.mobileOrHighDpr ? MOBILE_SLOW_FRAME_MS : SLOW_FRAME_MS;
    if (this.avgMs > slowThreshold) {
      this.slowFrames++;
      this.fastFrames = 0;
      if (this.slowFrames >= SLOW_WINDOW_FRAMES && this.current > FALLBACK_MIN_DPR + 1e-4) {
        // Stepped mobile ramp (1.25 -> 1.15 -> 1.0) preserves HUD clarity before dropping to 1.0x.
        const next = this.mobileOrHighDpr
          ? (this.current > MOBILE_MID_DPR + 1e-4 ? MOBILE_MID_DPR : FALLBACK_MIN_DPR)
          : Math.max(FALLBACK_MIN_DPR, Math.round((this.current - STEP_DOWN) * 100) / 100);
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
    this.mobileOrHighDpr = !this.isSoftwareGl && isMobileOrHighDpr(Math.max(readDeviceDpr(safeDpr), safeDpr));
    const cap = this.mobileOrHighDpr ? MOBILE_DPR_CAP : MAX_DPR_CAP;
    this.maxDpr = this.isSoftwareGl ? FALLBACK_MIN_DPR : Math.min(cap, Math.max(FALLBACK_MIN_DPR, safeDpr));
    if (this.current > this.maxDpr) {
      this.current = this.maxDpr; this.slowFrames = 0; this.overloadFrames = 0; this.fastFrames = 0; this.cooldown = 0;
    }
  }
}
