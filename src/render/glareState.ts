import type { StarClass } from '../types/space';

export const ACES_FILMIC_GLSL = /* glsl */ `
vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
`;

export interface GlareState {
  eGlare: number;
  exposure: number;
  magLimit: number;
  veilStrength: number;
}

const DEFAULT_MAG_LIMIT = 6.5;
const MIN_MAG_LIMIT = -0.55;
const MAX_MAG_DROP = 7.1;

// Spectral glare multipliers calibrated so O/B close approaches wash out 95-99% of stars
// while cool M-dwarfs preserve noticeably more bright field stars.
const CLASS_GLARE_FACTOR: Record<StarClass, number> = {
  O: 2.4,
  B: 1.85,
  A: 1.35,
  F: 1.12,
  G: 1.0,
  K: 0.72,
  M: 0.42,
};

export function computeGlareState(
  distToStarCenter: number,
  starRadius: number,
  starLuminosity: number,
  starCls: StarClass | 'BH',
  viewDotStar: number,
  out: GlareState
): GlareState {
  if (starCls === 'BH' || starLuminosity <= 0) {
    out.eGlare = 0;
    out.exposure = 1.0;
    out.magLimit = DEFAULT_MAG_LIMIT;
    out.veilStrength = 0;
    return out;
  }

  const safeRadius = Math.max(1e-3, starRadius);
  const altitude = Math.max(0, (distToStarCenter - safeRadius) / safeRadius);
  const facing = Math.max(0, Math.min(1, viewDotStar));

  // Softened falloff tuned to stellar radii so 1 AU stays dark-sky rich while photosphere approaches glare hard.
  const proximity = 1 / (1 + Math.pow(altitude / 10.5, 1.35));
  const lumNorm = Math.min(4.0, Math.pow(Math.max(0.001, starLuminosity), 0.28));
  const effLum = CLASS_GLARE_FACTOR[starCls] * lumNorm;
  const dirBoost = 0.48 + 0.52 * (0.35 * facing + 0.65 * facing * facing * facing);

  const rawGlare = effLum * proximity * dirBoost * 1.45;
  const eGlare = rawGlare < 0.001 ? 0 : Math.min(1, 1 - Math.exp(-rawGlare));

  if (eGlare === 0) {
    out.eGlare = 0;
    out.exposure = 1.0;
    out.magLimit = DEFAULT_MAG_LIMIT;
    out.veilStrength = 0;
    return out;
  }

  const magDrop = MAX_MAG_DROP * Math.pow(eGlare, 0.72);
  out.eGlare = eGlare;
  out.magLimit = Math.max(MIN_MAG_LIMIT, Math.min(DEFAULT_MAG_LIMIT, DEFAULT_MAG_LIMIT - magDrop));
  out.exposure = Math.max(0.38, Math.min(1.0, 1.0 - 0.58 * eGlare));
  out.veilStrength = eGlare * (0.35 + 0.65 * facing * facing);
  return out;
}
