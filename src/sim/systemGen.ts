import { getStarSpec, pickStarSpec } from '../world/starCatalog';
import { computeOrbitalOmega, evalBinaryOrbitRadii, evalCircularOrbit, evalCircularVelocity } from './orbits';
import type {
  BlackHoleBody,
  MoonBody,
  PlanetBody,
  PlanetKind,
  StarBody,
  StarSystem,
  SystemArchetype,
  Vec3d,
} from './types';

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

const SYS_A = ['AU', 'VE', 'KE', 'SY', 'HE', 'OR', 'CA', 'LY', 'NO', 'TA', 'EL', 'DR', 'ZA', 'MY', 'IO', 'SE'];
const SYS_B = ['RE', 'LA', 'RO', 'NE', 'LI', 'RI', 'XO', 'VA', 'LU', 'TH', 'DO', 'MA', 'NI', 'CO'];
const SYS_C = ['IA', 'ON', 'IS', 'AR', 'OS', 'UM', 'EX', 'EN', 'AL', 'A'];

function makeName(rng: () => number): string {
  return `${SYS_A[Math.floor(rng() * SYS_A.length)]}${SYS_B[Math.floor(rng() * SYS_B.length)]}${SYS_C[Math.floor(rng() * SYS_C.length)]}`;
}

function planetPalette(kind: PlanetKind, rng: () => number) {
  if (kind === 'rocky') {
    const t = rng();
    return t < 0.45
      ? { primaryColor: [0.76, 0.56, 0.36] as [number, number, number], secondaryColor: [0.22, 0.40, 0.56] as [number, number, number], accentColor: [0.22, 0.68, 0.68] as [number, number, number], atmoColor: [0.46, 0.80, 1.0] as [number, number, number], atmoIntensity: 1.08 }
      : { primaryColor: [0.64, 0.68, 0.52] as [number, number, number], secondaryColor: [0.24, 0.34, 0.46] as [number, number, number], accentColor: [0.34, 0.74, 0.76] as [number, number, number], atmoColor: [0.58, 0.88, 0.96] as [number, number, number], atmoIntensity: 1.0 };
  }
  if (kind === 'lava') {
    return { primaryColor: [0.16, 0.14, 0.17] as [number, number, number], secondaryColor: [0.34, 0.20, 0.18] as [number, number, number], accentColor: [1.0, 0.46, 0.12] as [number, number, number], atmoColor: [1.0, 0.44, 0.16] as [number, number, number], atmoIntensity: 1.2 };
  }
  if (kind === 'ice') {
    return { primaryColor: [0.72, 0.86, 0.96] as [number, number, number], secondaryColor: [0.34, 0.52, 0.76] as [number, number, number], accentColor: [0.88, 0.96, 1.0] as [number, number, number], atmoColor: [0.52, 0.84, 1.0] as [number, number, number], atmoIntensity: 1.04 };
  }
  return rng() < 0.6
    ? { primaryColor: [0.90, 0.74, 0.52] as [number, number, number], secondaryColor: [0.62, 0.34, 0.26] as [number, number, number], accentColor: [0.96, 0.88, 0.74] as [number, number, number], atmoColor: [0.96, 0.74, 0.46] as [number, number, number], atmoIntensity: 0.96 }
    : { primaryColor: [0.46, 0.74, 0.90] as [number, number, number], secondaryColor: [0.22, 0.38, 0.66] as [number, number, number], accentColor: [0.78, 0.92, 1.0] as [number, number, number], atmoColor: [0.48, 0.82, 1.0] as [number, number, number], atmoIntensity: 1.04 };
}

