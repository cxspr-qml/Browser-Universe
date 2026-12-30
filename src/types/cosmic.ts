import type { KeplerElements, StarClass } from './space';

export interface Vec3d {
  x: number;
  y: number;
  z: number;
}

export type CosmicRegion =
  | 'extreme_core' | 'dense_core' | 'bulge' | 'arm' | 'interarm' | 'halo' | 'void';

export interface NeighborGalaxy {
  dirX: number;
  dirY: number;
  dirZ: number;
  angRadius: number;
  tilt: number;
  roll: number;
  colorR: number;
  colorG: number;
  colorB: number;
  brightness: number;
  spiral: number;
}

export interface GalacticSample {
  region: CosmicRegion;
  galaxyId: number;
  localPos: Vec3d;
  coreDir: Vec3d;
  galacticUp: Vec3d;
  rCore: number;
  diskDensity: number;
  coreDensity: number;
  armPhase: number;
  voidFactor: number;
  neighbors: NeighborGalaxy[];
}

export interface SStarSpec {
  id: string;
  name: string;
  cls: StarClass;
  radius: number;
  color: [number, number, number];
  elements: KeplerElements;
}

export interface CoreClusterSpec {
  kind: 'dense' | 'extreme';
  starCount: number;
  seed: number;
  sStars: SStarSpec[];
}

export type BhVariant = 'dormant' | 'gargantua' | 'agn_torus';

export type BhInteriorLayer = 'none' | 'archive' | 'dimensional_fold' | 'deep_core';

export interface BhInteriorState {
  active: boolean;
  layer: BhInteriorLayer;
  depth01: number; // archive [0, .38), fold [.38, .72), core [.72, 1]
  blend01: number;
  holdSec: number;
  ejecting: boolean;
  ejectStartR: number;
  ejectProg: number;
}

export interface WormholeSpec {
  id: string;
  b0: number;
  throatPos: Vec3d;
  axis: Vec3d;
  dstCoords: readonly [number, number, number];
  seed: number;
  tintA: [number, number, number];
  tintB: [number, number, number];
}

export interface RockySkyUniforms {
  uSunDir: { value: Vec3d };
  uUpDir: { value: Vec3d };
  uAtmoCol: { value: [number, number, number] };
  uSunCol: { value: [number, number, number] };
  uAltFade: { value: number };
  uRayleigh: { value: number };
  uMieG: { value: number };
  uExposure: { value: number };
  uTime: { value: number };
}
