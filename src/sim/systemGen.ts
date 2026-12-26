import type { BlackHoleBody, KeplerElements, MoonBody, PlanetBody, PlanetKind, StarBody, StarSystem, SystemArchetype, Vec3d } from '../types/space';
import { AU_TO_U, BELT_CENTER_AU, BELT_INNER_AU, BELT_OUTER_AU, BELT_THICKNESS_U, BINARY_CLEARANCE_FACTOR, BINARY_SEPARATION_U, R_STAR_DEFAULT_U, SOI_ORBIT_MULT, SOI_RADIUS_MULT, SOLAR_AU_SLOTS } from './constants';
import { computeOrbitalOmega, evalBinaryOrbitRadii, evalCircularOrbit, evalCircularVelocity, evalKeplerOrbit, evalKeplerVelocity } from './orbits';
import { getStarSpec, pickStarSpec } from './starCatalog';

const _moonParentPos: Vec3d = { x: 0, y: 0, z: 0 };
const _moonLocalPos: Vec3d = { x: 0, y: 0, z: 0 };
const _moonParentVel: Vec3d = { x: 0, y: 0, z: 0 };
const _moonLocalVel: Vec3d = { x: 0, y: 0, z: 0 };
const _heroPos: Vec3d = { x: 0, y: 0, z: 0 };

const SYS_A = ['AU', 'VE', 'KE', 'SY', 'HE', 'OR', 'CA', 'LY', 'NO', 'TA', 'EL', 'DR', 'ZA', 'MY', 'IO', 'SE'];
const SYS_B = ['RE', 'LA', 'RO', 'NE', 'LI', 'RI', 'XO', 'VA', 'LU', 'TH', 'DO', 'MA', 'NI', 'CO'];
const SYS_C = ['IA', 'ON', 'IS', 'AR', 'OS', 'UM', 'EX', 'EN', 'AL', 'A'];

