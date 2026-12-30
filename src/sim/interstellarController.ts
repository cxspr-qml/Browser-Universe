import type { GalacticSample, StarSystem } from '../types/space';
import {
  ARRIVAL_THROTTLE_MAX, AU_TO_U, EXPAND_DURATION_S,
  RIM_EXIT_MAX_AU, RIM_EXIT_MIN_AU, RIM_MIN_BETA, RIM_MIN_THROTTLE, SKIP_INTERVAL_S,
} from './constants';
import { smoothstep } from './math';
import { previewSystemAt, type SystemPreview } from './systemGen';

export type InterstellarPhase = 'in_system' | 'rim_exit' | 'interstellar_cruise' | 'system_expand';

export interface InterstellarSnapshot {
  phase: InterstellarPhase;
  rimBlend: number;
  cruiseElapsed: number;
  skipCount: number;
  expandU: number;
  ePos: number;
  eScale: number;
  swapSystemNow: boolean;
  rebuildStarfieldNow: boolean;
  rebuildLandmarksNow: boolean;
  approaching: SystemPreview;
  receding: SystemPreview;
}

const DEFAULT_BH_RGB: readonly [number, number, number] = [1.0, 0.82, 0.48];
const RIM_CRUISE_FADE_S = 2.5;
const CRUISE_SKIP_MIN_BETA = 0.72;
const MAX_FRAME_DT = 0.1;

function skipIntervalScale(galactic?: GalacticSample): number {
  if (!galactic) return 1;
  const density = Math.min(1, galactic.coreDensity * 0.98 + galactic.diskDensity * 0.25);
  const coreFactor = 1 - 0.45 * density;
  const voidBoost = 1 + 1.2 * Math.max(0, Math.min(1, galactic.voidFactor));
  return Math.max(0.55, Math.min(2.2, coreFactor * voidBoost));
}

function copyPreview(dst: SystemPreview, src: SystemPreview): void {
  dst.gx = src.gx; dst.gy = src.gy; dst.gz = src.gz; dst.seed = src.seed;
  dst.name = src.name; dst.badge = src.badge; dst.archetype = src.archetype;
  dst.coreColor[0] = src.coreColor[0]; dst.coreColor[1] = src.coreColor[1]; dst.coreColor[2] = src.coreColor[2];
}

function fillPreviewFromSystem(dst: SystemPreview, sys: StarSystem): void {
  dst.gx = sys.gx; dst.gy = sys.gy; dst.gz = sys.gz; dst.seed = sys.seed;
  dst.name = sys.name; dst.badge = sys.badge; dst.archetype = sys.archetype;
  const col = sys.stars.length > 0 ? sys.stars[0].coreColor : sys.blackHole ? sys.blackHole.colorA : DEFAULT_BH_RGB;
  dst.coreColor[0] = col[0]; dst.coreColor[1] = col[1]; dst.coreColor[2] = col[2];
}

const makeEmptyPreview = (): SystemPreview => ({
  gx: 0, gy: 0, gz: 0, seed: 0, name: '', badge: '', archetype: 'single', coreColor: [1, 1, 1],
});

export class InterstellarController {
  private phase: InterstellarPhase = 'in_system';
  private cruiseElapsed = 0;
  private skipTimer = 0;
  private skipCount = 0;
  private expandU = 1;
  private expandFrame = 0;
  private expandStartRim = 0;

  private readonly receding: SystemPreview = makeEmptyPreview();
  private readonly approaching: SystemPreview = makeEmptyPreview();

  readonly snapshot: InterstellarSnapshot = {
    phase: 'in_system', rimBlend: 0, cruiseElapsed: 0, skipCount: 0,
    expandU: 1, ePos: 1, eScale: 1,
    swapSystemNow: false, rebuildStarfieldNow: false, rebuildLandmarksNow: false,
    approaching: this.approaching, receding: this.receding,
  };

  reset(sys: StarSystem): void {
    this.phase = 'in_system';
    this.cruiseElapsed = 0;
    this.skipTimer = 0;
    this.skipCount = 0;
    this.expandU = 1;
    this.expandFrame = 0;
    this.expandStartRim = 0;
    fillPreviewFromSystem(this.receding, sys);
    copyPreview(this.approaching, this.receding);
    const s = this.snapshot;
    s.phase = 'in_system'; s.rimBlend = 0; s.cruiseElapsed = 0; s.skipCount = 0;
    s.expandU = 1; s.ePos = 1; s.eScale = 1;
    s.swapSystemNow = false; s.rebuildStarfieldNow = false; s.rebuildLandmarksNow = false;
  }

  getPhase(): InterstellarPhase {
    return this.phase;
  }

