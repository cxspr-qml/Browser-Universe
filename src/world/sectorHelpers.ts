import type { PlanetDef, PlanetKind, RogueAsteroidDef } from '../engine/types';

export const ASTEROIDS_PER_SECTOR = 48;
const ASTEROID_COLORS = [0x6d6660, 0x8b8178, 0x544e4a, 0x8da0b0];

const PLANET_SYL_A = ['VE', 'AU', 'PY', 'KE', 'SY', 'TH', 'CA', 'NO', 'OR', 'LY', 'TA', 'EL', 'DR', 'ZA', 'MY', 'CO'];
const PLANET_SYL_B = ['SPE', 'RE', 'RO', 'LA', 'NE', 'VI', 'MA', 'RI', 'XO', 'THO', 'LU', 'CA', 'VA', 'DO'];
const PLANET_SYL_C = ['RA', 'ON', 'S', 'X', 'N', 'IA', 'IS', 'UM', 'AR', 'OS'];

export function makeRng(sx: number, sy: number, sz: number): () => number {
  let h = (Math.imul(sx, 73856093) ^ Math.imul(sy, 19349663) ^ Math.imul(sz, 83492791) ^ 0x9e3779b9) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeName(rng: () => number): string {
  const a = PLANET_SYL_A[Math.floor(rng() * PLANET_SYL_A.length)];
  const b = PLANET_SYL_B[Math.floor(rng() * PLANET_SYL_B.length)];
  const c = PLANET_SYL_C[Math.floor(rng() * PLANET_SYL_C.length)];
  return `${a}${b}${c}`;
}

export function buildPalette(
  kind: PlanetKind,
  rng: () => number
): Pick<PlanetDef, 'primaryColor' | 'secondaryColor' | 'accentColor' | 'atmoColor' | 'atmoIntensity'> {
  if (kind === 'rocky') {
    const hue = rng();
    if (hue < 0.35) {
      return {
        primaryColor: [0.76, 0.56, 0.36],
        secondaryColor: [0.28, 0.42, 0.54],
        accentColor: [0.24, 0.62, 0.64],
        atmoColor: [0.46, 0.78, 0.98],
        atmoIntensity: 1.05,
      };
    }
    if (hue < 0.7) {
      return {
        primaryColor: [0.58, 0.66, 0.52],
        secondaryColor: [0.26, 0.34, 0.46],
        accentColor: [0.34, 0.72, 0.76],
        atmoColor: [0.58, 0.88, 0.96],
        atmoIntensity: 0.98,
      };
    }
    return {
      primaryColor: [0.72, 0.42, 0.34],
      secondaryColor: [0.38, 0.28, 0.34],
      accentColor: [0.88, 0.66, 0.44],
      atmoColor: [0.96, 0.68, 0.46],
      atmoIntensity: 0.95,
    };
  }
  if (kind === 'gas') {
    return rng() < 0.58
      ? {
          primaryColor: [0.88, 0.74, 0.54],
          secondaryColor: [0.64, 0.36, 0.28],
          accentColor: [0.95, 0.87, 0.72],
          atmoColor: [0.96, 0.72, 0.45],
          atmoIntensity: 0.92,
        }
      : {
          primaryColor: [0.48, 0.76, 0.88],
          secondaryColor: [0.24, 0.42, 0.68],
          accentColor: [0.78, 0.92, 0.98],
          atmoColor: [0.48, 0.82, 1.0],
          atmoIntensity: 1.02,
        };
  }
  return {
    primaryColor: [0.16, 0.14, 0.17],
    secondaryColor: [0.34, 0.20, 0.18],
    accentColor: [1.0, 0.46, 0.1],
    atmoColor: [1.0, 0.42, 0.14],
    atmoIntensity: 1.2,
  };
}

export function scatterRogueAsteroids(
  baseX: number,
  baseY: number,
  baseZ: number,
  sectorSize: number,
  rng: () => number,
  avoidCenters: { x: number; y: number; z: number; minR: number }[]
): RogueAsteroidDef[] {
  const list: RogueAsteroidDef[] = [];
  for (let i = 0; i < ASTEROIDS_PER_SECTOR; i++) {
    let x = baseX + (rng() - 0.5) * sectorSize;
    let y = baseY + (rng() - 0.5) * sectorSize;
    let z = baseZ + (rng() - 0.5) * sectorSize;
    for (let j = 0; j < avoidCenters.length; j++) {
      const a = avoidCenters[j];
      const dx = x - a.x;
      const dy = y - a.y;
      const dz = z - a.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < a.minR) {
        const inv = d > 0.001 ? 1 / d : 0;
        x = a.x + (d > 0.001 ? dx * inv : 1) * a.minR;
        y = a.y + (d > 0.001 ? dy * inv : 0) * a.minR;
        z = a.z + (d > 0.001 ? dz * inv : 0) * a.minR;
      }
    }
    const ax = rng() - 0.5;
    const ay = rng() - 0.5;
    const az = rng() - 0.5;
    const alen = Math.max(0.001, Math.hypot(ax, ay, az));
    list.push({
      x,
      y,
      z,
      radius: 2.2 + rng() * 6.8,
      spinAxisX: ax / alen,
      spinAxisY: ay / alen,
      spinAxisZ: az / alen,
      spinSpeed: 0.08 + rng() * 0.28,
      colorHex: ASTEROID_COLORS[Math.floor(rng() * ASTEROID_COLORS.length)],
      phase: rng() * Math.PI * 2,
    });
  }
  return list;
}
