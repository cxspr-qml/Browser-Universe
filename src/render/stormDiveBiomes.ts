import type { PlanetBiome, PlanetKind } from '../types/space';

export type DiveBiomeId =
  | 'ICE_DIAMOND'
  | 'GAS_MUSHBALL'
  | 'HOT_SILICATE'
  | 'UHT_IRON'
  | 'LAVA_ROCK'
  | 'SUPER_VENUS'
  | 'CRYO_TITAN';

export type Rgb3 = [number, number, number];

export interface DiveBiomeParams {
  id: DiveBiomeId;
  windTilt: number;
  dropSpeed: number;
  extinction: number;
  alphaZ: number;
  boltCadence: number;
  emissive: number;
  virga: number;
  precipScale: number;
  precipStreak: number;
  upperCol: Rgb3;
  stormCol: Rgb3;
  abyssCol: Rgb3;
  boltCol: Rgb3;
  coreCol: Rgb3;
  coreFissureCol: Rgb3;
  precipCol: Rgb3;
  coreKind: number;
}

type BiomePreset = Omit<DiveBiomeParams, 'id'>;

const PRESETS: Record<DiveBiomeId, BiomePreset> = {
  ICE_DIAMOND: {
    windTilt: 0.58, dropSpeed: 20.0, extinction: 2.35, alphaZ: 1.6,
    boltCadence: 1.15, emissive: 0.0, virga: 0.0, precipScale: 0.24, precipStreak: 2.3, coreKind: 0,
    upperCol: [0.30, 0.62, 0.88], stormCol: [0.06, 0.19, 0.38], abyssCol: [0.004, 0.008, 0.024],
    boltCol: [0.56, 0.90, 1.0], coreCol: [0.10, 0.15, 0.22], coreFissureCol: [0.28, 0.72, 1.0],
    precipCol: [0.84, 0.96, 1.0],
  },
  GAS_MUSHBALL: {
    windTilt: 0.82, dropSpeed: 18.0, extinction: 2.65, alphaZ: 1.85,
    boltCadence: 1.45, emissive: 0.0, virga: 0.0, precipScale: 0.28, precipStreak: 1.9, coreKind: 1,
    upperCol: [0.78, 0.62, 0.44], stormCol: [0.30, 0.18, 0.10], abyssCol: [0.004, 0.007, 0.022],
    boltCol: [0.66, 0.78, 1.0], coreCol: [0.18, 0.13, 0.12], coreFissureCol: [0.86, 0.34, 0.18],
    precipCol: [0.88, 0.85, 0.78],
  },
  HOT_SILICATE: {
    windTilt: 1.05, dropSpeed: 24.0, extinction: 2.45, alphaZ: 1.55,
    boltCadence: 1.25, emissive: 0.42, virga: 0.15, precipScale: 0.21, precipStreak: 3.1, coreKind: 3,
    upperCol: [0.72, 0.48, 0.28], stormCol: [0.28, 0.12, 0.06], abyssCol: [0.006, 0.005, 0.016],
    boltCol: [1.0, 0.74, 0.42], coreCol: [0.16, 0.10, 0.09], coreFissureCol: [1.0, 0.46, 0.14],
    precipCol: [1.0, 0.68, 0.32],
  },
  UHT_IRON: {
    windTilt: 1.25, dropSpeed: 28.0, extinction: 2.2, alphaZ: 1.4,
    boltCadence: 1.65, emissive: 1.0, virga: 0.0, precipScale: 0.22, precipStreak: 3.8, coreKind: 3,
    upperCol: [0.64, 0.28, 0.16], stormCol: [0.24, 0.07, 0.05], abyssCol: [0.008, 0.004, 0.012],
    boltCol: [1.0, 0.56, 0.34], coreCol: [0.20, 0.08, 0.06], coreFissureCol: [1.0, 0.30, 0.08],
    precipCol: [1.0, 0.46, 0.16],
  },
  LAVA_ROCK: {
    windTilt: 0.46, dropSpeed: 19.0, extinction: 2.05, alphaZ: 1.35,
    boltCadence: 1.05, emissive: 1.0, virga: 0.0, precipScale: 0.25, precipStreak: 2.8, coreKind: 2,
    upperCol: [0.48, 0.20, 0.12], stormCol: [0.18, 0.07, 0.04], abyssCol: [0.007, 0.003, 0.010],
    boltCol: [1.0, 0.62, 0.30], coreCol: [0.14, 0.07, 0.06], coreFissureCol: [1.0, 0.28, 0.06],
    precipCol: [1.0, 0.38, 0.10],
  },
  SUPER_VENUS: {
    windTilt: 0.64, dropSpeed: 14.5, extinction: 2.85, alphaZ: 1.75,
    boltCadence: 0.85, emissive: 0.0, virga: 1.0, precipScale: 0.20, precipStreak: 2.5, coreKind: 4,
    upperCol: [0.78, 0.68, 0.38], stormCol: [0.32, 0.24, 0.08], abyssCol: [0.005, 0.006, 0.014],
    boltCol: [1.0, 0.88, 0.56], coreCol: [0.16, 0.12, 0.09], coreFissureCol: [0.92, 0.38, 0.12],
    precipCol: [0.86, 0.82, 0.42],
  },
  CRYO_TITAN: {
    windTilt: 0.34, dropSpeed: 11.5, extinction: 2.25, alphaZ: 1.5,
    boltCadence: 0.45, emissive: 0.0, virga: 0.25, precipScale: 0.23, precipStreak: 2.0, coreKind: 4,
    upperCol: [0.58, 0.44, 0.28], stormCol: [0.18, 0.14, 0.16], abyssCol: [0.004, 0.007, 0.022],
    boltCol: [0.52, 0.82, 1.0], coreCol: [0.11, 0.12, 0.17], coreFissureCol: [0.24, 0.58, 0.86],
    precipCol: [0.76, 0.86, 0.96],
  },
};

