import type { BeltRingDef, PlanetDef, RogueAsteroidDef, SectorData, StarDef } from '../engine/types';
import { getStarSpec } from './starCatalog';

export function makeStarterSector(
  sectorSize: number,
  scatterFn: (
    baseX: number,
    baseY: number,
    baseZ: number,
    rng: () => number,
    avoid: { x: number; y: number; z: number; minR: number }[]
  ) => RogueAsteroidDef[],
  rng: () => number
): SectorData {
  void sectorSize;
  // Dramatic rocky world straight ahead (~1300 u surface distance)
  const rockyR = 28;
  const vespera: PlanetDef = {
    id: 'starter-vespera',
    name: 'VESPERA',
    kind: 'rocky',
    position: { x: 0, y: 12, z: -1328 },
    radius: rockyR,
    mass: 0.35 * rockyR * rockyR * rockyR,
    softening: rockyR * 0.5,
    soiRadius: 420,
    spinSpeed: 0.022,
    axialTilt: 0.22,
    primaryColor: [0.76, 0.56, 0.36],
    secondaryColor: [0.24, 0.40, 0.54],
    accentColor: [0.22, 0.64, 0.66],
    atmoColor: [0.46, 0.80, 1.0],
    atmoIntensity: 1.08,
    orbitCluster: {
      count: 24,
      innerR: 1.65,
      outerR: 2.35,
      tiltX: 0.28,
      tiltZ: -0.15,
      spinSpeed: 0.04,
      seed: 11.4,
    },
    seed: 11.4,
  };

  // Distant blue-white B-class star off-axis casting crisp blue light on Vespera
  const bSpec = getStarSpec('B');
  const starR = 82;
  const primaryStar: StarDef = {
    id: 'starter-star',
    name: 'BOREON B-14',
    cls: 'B',
    position: { x: -720, y: 270, z: -1160 },
    radius: starR,
    mass: 0.35 * starR * starR * starR * 1.15,
    coreColor: bSpec.coreRgb,
    coronaColor: bSpec.coronaRgb,
    lightColor: bSpec.lightRgb,
    seed: 7.2,
  };

  // Distant ringed gas giant off-right for vast multi-body horizon depth
  const gasR = 64;
  const gasGiant: PlanetDef = {
    id: 'starter-aurelion',
    name: 'AURELION',
    kind: 'gas',
    position: { x: 1180, y: -95, z: -2280 },
    radius: gasR,
    mass: 0.35 * gasR * gasR * gasR,
    softening: gasR * 0.5,
    soiRadius: 680,
    spinSpeed: 0.015,
    axialTilt: 0.32,
    primaryColor: [0.88, 0.74, 0.54],
    secondaryColor: [0.64, 0.36, 0.28],
    accentColor: [0.95, 0.87, 0.72],
    atmoColor: [0.96, 0.72, 0.45],
    atmoIntensity: 0.95,
    ring: {
      innerScale: 1.45,
      outerScale: 2.35,
      colorA: [0.96, 0.86, 0.70],
      colorB: [0.58, 0.45, 0.36],
    },
    seed: 27.9,
  };

  // Never place a black hole in starter sector (0,0,0)!
  const avoid = [
    { x: 0, y: 0, z: 0, minR: 130 },
    { x: vespera.position.x, y: vespera.position.y, z: vespera.position.z, minR: 140 },
    { x: primaryStar.position.x, y: primaryStar.position.y, z: primaryStar.position.z, minR: 260 },
    { x: gasGiant.position.x, y: gasGiant.position.y, z: gasGiant.position.z, minR: 220 },
  ];

  const beltRing: BeltRingDef = {
    id: 'starter-belt',
    center: { x: vespera.position.x, y: vespera.position.y, z: vespera.position.z },
    innerR: 150,
    outerR: 215,
    count: 190,
    tiltX: 0.36,
    tiltZ: 0.14,
    spinSpeed: 0.018,
    seed: 91.2,
  };

  return {
    key: '0,0,0',
    sx: 0,
    sy: 0,
    sz: 0,
    planets: [vespera, gasGiant],
    stars: [primaryStar],
    blackHoles: [],
    rogueAsteroids: scatterFn(0, 0, -1400, rng, avoid),
    beltRing,
  };
}
