import * as THREE from 'three';

const DEFAULT_SEED = 19057;
const GRID_CELLS = 12;
const HIGH_RES = 512;
const LOW_RES = 256;

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2Periodic(ix, iy, period, seed);
  const n10 = hash2Periodic(ix + 1, iy, period, seed);
  const n01 = hash2Periodic(ix, iy + 1, period, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, period, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm(u: number, v: number, seed: number): number {
  const o1 = periodicValueNoise(u, v, 4, seed);
  const o2 = periodicValueNoise(u, v, 8, seed + 31);
  const o3 = periodicValueNoise(u, v, 16, seed + 67);
  return o1 * 0.56 + o2 * 0.30 + o3 * 0.14;
}

// CPU-baked seamless toroidal RGBA8 granulation map (no FBOs or float extensions required).
export function createGranulationTexture(isHighEnd: boolean): THREE.DataTexture {
  const size = isHighEnd ? HIGH_RES : LOW_RES;
  const data = new Uint8Array(size * size * 4);
  const rng = createRng(DEFAULT_SEED);
  const cellCount = GRID_CELLS * GRID_CELLS;

  const seedX = new Float32Array(cellCount);
  const seedY = new Float32Array(cellCount);
  const seedBias = new Float32Array(cellCount);
  const seedBright = new Float32Array(cellCount);
  const seedPore = new Float32Array(cellCount);

  for (let cy = 0; cy < GRID_CELLS; cy++) {
    for (let cx = 0; cx < GRID_CELLS; cx++) {
      const idx = cy * GRID_CELLS + cx;
      seedX[idx] = cx + 0.14 + rng() * 0.72;
      seedY[idx] = cy + 0.14 + rng() * 0.72;
      // Small additive weights vary polygonal cell sizes organically without collapsing cells.
      seedBias[idx] = (rng() - 0.5) * 0.18;
      seedBright[idx] = 0.78 + rng() * 0.28;
      seedPore[idx] = rng();
    }
  }

  const invSize = 1 / size;
  const warpAmp = 0.036;

  for (let py = 0; py < size; py++) {
    const v = (py + 0.5) * invSize;
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) * invSize;

      const warpX = periodicFbm(u + 0.17, v + 0.43, 101) - 0.5;
      const warpY = periodicFbm(u + 0.71, v + 0.13, 211) - 0.5;
      const warpVal = clamp01(0.5 + (warpX + warpY) * 0.85);

      const wu = u + warpX * warpAmp;
      const wv = v + warpY * warpAmp;
      const gx = ((wu % 1) + 1) % 1 * GRID_CELLS;
      const gy = ((wv % 1) + 1) % 1 * GRID_CELLS;
      const baseCx = Math.floor(gx);
      const baseCy = Math.floor(gy);

      let f1 = 1e9;
      let f2 = 1e9;
      let f3 = 1e9;
      let bestRawD = 1e9;
      let bestBright = 1.0;
      let bestPore = 0.0;

      // 5x5 periodic neighborhood guarantees exact F1/F2/F3 with jitter + additive size weights.
      for (let oy = -2; oy <= 2; oy++) {
        let ny = baseCy + oy;
        let wrapY = 0;
        if (ny < 0) {
          ny += GRID_CELLS;
          wrapY = -GRID_CELLS;
        } else if (ny >= GRID_CELLS) {
          ny -= GRID_CELLS;
          wrapY = GRID_CELLS;
        }
        const rowOffset = ny * GRID_CELLS;
        for (let ox = -2; ox <= 2; ox++) {
          let nx = baseCx + ox;
          let wrapX = 0;
          if (nx < 0) {
            nx += GRID_CELLS;
            wrapX = -GRID_CELLS;
          } else if (nx >= GRID_CELLS) {
            nx -= GRID_CELLS;
            wrapX = GRID_CELLS;
          }
          const idx = rowOffset + nx;
          const dx = seedX[idx] + wrapX - gx;
          const dy = seedY[idx] + wrapY - gy;
          const rawD = Math.sqrt(dx * dx + dy * dy);
          const d = rawD + seedBias[idx];
          if (d < f1) {
            f3 = f2;
            f2 = f1;
            f1 = d;
            bestRawD = rawD;
            bestBright = seedBright[idx];
            bestPore = seedPore[idx];
          } else if (d < f2) {
            f3 = f2;
            f2 = d;
          } else if (d < f3) {
            f3 = d;
          }
        }
      }

      const edge = Math.max(0, f2 - f1);
      // Ultra-narrow espresso gutter width matching crisp polygonal DKIST granulation.
      const laneEdgeLo = 0.005 + warpVal * 0.006;
      const laneEdgeHi = 0.048 + warpVal * 0.018;
      const laneMask = smoothstep(laneEdgeLo, laneEdgeHi, edge);

      // Flat-topped convex granule dome filling tightly to the narrow dark gutter.
      const normDist = clamp01(bestRawD / 0.84);
      const parabolic = 1 - normDist * normDist * 0.65;
      const dome = clamp01((parabolic * 0.78 + smoothstep(0, 1, 1 - normDist) * 0.22) * bestBright);

      // Micro-plasma turbulence plus occasional bright magnetic points tucked in dark junctions.
      const microA = periodicValueNoise(u, v, 24, 307);
      const microB = periodicValueNoise(u, v, 48, 419);
      const micro = microA * 0.62 + microB * 0.38;

      const vertexProximity = (1 - smoothstep(0.015, 0.075, edge)) * (1 - smoothstep(0.02, 0.12, f3 - f2));
      const speckNoise = smoothstep(0.76, 0.96, periodicValueNoise(u, v, 36, 521));
      const magPoint = vertexProximity * speckNoise * (bestPore > 0.35 ? 1.0 : 0.35);
      const alphaCh = clamp01(micro * 0.68 + magPoint * 0.95);

      const outIdx = (py * size + px) * 4;
      data[outIdx] = (laneMask * 255 + 0.5) | 0;
      data[outIdx + 1] = (dome * 255 + 0.5) | 0;
      data[outIdx + 2] = (warpVal * 255 + 0.5) | 0;
      data[outIdx + 3] = (alphaCh * 255 + 0.5) | 0;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