export function hashCoords(gx: number, gy: number, gz: number): number {
  let h = 0x811c9dc5;
  const parts = [gx | 0, gy | 0, gz | 0];
  for (let p = 0; p < 3; p++) {
    let v = parts[p];
    for (let b = 0; b < 4; b++) {
      h ^= v & 0xff;
      h = Math.imul(h, 0x01000193);
      v >>>= 8;
    }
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

function makeName(rng: () => number): string {
  return `${SYS_A[Math.floor(rng() * SYS_A.length)]}${SYS_B[Math.floor(rng() * SYS_B.length)]}${SYS_C[Math.floor(rng() * SYS_C.length)]}`;
}

type Palette = Pick<PlanetBody, 'primaryColor' | 'secondaryColor' | 'accentColor' | 'atmoColor' | 'atmoIntensity'>;

function planetPalette(kind: PlanetKind, rng: () => number): Palette {
  if (kind === 'rocky') {
    return rng() < 0.45
      ? { primaryColor: [0.76, 0.56, 0.36], secondaryColor: [0.22, 0.40, 0.56], accentColor: [0.22, 0.68, 0.68], atmoColor: [0.46, 0.80, 1.0], atmoIntensity: 1.08 }
      : { primaryColor: [0.64, 0.68, 0.52], secondaryColor: [0.24, 0.34, 0.46], accentColor: [0.34, 0.74, 0.76], atmoColor: [0.58, 0.88, 0.96], atmoIntensity: 1.02 };
  }
  if (kind === 'lava') return { primaryColor: [0.16, 0.14, 0.17], secondaryColor: [0.34, 0.20, 0.18], accentColor: [1.0, 0.46, 0.12], atmoColor: [1.0, 0.44, 0.16], atmoIntensity: 1.2 };
  if (kind === 'ice') return { primaryColor: [0.72, 0.86, 0.96], secondaryColor: [0.34, 0.52, 0.76], accentColor: [0.88, 0.96, 1.0], atmoColor: [0.52, 0.84, 1.0], atmoIntensity: 1.04 };
  return rng() < 0.6
    ? { primaryColor: [0.90, 0.74, 0.52], secondaryColor: [0.62, 0.34, 0.26], accentColor: [0.96, 0.88, 0.74], atmoColor: [0.96, 0.74, 0.46], atmoIntensity: 0.96 }
    : { primaryColor: [0.46, 0.74, 0.90], secondaryColor: [0.22, 0.38, 0.66], accentColor: [0.78, 0.92, 1.0], atmoColor: [0.48, 0.82, 1.0], atmoIntensity: 1.04 };
}

function makeStar(
  id: string, name: string, cls: StarBody['cls'], radius: number, mass: number,
  orbitRadius: number, theta0: number, omega: number, spinSpeed: number, seed: number
): StarBody {
  const spec = getStarSpec(cls);
  return {
    id, name, cls, radius, mass, soiRadius: radius * 4.5,
    coreColor: spec.coreRgb, coronaColor: spec.coronaRgb, lightColor: spec.lightRgb,
    orbitRadius, theta0, omega, inclination: 0, spinSpeed, seed,
    getPosition: (t, out) => (orbitRadius > 0 ? evalCircularOrbit(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
    getVelocity: (t, out) => (orbitRadius > 0 ? evalCircularVelocity(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
  };
}

function makePlanet(
  id: string, name: string, kind: PlanetKind, radius: number, elements: KeplerElements,
  rng: () => number, allowRings: boolean
): PlanetBody {
  const pal = planetPalette(kind, rng);
  const isGiant = kind === 'gas' || kind === 'ice';
  const moons: MoonBody[] = [];
  const moonCount = isGiant ? (rng() < 0.72 ? 1 + (rng() < 0.45 ? 1 : 0) : 0) : rng() < 0.3 ? 1 : 0;
  const parentPos = (t: number, out: Vec3d): Vec3d => evalKeplerOrbit(elements, t, out);
  const parentVel = (t: number, out: Vec3d): Vec3d => evalKeplerVelocity(elements, t, out);

  for (let m = 0; m < moonCount; m++) {
    const mR = Math.max(5.5, radius * (0.14 + rng() * 0.1));
    const mOrbit = radius * (2.6 + m * 1.45 + rng() * 0.5);
    const mTheta = rng() * Math.PI * 2;
    const mOmega = 0.025 / Math.pow(mOrbit / 120, 1.5);
    const mInc = (rng() - 0.5) * 0.22;
    moons.push({
      id: `${id}-m${m}`, name: `${name} ${m + 1}`, parentId: id, radius: mR, soiRadius: mR * 4.5,
      orbitRadius: mOrbit, theta0: mTheta, omega: mOmega, inclination: mInc,
      colorA: [0.68 + rng() * 0.18, 0.66 + rng() * 0.18, 0.64 + rng() * 0.18], colorB: [0.34, 0.36, 0.42], seed: rng() * 100,
      getPosition: (t, out) => {
        parentPos(t, _moonParentPos);
        evalCircularOrbit(mOrbit, mTheta, mOmega, mInc, 0, t, _moonLocalPos);
        out.x = _moonParentPos.x + _moonLocalPos.x; out.y = _moonParentPos.y + _moonLocalPos.y; out.z = _moonParentPos.z + _moonLocalPos.z;
        return out;
      },
      getVelocity: (t, out) => {
        parentVel(t, _moonParentVel);
        evalCircularVelocity(mOrbit, mTheta, mOmega, mInc, 0, t, _moonLocalVel);
        out.x = _moonParentVel.x + _moonLocalVel.x; out.y = _moonParentVel.y + _moonLocalVel.y; out.z = _moonParentVel.z + _moonLocalVel.z;
        return out;
      },
    });
  }

  return {
    id, name, kind, radius,
    mass: radius * radius * radius * (isGiant ? 0.55 : 0.9),
    soiRadius: Math.max(SOI_RADIUS_MULT * radius, SOI_ORBIT_MULT * elements.semiMajor),
    ...elements, spinSpeed: 0.015 + rng() * 0.025, axialTilt: (rng() - 0.5) * 0.45, ...pal,
    ring: allowRings && isGiant && rng() < 0.68
      ? {
          innerScale: 1.48, outerScale: 2.38,
          tiltX: Math.PI * 0.30 + (rng() - 0.5) * 0.16, tiltZ: (rng() - 0.5) * 0.25,
          colorA: kind === 'ice' ? [0.80, 0.92, 1.0] : [0.96, 0.86, 0.70],
          colorB: kind === 'ice' ? [0.40, 0.58, 0.76] : [0.58, 0.45, 0.36],
        }
      : undefined,
    moons, seed: rng() * 100, getPosition: parentPos, getVelocity: parentVel,
  };
}

// Guarantees 5..8 planets spanning inner rocky and outer giant AU bands.
function sampleAuSlotIndices(count: number, rng: () => number): number[] {
  const inner = [0, 1, 2, 3];
  const outer = [4, 5, 6, 7];
  const shuffle = (arr: number[]): void => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
  };
  shuffle(inner); shuffle(outer);
  const picked = [inner[0], inner[1], outer[0], outer[1]];
  const rest = [inner[2], inner[3], outer[2], outer[3]];
  shuffle(rest);
  for (let i = 0; picked.length < count && i < rest.length; i++) picked.push(rest[i]);
  picked.sort((a, b) => a - b);
  return picked;
}

export function generateSystemFromCoords(gx: number, gy: number, gz: number, typeOverride?: SystemArchetype): StarSystem {
  const sys = generateSystem(hashCoords(gx, gy, gz), typeOverride);
  sys.gx = gx; sys.gy = gy; sys.gz = gz;
  return sys;
}

export function generateSystem(seed: number, typeOverride?: SystemArchetype): StarSystem {
  const rng = mulberry32(seed);
  const roll = rng();
  const archetype: SystemArchetype = typeOverride ?? (roll < 0.78 ? 'single' : roll < 0.92 ? 'binary' : 'blackhole');
  const sysName = makeName(rng);
  const stars: StarBody[] = [];
  let blackHole: BlackHoleBody | null = null;
  let badge = '';
  let massScale = 1.0;

  if (archetype === 'single') {
    const spec = pickStarSpec(rng());
    const r = R_STAR_DEFAULT_U * (0.86 + rng() * 0.35);
    stars.push(makeStar('star-a', `${sysName} A`, spec.cls, r, 1.0, 0, 0, 0, 0.015 + rng() * 0.02, rng() * 100));
    badge = `${spec.cls}-STAR`;
  } else if (archetype === 'binary') {
    const pairs: [StarBody['cls'], StarBody['cls']][] = [['B', 'K'], ['A', 'M'], ['O', 'G'], ['F', 'K']];
    const [clsA, clsB] = pairs[Math.floor(rng() * pairs.length)];
    const rA = R_STAR_DEFAULT_U * (0.88 + rng() * 0.24);
    const rB = R_STAR_DEFAULT_U * (0.55 + rng() * 0.20);
    const mA = 1.35 + rng() * 0.45;
    const mB = 0.55 + rng() * 0.35;
    massScale = (mA + mB) / 1.5;
    const { rA: orbA, rB: orbB } = evalBinaryOrbitRadii(BINARY_SEPARATION_U, mA, mB);
    // Dampen close-binary angular rate so orbits stay stately instead of dizzying.
    const omegaBin = computeOrbitalOmega(BINARY_SEPARATION_U, massScale) * 0.18;
    const thetaBin = 0.25 + rng() * 0.5;
    stars.push(makeStar('star-a', `${sysName} A`, clsA, rA, mA, orbA, thetaBin, omegaBin, 0.018 + rng() * 0.02, rng() * 100));
    stars.push(makeStar('star-b', `${sysName} B`, clsB, rB, mB, orbB, thetaBin + Math.PI, omegaBin, 0.022 + rng() * 0.02, rng() * 100));
    badge = 'BINARY';
  } else {
    const bhRadius = 850;
    blackHole = {
      id: 'bh-core', name: `${sysName} SINGULARITY`, radius: bhRadius,
      soiRadius: Math.max(SOI_RADIUS_MULT * bhRadius, 4800), mass: 2.2,
      discInnerR: 1400, discOuterR: 4200, tiltX: 0.38, tiltZ: -0.18,
      colorA: [1.0, 0.82, 0.48], colorB: [0.95, 0.40, 0.16], seed: rng() * 100,
      getPosition: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
      getVelocity: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
    };
    massScale = 1.65;
    badge = 'SINGULARITY';
  }

  const slotIndices = sampleAuSlotIndices(5 + Math.floor(rng() * 4), rng);
  const minClearance = archetype === 'binary' ? BINARY_CLEARANCE_FACTOR * BINARY_SEPARATION_U : 0;
  const planets: PlanetBody[] = [];

  for (let i = 0; i < slotIndices.length; i++) {
    const slotIdx = slotIndices[i];
    const semiMajor = Math.max(SOLAR_AU_SLOTS[slotIdx] * (0.94 + rng() * 0.12) * AU_TO_U, minClearance);
    const kind: PlanetKind = slotIdx === 0 && archetype === 'single' && rng() < 0.42 ? 'lava' : slotIdx <= 3 ? 'rocky' : slotIdx <= 5 ? 'gas' : rng() < 0.7 ? 'ice' : 'gas';
    const radius = kind === 'gas' ? 68 + rng() * 32 : kind === 'ice' ? 42 + rng() * 18 : 22 + rng() * 14;
    const elements: KeplerElements = {
      semiMajor, eccentricity: 0.005 + rng() * 0.055, inclination: ((rng() - 0.5) * 9 * Math.PI) / 180,
      ascNode: rng() * Math.PI * 2, argPeriapsis: rng() * Math.PI * 2,
      meanAnomaly0: i === 0 ? 0.18 + rng() * 0.4 : rng() * Math.PI * 2,
      omega: computeOrbitalOmega(semiMajor, massScale),
    };
    planets.push(makePlanet(`p-${i}`, `${sysName} ${i + 1}`, kind, radius, elements, rng, kind === 'gas' || kind === 'ice'));
  }

  // Prefer the inner planet closest to 1 AU so the central star reads prominently at arrival.
  let hero = planets[0];
  let bestDist = Infinity;
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i];
    if (p.kind !== 'rocky' && p.kind !== 'lava') continue;
    const d = Math.abs(p.semiMajor - AU_TO_U);
    if (d < bestDist) { bestDist = d; hero = p; }
  }

  hero.getPosition(0, _heroPos);
  const distHero = Math.max(1, Math.hypot(_heroPos.x, _heroPos.y, _heroPos.z));
  const dirX = _heroPos.x / distHero; const dirY = _heroPos.y / distHero; const dirZ = _heroPos.z / distHero;
  const tanLen = Math.hypot(dirX, dirZ);
  const tanX = tanLen > 1e-4 ? -dirZ / tanLen : 1;
  const tanZ = tanLen > 1e-4 ? dirX / tanLen : 0;

  // Elevate and bias pitch upward so the sunlit crescent clears the portrait MFD bezel at ~26 deg separation.
  const backOffset = hero.radius * 6.0 + 255;
  const sideOffset = backOffset * Math.tan((21.5 * Math.PI) / 180);
  const elevOffset = backOffset * Math.tan((16.0 * Math.PI) / 180);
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
