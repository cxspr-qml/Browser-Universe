import { GAS_DIVE_FLOOR_RATIO } from './constants';
import { smoothstep } from './math';
import type { PlanetBiome, PlanetKind, SurfacePhase } from '../types/space';

export interface PhaseResult {
  phase: SurfacePhase;
  depth01: number;
  atmo01: number;
  storm01: number;
  core01: number;
  isGasDive: boolean;
}

export function createPhaseResult(): PhaseResult {
  return {
    phase: 'orbit',
    depth01: 0,
    atmo01: 0,
    storm01: 0,
    core01: 0,
    isGasDive: false,
  };
}

// Evaluates the zero-GC altitude phase machine for gas/ice giant dives and solid landings.
export function evalSurfacePhase(
  kind: PlanetKind,
  biome: PlanetBiome,
  alt: number,
  radius: number,
  out: PhaseResult
): PhaseResult {
  const safeR = Math.max(1, Number.isFinite(radius) ? radius : 1);
  const rawAlt = Number.isFinite(alt) ? alt : safeR;
  const isGasDive = biome === 'gas' || biome === 'icegiant' || kind === 'gas';
  out.isGasDive = isGasDive;

  if (isGasDive) {
    const distRatio = Math.max(GAS_DIVE_FLOOR_RATIO, 1 + rawAlt / safeR);
    if (distRatio >= 1.15) {
      out.phase = 'orbit';
      out.depth01 = 0;
      out.atmo01 = 0;
      out.storm01 = 0;
      out.core01 = 0;
      return out;
    }

    if (distRatio >= 0.90) {
      out.phase = 'entry';
    } else if (distRatio >= 0.62) {
      out.phase = 'upperAtmo';
    } else if (distRatio >= 0.22) {
      out.phase = 'stormDeck';
    } else {
      out.phase = 'deepCore';
    }

    out.depth01 = 1 - smoothstep(GAS_DIVE_FLOOR_RATIO, 1.15, distRatio);
    out.atmo01 = 1 - smoothstep(0.65, 1.15, distRatio);
    out.storm01 = 1 - smoothstep(0.28, 0.72, distRatio);
    out.core01 = 1 - smoothstep(GAS_DIVE_FLOOR_RATIO, 0.24, distRatio);
    return out;
  }

  const safeAlt = Math.max(0, rawAlt);
  const ratio = Math.max(0, safeAlt / safeR);

  if (ratio >= 0.7) {
    out.phase = 'orbit';
    out.depth01 = 0;
    out.atmo01 = 0;
    out.storm01 = 0;
    out.core01 = 0;
    return out;
  }

  if (ratio >= 0.42) {
    out.phase = 'entry';
  } else if (ratio >= 0.16) {
    out.phase = 'upperAtmo';
  } else {
    out.phase = 'surface';
  }

  out.depth01 = 1 - smoothstep(0.0, 0.7, ratio);
  out.atmo01 = 1 - smoothstep(0.16, 0.7, ratio);
  out.storm01 = 0;
  out.core01 = 0;
  return out;
}