function makeStar(id: string, name: string, cls: StarBody['cls'], radius: number, mass: number, orbitRadius: number, theta0: number, omega: number, seed: number): StarBody {
  const spec = getStarSpec(cls);
  return {
    id, name, cls, radius, mass, soiRadius: radius * 4.5,
    coreColor: spec.coreRgb, coronaColor: spec.coronaRgb, lightColor: spec.lightRgb,
    orbitRadius, theta0, omega, inclination: 0, seed,
    getPosition: (t, out) => (orbitRadius > 0 ? evalCircularOrbit(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
    getVelocity: (t, out) => (orbitRadius > 0 ? evalCircularVelocity(orbitRadius, theta0, omega, 0, 0, t, out) : ((out.x = 0), (out.y = 0), (out.z = 0), out)),
  };
}

function makePlanet(id: string, name: string, kind: PlanetKind, radius: number, semiMajor: number, theta0: number, inclination: number, ascNode: number, massScale: number, rng: () => number, allowRings: boolean): PlanetBody {
  const omega = computeOrbitalOmega(semiMajor, massScale);
  const pal = planetPalette(kind, rng);
  const isGiant = kind === 'gas' || kind === 'ice';
  const moons: MoonBody[] = [];
  const moonCount = isGiant ? (rng() < 0.72 ? 1 + (rng() < 0.45 ? 1 : 0) : 0) : rng() < 0.25 ? 1 : 0;
  const parentPos = (t: number, out: Vec3d) => evalCircularOrbit(semiMajor, theta0, omega, inclination, ascNode, t, out);
  const parentVel = (t: number, out: Vec3d) => evalCircularVelocity(semiMajor, theta0, omega, inclination, ascNode, t, out);

  for (let m = 0; m < moonCount; m++) {
    const mR = Math.max(5.5, radius * (0.14 + rng() * 0.1));
    const mOrbit = radius * (2.6 + m * 1.45 + rng() * 0.5);
    const mTheta = rng() * Math.PI * 2;
    const mOmega = 0.045 / Math.pow(mOrbit / 120, 1.5);
    const mInc = (rng() - 0.5) * 0.22;
    moons.push({
      id: `${id}-m${m}`,
      name: `${name} ${m + 1}`,
      parentId: id,
      radius: mR,
      soiRadius: mR * 4.5,
      orbitRadius: mOrbit,
      theta0: mTheta,
      omega: mOmega,
      inclination: mInc,
      colorA: [0.68 + rng() * 0.18, 0.66 + rng() * 0.18, 0.64 + rng() * 0.18],
      colorB: [0.34, 0.36, 0.42],
      seed: rng() * 100,
      getPosition: (t, out) => {
        const px = out.x; void px;
        const pTmp = { x: 0, y: 0, z: 0 };
        const mTmp = { x: 0, y: 0, z: 0 };
        parentPos(t, pTmp);
        evalCircularOrbit(mOrbit, mTheta, mOmega, mInc, 0, t, mTmp);
        out.x = pTmp.x + mTmp.x; out.y = pTmp.y + mTmp.y; out.z = pTmp.z + mTmp.z;
        return out;
      },
      getVelocity: (t, out) => {
        const pTmp = { x: 0, y: 0, z: 0 };
        const mTmp = { x: 0, y: 0, z: 0 };
        parentVel(t, pTmp);
        evalCircularVelocity(mOrbit, mTheta, mOmega, mInc, 0, t, mTmp);
        out.x = pTmp.x + mTmp.x; out.y = pTmp.y + mTmp.y; out.z = pTmp.z + mTmp.z;
        return out;
      },
    });
  }

  return {
    id, name, kind, radius,
    mass: radius * radius * radius * (isGiant ? 0.55 : 0.9),
    soiRadius: isGiant ? radius * 16 + 1800 : radius * 18 + 1100,
    semiMajor, eccentricity: 0, theta0, omega, inclination, ascNode,
    spinSpeed: 0.015 + rng() * 0.025,
    axialTilt: (rng() - 0.5) * 0.45,
    ...pal,
    ring: allowRings && isGiant && rng() < 0.68
      ? {
          innerScale: 1.48,
          outerScale: 2.38,
          tiltX: Math.PI * 0.30 + (rng() - 0.5) * 0.16,
          tiltZ: (rng() - 0.5) * 0.25,
          colorA: kind === 'ice' ? [0.80, 0.92, 1.0] : [0.96, 0.86, 0.70],
          colorB: kind === 'ice' ? [0.40, 0.58, 0.76] : [0.58, 0.45, 0.36],
        }
      : undefined,
    moons,
    seed: rng() * 100,
    getPosition: parentPos,
    getVelocity: parentVel,
  };
}

export function generateSystemFromCoords(gx: number, gy: number, gz: number, typeOverride?: SystemArchetype): StarSystem {
  const seed = hashCoords(gx, gy, gz);
  const sys = generateSystem(seed, typeOverride);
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
  let massScale = 1;

  if (archetype === 'single') {
    const spec = pickStarSpec(rng());
    const r = 2400 + rng() * 1000;
    stars.push(makeStar('star-a', `${sysName} A`, spec.cls, r, 1.0, 0, 0, 0, rng() * 100));
    badge = `${spec.cls}-STAR`;
  } else if (archetype === 'binary') {
    const pairs: [StarBody['cls'], StarBody['cls']][] = [['B', 'K'], ['A', 'M'], ['O', 'G'], ['F', 'K']];
    const [clsA, clsB] = pairs[Math.floor(rng() * pairs.length)];
    const rA = 2500 + rng() * 650;
    const rB = 1550 + rng() * 550;
    const mA = 1.35 + rng() * 0.45;
    const mB = 0.55 + rng() * 0.35;
    massScale = (mA + mB) / 1.5;
    const sep = 14000;
    const { rA: orbA, rB: orbB } = evalBinaryOrbitRadii(sep, mA, mB);
    const omegaBin = computeOrbitalOmega(sep * 0.65, massScale) * 0.85;
    const thetaBin = 0.25 + rng() * 0.5;
    stars.push(makeStar('star-a', `${sysName} A`, clsA, rA, mA, orbA, thetaBin, omegaBin, rng() * 100));
    stars.push(makeStar('star-b', `${sysName} B`, clsB, rB, mB, orbB, thetaBin + Math.PI, omegaBin, rng() * 100));
    badge = 'BINARY';
  } else {
    blackHole = {
      id: 'bh-core',
      name: `${sysName} SINGULARITY`,
      radius: 850,
      soiRadius: 4800,
      mass: 2.2,
      discInnerR: 1400,
      discOuterR: 4200,
      tiltX: 0.38,
      tiltZ: -0.18,
      colorA: [1.0, 0.82, 0.48],
      colorB: [0.95, 0.40, 0.16],
      seed: rng() * 100,
      getPosition: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
      getVelocity: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
    };
    massScale = 1.65;
    badge = 'SINGULARITY';
  }

  const planets: PlanetBody[] = [];
  const innerCount = archetype === 'blackhole' ? 1 : 2 + (rng() < 0.6 ? 1 : 0);
  const innerStart = archetype === 'binary' ? 32000 : 11500;
  for (let i = 0; i < innerCount; i++) {
    const a = innerStart + i * (archetype === 'binary' ? 6800 : 7200) + rng() * 1800;
    const r = 20 + rng() * 15;
    const kind: PlanetKind = i === 0 && archetype === 'single' && rng() < 0.42 ? 'lava' : 'rocky';
    const inc = ((rng() - 0.5) * 7 * Math.PI) / 180;
    const theta0 = i === 0 ? 0.14 : rng() * Math.PI * 2;
    planets.push(makePlanet(`p-in-${i}`, `${sysName} ${i + 1}`, kind, r, a, theta0, inc, (rng() - 0.5) * 0.4, massScale, rng, false));
  }

  const outerCount = archetype === 'blackhole' ? 2 : 2 + (rng() < 0.55 ? 1 : 0);
  for (let j = 0; j < outerCount; j++) {
    const a = 54000 + j * 34000 + rng() * 8000;
    const r = 55 + rng() * 30;
    const kind: PlanetKind = j === outerCount - 1 && rng() < 0.45 ? 'ice' : 'gas';
    const inc = ((rng() - 0.5) * 7 * Math.PI) / 180;
    planets.push(makePlanet(`p-out-${j}`, `${sysName} ${innerCount + j + 1}`, kind, r, Math.min(134000, a), rng() * Math.PI * 2, inc, rng() * Math.PI, massScale, rng, true));
  }

  // Hero spawn: perched cleanly above & past sunlit hero planet so both world and central star/binary/BH frame above the console
  const hero = planets[0] ?? planets[planets.length - 1];
  const heroPos = { x: 0, y: 0, z: 0 };
  hero.getPosition(0, heroPos);
  const distHero = Math.max(1, Math.hypot(heroPos.x, heroPos.y, heroPos.z));
  const dirX = heroPos.x / distHero;
  const dirY = heroPos.y / distHero;
  const dirZ = heroPos.z / distHero;
  const sideOffset = hero.radius * 4.5 + 115;
  const backOffset = hero.radius * 4.4 + 225;
  const elevOffset = hero.radius * 1.45 + 46;
  const spawnPos: Vec3d = {
    x: heroPos.x + dirX * backOffset - dirZ * sideOffset,
    y: heroPos.y + dirY * backOffset + elevOffset,
    z: heroPos.z + dirZ * backOffset + dirX * sideOffset,
  };
  // Unit vectors toward hero planet and central origin (star/binary/BH)
  const hdx = heroPos.x - spawnPos.x;
  const hdy = heroPos.y - spawnPos.y;
  const hdz = heroPos.z - spawnPos.z;
  const hLen = Math.max(1, Math.hypot(hdx, hdy, hdz));
  const sdx = -spawnPos.x;
  const sdy = -spawnPos.y;
  const sdz = -spawnPos.z;
  const sLen = Math.max(1, Math.hypot(sdx, sdy, sdz));
  // Frame midway between star and hero, nudged gently downward so hero clears the console top lip cleanly
  const lx = hdx / hLen * 0.52 + sdx / sLen * 0.48;
  const ly = hdy / hLen * 0.52 + sdy / sLen * 0.48 - 0.08;
  const lz = hdz / hLen * 0.52 + sdz / sLen * 0.48;
  const spawnYaw = Math.atan2(-lx, -lz);
  const spawnPitch = Math.atan2(ly, Math.max(1e-6, Math.hypot(lx, lz)));

  return {
    gx: 0, gy: 0, gz: 0, seed, name: sysName, archetype, badge,
    stars, blackHole, planets,
    belt: { innerR: 36000, outerR: 43000, thickness: 520, count: 900, spinSpeed: 0.0022, seed: rng() * 100 },
    heroPlanetId: hero.id,
    spawnPos, spawnYaw, spawnPitch,
  };
}
