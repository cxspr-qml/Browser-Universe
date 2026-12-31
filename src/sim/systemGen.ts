import type {
  BlackHoleBody, KeplerElements, MoonBody, PlanetBiome, PlanetBody,
  StarBody, StarSpec, StarSystem, SystemArchetype, Vec3d,
} from '../types/space';
import {
  AU_TO_U, BELT_CENTER_AU, BELT_INNER_AU, BELT_OUTER_AU, BELT_THICKNESS_U,
  BINARY_CLEARANCE_FACTOR, BINARY_SEPARATION_U, FROST_LINE_BASE_AU,
  R_STAR_DEFAULT_U, SOI_ORBIT_MULT, SOI_RADIUS_MULT, STAR_RADIUS_MAX_U, STAR_RADIUS_MIN_U,
  getBiomeCushionRatio,
} from './constants';
import { applyGalacticModulation } from './coreGen';
import { sampleGalacticField } from './galacticField';
import {
  computeOrbitalOmega, evalBinaryOrbitRadii, evalCircularOrbit,
  evalCircularVelocity, evalKeplerOrbit, evalKeplerVelocity,
} from './orbits';
import { applyGiantPreset, getStarSpec, pickStarSpec } from './starCatalog';
import {
  BH_CORE_RGB, BINARY_PAIRS, KIND_MAP, MAX_ORBIT_AU, MOON_SPEC, PALETTES,
  PLANET_COUNT_CDF, clamp, createRng, hashCoords, makeName, mulberry32,
  pickBiome, pickPlanetRadius, type RGB, type SystemPreview,
} from './systemData';
import { isFrozenSeedBankBox, rollBhVariant, rollWormholeForCoords } from './wormholeGen';

export { hashCoords, mulberry32, type SystemPreview };

const _mPPos: Vec3d = { x: 0, y: 0, z: 0 }, _mLPos: Vec3d = { x: 0, y: 0, z: 0 }, _heroPos: Vec3d = { x: 0, y: 0, z: 0 };
const _mPVel: Vec3d = { x: 0, y: 0, z: 0 }, _mLVel: Vec3d = { x: 0, y: 0, z: 0 };

