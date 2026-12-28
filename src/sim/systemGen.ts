import type {
  BlackHoleBody, KeplerElements, MoonBody, PlanetBiome, PlanetBody, PlanetKind,
  StarBody, StarSpec, StarSystem, SystemArchetype, Vec3d,
} from '../types/space';
import {
  AU_TO_U, BELT_CENTER_AU, BELT_INNER_AU, BELT_OUTER_AU, BELT_THICKNESS_U,
  BINARY_CLEARANCE_FACTOR, BINARY_SEPARATION_U, FROST_LINE_BASE_AU,
  R_STAR_DEFAULT_U, SOI_ORBIT_MULT, SOI_RADIUS_MULT, STAR_RADIUS_MAX_U, STAR_RADIUS_MIN_U,
} from './constants';
import { computeOrbitalOmega, evalBinaryOrbitRadii, evalCircularOrbit, evalCircularVelocity, evalKeplerOrbit, evalKeplerVelocity } from './orbits';
import { applyGiantPreset, getStarSpec, pickStarSpec } from './starCatalog';

type Palette = Pick<PlanetBody, 'primaryColor' | 'secondaryColor' | 'accentColor' | 'atmoColor' | 'atmoIntensity'>;
type RGB = [number, number, number];
const _mPPos: Vec3d = { x: 0, y: 0, z: 0 }, _mLPos: Vec3d = { x: 0, y: 0, z: 0 }, _heroPos: Vec3d = { x: 0, y: 0, z: 0 };
const _mPVel: Vec3d = { x: 0, y: 0, z: 0 }, _mLVel: Vec3d = { x: 0, y: 0, z: 0 };
const SYS_A = ['AU', 'VE', 'KE', 'SY', 'HE', 'OR', 'CA', 'LY', 'NO', 'TA', 'EL', 'DR', 'ZA', 'MY', 'IO', 'SE'];
const SYS_B = ['RE', 'LA', 'RO', 'NE', 'LI', 'RI', 'XO', 'VA', 'LU', 'TH', 'DO', 'MA', 'NI', 'CO'];
const SYS_C = ['IA', 'ON', 'IS', 'AR', 'OS', 'UM', 'EX', 'EN', 'AL', 'A'];
const PLANET_COUNT_CDF = [5, 14, 30, 56, 76, 88, 96, 100]; // 3..10 planets, median 6.
const MAX_ORBIT_AU = 34.5, clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const PALETTES: Record<PlanetBiome, [Palette, Palette]> = {
  scorched: [
    { primaryColor: [0.13, 0.11, 0.14], secondaryColor: [0.32, 0.14, 0.10], accentColor: [1.0, 0.44, 0.10], atmoColor: [1.0, 0.36, 0.10], atmoIntensity: 0.72 },
    { primaryColor: [0.16, 0.12, 0.13], secondaryColor: [0.38, 0.16, 0.09], accentColor: [1.0, 0.52, 0.14], atmoColor: [1.0, 0.40, 0.12], atmoIntensity: 0.68 },
  ],
  barren: [
    { primaryColor: [0.49, 0.48, 0.46], secondaryColor: [0.27, 0.27, 0.29], accentColor: [0.66, 0.64, 0.60], atmoColor: [0.58, 0.60, 0.64], atmoIntensity: 0.18 },
    { primaryColor: [0.54, 0.47, 0.41], secondaryColor: [0.30, 0.26, 0.24], accentColor: [0.72, 0.65, 0.58], atmoColor: [0.64, 0.58, 0.52], atmoIntensity: 0.16 },
  ],
  desert: [
    { primaryColor: [0.78, 0.44, 0.26], secondaryColor: [0.46, 0.24, 0.16], accentColor: [0.90, 0.72, 0.54], atmoColor: [0.86, 0.58, 0.36], atmoIntensity: 0.68 },
    { primaryColor: [0.76, 0.60, 0.38], secondaryColor: [0.48, 0.34, 0.22], accentColor: [0.92, 0.84, 0.68], atmoColor: [0.88, 0.72, 0.48], atmoIntensity: 0.62 },
  ],
  earthlike: [
    { primaryColor: [0.26, 0.50, 0.30], secondaryColor: [0.10, 0.28, 0.54], accentColor: [0.90, 0.94, 0.98], atmoColor: [0.38, 0.74, 1.0], atmoIntensity: 1.08 },
    { primaryColor: [0.30, 0.52, 0.34], secondaryColor: [0.12, 0.32, 0.56], accentColor: [0.92, 0.95, 0.98], atmoColor: [0.42, 0.78, 1.0], atmoIntensity: 1.06 },
  ],
  ice: [
    { primaryColor: [0.76, 0.87, 0.96], secondaryColor: [0.36, 0.54, 0.74], accentColor: [0.42, 0.86, 0.98], atmoColor: [0.56, 0.84, 1.0], atmoIntensity: 0.84 },
    { primaryColor: [0.72, 0.82, 0.92], secondaryColor: [0.30, 0.46, 0.66], accentColor: [0.56, 0.90, 1.0], atmoColor: [0.52, 0.80, 0.98], atmoIntensity: 0.80 },
  ],
  gas: [
    { primaryColor: [0.88, 0.72, 0.50], secondaryColor: [0.58, 0.34, 0.24], accentColor: [0.96, 0.89, 0.76], atmoColor: [0.94, 0.74, 0.48], atmoIntensity: 0.96 },
    { primaryColor: [0.72, 0.65, 0.55], secondaryColor: [0.38, 0.34, 0.32], accentColor: [0.89, 0.83, 0.73], atmoColor: [0.78, 0.72, 0.64], atmoIntensity: 0.90 },
  ],
  icegiant: [
    { primaryColor: [0.34, 0.74, 0.88], secondaryColor: [0.16, 0.38, 0.68], accentColor: [0.78, 0.94, 1.0], atmoColor: [0.38, 0.80, 0.98], atmoIntensity: 1.02 },
    { primaryColor: [0.50, 0.82, 0.84], secondaryColor: [0.22, 0.52, 0.66], accentColor: [0.86, 0.96, 0.98], atmoColor: [0.52, 0.86, 0.94], atmoIntensity: 0.96 },
  ],
};
const MOON_SPEC: Record<PlanetBiome, [number, number, number]> = {
  scorched: [0.05, 1, 1], barren: [0.18, 1, 1], desert: [0.28, 1, 1],
  earthlike: [0.55, 1, 1], ice: [0.35, 1, 1], gas: [0.88, 2, 4], icegiant: [0.78, 1, 4],
};
const KIND_MAP: Record<PlanetBiome, PlanetKind> = {
  scorched: 'lava', barren: 'rocky', desert: 'rocky', earthlike: 'rocky', ice: 'ice', gas: 'gas', icegiant: 'ice',
};

