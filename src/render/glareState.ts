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
  starWash?: number;
}

const DEFAULT_MAG_LIMIT = 6.5;
const MIN_MAG_LIMIT = -0.8;
const MAX_MAG_DROP = 7.3;

// Spectral glare multipliers keep O/B blazing farther out than K/M; close photosphere hover uses a hemisphere floor.
const CLASS_GLARE_FACTOR: Record<StarClass, number> = {
  O: 2.35,
  B: 1.85,
  A: 1.35,
  F: 1.12,
  G: 1.0,
  K: 0.78,
  M: 0.56,
};

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Computes ocular adaptation state from distance, stellar class/luminosity, and look angle.
 * `starWash` drives smooth eye-adaptation dimming across Milky Way, starfield, landmarks, and cockpit glass/struts.
 */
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
    out.starWash = 0;
    return out;
  }

  const safeRadius = Math.max(1e-3, starRadius);
  const altitude = Math.max(0, (distToStarCenter - safeRadius) / safeRadius);
  const facing = clamp01(viewDotStar);

  // Steep falloff keeps >= 1 AU star-rich while medium/close approaches ramp decisively.
  const proximity = 1 / (1 + Math.pow(altitude / 6.5, 1.85));
  const lumNorm = Math.min(3.5, Math.max(0.25, Math.pow(Math.max(0.001, starLuminosity), 0.25)));
  const effLum = CLASS_GLARE_FACTOR[starCls] * lumNorm;
  const facing2 = facing * facing;
  const facing3 = facing2 * facing;
  const dirBoost = 0.48 + 0.52 * (0.35 * facing + 0.65 * facing3);
  const distGlare = 1 - Math.exp(-effLum * proximity * dirBoost * 1.25);

  // Within h/R < 0.35 the photosphere fills 90-180 deg of sky, blinding optics regardless of class or look direction.
  const closeDome = 1 - smoothstep(0.35, 0.85, altitude);
  const classHemi = 0.93 + 0.07 * Math.min(1, CLASS_GLARE_FACTOR[starCls] / 1.35);
  const hemiGlare = closeDome * classHemi * (0.95 + 0.05 * facing);

  const rawMax = Math.max(distGlare, hemiGlare);
  const eGlare = rawMax < 0.001 ? 0 : Math.min(1, rawMax);

  // Smooth eye-adaptation wash reacts earlier along the forward sightline and saturates near the photosphere.
  const washProx = 1 / (1 + Math.pow(altitude / 10.0, 1.45));
  const washView = 0.22 + 0.78 * (facing2 * (0.4 + 0.6 * facing2));
  const rawWash = Math.max(1 - Math.exp(-effLum * washProx * washView * 1.15), closeDome * 0.96);
  const starWash = rawWash < 0.001 ? 0 : Math.min(1, rawWash);

  if (eGlare === 0) {
    out.eGlare = 0;
    out.exposure = 1.0;
    out.magLimit = DEFAULT_MAG_LIMIT;
    out.veilStrength = 0;
    out.starWash = starWash;
    return out;
  }

  const magDrop = MAX_MAG_DROP * Math.pow(eGlare, 0.72);
  out.eGlare = eGlare;
  out.magLimit = Math.max(MIN_MAG_LIMIT, Math.min(DEFAULT_MAG_LIMIT, DEFAULT_MAG_LIMIT - magDrop));
  out.exposure = Math.max(0.38, Math.min(1.0, 1.0 - 0.58 * eGlare));
  out.veilStrength = eGlare * (0.35 + 0.65 * facing2);
  out.starWash = starWash;
  return out;
}
