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
  const safeAlt = Number.isFinite(alt) ? Math.max(0, alt) : safeR;
  const ratio = Math.max(0, safeAlt / safeR);
  const isGasDive = biome === 'gas' || biome === 'icegiant' || kind === 'gas';
  out.isGasDive = isGasDive;

  if (isGasDive) {
    if (ratio >= 0.85) {
      out.phase = 'orbit';
      out.depth01 = 0;
      out.atmo01 = 0;
      out.storm01 = 0;
      out.core01 = 0;
      return out;
    }

    if (ratio >= 0.55) {
      out.phase = 'entry';
    } else if (ratio >= 0.3) {
      out.phase = 'upperAtmo';
    } else if (ratio >= 0.1) {
      out.phase = 'stormDeck';
    } else {
      out.phase = 'deepCore';
    }

    out.depth01 = 1 - smoothstep(0.0, 0.85, ratio);
    out.atmo01 = 1 - smoothstep(0.3, 0.85, ratio);
    out.storm01 = 1 - smoothstep(0.1, 0.34, ratio);
    out.core01 = 1 - smoothstep(0.02, 0.12, ratio);
    return out;
  }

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
