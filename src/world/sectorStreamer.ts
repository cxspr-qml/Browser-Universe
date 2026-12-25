import type {
  BeltRingDef,
  BlackHoleDef,
  PlanetDef,
  PlanetKind,
  SectorData,
  StarDef,
} from '../engine/types';
import { buildPalette, makeName, makeRng, scatterRogueAsteroids } from './sectorHelpers';
import { makeStarName, pickStarSpec } from './starCatalog';
import { makeStarterSector } from './starterSector';

export const SECTOR_SIZE = 4000;

export function generateSector(sx: number, sy: number, sz: number): SectorData {
  if (sx === 0 && sy === 0 && sz === 0) {
    return makeStarterSector(
      SECTOR_SIZE,
      (bx, by, bz, rng, avoid) => scatterRogueAsteroids(bx, by, bz, SECTOR_SIZE, rng, avoid),
      makeRng(0, 0, 0)
    );
  }

  const rng = makeRng(sx, sy, sz);
  const baseX = (sx + 0.5) * SECTOR_SIZE;
  const baseY = (sy + 0.5) * SECTOR_SIZE;
  const baseZ = (sz + 0.5) * SECTOR_SIZE;

  const planets: PlanetDef[] = [];
  const stars: StarDef[] = [];
  const blackHoles: BlackHoleDef[] = [];
  const placed: { x: number; y: number; z: number; minR: number }[] = [];

  const tryPlace = (minSep: number): { x: number; y: number; z: number } | null => {
    for (let a = 0; a < 16; a++) {
      const px = baseX + (rng() - 0.5) * (SECTOR_SIZE * 0.72);
      const py = baseY + (rng() - 0.5) * (SECTOR_SIZE * 0.62);
      const pz = baseZ + (rng() - 0.5) * (SECTOR_SIZE * 0.72);
      let ok = true;
      for (let i = 0; i < placed.length; i++) {
        if (Math.hypot(px - placed[i].x, py - placed[i].y, pz - placed[i].z) < minSep) {
          ok = false;
          break;
        }
      }
      if (ok) return { x: px, y: py, z: pz };
    }
    return null;
  };

  // Guaranteed distant black hole in forward adjacent sector (0,0,-1)
  if (sx === 0 && sy === 0 && sz === -1) {
    const bh: BlackHoleDef = {
      id: 'sector-0-0--1-bh',
      name: 'SINGULARITY 01',
      position: { x: 420, y: 260, z: -4600 },
      radius: 19,
      mass: 0.35 * 62 * 62 * 62 * 2.4,
      rotation: 0.22,
      colorA: [1.0, 0.78, 0.42],
      colorB: [0.92, 0.38, 0.18],
      seed: 7.7,
    };
    blackHoles.push(bh);
    placed.push({ x: bh.position.x, y: bh.position.y, z: bh.position.z, minR: 320 });
  }

  // Primary O-M star (~85% of sectors)
  if (rng() < 0.85) {
    const pos = tryPlace(1250);
    if (pos) {
      const spec = pickStarSpec(rng());
      const r = 65 + rng() * 45;
      stars.push({
        id: `${sx},${sy},${sz}-star`,
        name: makeStarName(spec.cls, rng),
        cls: spec.cls,
        position: pos,
        radius: r,
        mass: 0.35 * r * r * r * 1.15,
        coreColor: spec.coreRgb,
        coronaColor: spec.coronaRgb,
        lightColor: spec.lightRgb,
        seed: rng() * 100,
      });
      placed.push({ x: pos.x, y: pos.y, z: pos.z, minR: 280 });
    }
  }

  // Rare black hole in outer sectors (~14% chance, never in starter sector)
  if (blackHoles.length === 0 && rng() < 0.14) {
    const pos = tryPlace(1350);
    if (pos) {
      const rs = 14 + rng() * 8;
      blackHoles.push({
        id: `${sx},${sy},${sz}-bh`,
        name: `VORTEX ${(Math.abs(sx + sy * 3 + sz * 7) % 90) + 10}`,
        position: pos,
        radius: rs,
        mass: 0.35 * 60 * 60 * 60 * 2.2,
        rotation: (rng() - 0.5) * 0.9,
        colorA: [1.0, 0.78, 0.42],
        colorB: [0.92, 0.38, 0.18],
        seed: rng() * 100,
      });
      placed.push({ x: pos.x, y: pos.y, z: pos.z, minR: 300 });
    }
  }

  // 2-3 proportional planets spaced 1250-1700 u apart
  const planetCount = 2 + (rng() < 0.55 ? 1 : 0);
  for (let i = 0; i < planetCount; i++) {
    const pos = tryPlace(1250 + rng() * 450);
    if (!pos) continue;
    const roll = rng();
    const kind: PlanetKind = roll < 0.52 ? 'rocky' : roll < 0.84 ? 'gas' : 'lava';
    const r = kind === 'gas' ? 52 + rng() * 20 : 24 + rng() * 8;
    const pal = buildPalette(kind, rng);
    planets.push({
      id: `${sx},${sy},${sz}-p${i}`,
      name: makeName(rng),
      kind,
      position: pos,
      radius: r,
      mass: 0.35 * r * r * r,
      softening: r * 0.5,
      soiRadius: kind === 'gas' ? 680 : 420,
      spinSpeed: 0.012 + rng() * 0.024,
      axialTilt: (rng() - 0.5) * 0.6,
      ...pal,
      ring:
        kind === 'gas' && rng() < 0.62
          ? {
              innerScale: 1.45,
              outerScale: 2.35,
              colorA: [0.95, 0.86, 0.72],
              colorB: [0.58, 0.46, 0.38],
            }
          : undefined,
      orbitCluster:
        rng() < 0.35
          ? {
              count: 18 + Math.floor(rng() * 11),
              innerR: 1.55,
              outerR: 2.45,
              tiltX: (rng() - 0.5) * 0.8,
              tiltZ: (rng() - 0.5) * 0.6,
              spinSpeed: 0.02 + rng() * 0.04,
              seed: rng() * 100,
            }
          : undefined,
      seed: rng() * 100,
    });
    placed.push({ x: pos.x, y: pos.y, z: pos.z, minR: r * 3.5 });
  }

  let beltRing: BeltRingDef | undefined;
  if (planets.length > 0 && rng() < 0.15) {
    const anchor = planets[0];
    beltRing = {
      id: `${sx},${sy},${sz}-belt`,
      center: { x: anchor.position.x, y: anchor.position.y, z: anchor.position.z },
      innerR: anchor.radius * 3.4 + 40,
      outerR: anchor.radius * 5.2 + 90,
      count: 180 + Math.floor(rng() * 61),
      tiltX: (rng() - 0.5) * 0.9,
      tiltZ: (rng() - 0.5) * 0.6,
      spinSpeed: 0.012 + rng() * 0.016,
      seed: rng() * 100,
    };
  }

  return {
    key: `${sx},${sy},${sz}`,
    sx,
    sy,
    sz,
    planets,
    stars,
    blackHoles,
    rogueAsteroids: scatterRogueAsteroids(baseX, baseY, baseZ, SECTOR_SIZE, rng, placed),
    beltRing,
  };
}

export class SectorStreamer {
  private readonly cache = new Map<string, SectorData>();
  private lastKey = '';
  activeSectors: SectorData[] = [];

  update(posX: number, posY: number, posZ: number): boolean {
    const cx = Math.floor(posX / SECTOR_SIZE);
    const cy = Math.floor(posY / SECTOR_SIZE);
    const cz = Math.floor(posZ / SECTOR_SIZE);
    const centerKey = `${cx},${cy},${cz}`;
    if (centerKey === this.lastKey) return false;
    this.lastKey = centerKey;

    const keep = new Set<string>();
    const list: SectorData[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const sx = cx + dx;
          const sy = cy + dy;
          const sz = cz + dz;
          const key = `${sx},${sy},${sz}`;
          keep.add(key);
          let sector = this.cache.get(key);
          if (!sector) {
            sector = generateSector(sx, sy, sz);
            this.cache.set(key, sector);
          }
          list.push(sector);
        }
      }
    }

    for (const key of this.cache.keys()) {
      if (!keep.has(key)) this.cache.delete(key);
    }
    this.activeSectors = list;
    return true;
  }
}
