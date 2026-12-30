import type { PlanetBiome, PlanetBody, PlanetKind, StarBody, SystemArchetype } from '../types/space';

export type RGB = [number, number, number];
export type Palette = Pick<PlanetBody, 'primaryColor' | 'secondaryColor' | 'accentColor' | 'atmoColor' | 'atmoIntensity'>;

export interface SystemPreview {
  gx: number;
  gy: number;
  gz: number;
  seed: number;
  name: string;
  badge: string;
  archetype: SystemArchetype;
  coreColor: RGB;
}

export const SYS_A = ['AU', 'VE', 'KE', 'SY', 'HE', 'OR', 'CA', 'LY', 'NO', 'TA', 'EL', 'DR', 'ZA', 'MY', 'IO', 'SE'];
export const SYS_B = ['RE', 'LA', 'RO', 'NE', 'LI', 'RI', 'XO', 'VA', 'LU', 'TH', 'DO', 'MA', 'NI', 'CO'];
export const SYS_C = ['IA', 'ON', 'IS', 'AR', 'OS', 'UM', 'EX', 'EN', 'AL', 'A'];
export const BINARY_PAIRS: [StarBody['cls'], StarBody['cls']][] = [['B', 'K'], ['A', 'M'], ['O', 'G'], ['F', 'K']];
export const BH_CORE_RGB: RGB = [1.0, 0.82, 0.48];
export const PLANET_COUNT_CDF = [5, 14, 30, 56, 76, 88, 96, 100]; // 3..10 planets, median 6.
export const MAX_ORBIT_AU = 34.5;

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const pal = (primaryColor: RGB, secondaryColor: RGB, accentColor: RGB, atmoColor: RGB, atmoIntensity: number): Palette =>
  ({ primaryColor, secondaryColor, accentColor, atmoColor, atmoIntensity });

export const PALETTES: Record<PlanetBiome, [Palette, Palette]> = {
  scorched: [pal([0.13, 0.11, 0.14], [0.32, 0.14, 0.10], [1.0, 0.44, 0.10], [1.0, 0.36, 0.10], 0.72), pal([0.16, 0.12, 0.13], [0.38, 0.16, 0.09], [1.0, 0.52, 0.14], [1.0, 0.40, 0.12], 0.68)],
  barren: [pal([0.49, 0.48, 0.46], [0.27, 0.27, 0.29], [0.66, 0.64, 0.60], [0.58, 0.60, 0.64], 0.18), pal([0.54, 0.47, 0.41], [0.30, 0.26, 0.24], [0.72, 0.65, 0.58], [0.64, 0.58, 0.52], 0.16)],
  desert: [pal([0.78, 0.44, 0.26], [0.46, 0.24, 0.16], [0.90, 0.72, 0.54], [0.86, 0.58, 0.36], 0.68), pal([0.76, 0.60, 0.38], [0.48, 0.34, 0.22], [0.92, 0.84, 0.68], [0.88, 0.72, 0.48], 0.62)],
  earthlike: [pal([0.26, 0.50, 0.30], [0.10, 0.28, 0.54], [0.90, 0.94, 0.98], [0.38, 0.74, 1.0], 1.08), pal([0.30, 0.52, 0.34], [0.12, 0.32, 0.56], [0.92, 0.95, 0.98], [0.42, 0.78, 1.0], 1.06)],
  ice: [pal([0.76, 0.87, 0.96], [0.36, 0.54, 0.74], [0.42, 0.86, 0.98], [0.56, 0.84, 1.0], 0.84), pal([0.72, 0.82, 0.92], [0.30, 0.46, 0.66], [0.56, 0.90, 1.0], [0.52, 0.80, 0.98], 0.80)],
  gas: [pal([0.88, 0.72, 0.50], [0.58, 0.34, 0.24], [0.96, 0.89, 0.76], [0.94, 0.74, 0.48], 0.96), pal([0.72, 0.65, 0.55], [0.38, 0.34, 0.32], [0.89, 0.83, 0.73], [0.78, 0.72, 0.64], 0.90)],
  icegiant: [pal([0.34, 0.74, 0.88], [0.16, 0.38, 0.68], [0.78, 0.94, 1.0], [0.38, 0.80, 0.98], 1.02), pal([0.50, 0.82, 0.84], [0.22, 0.52, 0.66], [0.86, 0.96, 0.98], [0.52, 0.86, 0.94], 0.96)],
};

export const MOON_SPEC: Record<PlanetBiome, [number, number, number]> = {
  scorched: [0.05, 1, 1], barren: [0.18, 1, 1], desert: [0.28, 1, 1],
  earthlike: [0.55, 1, 1], ice: [0.35, 1, 1], gas: [0.88, 2, 4], icegiant: [0.78, 1, 4],
};

export const KIND_MAP: Record<PlanetBiome, PlanetKind> = {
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
export function createRng(seed: number): () => number {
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

export const makeName = (rng: () => number): string =>
  `${SYS_A[Math.floor(rng() * SYS_A.length)]}${SYS_B[Math.floor(rng() * SYS_B.length)]}${SYS_C[Math.floor(rng() * SYS_C.length)]}`;

export function pickBiome(aAU: number, hzIn: number, hzOut: number, frostAU: number, rng: () => number): PlanetBiome {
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

export function pickPlanetRadius(b: PlanetBiome, rng: () => number): number {
  if (b === 'gas') return 2600 + rng() * 1600;
  if (b === 'icegiant') return 1600 + rng() * 1000;
  return rng() < 0.65 ? 680 + rng() * 385 : 116 + rng() * 93;
}
