import * as THREE from 'three';
import { createStarDustMaterial } from '../render/dustShader';
import { computeGlareState, type GlareState } from '../render/glareState';
import type { StarSystem, SystemArchetype, Vec3d } from '../types/space';

export interface StarDustField {
  points: THREE.Points;
  geo: THREE.BufferGeometry;
  mat: THREE.ShaderMaterial;
}

export function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const info = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(info);
  } catch {
    return false;
  }
}

export function buildStarDustField(): StarDustField {
  const count = 340;
  const box = 480;
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const col = new Float32Array(count * 3);
  let s = 1337;
  const rand = (): number => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rand() - 0.5) * box;
    pos[i * 3 + 1] = (rand() - 0.5) * box;
    pos[i * 3 + 2] = (rand() - 0.5) * box;
    size[i] = 1.1 + rand() * 2.3;
    const warm = rand() > 0.62;
    col[i * 3] = warm ? 1.0 : 0.72;
    col[i * 3 + 1] = warm ? 0.88 : 0.88;
    col[i * 3 + 2] = warm ? 0.68 : 1.0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  const mat = createStarDustMaterial(box);
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, geo, mat };
}

export function readInitialArchetypeOverride(): SystemArchetype | undefined {
  try {
    const p = new URLSearchParams(window.location.search).get('sys');
    if (p === 'single' || p === 'binary' || p === 'blackhole') return p;
  } catch {
    return undefined;
  }
  return undefined;
}

export function updateDominantGlare(
  system: StarSystem,
  simTime: number,
  shipX: number,
  shipY: number,
  shipZ: number,
  camFwd: THREE.Vector3,
  scratchWp: Vec3d,
  outStarDir: THREE.Vector3,
  outGlare: GlareState
): GlareState {
  if (system.stars.length === 0) {
    if (system.blackHole) {
      system.blackHole.getPosition(simTime, scratchWp);
      const dx = scratchWp.x - shipX;
      const dy = scratchWp.y - shipY;
      const dz = scratchWp.z - shipZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 1e-4) outStarDir.set(dx / dist, dy / dist, dz / dist);
      else outStarDir.set(0, 0, -1);
    } else {
      outStarDir.set(0, 0, -1);
    }
    return computeGlareState(1, 1, 0, 'BH', 0, outGlare);
  }

  let bestIdx = 0;
  let bestScore = -1;
  let bestDist = 1;
  let bestDx = 0;
  let bestDy = 0;
  let bestDz = -1;

  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i];
    st.getPosition(simTime, scratchWp);
    const dx = scratchWp.x - shipX;
    const dy = scratchWp.y - shipY;
    const dz = scratchWp.z - shipZ;
    const dist = Math.hypot(dx, dy, dz);
    const score = st.luminosity / Math.max(1, dist * dist);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
      bestDist = dist;
      bestDx = dx;
      bestDy = dy;
      bestDz = dz;
    }
  }

  if (bestDist > 1e-4) outStarDir.set(bestDx / bestDist, bestDy / bestDist, bestDz / bestDist);
  else outStarDir.set(0, 0, -1);

  const dom = system.stars[bestIdx];
  const viewDotStar = camFwd.dot(outStarDir);
  return computeGlareState(bestDist, dom.radius, dom.luminosity, dom.cls, viewDotStar, outGlare);
}