function hashUnit(seed: number, salt: number): number {
  let h = (Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(salt | 0, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

export function resolveDiveBiome(
  kind: PlanetKind,
  biome: PlanetBiome,
  semiMajorAU: number,
  starLuminosity: number,
  seed: number
): DiveBiomeId {
  const safeL = Math.max(0.001, Number.isFinite(starLuminosity) ? starLuminosity : 1);
  const safeA = Math.max(0.05, Number.isFinite(semiMajorAU) ? semiMajorAU : 1);
  const teq = (278 * Math.pow(safeL, 0.25)) / Math.sqrt(safeA);

  if (biome === 'icegiant') return 'ICE_DIAMOND';
  if (kind === 'gas' || biome === 'gas') {
    if (teq > 1400) return 'UHT_IRON';
    if (teq > 750) return 'HOT_SILICATE';
    return 'GAS_MUSHBALL';
  }
  if (kind === 'lava' || biome === 'scorched') return 'LAVA_ROCK';
  if (biome === 'desert' || biome === 'barren') {
    if (teq > 360) return 'SUPER_VENUS';
    return hashUnit(seed, 7) > 0.5 ? 'CRYO_TITAN' : 'SUPER_VENUS';
  }
  if (kind === 'ice' || biome === 'ice') return 'CRYO_TITAN';
  if (biome === 'earthlike') return teq > 290 ? 'SUPER_VENUS' : 'CRYO_TITAN';
  return teq > 360 ? 'SUPER_VENUS' : 'CRYO_TITAN';
}

export function buildDiveBiomeParams(id: DiveBiomeId, seed: number): DiveBiomeParams {
  const p = PRESETS[id];
  const jWind = 0.85 + hashUnit(seed, 11) * 0.30;
  const jDrop = 0.85 + hashUnit(seed, 23) * 0.30;
  const jExt = 0.85 + hashUnit(seed, 37) * 0.30;
  const jBolt = 0.85 + hashUnit(seed, 53) * 0.30;
  return {
    id,
    windTilt: p.windTilt * jWind,
    dropSpeed: p.dropSpeed * jDrop,
    extinction: p.extinction * jExt,
    alphaZ: p.alphaZ,
    boltCadence: p.boltCadence * jBolt,
    emissive: p.emissive,
    virga: p.virga,
    precipScale: p.precipScale,
    precipStreak: p.precipStreak,
    upperCol: [p.upperCol[0], p.upperCol[1], p.upperCol[2]],
    stormCol: [p.stormCol[0], p.stormCol[1], p.stormCol[2]],
    abyssCol: [p.abyssCol[0], p.abyssCol[1], p.abyssCol[2]],
    boltCol: [p.boltCol[0], p.boltCol[1], p.boltCol[2]],
    coreCol: [p.coreCol[0], p.coreCol[1], p.coreCol[2]],
    coreFissureCol: [p.coreFissureCol[0], p.coreFissureCol[1], p.coreFissureCol[2]],
    precipCol: [p.precipCol[0], p.precipCol[1], p.precipCol[2]],
    coreKind: p.coreKind,
  };
}
