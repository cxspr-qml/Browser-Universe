import type { LandmarkType } from '../shaders/deepSkyLandmarks';
import type { PlanetBiome } from '../types/space';
import type { DivePresetMeta, LabFutureBadge, LabPresetDef, LabTabId } from './labTypes';

export type Coords3 = readonly [number, number, number];
export interface BodySeed { readonly coords: Coords3; readonly planetId: string; }
export interface MoonSeed { readonly coords: Coords3; readonly planetId: string; readonly moonId: string; }

export const LAB_TABS: readonly { readonly id: LabTabId; readonly label: string }[] = [
  { id: 'stars', label: 'Stars' },
  { id: 'worlds', label: 'Worlds' },
  { id: 'dives', label: 'Dives' },
  { id: 'optics', label: 'Optics' },
  { id: 'sky', label: 'BH/Sky' },
  { id: 'galactic', label: 'Galactic' },
  { id: 'ship', label: 'Ship' },
];

export const STAR_SEEDS: Record<'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M' | 'giant', Coords3> = {
  O: [18, -12, 4],
  B: [13, -12, 4],
  A: [27, -12, 4],
  F: [31, -12, 4],
  G: [42, -12, 4],
  K: [16, -12, 4],
  M: [10, -12, 4],
  giant: [23, -12, 4],
};

export const BINARY_SEEDS: Record<'BK' | 'AM' | 'OG' | 'FK', Coords3> = {
  BK: [26, -12, 4],
  AM: [33, -12, 4],
  OG: [11, -11, 4],
  FK: [44, -8, 4],
};

export const BIOME_SEEDS: Record<PlanetBiome, BodySeed> = {
  scorched: { coords: [13, -12, 4], planetId: 'p-0' },
  barren: { coords: [12, -12, 4], planetId: 'p-0' },
  desert: { coords: [10, -12, 4], planetId: 'p-0' },
  earthlike: { coords: [20, -12, 4], planetId: 'p-3' },
  ice: { coords: [10, -12, 4], planetId: 'p-1' },
  gas: { coords: [10, -12, 4], planetId: 'p-2' },
  icegiant: { coords: [12, -12, 4], planetId: 'p-3' },
};

export const SCALE_SEEDS = {
  rockyLarge: { coords: [10, -12, 4] as Coords3, planetId: 'p-0' },
  rockySmall: { coords: [10, -12, 4] as Coords3, planetId: 'p-1' },
  ringedGiant: { coords: [12, -12, 4] as Coords3, planetId: 'p-3' },
  moonLarge: { coords: [10, -12, 4] as Coords3, planetId: 'p-2', moonId: 'p-2-m0' } as MoonSeed,
  moonSmall: { coords: [10, -12, 4] as Coords3, planetId: 'p-2', moonId: 'p-2-m1' } as MoonSeed,
} as const;

export const DIVE_SEEDS: Record<string, DivePresetMeta> = {
  ICE_DIAMOND: { coords: [12, -12, 4], planetId: 'p-3', biome: 'ICE_DIAMOND' },
  GAS_MUSHBALL: { coords: [10, -12, 4], planetId: 'p-2', biome: 'GAS_MUSHBALL' },
  HOT_SILICATE: { coords: [27, -12, 4], planetId: 'p-5', biome: 'HOT_SILICATE', overrideSemiMajorAU: 0.09 },
  UHT_IRON: { coords: [27, -12, 4], planetId: 'p-5', biome: 'UHT_IRON', overrideSemiMajorAU: 0.05 },
  LAVA_ROCK: { coords: [13, -12, 4], planetId: 'p-0', biome: 'LAVA_ROCK' },
  SUPER_VENUS: { coords: [10, -12, 4], planetId: 'p-0', biome: 'SUPER_VENUS' },
  CRYO_TITAN: { coords: [10, -12, 4], planetId: 'p-1', biome: 'CRYO_TITAN' },
};

export const BH_SEEDS = {
  dormant: [39, -8, 4] as Coords3,
  xray: [29, 8, 4] as Coords3,
} as const;

export const LANDMARK_SEEDS: Record<LandmarkType, Coords3> = {
  'spiral-galaxy': [25, -12, 4],
  'globular-cluster': [10, -12, 4],
  'ring-nebula': [18, -11, 4],
  'horsehead-nebula': [13, -12, 4],
  'pillars-of-creation': [14, -8, 4],
  'crab-nebula': [17, -11, 4],
  'einstein-ring': [21, -9, 4],
};

export const GALACTIC_SEEDS = {
  home: [14, -3, 8] as Coords3,
  armOB: [51, 0, 10] as Coords3,
  denseCore: [-16, 0, -435] as Coords3,
  extremeCore: [2, -2, -401] as Coords3,
  halo: [0, 320, -400] as Coords3,
  void: [0, 0, 1800] as Coords3,
} as const;

