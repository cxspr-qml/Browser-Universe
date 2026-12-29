import type { PlanetBody } from '../types/space';

export type SurfaceBiomeId = 'diamond' | 'metallic' | 'volcanic' | 'cryo' | 'dune' | 'biolum';

const BIOME_IDS: Record<SurfaceBiomeId, number> = {
  diamond: 0,
  metallic: 1,
  volcanic: 2,
  cryo: 3,
  dune: 4,
  biolum: 5,
};

// Modulus kept below 2^24 so seed stays lossless across JS float64 and GLSL float32 uniforms.
export const BIOME_SEED_MOD = 997;

export function biomeToId(b: SurfaceBiomeId): number {
  return BIOME_IDS[b];
}

export function resolveSurfaceBiome(planet: Pick<PlanetBody, 'biome' | 'kind' | 'seed'>): SurfaceBiomeId {
  switch (planet.biome) {
    case 'gas':
      return 'metallic';
    case 'icegiant':
      return 'diamond';
    case 'scorched':
      return 'volcanic';
    case 'ice':
      return 'cryo';
    case 'desert':
    case 'barren':
      return 'dune';
    case 'earthlike':
      return 'biolum';
  }
}

export function getSurfaceAmplitude(planet: Pick<PlanetBody, 'radius' | 'biome' | 'kind'>): number {
  if (planet.biome === 'gas' || planet.biome === 'icegiant') return 0;
  return Math.min(18, Math.max(4, planet.radius * 0.045));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function bhSeedPhase(seed: number): number {
  const m = ((seed % 997) + 997) % 997;
  return m * 0.0063020916;
}

function bhWave(px: number, py: number, pz: number, s: number): number {
  const a = Math.sin(px + Math.sin(py * 1.13 + s) * 0.85);
  const b = Math.cos(pz * 1.07 + Math.sin(px * 0.91 - s * 1.3) * 0.85);
  const c = Math.sin(py * 1.21 + Math.cos(pz * 0.89 + s * 0.7) * 0.85);
  return (a + b + c) * 0.33333333;
}

function bhFbm(nx: number, ny: number, nz: number, s: number): number {
  const o1 = bhWave(nx * 3.1, ny * 3.1, nz * 3.1, s);
  const o2 = bhWave(nx * 6.7 + 1.7, ny * 6.7 - 2.3, nz * 6.7 + 0.9, s * 1.9 + 1.1);
  const o3 = bhWave(nx * 14.3 - 1.3, ny * 14.3 + 2.1, nz * 14.3 - 1.7, s * 2.7 + 2.4);
  const o4 = bhWave(nx * 29.7 + 2.4, ny * 29.7 + 0.8, nz * 29.7 - 2.2, s * 3.3 + 4.1);
  return o1 * 0.5 + o2 * 0.27 + o3 * 0.15 + o4 * 0.08;
}

export function evalBiomeHeightNorm(
  biome: SurfaceBiomeId,
  nx: number,
  ny: number,
  nz: number,
  seed: number
): number {
  const s = bhSeedPhase(seed);
  if (biome === 'diamond') {
    const f = bhFbm(nx, ny, nz, s) * 0.5 + 0.5;
    const r = 1 - Math.abs(bhWave(nx * 5.2, ny * 5.2, nz * 5.2, s + 0.6));
    const r2 = 1 - Math.abs(bhWave(nx * 11.4 + 0.5, ny * 11.4 - 1.1, nz * 11.4 + 0.8, s + 2.0));
    const h0 = clamp01(0.18 + 0.42 * r * r + 0.22 * r2 * r2 + 0.18 * f);
    const t = h0 * 5.0;
    const stepVal = (t - Math.sin(t * 6.2831853) * 0.12) * 0.2;
    return clamp01(h0 + (stepVal - h0) * 0.45);
  }
  if (biome === 'metallic') {
    const w1 = bhWave(nx * 2.4, ny * 2.4, nz * 2.4, s);
    const w2 = bhWave(nx * 5.8 + 1.1, ny * 5.8 - 0.7, nz * 5.8 + 1.5, s * 1.4);
    const w3 = bhWave(nx * 12.6, ny * 12.6, nz * 12.6, s * 2.1);
    const f = w1 * 0.55 + w2 * 0.3 + w3 * 0.15;
    const ridge = 1 - Math.abs(bhWave(nx * 8.1, ny * 8.1, nz * 8.1, s + 1.3));
    return clamp01(0.45 + 0.36 * f + 0.12 * ridge);
  }
  if (biome === 'volcanic') {
    const f = bhFbm(nx, ny, nz, s) * 0.5 + 0.5;
    const rift = Math.abs(bhWave(nx * 4.3 + 0.4, ny * 4.3 + 0.9, nz * 4.3 - 0.6, s * 1.7));
    const crack = Math.abs(bhWave(nx * 9.8 - 0.8, ny * 9.8 + 1.4, nz * 9.8 + 0.3, s * 2.3 + 1.2));
    const valley = smoothstep(0.06, 0.34, rift) * (0.65 + 0.35 * smoothstep(0.04, 0.26, crack));
    return clamp01(valley * (0.58 + 0.42 * f));
  }
  if (biome === 'cryo') {
    const f = bhFbm(nx, ny, nz, s);
    const basin = smoothstep(-0.18, 0.22, f);
    const ridge = 1 - Math.abs(bhWave(nx * 8.6 + 1.2, ny * 8.6 - 0.4, nz * 8.6 + 0.7, s + 0.9));
    return clamp01(0.06 + basin * (0.48 + 0.42 * ridge * ridge + 0.1 * Math.max(0, f)));
  }
  if (biome === 'dune') {
    const u = nx * 0.85 + nz * 0.52;
    const w = bhWave(nx * 2.9, ny * 2.9, nz * 2.9, s);
    const duneA = Math.abs(Math.sin(u * 11.5 + w * 2.4 + ny * 2.2 + s));
    const duneB = Math.abs(Math.sin(u * 23.0 - ny * 6.5 + w * 1.6 + s * 1.7));
    const macro = bhFbm(nx * 0.85, ny * 0.85, nz * 0.85, s) * 0.5 + 0.5;
    return clamp01(0.1 + 0.34 * macro + 0.38 * (1 - duneA * duneA) + 0.16 * (1 - duneB));
  }
  const f = bhFbm(nx, ny, nz, s);
  const vein = Math.abs(bhWave(nx * 5.6 - 0.7, ny * 5.6 + 1.3, nz * 5.6 + 0.5, s + 0.4));
  const shelf = smoothstep(-0.25, 0.35, f);
  const canyon = smoothstep(0.05, 0.38, vein);
  return clamp01(0.05 + shelf * canyon * 0.75 + (1 - shelf) * canyon * 0.22);
}

export function evalBiomeHeight(
  planet: Pick<PlanetBody, 'radius' | 'biome' | 'kind' | 'seed'>,
  nx: number,
  ny: number,
  nz: number
): number {
  const amp = getSurfaceAmplitude(planet);
  if (amp <= 0) return 0;
  return evalBiomeHeightNorm(resolveSurfaceBiome(planet), nx, ny, nz, planet.seed) * amp;
}

// Keep exact numeric constants and trig order paired with evalBiomeHeightNorm above for CPU/GPU contact parity.
export const BIOME_HEIGHT_GLSL = /* glsl */ `
highp float bhSeedPhase(highp float seed) {
  return mod(mod(seed, 997.0) + 997.0, 997.0) * 0.0063020916;
}

highp float bhWave(highp vec3 p, highp float s) {
  highp float a = sin(p.x + sin(p.y * 1.13 + s) * 0.85);
  highp float b = cos(p.z * 1.07 + sin(p.x * 0.91 - s * 1.3) * 0.85);
  highp float c = sin(p.y * 1.21 + cos(p.z * 0.89 + s * 0.7) * 0.85);
  return (a + b + c) * 0.33333333;
}

highp float bhFbm(highp vec3 n, highp float s) {
  highp float o1 = bhWave(n * 3.1, s);
  highp float o2 = bhWave(n * 6.7 + vec3(1.7, -2.3, 0.9), s * 1.9 + 1.1);
  highp float o3 = bhWave(n * 14.3 + vec3(-1.3, 2.1, -1.7), s * 2.7 + 2.4);
  highp float o4 = bhWave(n * 29.7 + vec3(2.4, 0.8, -2.2), s * 3.3 + 4.1);
  return o1 * 0.5 + o2 * 0.27 + o3 * 0.15 + o4 * 0.08;
}

highp float evalBiomeHeightNorm(float biomeId, vec3 n, float seed) {
  highp float s = bhSeedPhase(seed);
  if (biomeId < 0.5) {
    highp float f = bhFbm(n, s) * 0.5 + 0.5;
    highp float r = 1.0 - abs(bhWave(n * 5.2, s + 0.6));
    highp float r2 = 1.0 - abs(bhWave(n * 11.4 + vec3(0.5, -1.1, 0.8), s + 2.0));
    highp float h0 = clamp(0.18 + 0.42 * r * r + 0.22 * r2 * r2 + 0.18 * f, 0.0, 1.0);
    highp float t = h0 * 5.0;
    highp float stepVal = (t - sin(t * 6.2831853) * 0.12) * 0.2;
    return clamp(h0 + (stepVal - h0) * 0.45, 0.0, 1.0);
  }
  if (biomeId < 1.5) {
    highp float w1 = bhWave(n * 2.4, s);
    highp float w2 = bhWave(n * 5.8 + vec3(1.1, -0.7, 1.5), s * 1.4);
    highp float w3 = bhWave(n * 12.6, s * 2.1);
    highp float f = w1 * 0.55 + w2 * 0.3 + w3 * 0.15;
    highp float ridge = 1.0 - abs(bhWave(n * 8.1, s + 1.3));
    return clamp(0.45 + 0.36 * f + 0.12 * ridge, 0.0, 1.0);
  }
  if (biomeId < 2.5) {
    highp float f = bhFbm(n, s) * 0.5 + 0.5;
    highp float rift = abs(bhWave(n * 4.3 + vec3(0.4, 0.9, -0.6), s * 1.7));
    highp float crack = abs(bhWave(n * 9.8 + vec3(-0.8, 1.4, 0.3), s * 2.3 + 1.2));
    highp float valley = smoothstep(0.06, 0.34, rift) * (0.65 + 0.35 * smoothstep(0.04, 0.26, crack));
    return clamp(valley * (0.58 + 0.42 * f), 0.0, 1.0);
  }
  if (biomeId < 3.5) {
    highp float f = bhFbm(n, s);
    highp float basin = smoothstep(-0.18, 0.22, f);
    highp float ridge = 1.0 - abs(bhWave(n * 8.6 + vec3(1.2, -0.4, 0.7), s + 0.9));
    return clamp(0.06 + basin * (0.48 + 0.42 * ridge * ridge + 0.1 * max(0.0, f)), 0.0, 1.0);
  }
  if (biomeId < 4.5) {
    highp float u = n.x * 0.85 + n.z * 0.52;
    highp float w = bhWave(n * 2.9, s);
    highp float duneA = abs(sin(u * 11.5 + w * 2.4 + n.y * 2.2 + s));
    highp float duneB = abs(sin(u * 23.0 - n.y * 6.5 + w * 1.6 + s * 1.7));
    highp float macro = bhFbm(n * 0.85, s) * 0.5 + 0.5;
    return clamp(0.1 + 0.34 * macro + 0.38 * (1.0 - duneA * duneA) + 0.16 * (1.0 - duneB), 0.0, 1.0);
  }
  highp float f = bhFbm(n, s);
  highp float vein = abs(bhWave(n * 5.6 + vec3(-0.7, 1.3, 0.5), s + 0.4));
  highp float shelf = smoothstep(-0.25, 0.35, f);
  highp float canyon = smoothstep(0.05, 0.38, vein);
  return clamp(0.05 + shelf * canyon * 0.75 + (1.0 - shelf) * canyon * 0.22, 0.0, 1.0);
}
`;