export function hashCoords(gx: number, gy: number, gz: number): number {
  let h = 0x811c9dc5;
  const parts = [gx | 0, gy | 0, gz | 0];
  for (let p = 0; p < 3; p++) {
    let v = parts[p];
    for (let b = 0; b < 4; b++) { h ^= v & 0xff; h = Math.imul(h, 0x01000193); v >>>= 8; }
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast zero-allocation PCG-style 2x32-bit PRNG using Math.imul (deterministic per seed).
function createRng(seed: number): () => number {
  let s0 = (seed ^ 0x9e3779b9) >>> 0;
  let s1 = (Math.imul(seed ^ 0x85ebca6b, 0xc2b2ae35) + 0x27d4eb2f) >>> 0;
  return () => {
    s0 = (s0 + 0x9e3779b9) >>> 0;
    s1 = (Math.imul(s1, 1664525) + 1013904223) >>> 0;
    let z = Math.imul(((s0 ^ (s1 >>> 7)) >>> 0) ^ (((s0 ^ (s1 >>> 7)) >>> 16)), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    const x = z ^ (z >>> 16), rot = (s1 >>> 27) & 31;
    return (((x >>> rot) | (x << (-rot & 31))) >>> 0) / 4294967296;
  };
}

const makeName = (rng: () => number): string =>
  `${SYS_A[Math.floor(rng() * SYS_A.length)]}${SYS_B[Math.floor(rng() * SYS_B.length)]}${SYS_C[Math.floor(rng() * SYS_C.length)]}`;

function pickBiome(aAU: number, hzIn: number, hzOut: number, frostAU: number, rng: () => number): PlanetBiome {
  const r = rng();
  if (aAU < hzIn) return r < 0.58 ? 'scorched' : r < 0.86 ? 'barren' : 'desert';
  if (aAU <= hzOut) {
    if (r < 0.18) return 'earthlike';
    if (r < 0.54) return 'desert';
    if (r < 0.80) return 'barren';
    return (aAU - hzIn) / Math.max(1e-4, hzOut - hzIn) < 0.5 ? 'scorched' : 'ice';
  }
  if (aAU < frostAU) return r < 0.42 ? 'desert' : r < 0.76 ? 'barren' : 'ice';
  return r < 0.46 ? 'gas' : r < 0.74 ? 'icegiant' : 'ice';
}

const pickPlanetRadius = (b: PlanetBiome, rng: () => number): number =>
  b === 'gas' ? 820 + rng() * 580 : b === 'icegiant' ? 600 + rng() * 450 : b === 'ice' ? 240 + rng() * 140 : 140 + rng() * 100;

function makeStar(
  id: string, name: string, spec: StarSpec, radius: number, mass: number,
  orbitRadius: number, theta0: number, omega: number, spinSpeed: number, seed: number
): StarBody {
  return {
    id, name, cls: spec.cls, radius, mass, soiRadius: radius * 4.5,
    luminosity: spec.luminosity, logG: spec.logG, isGiant: Boolean(spec.isGiant),
    coreColor: spec.coreRgb, coronaColor: spec.coronaRgb, lightColor: spec.lightRgb,
    orbitRadius, theta0, omega, inclination: 0, spinSpeed, seed,
    getPosition: (t, out) => (orbitRadius > 0 ? evalCircularOrbit(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
    getVelocity: (t, out) => (orbitRadius > 0 ? evalCircularVelocity(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
  };
}

function makePlanet(id: string, name: string, biome: PlanetBiome, elements: KeplerElements, rng: () => number): PlanetBody {
  const radius = pickPlanetRadius(biome, rng);
  const pal = PALETTES[biome][rng() < 0.56 ? 0 : 1];
  const isGiant = biome === 'gas' || biome === 'icegiant';
  const hasRing = biome === 'icegiant' ? rng() < 0.75 : biome === 'gas' ? rng() < 0.45 : false;
  const ring = hasRing
    ? {
        innerScale: 1.48, outerScale: 2.38,
        tiltX: Math.PI * 0.30 + (rng() - 0.5) * 0.16, tiltZ: (rng() - 0.5) * 0.25,
        colorA: (biome === 'icegiant' ? [0.76, 0.92, 1.0] : [0.96, 0.86, 0.70]) as RGB,
        colorB: (biome === 'icegiant' ? [0.34, 0.58, 0.78] : [0.58, 0.45, 0.36]) as RGB,
      }
    : undefined;
  const parentPos = (t: number, out: Vec3d): Vec3d => evalKeplerOrbit(elements, t, out);
  const parentVel = (t: number, out: Vec3d): Vec3d => evalKeplerVelocity(elements, t, out);
  const [mProb, mBase, mSpan] = MOON_SPEC[biome];
  const moonCount = rng() < mProb ? mBase + Math.floor(rng() * mSpan) : 0;
  const moons: MoonBody[] = [];
  const baseMoonOrbit = ring ? radius * (ring.outerScale + 0.55) : radius * 2.8;

  for (let m = 0; m < moonCount; m++) {
    const mR = isGiant ? 34 + rng() * 51 : 25 + rng() * 27;
    const mOrbit = baseMoonOrbit + m * radius * (1.15 + rng() * 0.45) + rng() * radius * 0.4;
    const mTheta = rng() * Math.PI * 2, mOmega = 0.025 / Math.pow(mOrbit / 320, 1.5), mInc = (rng() - 0.5) * 0.22;
    moons.push({
      id: `${id}-m${m}`, name: `${name} ${m + 1}`, parentId: id, radius: mR, soiRadius: mR * 4.5,
      orbitRadius: mOrbit, theta0: mTheta, omega: mOmega, inclination: mInc,
      colorA: [0.64 + rng() * 0.20, 0.62 + rng() * 0.20, 0.60 + rng() * 0.20], colorB: [0.32, 0.34, 0.40], seed: rng() * 100,
      getPosition: (t, out) => {
        parentPos(t, _mPPos); evalCircularOrbit(mOrbit, mTheta, mOmega, mInc, 0, t, _mLPos);
        out.x = _mPPos.x + _mLPos.x; out.y = _mPPos.y + _mLPos.y; out.z = _mPPos.z + _mLPos.z; return out;
      },
      getVelocity: (t, out) => {
        parentVel(t, _mPVel); evalCircularVelocity(mOrbit, mTheta, mOmega, mInc, 0, t, _mLVel);
        out.x = _mPVel.x + _mLVel.x; out.y = _mPVel.y + _mLVel.y; out.z = _mPVel.z + _mLVel.z; return out;
      },
    });
  }

  return {
    id, name, kind: KIND_MAP[biome], biome, radius,
    mass: radius * radius * radius * (isGiant ? 0.55 : 0.9),
    soiRadius: Math.max(SOI_RADIUS_MULT * radius, SOI_ORBIT_MULT * elements.semiMajor),
    ...elements, spinSpeed: 0.015 + rng() * 0.025, axialTilt: (rng() - 0.5) * 0.45, ...pal,
    ring, moons, seed: rng() * 100, getPosition: parentPos, getVelocity: parentVel,
  };
}

// Hybrid Titius-Bode + log-normal orbital spacing clamped inside [minClearanceAU, MAX_ORBIT_AU].
function sampleOrbitAUs(count: number, minClearanceAU: number, hzScale: number, rng: () => number): number[] {
  const raw: number[] = [];
  let cur = Math.max(minClearanceAU, (0.28 + rng() * 0.18) * Math.pow(hzScale, 0.55));
  raw.push(cur);
  for (let i = 1; i < count; i++) {
    cur *= clamp((1.54 + rng() * 0.36) * Math.exp((rng() - 0.5) * 0.16), 1.38, 2.18);
    raw.push(cur);
  }
  const last = raw[raw.length - 1];
  if (last <= MAX_ORBIT_AU) return raw;
  const start = raw[0], logStart = Math.log(start);
  const scale = Math.max(0.25, Math.log(MAX_ORBIT_AU) - logStart) / Math.max(1e-4, Math.log(last) - logStart);
  return raw.map((a, idx) => (idx === 0 ? start : Math.exp(logStart + (Math.log(a) - logStart) * scale)));
}

export function generateSystemFromCoords(gx: number, gy: number, gz: number, typeOverride?: SystemArchetype): StarSystem {
  const sys = generateSystem(hashCoords(gx, gy, gz), typeOverride);
  sys.gx = gx; sys.gy = gy; sys.gz = gz;
  return sys;
}

export function generateSystem(seed: number, typeOverride?: SystemArchetype): StarSystem {
  const rng = createRng(seed);
  const roll = rng();
  const archetype: SystemArchetype = typeOverride ?? (roll < 0.78 ? 'single' : roll < 0.92 ? 'binary' : 'blackhole');
  const sysName = makeName(rng);
  const stars: StarBody[] = [];
  let blackHole: BlackHoleBody | null = null;
  let badge = '', massScale = 1.0, totalLum = 1.0;

  if (archetype === 'single') {
    const baseSpec = pickStarSpec(rng());
    const spec = rng() < 0.07 ? applyGiantPreset(baseSpec) : baseSpec;
    const r = clamp(R_STAR_DEFAULT_U * spec.radiusScale * (0.94 + rng() * 0.12), STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U);
    stars.push(makeStar('star-a', `${sysName} A`, spec, r, spec.massScale, 0, 0, 0, 0.015 + rng() * 0.02, rng() * 100));
    totalLum = spec.luminosity; badge = spec.isGiant ? `${spec.cls}-GIANT` : `${spec.cls}-STAR`;
  } else if (archetype === 'binary') {
    const pairs: [StarBody['cls'], StarBody['cls']][] = [['B', 'K'], ['A', 'M'], ['O', 'G'], ['F', 'K']];
    const [clsA, clsB] = pairs[Math.floor(rng() * pairs.length)];
    const specA = getStarSpec(clsA), specB = getStarSpec(clsB);
    // Cap binary radii so photospheres keep clear separation inside BINARY_SEPARATION_U.
    const rA = clamp(R_STAR_DEFAULT_U * specA.radiusScale * 0.82, STAR_RADIUS_MIN_U, 6200);
    const rB = clamp(R_STAR_DEFAULT_U * specB.radiusScale * 0.78, STAR_RADIUS_MIN_U, Math.max(STAR_RADIUS_MIN_U, BINARY_SEPARATION_U * 0.78 - rA));
    const mA = clamp(specA.massScale, 0.5, 3.2) * (0.92 + rng() * 0.16), mB = clamp(specB.massScale, 0.25, 1.8) * (0.92 + rng() * 0.16);
    massScale = (mA + mB) / 1.5; totalLum = specA.luminosity + specB.luminosity;
    const { rA: orbA, rB: orbB } = evalBinaryOrbitRadii(BINARY_SEPARATION_U, mA, mB);
    const omegaBin = computeOrbitalOmega(BINARY_SEPARATION_U, massScale) * 0.18, thetaBin = 0.25 + rng() * 0.5;
    stars.push(makeStar('star-a', `${sysName} A`, specA, rA, mA, orbA, thetaBin, omegaBin, 0.018 + rng() * 0.02, rng() * 100));
    stars.push(makeStar('star-b', `${sysName} B`, specB, rB, mB, orbB, thetaBin + Math.PI, omegaBin, 0.022 + rng() * 0.02, rng() * 100));
    badge = 'BINARY';
  } else {
    const bhRadius = 850 + Math.round(rng() * 350);
    blackHole = {
      id: 'bh-core', name: `${sysName} SINGULARITY`, radius: bhRadius,
      soiRadius: Math.max(SOI_RADIUS_MULT * bhRadius, 4800), mass: 14.0,
      discInnerR: Math.round(bhRadius * 1.65), discOuterR: Math.round(bhRadius * 4.95), tiltX: 0.38, tiltZ: -0.18,
      colorA: [1.0, 0.82, 0.48], colorB: [0.95, 0.40, 0.16], seed: rng() * 100,
      getPosition: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
      getVelocity: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
    };
    massScale = 1.65; totalLum = 0.65; badge = 'SINGULARITY';
  }

  const rFrostAU = clamp(FROST_LINE_BASE_AU * Math.sqrt(totalLum), 0.75, 7.5);
  const hzScale = rFrostAU / FROST_LINE_BASE_AU;
  const starClearanceU = archetype === 'binary'
    ? BINARY_CLEARANCE_FACTOR * BINARY_SEPARATION_U
    : archetype === 'single' ? stars[0].radius * 4.5 : blackHole!.radius * 5.0;
  const minClearanceAU = starClearanceU / AU_TO_U;
  const cntRoll = rng() * 100;
  const planetCount = 3 + Math.max(0, PLANET_COUNT_CDF.findIndex((c) => cntRoll < c));
  const planets = sampleOrbitAUs(planetCount, minClearanceAU, hzScale, rng).map((aAU, i) => {
    const semiMajor = Math.max(aAU * AU_TO_U, starClearanceU);
    const biome = pickBiome(aAU, 0.95 * hzScale, 1.37 * hzScale, rFrostAU, rng);
    const elements: KeplerElements = {
      semiMajor, eccentricity: 0.005 + rng() * 0.055, inclination: ((rng() - 0.5) * 9 * Math.PI) / 180,
      ascNode: rng() * Math.PI * 2, argPeriapsis: rng() * Math.PI * 2,
      meanAnomaly0: i === 0 ? 0.18 + rng() * 0.4 : rng() * Math.PI * 2,
      omega: computeOrbitalOmega(semiMajor, massScale),
    };
    return makePlanet(`p-${i}`, `${sysName} ${i + 1}`, biome, elements, rng);
  });

  // Prefer an inner terrestrial/ice world near the habitable zone so star & crescent read clearly.
  const targetAU = clamp(1.37 * hzScale * 0.85, minClearanceAU, 2.5);
  let hero = planets[0], bestDist = Infinity;
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i];
    if (p.biome === 'gas' || p.biome === 'icegiant') continue;
    const d = Math.abs(p.semiMajor / AU_TO_U - targetAU);
    if (d < bestDist) { bestDist = d; hero = p; }
  }

  hero.getPosition(0, _heroPos);
  const distHero = Math.max(1, Math.hypot(_heroPos.x, _heroPos.y, _heroPos.z));
  const dirX = _heroPos.x / distHero, dirY = _heroPos.y / distHero, dirZ = _heroPos.z / distHero;
  const tanLen = Math.hypot(dirX, dirZ);
  const tanX = tanLen > 1e-4 ? -dirZ / tanLen : 1, tanZ = tanLen > 1e-4 ? dirX / tanLen : 0;
  // Frame upscaled hero radius as a lit crescent clearing the portrait MFD bezel (~26 deg separation).
  const backOffset = hero.radius * (hero.radius > 450 ? 6.2 : 7.8) + 140;
  const sideOffset = backOffset * Math.tan((21.5 * Math.PI) / 180), elevOffset = backOffset * Math.tan((16.0 * Math.PI) / 180);
  const spawnPos: Vec3d = {
    x: _heroPos.x + dirX * backOffset + tanX * sideOffset,
    y: _heroPos.y + dirY * backOffset + elevOffset,
    z: _heroPos.z + dirZ * backOffset + tanZ * sideOffset,
  };
  const hLen = Math.max(1, Math.hypot(_heroPos.x - spawnPos.x, _heroPos.y - spawnPos.y, _heroPos.z - spawnPos.z));
  const sLen = Math.max(1, Math.hypot(-spawnPos.x, -spawnPos.y, -spawnPos.z));
  const lx = ((_heroPos.x - spawnPos.x) / hLen) * 0.5 + (-spawnPos.x / sLen) * 0.5;
  const ly = ((_heroPos.y - spawnPos.y) / hLen) * 0.5 + (-spawnPos.y / sLen) * 0.5 - 0.20;
  const lz = ((_heroPos.z - spawnPos.z) / hLen) * 0.5 + (-spawnPos.z / sLen) * 0.5;

  return {
    gx: 0, gy: 0, gz: 0, seed, name: sysName, archetype, badge, stars, blackHole, planets,
    belt: {
      innerR: BELT_INNER_AU * AU_TO_U, outerR: BELT_OUTER_AU * AU_TO_U, thickness: BELT_THICKNESS_U,
      count: 1600, spinSpeed: computeOrbitalOmega(BELT_CENTER_AU * AU_TO_U, massScale), seed: rng() * 100,
    },
    heroPlanetId: hero.id, spawnPos,
    spawnYaw: Math.atan2(-lx, -lz), spawnPitch: Math.atan2(ly, Math.max(1e-6, Math.hypot(lx, lz))),
  };
}