export const LAB_PRESETS: readonly LabPresetDef[] = [
  { id: 'star-O', tab: 'stars', label: 'O-Star' },
  { id: 'star-B', tab: 'stars', label: 'B-Star' },
  { id: 'star-A', tab: 'stars', label: 'A-Star' },
  { id: 'star-F', tab: 'stars', label: 'F-Star' },
  { id: 'star-G', tab: 'stars', label: 'G-Star' },
  { id: 'star-K', tab: 'stars', label: 'K-Star' },
  { id: 'star-M', tab: 'stars', label: 'M-Star' },
  { id: 'star-giant', tab: 'stars', label: 'Giant' },
  { id: 'star-skim', tab: 'stars', label: '1.001R Skim' },
  { id: 'bin-BK', tab: 'stars', label: 'Binary B+K' },
  { id: 'bin-AM', tab: 'stars', label: 'Binary A+M' },
  { id: 'bin-OG', tab: 'stars', label: 'Binary O+G' },
  { id: 'bin-FK', tab: 'stars', label: 'Binary F+K' },

  { id: 'biome-scorched', tab: 'worlds', label: 'Scorched' },
  { id: 'biome-barren', tab: 'worlds', label: 'Barren' },
  { id: 'biome-desert', tab: 'worlds', label: 'Desert' },
  { id: 'biome-earthlike', tab: 'worlds', label: 'Earthlike' },
  { id: 'biome-ice', tab: 'worlds', label: 'Ice' },
  { id: 'biome-gas', tab: 'worlds', label: 'Gas Giant' },
  { id: 'biome-icegiant', tab: 'worlds', label: 'Ice Giant' },
  { id: 'rocky-large', tab: 'worlds', label: 'Large Rocky' },
  { id: 'rocky-small', tab: 'worlds', label: 'Small Rocky' },
  { id: 'moon-large', tab: 'worlds', label: 'Large Moon' },
  { id: 'moon-small', tab: 'worlds', label: 'Small Moon' },
  { id: 'ringed-giant', tab: 'worlds', label: 'Ringed Giant' },
  { id: 'land-day', tab: 'worlds', label: 'Land Day' },
  { id: 'land-night', tab: 'worlds', label: 'Land Night' },

  { id: 'dive-ICE_DIAMOND', tab: 'dives', label: 'Ice Diamond' },
  { id: 'dive-GAS_MUSHBALL', tab: 'dives', label: 'Mushball' },
  { id: 'dive-HOT_SILICATE', tab: 'dives', label: 'Hot Silicate' },
  { id: 'dive-UHT_IRON', tab: 'dives', label: 'UHT Iron' },
  { id: 'dive-LAVA_ROCK', tab: 'dives', label: 'Lava Rock' },
  { id: 'dive-SUPER_VENUS', tab: 'dives', label: 'Super Venus' },
  { id: 'dive-CRYO_TITAN', tab: 'dives', label: 'Cryo Titan' },

  { id: 'opt-009c', tab: 'optics', label: 'SR 0.09c' },
  { id: 'opt-020c', tab: 'optics', label: 'SR 0.20c' },
  { id: 'opt-095c', tab: 'optics', label: 'SR 0.95c' },

  { id: 'bh-dormant', tab: 'sky', label: 'Dormant BH' },
  { id: 'bh-gargantua', tab: 'sky', label: 'Gargantua BH' },
  { id: 'bh-agn', tab: 'sky', label: 'AGN Torus' },
  { id: 'bh-xray', tab: 'sky', label: 'X-Ray BH' },
  { id: 'bh-int-archive', tab: 'sky', label: 'BH Interior: Archive' },
  { id: 'bh-int-fold', tab: 'sky', label: 'BH Interior: Fold' },
  { id: 'bh-int-core', tab: 'sky', label: 'BH Interior: Deep Core' },
  { id: 'ellis-wormhole', tab: 'sky', label: 'Ellis Wormhole' },
  { id: 'rocky-sky-sunset', tab: 'sky', label: 'Rocky Sky Sunset' },
  { id: 'hero-landmarks', tab: 'sky', label: 'Hero Landmarks' },
  { id: 'lm-spiral-galaxy', tab: 'sky', label: 'Spiral Gal.' },
  { id: 'lm-globular-cluster', tab: 'sky', label: 'Globular' },
  { id: 'lm-ring-nebula', tab: 'sky', label: 'Ring Neb.' },
  { id: 'lm-horsehead-nebula', tab: 'sky', label: 'Horsehead' },
  { id: 'lm-pillars-of-creation', tab: 'sky', label: 'Pillars' },
  { id: 'lm-crab-nebula', tab: 'sky', label: 'Crab Neb.' },
  { id: 'lm-einstein-ring', tab: 'sky', label: 'Einstein R.' },

  { id: 'gal-home', tab: 'galactic', label: 'Home Disk' },
  { id: 'gal-arm-ob', tab: 'galactic', label: 'Arm OB' },
  { id: 'gal-dense-core', tab: 'galactic', label: 'Dense Core' },
  { id: 'gal-extreme-core', tab: 'galactic', label: 'Sgr A* Core' },
  { id: 'gal-halo', tab: 'galactic', label: 'Halo' },
  { id: 'gal-void', tab: 'galactic', label: 'Void' },

  { id: 'rear-stickers', tab: 'ship', label: 'Rear Stickers' },
  { id: 'android-pilot-1p', tab: 'ship', label: 'Android 1P' },
  { id: 'android-charging', tab: 'ship', label: 'Charging 3P' },
  { id: 'android-charging-1p', tab: 'ship', label: 'Charging 1P' },
  { id: 'android-eva-tether', tab: 'ship', label: 'EVA Tether' },
];

export const FUTURE_BADGES: readonly LabFutureBadge[] = [];