  private stepCoord(
    baseGx: number, baseGy: number, baseGz: number, fwdX: number, fwdZ: number, fwdY = 0
  ): void {
    const len = Math.hypot(fwdX, fwdY, fwdZ);
    const nx = len > 1e-4 ? fwdX / len : 0;
    const ny = len > 1e-4 ? fwdY / len : 0;
    const nz = len > 1e-4 ? fwdZ / len : -1;
    let sx = Math.round(nx * 2), sy = Math.round(ny * 2), sz = Math.round(nz * 2);
    if (sx === 0 && sy === 0 && sz === 0) sz = nz >= 0 ? 1 : -1;
    copyPreview(this.approaching, previewSystemAt(baseGx + sx, baseGy + sy, baseGz + sz));
  }

  update(
    dt: number, distFromOriginU: number, beta: number, throttle: number,
    fwdX: number, fwdZ: number, current: StarSystem, fwdY = 0, galactic?: GalacticSample
  ): InterstellarSnapshot {
    const safeDt = Math.min(Math.max(dt, 0), MAX_FRAME_DT);
    const rAU = distFromOriginU / AU_TO_U;
    const s = this.snapshot;
    s.swapSystemNow = false;
    s.rebuildStarfieldNow = false;
    s.rebuildLandmarksNow = false;

    if (this.phase === 'in_system') {
      if (rAU >= RIM_EXIT_MIN_AU && (beta >= RIM_MIN_BETA || throttle >= RIM_MIN_THROTTLE)) {
        this.phase = 'rim_exit';
        s.rimBlend = smoothstep(RIM_EXIT_MIN_AU, RIM_EXIT_MAX_AU, rAU);
      } else {
        s.rimBlend = 0;
      }
      s.ePos = 1; s.eScale = 1; s.expandU = 1;
    } else if (this.phase === 'rim_exit') {
      if (rAU >= RIM_EXIT_MAX_AU) {
        this.phase = 'interstellar_cruise';
        this.cruiseElapsed = 0; this.skipTimer = 0; this.skipCount = 0;
        fillPreviewFromSystem(this.receding, current);
        this.stepCoord(current.gx, current.gy, current.gz, fwdX, fwdZ, fwdY);
        s.rimBlend = 1; s.ePos = 0; s.eScale = 0; s.expandU = 0;
      } else if (rAU < RIM_EXIT_MIN_AU || (throttle < ARRIVAL_THROTTLE_MAX && beta < ARRIVAL_THROTTLE_MAX)) {
        this.phase = 'in_system';
        s.rimBlend = 0; s.ePos = 1; s.eScale = 1; s.expandU = 1;
      } else {
        s.rimBlend = smoothstep(RIM_EXIT_MIN_AU, RIM_EXIT_MAX_AU, rAU);
        s.ePos = 1; s.eScale = 1; s.expandU = 1;
      }
    } else if (this.phase === 'interstellar_cruise') {
      this.cruiseElapsed += safeDt;
      const cruiseRim = 1 - smoothstep(0, RIM_CRUISE_FADE_S, this.cruiseElapsed);
      if (throttle <= ARRIVAL_THROTTLE_MAX) {
        // Trigger system swap on frame 0 while the incoming system is collapsed at pinpoint scale.
        this.phase = 'system_expand';
        this.expandU = 0; this.expandFrame = 0;
        this.expandStartRim = cruiseRim;
        s.swapSystemNow = true;
        s.expandU = 0; s.ePos = 0; s.eScale = 0; s.rimBlend = cruiseRim;
      } else {
        if (throttle > ARRIVAL_THROTTLE_MAX && beta >= CRUISE_SKIP_MIN_BETA) {
          const interval = SKIP_INTERVAL_S * skipIntervalScale(galactic) * (0.99 / Math.max(0.5, beta));
          this.skipTimer += safeDt;
          if (this.skipTimer >= interval) {
            this.skipTimer -= interval;
            this.skipCount += 1;
            copyPreview(this.receding, this.approaching);
            this.stepCoord(this.receding.gx, this.receding.gy, this.receding.gz, fwdX, fwdZ, fwdY);
          }
        }
        s.rimBlend = cruiseRim; s.ePos = 0; s.eScale = 0; s.expandU = 0;
      }
    } else {
      // Stagger starfield and deep-sky landmark rebuilds across frames +1/+2 to avoid frame hitches.
      this.expandFrame += 1;
      this.expandU = Math.min(1, this.expandU + safeDt / EXPAND_DURATION_S);
      if (this.expandFrame === 1) s.rebuildStarfieldNow = true;
      if (this.expandFrame === 2) s.rebuildLandmarksNow = true;
      const u = this.expandU;
      s.expandU = u;
      s.ePos = 1 - Math.pow(1 - u, 3);
      s.eScale = smoothstep(0.06, 0.78, u);
      s.rimBlend = this.expandStartRim * (1 - u);
      if (u >= 1 && this.expandFrame >= 2) {
        this.phase = 'in_system';
        this.expandStartRim = 0;
        s.rimBlend = 0; s.expandU = 1; s.ePos = 1; s.eScale = 1;
      }
    }

    s.phase = this.phase;
    s.cruiseElapsed = this.cruiseElapsed;
    s.skipCount = this.skipCount;
    return s;
  }
}
