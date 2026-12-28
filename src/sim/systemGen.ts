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
export interface SystemPreview {
  gx: number; gy: number; gz: number; seed: number;
  name: string; badge: string; archetype: SystemArchetype; coreColor: RGB;
}

const _mPPos: Vec3d = { x: 0, y: 0, z: 0 }, _mLPos: Vec3d = { x: 0, y: 0, z: 0 }, _heroPos: Vec3d = { x: 0, y: 0, z: 0 };
const _mPVel: Vec3d = { x: 0, y: 0, z: 0 }, _mLVel: Vec3d = { x: 0, y: 0, z: 0 };
const SYS_A = ['AU', 'VE', 'KE', 'SY', 'HE', 'OR', 'CA', 'LY', 'NO', 'TA', 'EL', 'DR', 'ZA', 'MY', 'IO', 'SE'];
const SYS_B = ['RE', 'LA', 'RO', 'NE', 'LI', 'RI', 'XO', 'VA', 'LU', 'TH', 'DO', 'MA', 'NI', 'CO'];
const SYS_C = ['IA', 'ON', 'IS', 'AR', 'OS', 'UM', 'EX', 'EN', 'AL', 'A'];
const BINARY_PAIRS: [StarBody['cls'], StarBody['cls']][] = [['B', 'K'], ['A', 'M'], ['O', 'G'], ['F', 'K']];
const BH_CORE_RGB: RGB = [1.0, 0.82, 0.48];
const PLANET_COUNT_CDF = [5, 14, 30, 56, 76, 88, 96, 100]; // 3..10 planets, median 6.
const MAX_ORBIT_AU = 34.5;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const pal = (primaryColor: RGB, secondaryColor: RGB, accentColor: RGB, atmoColor: RGB, atmoIntensity: number): Palette =>
  ({ primaryColor, secondaryColor, accentColor, atmoColor, atmoIntensity });
