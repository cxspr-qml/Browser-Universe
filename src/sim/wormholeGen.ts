import type { BhVariant, WormholeSpec } from '../types/space';
import { createRng, hashCoords } from './systemData';

export const WORMHOLE_SPAWN_RATE = 0.03;
export const WORMHOLE_B0_MIN = 260;
export const WORMHOLE_B0_MAX = 420;

// Cross-galaxy XOR offsets chosen larger than GALAXY_DISK_R (900) and GALAXY_DISK_H (26)
// so paired wormholes bridge distinct regions/galaxies while keeping the box disjoint.
const PAIR_MASK_X = 0x1155;
const PAIR_MASK_Y = 0x01ab;
const PAIR_MASK_Z = 0x0c40;
const THROAT_RADIUS_MIN = 140000;
const THROAT_RADIUS_SPAN = 140000;

export interface WormholeCrossing {
  crossed: boolean;
  exitL: number;
}

const WORMHOLE_PALETTES: readonly [
  [number, number, number],
  [number, number, number],
][] = [
  [[0.26, 0.86, 1.0], [0.68, 0.42, 1.0]],
  [[0.98, 0.72, 0.32], [0.34, 0.78, 1.0]],
  [[0.46, 1.0, 0.82], [0.48, 0.56, 1.0]],
  [[0.92, 0.48, 0.96], [0.28, 0.88, 0.98]],
];

function isFrozenBoxXY(x: number, y: number): boolean {
  return x >= 10 && x <= 44 && y >= -12 && y <= -8;
}

export function isFrozenSeedBankBox(gx: number, gy: number, gz: number): boolean {
  return isFrozenBoxXY(gx | 0, gy | 0) && (gz | 0) === 4;
}

export function pairWormholeCoords(gx: number, gy: number, gz: number): [number, number, number] {
  const x = gx | 0;
  const y = gy | 0;
  const z = gz | 0;
  if (z === 4 && isFrozenBoxXY(x, y)) return [x, y, 4];
  // Conjugate the Z involution through Z \ {4} on the box footprint so every external
  // coordinate forms a strict 2-cycle and never pairs back into the frozen box.
  if (isFrozenBoxXY(x, y)) {
    const zi = z > 4 ? z - 1 : z;
    const zn = zi ^ PAIR_MASK_Z;
    return [x, y, zn >= 4 ? zn + 1 : zn];
  }
  if (isFrozenBoxXY(x ^ PAIR_MASK_X, y ^ PAIR_MASK_Y)) {
    return [x, y, z ^ PAIR_MASK_Z];
  }
  return [x ^ PAIR_MASK_X, y ^ PAIR_MASK_Y, z ^ PAIR_MASK_Z];
}

function canonicalPairSeed(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number
): number {
  const aFirst = ax < bx || (ax === bx && (ay < by || (ay === by && az <= bz)));
  const hx = aFirst ? ax : bx;
  const hy = aFirst ? ay : by;
  const hz = aFirst ? az : bz;
  return (hashCoords(hx, hy, hz) ^ 0x51f15e1d) >>> 0;
}

export function rollBhVariant(gx: number, gy: number, gz: number, seed: number): BhVariant {
  const h = (hashCoords(gx | 0, gy | 0, gz | 0) ^ Math.imul(seed >>> 0, 0x85ebca6b)) >>> 0;
  const u = createRng(h)();
  if (u < 0.35) return 'dormant';
  if (u < 0.80) return 'gargantua';
  return 'agn_torus';
}

export function rollWormholeForCoords(
  gx: number,
  gy: number,
  gz: number,
  seed?: number
): WormholeSpec | null {
  const x = gx | 0;
  const y = gy | 0;
  const z = gz | 0;
  if (isFrozenSeedBankBox(x, y, z)) return null;
  const dst = pairWormholeCoords(x, y, z);
  if (dst[0] === x && dst[1] === y && dst[2] === z) return null;

  const pairSeed = canonicalPairSeed(x, y, z, dst[0], dst[1], dst[2]);
  const pairRng = createRng(pairSeed);
  if (pairRng() >= WORMHOLE_SPAWN_RATE) return null;

  const b0 = WORMHOLE_B0_MIN + Math.round(pairRng() * (WORMHOLE_B0_MAX - WORMHOLE_B0_MIN));
  const pal = WORMHOLE_PALETTES[Math.floor(pairRng() * WORMHOLE_PALETTES.length)];
  const localSeed = seed !== undefined ? (seed >>> 0) : hashCoords(x, y, z);
  const localRng = createRng((localSeed ^ 0x27d4eb2f) >>> 0);

  const az = localRng() * Math.PI * 2;
  const radius = THROAT_RADIUS_MIN + localRng() * THROAT_RADIUS_SPAN;
  const elev = (localRng() - 0.5) * 44000;
  const axisAz = az + Math.PI * 0.5 + (localRng() - 0.5) * 0.6;
  const axisY = (localRng() - 0.5) * 0.45;
  const axisLen = Math.hypot(Math.cos(axisAz), axisY, Math.sin(axisAz)) || 1;

  return {
    id: `wh-${x}-${y}-${z}`,
    b0,
    throatPos: { x: Math.cos(az) * radius, y: elev, z: Math.sin(az) * radius },
    axis: { x: Math.cos(axisAz) / axisLen, y: axisY / axisLen, z: Math.sin(axisAz) / axisLen },
    dstCoords: [dst[0], dst[1], dst[2]] as const,
    seed: localSeed,
    tintA: [pal[0][0], pal[0][1], pal[0][2]],
    tintB: [pal[1][0], pal[1][1], pal[1][2]],
  };
}

export function detectWormholeCrossing(
  prevL: number,
  currL: number,
  radialDist: number,
  b0: number,
  out?: WormholeCrossing
): WormholeCrossing {
  const finite = Number.isFinite(prevL) && Number.isFinite(currL) && Number.isFinite(radialDist) && Number.isFinite(b0);
  const crossed = finite
    && b0 > 0
    && radialDist <= b0 * 1.15
    && prevL * currL <= 0
    && Math.abs(currL - prevL) > 1e-4
    && Math.abs(currL) > 1e-4;
  const exitL = crossed ? -currL * 1.15 : 0;
  if (out) {
    out.crossed = crossed;
    out.exitL = exitL;
    return out;
  }
  return { crossed, exitL };
}
