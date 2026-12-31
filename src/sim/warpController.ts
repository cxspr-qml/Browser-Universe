import { smoothstep } from './math';
import type { GalacticSample, WarpPhase, WarpSnapshot } from '../types/space';

export const WARP_DURATION = 3.0;
export const WARP_SPOOL_END = 0.8;
export const WARP_SWAP_TIME = 1.6;
export const WARP_TUNNEL_END = 2.2;

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Returns 1.0 during spool/tunnel, fades smoothly to 0 across arrive, and 0 when idle.
 */
export function evalWarpGravitySuppress(phase: WarpPhase, elapsed: number): number {
  if (phase === 'idle') return 0.0;
  if (phase === 'spool' || phase === 'tunnel') return 1.0;
  if (!Number.isFinite(elapsed)) return 1.0;
  return Math.max(0.0, Math.min(1.0, 1.0 - smootherstep(WARP_TUNNEL_END, WARP_DURATION, elapsed)));
}

export class WarpController {
  private phase: WarpPhase = 'idle';
  private elapsed = 0;
  private swapped = false;
  private targetGx = 0;
  private targetGy = 0;
  private targetGz = 0;

  readonly snapshot: WarpSnapshot = {
    phase: 'idle',
    progress: 0,
    elapsed: 0,
    fov: 60,
    warpPulse: 0,
    streakStrength: 0,
    flashAlpha: 0,
    targetGx: 0,
    targetGy: 0,
    targetGz: 0,
  };

  private readonly tickOut = { swapNow: false, snapshot: this.snapshot };

  isActive(): boolean {
    return this.phase !== 'idle';
  }

  getPhase(): WarpPhase {
    return this.phase;
  }

  trigger(
    currentGx: number,
    currentGy: number,
    currentGz: number,
    yaw: number,
    pitch: number,
    baseFov = 60,
    galactic?: GalacticSample
  ): boolean {
    if (this.phase !== 'idle') return false;
    // Step galactic coordinates in facing direction (guaranteed non-zero step)
    const fx = -Math.sin(yaw) * Math.cos(pitch);
    const fy = Math.sin(pitch);
    const fz = -Math.cos(yaw) * Math.cos(pitch);
    const voidScale = galactic ? 1 + Math.max(0, Math.min(1, galactic.voidFactor)) * 0.8 : 1;
    let sx = Math.round(fx * 2 * voidScale);
    let sy = Math.round(fy * 2.2 * voidScale);
    let sz = Math.round(fz * 2 * voidScale);
    if (sx === 0 && sy === 0 && sz === 0) sz = -1;

    this.targetGx = currentGx + sx;
    this.targetGy = currentGy + sy;
    this.targetGz = currentGz + sz;
    this.phase = 'spool';
    this.elapsed = 0;
    this.swapped = false;
    this.syncSnapshot(baseFov);
    return true;
  }

  /**
   * Advances warp timer. Returns { swapNow: true } once at t = 1.6 s peak flash.
   */
  update(dt: number, baseFov = 60): { swapNow: boolean; snapshot: WarpSnapshot } {
    let swapNow = false;
    if (this.phase === 'idle') {
      this.snapshot.phase = 'idle';
      this.snapshot.fov = baseFov;
      this.snapshot.warpPulse = 0;
      this.snapshot.streakStrength = 0;
      this.snapshot.flashAlpha = 0;
      this.tickOut.swapNow = false;
      return this.tickOut;
    }

    this.elapsed += Math.min(Math.max(dt, 0), 0.05);

    if (this.elapsed >= WARP_SWAP_TIME && !this.swapped) {
      this.swapped = true;
      swapNow = true;
    }

    if (this.elapsed < WARP_SPOOL_END) {
      this.phase = 'spool';
    } else if (this.elapsed < WARP_TUNNEL_END) {
      this.phase = 'tunnel';
    } else if (this.elapsed < WARP_DURATION) {
      this.phase = 'arrive';
    } else {
      this.phase = 'idle';
      this.elapsed = 0;
    }

    this.syncSnapshot(baseFov);
    this.tickOut.swapNow = swapNow;
    return this.tickOut;
  }

  private syncSnapshot(baseFov = 60): void {
    const t = this.elapsed;
    const s = this.snapshot;
    s.phase = this.phase;
    s.elapsed = t;
    s.progress = this.phase === 'idle' ? 0 : Math.min(1, t / WARP_DURATION);
    s.targetGx = this.targetGx;
    s.targetGy = this.targetGy;
    s.targetGz = this.targetGz;

    if (this.phase === 'idle') {
      s.fov = baseFov;
      s.warpPulse = 0;
      s.streakStrength = 0;
      s.flashAlpha = 0;
      return;
    }

    if (t < WARP_SPOOL_END) {
      const u = smoothstep(0, WARP_SPOOL_END, t);
      s.fov = baseFov + (72 - baseFov) * u;
      s.warpPulse = u * (0.72 + 0.28 * Math.sin(t * 22));
      s.streakStrength = u * 0.22;
      s.flashAlpha = 0;
    } else if (t < WARP_TUNNEL_END) {
      const u = (t - WARP_SPOOL_END) / (WARP_TUNNEL_END - WARP_SPOOL_END);
      s.fov = 72 + (98 - 72) * smoothstep(0, 0.72, u);
      s.warpPulse = 1.0;
      s.streakStrength = 0.22 + 0.78 * Math.sin(Math.min(1, u) * Math.PI * 0.5);
      // Lightweight radial flash peaking sharply at t = 1.6 s
      const flashDist = Math.abs(t - WARP_SWAP_TIME) / 0.45;
      s.flashAlpha = Math.max(0, 1 - flashDist * flashDist) * 0.96;
    } else {
      const u = smoothstep(WARP_TUNNEL_END, WARP_DURATION, t);
      s.fov = 98 + (baseFov - 98) * u;
      s.warpPulse = 1 - u;
      s.streakStrength = 1 - u;
      s.flashAlpha = 0;
    }
  }
}