function makeStar(
  id: string, name: string, spec: StarSpec, radius: number, mass: number,
  orbitRadius: number, theta0: number, omega: number, spinSpeed: number, seed: number
): StarBody {
  return {
    id, name, cls: spec.cls, radius, mass, soiRadius: radius * 4.5, luminosity: spec.luminosity, logG: spec.logG, isGiant: Boolean(spec.isGiant),
    coreColor: spec.coreRgb, coronaColor: spec.coronaRgb, lightColor: spec.lightRgb, orbitRadius, theta0, omega, inclination: 0, spinSpeed, seed,
    getPosition: (t, out) => (orbitRadius > 0 ? evalCircularOrbit(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
    getVelocity: (t, out) => (orbitRadius > 0 ? evalCircularVelocity(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
  };
}

function makePlanet(
  id: string, name: string, biome: PlanetBiome, elements: KeplerElements,
  minSemiMajorBase: number, massScale: number, rng: () => number
): PlanetBody {
  const radius = pickPlanetRadius(biome, rng), palette = PALETTES[biome][rng() < 0.56 ? 0 : 1];
  const semiMajor = Math.max(elements.semiMajor, minSemiMajorBase + radius);
  const el: KeplerElements = semiMajor === elements.semiMajor
    ? elements
    : { ...elements, semiMajor, omega: computeOrbitalOmega(semiMajor, massScale) };
  const isGiant = biome === 'gas' || biome === 'icegiant';
  const hasRing = biome === 'icegiant' ? rng() < 0.75 : biome === 'gas' ? rng() < 0.45 : false;
  const ring = hasRing ? {
    innerScale: 1.48, outerScale: 2.38, tiltX: Math.PI * 0.30 + (rng() - 0.5) * 0.16, tiltZ: (rng() - 0.5) * 0.25,
    colorA: (biome === 'icegiant' ? [0.76, 0.92, 1.0] : [0.96, 0.86, 0.70]) as RGB,
    colorB: (biome === 'icegiant' ? [0.34, 0.58, 0.78] : [0.58, 0.45, 0.36]) as RGB,
  } : undefined;
  const parentPos = (t: number, out: Vec3d): Vec3d => evalKeplerOrbit(el, t, out);
  const parentVel = (t: number, out: Vec3d): Vec3d => evalKeplerVelocity(el, t, out);
  const [mProb, mBase, mSpan] = MOON_SPEC[biome];
  const moonCount = rng() < mProb ? mBase + Math.floor(rng() * mSpan) : 0, moons: MoonBody[] = [];
  const baseMoonOrbit = ring ? radius * (ring.outerScale + 0.55) : radius * 2.8;
  for (let m = 0; m < moonCount; m++) {
    const rawMR = rng() < 0.35 ? 74 + rng() * 68 : 17 + rng() * 23;
    const mR = isGiant ? rawMR : Math.min(rawMR, radius * 0.35);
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
    soiRadius: Math.max(SOI_RADIUS_MULT * radius, SOI_ORBIT_MULT * el.semiMajor),
    ...el, spinSpeed: 0.015 + rng() * 0.025, axialTilt: (rng() - 0.5) * 0.45, ...palette,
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
  const roll = rng();
  const archetype: SystemArchetype = typeOverride ?? (roll < 0.8425 ? 'single' : roll < 0.9925 ? 'binary' : 'blackhole');
  const name = makeName(rng);
  if (archetype === 'single') {
    const baseSpec = pickStarSpec(rng()), specA = rng() < 0.07 ? applyGiantPreset(baseSpec) : baseSpec;
    return { archetype, name, badge: specA.isGiant ? `${specA.cls}-GIANT` : `${specA.cls}-STAR`, specA, specB: undefined, coreColor: specA.coreRgb };
  }
  if (archetype === 'binary') {
    const [clsA, clsB] = BINARY_PAIRS[Math.floor(rng() * BINARY_PAIRS.length)], specA = getStarSpec(clsA), specB = getStarSpec(clsB);
    return { archetype, name, badge: 'BINARY', specA, specB, coreColor: specA.coreRgb };
  }
  const bhBadge = typeOverride ? (rng() < 2 / 3 ? 'DORMANT BH' : 'X-RAY BH') : (roll < 0.9975 ? 'DORMANT BH' : 'X-RAY BH');
  return { archetype, name, badge: bhBadge, specA: undefined, specB: undefined, coreColor: BH_CORE_RGB };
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

function computeSafeArrivalR(archetype: SystemArchetype, stars: StarBody[], bh: BlackHoleBody | null, binarySep: number): number {
  if (bh) return Math.max(12.0 * bh.radius, 1.05 * bh.soiRadius);
  if (archetype === 'binary' && stars.length >= 2) return Math.max(10.2 * Math.max(stars[0].radius, stars[1].radius), 2.2 * binarySep);
  return stars.length > 0 ? Math.max(10.2 * stars[0].radius, 1.02 * stars[0].soiRadius) : 0;
}

export function generateSystemFromCoords(gx: number, gy: number, gz: number, typeOverride?: SystemArchetype): StarSystem {
  const seed = hashCoords(gx, gy, gz), sys = generateSystem(seed, typeOverride), galactic = sampleGalacticField(gx, gy, gz);
  sys.gx = gx; sys.gy = gy; sys.gz = gz; sys.galactic = galactic;
  const inSeedBank = isFrozenSeedBankBox(gx, gy, gz);
  if (!typeOverride && !inSeedBank) applyGalacticModulation(sys, galactic, createRng((seed ^ 0xa511e9b3) >>> 0), R_STAR_DEFAULT_U, STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U);
  if (!inSeedBank) {
    if (sys.blackHole && !sys.blackHole.variant) sys.blackHole.variant = rollBhVariant(gx, gy, gz, seed);
    sys.wormhole = rollWormholeForCoords(gx, gy, gz, seed);
    const insidePl = sys.planets.some((pl) => { pl.getPosition(0, _mPPos); return Math.hypot(sys.spawnPos.x - _mPPos.x, sys.spawnPos.y - _mPPos.y, sys.spawnPos.z - _mPPos.z) <= 0.75 * pl.soiRadius; });
    if (!insidePl) {
      const sep = sys.stars.length >= 2 ? sys.stars[0].orbitRadius + sys.stars[1].orbitRadius : 0;
      const minR = computeSafeArrivalR(sys.archetype, sys.stars, sys.blackHole, sep), curR = Math.hypot(sys.spawnPos.x, sys.spawnPos.y, sys.spawnPos.z);
      if (curR < minR) { const s = curR > 1e-4 ? minR / curR : 0; sys.spawnPos = s > 0 ? { x: sys.spawnPos.x * s, y: sys.spawnPos.y * s, z: sys.spawnPos.z * s } : { x: 0, y: minR * 0.18, z: minR }; }
    }
  }
  return sys;
}

export function generateSystem(seed: number, typeOverride?: SystemArchetype): StarSystem {
  const rng = createRng(seed), { archetype, name: sysName, badge, specA, specB } = rollHeader(rng, typeOverride);
  const stars: StarBody[] = [];
  let blackHole: BlackHoleBody | null = null, massScale = 1.0, totalLum = 1.0, binarySep = BINARY_SEPARATION_U;
  if (archetype === 'single' && specA) {
    const r = clamp(R_STAR_DEFAULT_U * specA.radiusScale * (0.94 + rng() * 0.12), STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U);
    stars.push(makeStar('star-a', `${sysName} A`, specA, r, specA.massScale, 0, 0, 0, 0.015 + rng() * 0.02, rng() * 100));
    totalLum = specA.luminosity;
  } else if (archetype === 'binary' && specA && specB) {
    // Cap binary radii so photospheres keep >= 2.4*(rA+rB) separation inside BINARY_SEPARATION_U.
    const rA = clamp(R_STAR_DEFAULT_U * specA.radiusScale * 0.82, STAR_RADIUS_MIN_U, 42000);
    const rB = clamp(R_STAR_DEFAULT_U * specB.radiusScale * 0.78, STAR_RADIUS_MIN_U, Math.max(STAR_RADIUS_MIN_U, BINARY_SEPARATION_U / 2.4 - rA));
    binarySep = Math.max(BINARY_SEPARATION_U, 2.4 * (rA + rB));
    const mA = clamp(specA.massScale, 0.5, 3.2) * (0.92 + rng() * 0.16), mB = clamp(specB.massScale, 0.25, 1.8) * (0.92 + rng() * 0.16);
    massScale = (mA + mB) / 1.5; totalLum = specA.luminosity + specB.luminosity;
    const { rA: orbA, rB: orbB } = evalBinaryOrbitRadii(binarySep, mA, mB);
    const omegaBin = computeOrbitalOmega(binarySep, massScale) * 0.18, thetaBin = 0.25 + rng() * 0.5;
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
  const starMaxR = archetype === 'binary'
    ? Math.max(stars[0].orbitRadius + stars[0].radius, stars[1].orbitRadius + stars[1].radius)
    : archetype === 'single' ? stars[0].radius : blackHole!.radius;
  const starClearanceU = archetype === 'binary'
    ? Math.max(BINARY_CLEARANCE_FACTOR * binarySep, starMaxR * 2.1)
    : archetype === 'single' ? Math.max(stars[0].radius * 4.5, starMaxR * 2.1) : blackHole!.radius * 5.0;
  const minClearanceAU = starClearanceU / AU_TO_U, cntRoll = rng() * 100;
  const planetCount = 3 + Math.max(0, PLANET_COUNT_CDF.findIndex((c) => cntRoll < c));
  const minSemiMajorBase = Math.max(starClearanceU, starMaxR * 2.1);
  const planets = sampleOrbitAUs(planetCount, minClearanceAU, hzScale, rng).map((aAU, i) => {
    const semiMajor = Math.max(aAU * AU_TO_U, minSemiMajorBase), biome = pickBiome(aAU, 0.95 * hzScale, 1.37 * hzScale, rFrostAU, rng);
    return makePlanet(`p-${i}`, `${sysName} ${i + 1}`, biome, {
      semiMajor, eccentricity: 0.005 + rng() * 0.055, inclination: ((rng() - 0.5) * 9 * Math.PI) / 180,
      ascNode: rng() * Math.PI * 2, argPeriapsis: rng() * Math.PI * 2,
      meanAnomaly0: i === 0 ? 0.18 + rng() * 0.4 : rng() * Math.PI * 2, omega: computeOrbitalOmega(semiMajor, massScale),
    }, minSemiMajorBase, massScale, rng);
  });
  for (let i = 1; i < planets.length; i++) {
    const prev = planets[i - 1], curr = planets[i];
    const clearOf = (pl: PlanetBody): number => {
      const mOut = pl.moons.length ? pl.moons[pl.moons.length - 1].orbitRadius + pl.moons[pl.moons.length - 1].radius : 0;
      return Math.max(pl.radius * 1.5, pl.ring ? pl.radius * pl.ring.outerScale : 0, mOut);
    };
    const minA = (prev.semiMajor * (1 + prev.eccentricity) + clearOf(prev) + clearOf(curr)) / Math.max(0.5, 1 - curr.eccentricity);
    if (curr.semiMajor < minA) {
      curr.semiMajor = minA; curr.omega = computeOrbitalOmega(minA, massScale);
      curr.soiRadius = Math.max(SOI_RADIUS_MULT * curr.radius, SOI_ORBIT_MULT * minA);
      const el: KeplerElements = {
        semiMajor: minA, eccentricity: curr.eccentricity, inclination: curr.inclination,
        ascNode: curr.ascNode, argPeriapsis: curr.argPeriapsis, meanAnomaly0: curr.meanAnomaly0, omega: curr.omega,
      };
      const parentPos = (t: number, out: Vec3d): Vec3d => evalKeplerOrbit(el, t, out);
      const parentVel = (t: number, out: Vec3d): Vec3d => evalKeplerVelocity(el, t, out);
      curr.getPosition = parentPos; curr.getVelocity = parentVel;
      for (const m of curr.moons) {
        const { orbitRadius, theta0, omega, inclination } = m;
        m.getPosition = (t, out) => { parentPos(t, _mPPos); evalCircularOrbit(orbitRadius, theta0, omega, inclination, 0, t, _mLPos); out.x = _mPPos.x + _mLPos.x; out.y = _mPPos.y + _mLPos.y; out.z = _mPPos.z + _mLPos.z; return out; };
        m.getVelocity = (t, out) => { parentVel(t, _mPVel); evalCircularVelocity(orbitRadius, theta0, omega, inclination, 0, t, _mLVel); out.x = _mPVel.x + _mLVel.x; out.y = _mPVel.y + _mLVel.y; out.z = _mPVel.z + _mLVel.z; return out; };
      }
    }
  }

  const { hero, freeVista } = pickSpawnHero(planets, clamp(1.37 * hzScale * 0.85, minClearanceAU, 2.5), rng);
  const sideSign = rng() < 0.5 ? -1 : 1, sideRad = ((14 + rng() * 22) * Math.PI) / 180;
  const elevSign = rng() < 0.5 ? -1 : 1, elevRad = (elevSign * (6 + rng() * 18) * Math.PI) / 180;
  hero.getPosition(0, _heroPos);
  let spawnPos: Vec3d, lx: number, ly: number, lz: number;
  if (freeVista) {
    const safeArrR = computeSafeArrivalR(archetype, stars, blackHole, binarySep);
    const vistaR = Math.max(safeArrR, starClearanceU * 1.45, AU_TO_U * (0.65 + rng() * 0.85) * Math.min(1.5, hzScale)), az = rng() * Math.PI * 2, cEl = Math.cos(elevRad);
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
    // Clamp 3D spawn offset inside [biome/ring-safe floor, 0.72 * SOI] so soiBlend === 1.0 on arrival.
    const cushionClear = hero.radius * getBiomeCushionRatio(hero.biome) + 160;
    const ringClear = hero.ring ? hero.radius * (hero.ring.outerScale + 0.55) + 160 : 0;
    const minClear = Math.max(cushionClear, ringClear), maxSoi = Math.max(minClear, 0.72 * hero.soiRadius);
    const spawnDist = clamp(hero.radius * (hero.radius > 450 ? 6.8 : 8.2) + 160, minClear, maxSoi);
    const tanS = Math.tan(sideRad), tanE = Math.tan(elevRad), backOff = spawnDist / Math.hypot(1, tanS, tanE);
    const sideOff = backOff * tanS * sideSign, elevOff = backOff * tanE;
    let ox = dirX * backOff + tanX * sideOff, oy = dirY * backOff + elevOff, oz = dirZ * backOff + tanZ * sideOff;
    const oLen = Math.hypot(ox, oy, oz);
    if (oLen > maxSoi) { const k = maxSoi / oLen; ox *= k; oy *= k; oz *= k; }
    spawnPos = { x: _heroPos.x + ox, y: _heroPos.y + oy, z: _heroPos.z + oz };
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
