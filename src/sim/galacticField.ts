import type { CosmicRegion, GalacticSample, NeighborGalaxy, Vec3d } from '../types/space';
import { smoothstep } from './math';

export const HOME_GALAXY_ID = 0;
export const LY_PER_GRID = 50;
export const HOME_CENTER_G: Readonly<Vec3d> = { x: 0, y: 0, z: -400 };
export const GALAXY_DISK_R = 900;
export const GALAXY_BULGE_R = 140;
export const GALAXY_CORE_R = 55;
export const GALAXY_EXTREME_CORE_R = 4; // 4 * 50 ly = 200 ly inner Sgr A* zone.
export const GALAXY_DISK_H = 26;
export const GALAXY_HALO_R = 1350;

const WEB_CELL = 3600;
const TWO_PI = Math.PI * 2;
const SPIRAL_ARMS = 2;
const ARM_TWIST = 3.2;

interface GalaxyNode {
  id: number;
  cx: number;
  cy: number;
  cz: number;
  radius: number;
  colorR: number;
  colorG: number;
  colorB: number;
  tilt: number;
  roll: number;
  spiral: number;
  brightness: number;
}

function hashInt3(ix: number, iy: number, iz: number): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(iz | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function hashUnit(seed: number, salt: number): number {
  let h = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(salt | 0, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return ((h ^ (h >>> 12)) >>> 0) / 4294967296;
}

function getGalaxyNode(cellX: number, cellY: number, cellZ: number): GalaxyNode {
  if (cellX === 0 && cellY === 0 && cellZ === 0) {
    return {
      id: HOME_GALAXY_ID,
      cx: HOME_CENTER_G.x,
      cy: HOME_CENTER_G.y,
      cz: HOME_CENTER_G.z,
      radius: GALAXY_DISK_R,
      colorR: 0.92,
      colorG: 0.84,
      colorB: 0.72,
      tilt: 0.0,
      roll: 0.0,
      spiral: 1.0,
      brightness: 1.0,
    };
  }
  const h = hashInt3(cellX, cellY, cellZ);
  const id = (h & 0x7fffffff) || 1;
  const ox = (hashUnit(h, 1) - 0.5) * WEB_CELL * 0.52;
  const oy = (hashUnit(h, 2) - 0.5) * WEB_CELL * 0.52;
  const oz = (hashUnit(h, 3) - 0.5) * WEB_CELL * 0.52;
  const spiral = hashUnit(h, 4) < 0.65 ? 1.0 : 0.0;
  const warm = hashUnit(h, 5);
  return {
    id,
    cx: cellX * WEB_CELL + ox,
    cy: cellY * WEB_CELL + oy,
    cz: cellZ * WEB_CELL + oz,
    radius: 520 + hashUnit(h, 6) * 620,
    colorR: spiral > 0.5 ? 0.66 + warm * 0.28 : 0.95,
    colorG: spiral > 0.5 ? 0.72 + warm * 0.16 : 0.80 + warm * 0.10,
    colorB: spiral > 0.5 ? 0.98 - warm * 0.20 : 0.60 + warm * 0.16,
    tilt: 0.18 + hashUnit(h, 7) * 0.78,
    roll: hashUnit(h, 8) * Math.PI,
    spiral,
    brightness: 0.62 + hashUnit(h, 9) * 0.58,
  };
}

function classifyRegion(
  rPlane: number,
  absY: number,
  rCore: number,
  armPhase: number,
  diskR: number,
  voidFactor: number
): CosmicRegion {
  if (voidFactor > 0.72 || rCore > diskR * 1.48) return 'void';
  if (rCore < GALAXY_EXTREME_CORE_R) return 'extreme_core';
  if (rCore < GALAXY_CORE_R) return 'dense_core';
  if (rCore < GALAXY_BULGE_R) return 'bulge';
  if (absY > GALAXY_DISK_H * 2.2 || rPlane > diskR * 1.04) return 'halo';
  return armPhase > 0.52 ? 'arm' : 'interarm';
}

export function sampleGalacticField(gx: number, gy: number, gz: number): GalacticSample {
  const safeX = Number.isFinite(gx) ? gx : 14;
  const safeY = Number.isFinite(gy) ? gy : -3;
  const safeZ = Number.isFinite(gz) ? gz : 8;

  const baseCx = Math.round(safeX / WEB_CELL);
  const baseCy = Math.round(safeY / WEB_CELL);
  const baseCz = Math.round(safeZ / WEB_CELL);

  let host: GalaxyNode = getGalaxyNode(0, 0, 0);
  let bestRatio = Infinity;
  const candidates: Array<{ node: GalaxyNode; dx: number; dy: number; dz: number; dist: number }> = [];

  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const node = getGalaxyNode(baseCx + dx, baseCy + dy, baseCz + dz);
        const rx = node.cx - safeX;
        const ry = node.cy - safeY;
        const rz = node.cz - safeZ;
        const dist = Math.hypot(rx, ry, rz);
        const ratio = dist / node.radius;
        if (ratio < bestRatio) {
          bestRatio = ratio;
          host = node;
        }
        candidates.push({ node, dx: rx, dy: ry, dz: rz, dist });
      }
    }
  }

  const lx = safeX - host.cx;
  const ly = safeY - host.cy;
  const lz = safeZ - host.cz;
  const rPlane = Math.hypot(lx, lz);
  const rCore = Math.hypot(lx, ly, lz);
  const invC = rCore > 1e-4 ? 1 / rCore : 1;
  const coreDir: Vec3d = rCore > 1e-4 ? { x: -lx * invC, y: -ly * invC, z: -lz * invC } : { x: 0, y: 0, z: -1 };
  const galacticUp: Vec3d = { x: 0, y: 1, z: 0 };

  const voidFactor = smoothstep(host.radius * 1.08, host.radius * 1.95, rCore);
  const radialFalloff = Math.exp(-rPlane / (host.radius * 0.42));
  const vertFalloff = Math.exp(-(ly * ly) / (2 * GALAXY_DISK_H * GALAXY_DISK_H));
  const barAngle = Math.atan2(lz, lx);
  // Phase offset chosen so the home disk baseline (gx 10..44, gy -12..-8, gz 4) sits cleanly inside a spiral arm.
  const spiralLog = ARM_TWIST * Math.log(Math.max(0.2, rPlane / (host.radius * 0.14)));
  const rawArm = 0.5 + 0.5 * Math.cos(SPIRAL_ARMS * (barAngle + 0.345) - spiralLog);
  const armPhase = rawArm * rawArm;

  const coreDensity = Math.min(1, Math.exp(-rCore / GALAXY_BULGE_R) * 1.15);
  const diskDensity = Math.min(1, radialFalloff * vertFalloff * (0.42 + 0.78 * armPhase) * (1 - voidFactor));
  const region = classifyRegion(rPlane, Math.abs(ly), rCore, armPhase, host.radius, voidFactor);

  // Exclude active host galaxy when inside it; include receding host galaxy once out in intergalactic void.
  const includeHostAsNeighbor = voidFactor > 0.35;
  candidates.sort((a, b) => a.dist - b.dist);
  const neighbors: NeighborGalaxy[] = [];
  for (let i = 0; i < candidates.length && neighbors.length < 4; i++) {
    const c = candidates[i];
    if (c.node.id === host.id && !includeHostAsNeighbor) continue;
    if (c.dist < 1e-3) continue;
    const invD = 1 / c.dist;
    const isHomeReceding = c.node.id === host.id;
    const angRadius = Math.max(0.015, Math.min(0.24, Math.atan2(c.node.radius * 0.45, c.dist)));
    neighbors.push({
      dirX: c.dx * invD,
      dirY: c.dy * invD,
      dirZ: c.dz * invD,
      angRadius,
      tilt: isHomeReceding ? Math.max(0.18, Math.abs(c.dy * invD)) : c.node.tilt,
      roll: c.node.roll % TWO_PI,
      colorR: c.node.colorR,
      colorG: c.node.colorG,
      colorB: c.node.colorB,
      brightness: isHomeReceding ? 1.25 : c.node.brightness,
      spiral: c.node.spiral,
    });
  }

  return {
    region,
    galaxyId: host.id,
    localPos: { x: lx, y: ly, z: lz },
    coreDir,
    galacticUp,
    rCore,
    diskDensity,
    coreDensity,
    armPhase,
    voidFactor,
    neighbors,
  };
}