const PALETTES: Record<PlanetBiome, [Palette, Palette]> = {
  scorched: [pal([0.13, 0.11, 0.14], [0.32, 0.14, 0.10], [1.0, 0.44, 0.10], [1.0, 0.36, 0.10], 0.72), pal([0.16, 0.12, 0.13], [0.38, 0.16, 0.09], [1.0, 0.52, 0.14], [1.0, 0.40, 0.12], 0.68)],
  barren: [pal([0.49, 0.48, 0.46], [0.27, 0.27, 0.29], [0.66, 0.64, 0.60], [0.58, 0.60, 0.64], 0.18), pal([0.54, 0.47, 0.41], [0.30, 0.26, 0.24], [0.72, 0.65, 0.58], [0.64, 0.58, 0.52], 0.16)],
  desert: [pal([0.78, 0.44, 0.26], [0.46, 0.24, 0.16], [0.90, 0.72, 0.54], [0.86, 0.58, 0.36], 0.68), pal([0.76, 0.60, 0.38], [0.48, 0.34, 0.22], [0.92, 0.84, 0.68], [0.88, 0.72, 0.48], 0.62)],
  earthlike: [pal([0.26, 0.50, 0.30], [0.10, 0.28, 0.54], [0.90, 0.94, 0.98], [0.38, 0.74, 1.0], 1.08), pal([0.30, 0.52, 0.34], [0.12, 0.32, 0.56], [0.92, 0.95, 0.98], [0.42, 0.78, 1.0], 1.06)],
  ice: [pal([0.76, 0.87, 0.96], [0.36, 0.54, 0.74], [0.42, 0.86, 0.98], [0.56, 0.84, 1.0], 0.84), pal([0.72, 0.82, 0.92], [0.30, 0.46, 0.66], [0.56, 0.90, 1.0], [0.52, 0.80, 0.98], 0.80)],
  gas: [pal([0.88, 0.72, 0.50], [0.58, 0.34, 0.24], [0.96, 0.89, 0.76], [0.94, 0.74, 0.48], 0.96), pal([0.72, 0.65, 0.55], [0.38, 0.34, 0.32], [0.89, 0.83, 0.73], [0.78, 0.72, 0.64], 0.90)],
  icegiant: [pal([0.34, 0.74, 0.88], [0.16, 0.38, 0.68], [0.78, 0.94, 1.0], [0.38, 0.80, 0.98], 1.02), pal([0.50, 0.82, 0.84], [0.22, 0.52, 0.66], [0.86, 0.96, 0.98], [0.52, 0.86, 0.94], 0.96)],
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
  for (let i = 0; i < 3; i++) {
    let v = parts[i];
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
    let z = Math.imul(((s0 ^ (s1 >>> 7)) >>> 0) ^ ((s0 ^ (s1 >>> 7)) >>> 16), 0x85ebca6b) >>> 0;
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
  const radius = pickPlanetRadius(biome, rng), palette = PALETTES[biome][rng() < 0.56 ? 0 : 1];
  const isGiant = biome === 'gas' || biome === 'icegiant';
  const hasRing = biome === 'icegiant' ? rng() < 0.75 : biome === 'gas' ? rng() < 0.45 : false;
  const ring = hasRing ? {
    innerScale: 1.48, outerScale: 2.38, tiltX: Math.PI * 0.30 + (rng() - 0.5) * 0.16, tiltZ: (rng() - 0.5) * 0.25,
    colorA: (biome === 'icegiant' ? [0.76, 0.92, 1.0] : [0.96, 0.86, 0.70]) as RGB,
    colorB: (biome === 'icegiant' ? [0.34, 0.58, 0.78] : [0.58, 0.45, 0.36]) as RGB,
  } : undefined;
  const parentPos = (t: number, out: Vec3d): Vec3d => evalKeplerOrbit(elements, t, out);
  const parentVel = (t: number, out: Vec3d): Vec3d => evalKeplerVelocity(elements, t, out);
  const [mProb, mBase, mSpan] = MOON_SPEC[biome];
  const moonCount = rng() < mProb ? mBase + Math.floor(rng() * mSpan) : 0, moons: MoonBody[] = [];
  const baseMoonOrbit = ring ? radius * (ring.outerScale + 0.55) : radius * 2.8;
  for (let m = 0; m < moonCount; m++) {
    const mR = isGiant ? 34 + rng() * 51 : 25 + rng() * 27;
    const mOrbit = baseMoonOrbit + m * radius * (1.15 + rng() * 0.45) + rng() * radius * 0.4;
    const mTheta = rng() * Math.PI * 2, mOmega = 0.0025 / Math.pow(mOrbit / 320, 1.5), mInc = (rng() - 0.5) * 0.22;
    moons.push({
      id: `${id}-m${m}`, name: `${name} ${m + 1}`, parentId: id, radius: mR, soiRadius: mR * 4.5, orbitRadius: mOrbit, theta0: mTheta, omega: mOmega, inclination: mInc,
      colorA: [0.64 + rng() * 0.20, 0.62 + rng() * 0.20, 0.60 + rng() * 0.20], colorB: [0.32, 0.34, 0.40], seed: rng() * 100,
      getPosition: (t, out) => { parentPos(t, _mPPos); evalCircularOrbit(mOrbit, mTheta, mOmega, mInc, 0, t, _mLPos); out.x = _mPPos.x + _mLPos.x; out.y = _mPPos.y + _mLPos.y; out.z = _mPPos.z + _mLPos.z; return out; },
      getVelocity: (t, out) => { parentVel(t, _mPVel); evalCircularVelocity(mOrbit, mTheta, mOmega, mInc, 0, t, _mLVel); out.x = _mPVel.x + _mLVel.x; out.y = _mPVel.y + _mLVel.y; out.z = _mPVel.z + _mLVel.z; return out; },
    });
  }
  return {
    id, name, kind: KIND_MAP[biome], biome, radius, mass: radius * radius * radius * (isGiant ? 0.55 : 0.9),
    soiRadius: Math.max(SOI_RADIUS_MULT * radius, SOI_ORBIT_MULT * elements.semiMajor),
    ...elements, spinSpeed: 0.015 + rng() * 0.025, axialTilt: (rng() - 0.5) * 0.45, ...palette,
    ring, moons, seed: rng() * 100, getPosition: parentPos, getVelocity: parentVel,
  };
}

// Hybrid Titius-Bode + log-normal orbital spacing clamped inside [minClearanceAU, MAX_ORBIT_AU].
function sampleOrbitAUs(count: number, minClearanceAU: number, hzScale: number, rng: () => number): number[] {
  const raw: number[] = [Math.max(minClearanceAU, (0.28 + rng() * 0.18) * Math.pow(hzScale, 0.55))];
  for (let i = 1; i < count; i++) raw.push(raw[i - 1] * clamp((1.54 + rng() * 0.36) * Math.exp((rng() - 0.5) * 0.16), 1.38, 2.18));
  const last = raw[raw.length - 1];
  if (last <= MAX_ORBIT_AU) return raw;
  const start = raw[0], logStart = Math.log(start);
  const scale = Math.max(0.25, Math.log(MAX_ORBIT_AU) - logStart) / Math.max(1e-4, Math.log(last) - logStart);
  return raw.map((a, idx) => (idx === 0 ? start : Math.exp(logStart + (Math.log(a) - logStart) * scale)));
}

function rollHeader(rng: () => number, typeOverride?: SystemArchetype) {
  const roll = rng(), archetype: SystemArchetype = typeOverride ?? (roll < 0.78 ? 'single' : roll < 0.92 ? 'binary' : 'blackhole');
  const name = makeName(rng);
  if (archetype === 'single') {
    const baseSpec = pickStarSpec(rng()), specA = rng() < 0.07 ? applyGiantPreset(baseSpec) : baseSpec;
    return { archetype, name, badge: specA.isGiant ? `${specA.cls}-GIANT` : `${specA.cls}-STAR`, specA, specB: undefined, coreColor: specA.coreRgb };
  }
  if (archetype === 'binary') {
    const [clsA, clsB] = BINARY_PAIRS[Math.floor(rng() * BINARY_PAIRS.length)], specA = getStarSpec(clsA), specB = getStarSpec(clsB);
    return { archetype, name, badge: 'BINARY', specA, specB, coreColor: specA.coreRgb };
  }
  return { archetype, name, badge: 'SINGULARITY', specA: undefined, specB: undefined, coreColor: BH_CORE_RGB };
}

function pickSpawnHero(planets: PlanetBody[], targetAU: number, rng: () => number): { hero: PlanetBody; freeVista: boolean } {
  const roll = rng();
  const nearestInner = (): PlanetBody => {
    let best = planets[0], bestDist = Infinity;
    for (let i = 0; i < planets.length; i++) {
      const pl = planets[i];
      if (pl.biome === 'gas' || pl.biome === 'icegiant') continue;
      const d = Math.abs(pl.semiMajor / AU_TO_U - targetAU);
      if (d < bestDist) { bestDist = d; best = pl; }
    }
    return best;
  };
  if (roll < 0.45) return { hero: nearestInner(), freeVista: false };
  if (roll < 0.75) {
    const giants = planets.filter((pl) => pl.biome === 'gas' || pl.biome === 'icegiant');
    const rich = giants.filter((pl) => pl.ring && pl.moons.length > 0), nice = giants.filter((pl) => pl.ring || pl.moons.length > 0);
    const pool = rich.length ? rich : nice.length ? nice : giants;
    return { hero: pool.length ? pool[Math.floor(rng() * pool.length)] : nearestInner(), freeVista: false };
  }
  if (roll < 0.88) {
    const s = Math.floor(planets.length * 0.5);
    return { hero: planets[s + Math.floor(rng() * (planets.length - s))], freeVista: false };
  }
  return { hero: nearestInner(), freeVista: true };
}

export function previewSystemAt(gx: number, gy: number, gz: number): SystemPreview {
  const seed = hashCoords(gx, gy, gz), h = rollHeader(createRng(seed));
  return { gx, gy, gz, seed, name: h.name, badge: h.badge, archetype: h.archetype, coreColor: [h.coreColor[0], h.coreColor[1], h.coreColor[2]] };
}

export function generateSystemFromCoords(gx: number, gy: number, gz: number, typeOverride?: SystemArchetype): StarSystem {
  const sys = generateSystem(hashCoords(gx, gy, gz), typeOverride);
  sys.gx = gx; sys.gy = gy; sys.gz = gz;
  return sys;
}

export function generateSystem(seed: number, typeOverride?: SystemArchetype): StarSystem {
  const rng = createRng(seed), { archetype, name: sysName, badge, specA, specB } = rollHeader(rng, typeOverride);
  const stars: StarBody[] = [];
  let blackHole: BlackHoleBody | null = null, massScale = 1.0, totalLum = 1.0;
  if (archetype === 'single' && specA) {
    const r = clamp(R_STAR_DEFAULT_U * specA.radiusScale * (0.94 + rng() * 0.12), STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U);
    stars.push(makeStar('star-a', `${sysName} A`, specA, r, specA.massScale, 0, 0, 0, 0.015 + rng() * 0.02, rng() * 100));
    totalLum = specA.luminosity;
  } else if (archetype === 'binary' && specA && specB) {
    // Cap binary radii so photospheres keep clear separation inside BINARY_SEPARATION_U.
    const rA = clamp(R_STAR_DEFAULT_U * specA.radiusScale * 0.82, STAR_RADIUS_MIN_U, 6200);
    const rB = clamp(R_STAR_DEFAULT_U * specB.radiusScale * 0.78, STAR_RADIUS_MIN_U, Math.max(STAR_RADIUS_MIN_U, BINARY_SEPARATION_U * 0.78 - rA));
    const mA = clamp(specA.massScale, 0.5, 3.2) * (0.92 + rng() * 0.16), mB = clamp(specB.massScale, 0.25, 1.8) * (0.92 + rng() * 0.16);
    massScale = (mA + mB) / 1.5; totalLum = specA.luminosity + specB.luminosity;
    const { rA: orbA, rB: orbB } = evalBinaryOrbitRadii(BINARY_SEPARATION_U, mA, mB);
    const omegaBin = computeOrbitalOmega(BINARY_SEPARATION_U, massScale) * 0.18, thetaBin = 0.25 + rng() * 0.5;
    stars.push(makeStar('star-a', `${sysName} A`, specA, rA, mA, orbA, thetaBin, omegaBin, 0.018 + rng() * 0.02, rng() * 100));
    stars.push(makeStar('star-b', `${sysName} B`, specB, rB, mB, orbB, thetaBin + Math.PI, omegaBin, 0.022 + rng() * 0.02, rng() * 100));
  } else {
    const bhRadius = 850 + Math.round(rng() * 350);
    blackHole = {
      id: 'bh-core', name: `${sysName} SINGULARITY`, radius: bhRadius, soiRadius: Math.max(SOI_RADIUS_MULT * bhRadius, 4800),
      mass: 14.0, discInnerR: Math.round(bhRadius * 1.65), discOuterR: Math.round(bhRadius * 4.95), tiltX: 0.38, tiltZ: -0.18,
      colorA: BH_CORE_RGB, colorB: [0.95, 0.40, 0.16], seed: rng() * 100,
      getPosition: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out), getVelocity: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
    };
    massScale = 1.65; totalLum = 0.65;
  }

  const rFrostAU = clamp(FROST_LINE_BASE_AU * Math.sqrt(totalLum), 0.75, 7.5), hzScale = rFrostAU / FROST_LINE_BASE_AU;
  const starClearanceU = archetype === 'binary' ? BINARY_CLEARANCE_FACTOR * BINARY_SEPARATION_U : archetype === 'single' ? stars[0].radius * 4.5 : blackHole!.radius * 5.0;
  const minClearanceAU = starClearanceU / AU_TO_U, cntRoll = rng() * 100;
  const planetCount = 3 + Math.max(0, PLANET_COUNT_CDF.findIndex((c) => cntRoll < c));
  const planets = sampleOrbitAUs(planetCount, minClearanceAU, hzScale, rng).map((aAU, i) => {
    const semiMajor = Math.max(aAU * AU_TO_U, starClearanceU), biome = pickBiome(aAU, 0.95 * hzScale, 1.37 * hzScale, rFrostAU, rng);
    return makePlanet(`p-${i}`, `${sysName} ${i + 1}`, biome, {
      semiMajor, eccentricity: 0.005 + rng() * 0.055, inclination: ((rng() - 0.5) * 9 * Math.PI) / 180,
      ascNode: rng() * Math.PI * 2, argPeriapsis: rng() * Math.PI * 2,
      meanAnomaly0: i === 0 ? 0.18 + rng() * 0.4 : rng() * Math.PI * 2, omega: computeOrbitalOmega(semiMajor, massScale),
    }, rng);
  });

  const { hero, freeVista } = pickSpawnHero(planets, clamp(1.37 * hzScale * 0.85, minClearanceAU, 2.5), rng);
  const sideSign = rng() < 0.5 ? -1 : 1, sideRad = ((14 + rng() * 22) * Math.PI) / 180;
  const elevSign = rng() < 0.5 ? -1 : 1, elevRad = (elevSign * (6 + rng() * 18) * Math.PI) / 180;
  hero.getPosition(0, _heroPos);
  let spawnPos: Vec3d, lx: number, ly: number, lz: number;
  if (freeVista) {
    const vistaR = Math.max(starClearanceU * 1.45, AU_TO_U * (0.65 + rng() * 0.85) * Math.min(1.5, hzScale)), az = rng() * Math.PI * 2, cEl = Math.cos(elevRad);
    spawnPos = { x: Math.cos(az) * cEl * vistaR, y: Math.sin(elevRad) * vistaR, z: Math.sin(az) * cEl * vistaR };
    for (let i = 0; i < planets.length; i++) {
      planets[i].getPosition(0, _mPPos);
      const d = Math.hypot(spawnPos.x - _mPPos.x, spawnPos.y - _mPPos.y, spawnPos.z - _mPPos.z), safe = planets[i].radius * 5.0;
      if (d < safe) { const curR = Math.max(1, Math.hypot(spawnPos.x, spawnPos.y, spawnPos.z)), s = (curR + safe * 1.6) / curR; spawnPos.x *= s; spawnPos.y *= s; spawnPos.z *= s; }
    }
    const sLen = Math.max(1, Math.hypot(spawnPos.x, spawnPos.y, spawnPos.z)), hLen = Math.max(1, Math.hypot(_heroPos.x - spawnPos.x, _heroPos.y - spawnPos.y, _heroPos.z - spawnPos.z));
    lx = (-spawnPos.x / sLen) * 0.78 + ((_heroPos.x - spawnPos.x) / hLen) * 0.22;
    ly = (-spawnPos.y / sLen) * 0.78 + ((_heroPos.y - spawnPos.y) / hLen) * 0.22 - 0.12;
    lz = (-spawnPos.z / sLen) * 0.78 + ((_heroPos.z - spawnPos.z) / hLen) * 0.22;
  } else {
    const distHero = Math.max(1, Math.hypot(_heroPos.x, _heroPos.y, _heroPos.z));
    const dirX = _heroPos.x / distHero, dirY = _heroPos.y / distHero, dirZ = _heroPos.z / distHero;
    const tanLen = Math.hypot(dirX, dirZ), tanX = tanLen > 1e-4 ? -dirZ / tanLen : 1, tanZ = tanLen > 1e-4 ? dirX / tanLen : 0;
    // Clamp 3D spawn offset inside [ring-safe floor, 0.85 * SOI] so soiBlend > 0 on arrival.
    const minClear = hero.radius * 3.8 + 160, spawnDist = clamp(hero.radius * (hero.radius > 450 ? 6.8 : 8.2) + 160, minClear, Math.max(minClear, 0.85 * hero.soiRadius));
    const tanS = Math.tan(sideRad), tanE = Math.tan(elevRad), backOff = spawnDist / Math.hypot(1, tanS, tanE);
    const sideOff = backOff * tanS * sideSign, elevOff = backOff * tanE;
    spawnPos = { x: _heroPos.x + dirX * backOff + tanX * sideOff, y: _heroPos.y + dirY * backOff + elevOff, z: _heroPos.z + dirZ * backOff + tanZ * sideOff };
    const hLen = Math.max(1, Math.hypot(_heroPos.x - spawnPos.x, _heroPos.y - spawnPos.y, _heroPos.z - spawnPos.z)), sLen = Math.max(1, Math.hypot(-spawnPos.x, -spawnPos.y, -spawnPos.z));
    lx = ((_heroPos.x - spawnPos.x) / hLen) * 0.55 + (-spawnPos.x / sLen) * 0.45;
    ly = ((_heroPos.y - spawnPos.y) / hLen) * 0.55 + (-spawnPos.y / sLen) * 0.45 - 0.18;
    lz = ((_heroPos.z - spawnPos.z) / hLen) * 0.55 + (-spawnPos.z / sLen) * 0.45;
  }

  return {
    gx: 0, gy: 0, gz: 0, seed, name: sysName, archetype, badge, stars, blackHole, planets,
    belt: { innerR: BELT_INNER_AU * AU_TO_U, outerR: BELT_OUTER_AU * AU_TO_U, thickness: BELT_THICKNESS_U, count: 1600, spinSpeed: computeOrbitalOmega(BELT_CENTER_AU * AU_TO_U, massScale), seed: rng() * 100 },
    heroPlanetId: hero.id, spawnPos, spawnYaw: Math.atan2(-lx, -lz), spawnPitch: Math.atan2(ly, Math.max(1e-6, Math.hypot(lx, lz))),
  };
}
