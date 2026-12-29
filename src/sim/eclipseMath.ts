import type { BlackHoleBody, MoonBody, PlanetBody, StarBody, StarClass, Vec3d } from '../types/space';
import { AU_TO_U } from './constants';
import { smoothstep } from './math';

export interface BodyScienceTelemetry {
  teqK: number;
  surfaceG: number;
  vEscKmS: number;
  spectralClass: string;
}

const STAR_TEFF_K: Record<StarClass, number> = {
  O: 34000, B: 18500, A: 8800, F: 6600, G: 5778, K: 4600, M: 3300,
};

const ALBEDO_BY_BIOME: Record<PlanetBody['biome'], number> = {
  scorched: 0.16, barren: 0.14, desert: 0.28, earthlike: 0.30, ice: 0.50, gas: 0.35, icegiant: 0.32,
};

const CGS_EARTH_G = 980.665;
const SUN_LOG_G = 4.44;
const SUN_VESC_KMS = 617.7;
const EARTH_VESC_KMS = 11.186;
const SPEED_OF_LIGHT_KMS = 299792;
const MIN_ECLIPSE_DIMMING = 0.18;
const _moonPos: Vec3d = { x: 0, y: 0, z: 0 };

function isStarBody(b: PlanetBody | StarBody | BlackHoleBody): b is StarBody { return 'cls' in b; }
function isBlackHoleBody(b: PlanetBody | StarBody | BlackHoleBody): b is BlackHoleBody { return 'discOuterR' in b; }

export function computeBodyScience(
  body: PlanetBody | StarBody | BlackHoleBody | null,
  star: StarBody | null,
): BodyScienceTelemetry {
  if (!body) return { teqK: 0, surfaceG: 0, vEscKmS: 0, spectralClass: '—' };

  if (isStarBody(body)) {
    const baseT = STAR_TEFF_K[body.cls] ?? 5778;
    const isCool = body.cls === 'F' || body.cls === 'G' || body.cls === 'K' || body.cls === 'M';
    const teqK = body.isGiant && isCool ? Math.round(baseT * 0.72) : baseT;
    const surfaceG = Math.pow(10, body.logG) / CGS_EARTH_G;
    const relR = Math.sqrt(Math.max(0.01, body.mass) * Math.pow(10, SUN_LOG_G - body.logG));
    const vEscKmS = SUN_VESC_KMS * Math.sqrt(Math.max(0.01, body.mass) / Math.max(0.01, relR));
    return { teqK, surfaceG, vEscKmS, spectralClass: body.isGiant ? `${body.cls}-GIANT` : `${body.cls}-STAR` };
  }

  if (isBlackHoleBody(body)) {
    return { teqK: 0, surfaceG: 0, vEscKmS: SPEED_OF_LIGHT_KMS, spectralClass: 'SINGULARITY' };
  }

  const aAU = Math.max(0.05, body.semiMajor / AU_TO_U);
  const lum = star ? Math.max(0.01, star.luminosity) : 1.0;
  const albedo = ALBEDO_BY_BIOME[body.biome] ?? 0.30;
  const teqK = Math.round(278.5 * Math.pow(1 - albedo, 0.25) * Math.pow(lum, 0.25) / Math.sqrt(aAU));
  const refR = body.biome === 'gas' ? 100 : body.biome === 'icegiant' ? 210 : body.biome === 'ice' ? 260 : 190;
  const rho = body.biome === 'gas' ? 0.24 : body.biome === 'icegiant' ? 0.30 : body.biome === 'ice' ? 0.36 : 1.0;
  const earthR = Math.max(0.2, body.radius / refR);
  return {
    teqK,
    surfaceG: earthR * rho,
    vEscKmS: EARTH_VESC_KMS * earthR * Math.sqrt(rho),
    spectralClass: body.biome.toUpperCase(),
  };
}

/**
 * Zero-GC ray-sphere eclipse dimming against the top-2 nearest moon occluders
 * along the segment from (px, py, pz) to the star. Returns [0.18, 1.0].
 */
export function computeEclipseDimming(
  px: number, py: number, pz: number, starX: number, starY: number, starZ: number,
  moons: readonly MoonBody[], simTime: number,
): number {
  const count = moons.length;
  if (count === 0) return 1.0;
  const rdx = starX - px;
  const rdy = starY - py;
  const rdz = starZ - pz;
  const rayLen = Math.hypot(rdx, rdy, rdz);
  if (rayLen <= 1e-4) return 1.0;
  const invLen = 1 / rayLen;
  const dx = rdx * invLen;
  const dy = rdy * invLen;
  const dz = rdz * invLen;

  let t1 = Infinity; let d1 = 1.0;
  let t2 = Infinity; let d2 = 1.0;
  for (let i = 0; i < count; i++) {
    moons[i].getPosition(simTime, _moonPos);
    const ox = _moonPos.x - px;
    const oy = _moonPos.y - py;
    const oz = _moonPos.z - pz;
    const t = ox * dx + oy * dy + oz * dz;
    if (t <= 0 || t >= rayLen) continue;
    const r = moons[i].radius;
    const perp = Math.hypot(ox - dx * t, oy - dy * t, oz - dz * t);
    if (perp >= r * 1.28) continue;
    const factor = MIN_ECLIPSE_DIMMING + (1.0 - MIN_ECLIPSE_DIMMING) * smoothstep(r * 0.72, r * 1.28, perp);
    if (t < t1) { t2 = t1; d2 = d1; t1 = t; d1 = factor; }
    else if (t < t2) { t2 = t; d2 = factor; }
  }
  return Math.max(MIN_ECLIPSE_DIMMING, d1 * d2);
}
