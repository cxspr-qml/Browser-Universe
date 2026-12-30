import * as THREE from 'three';
import type { BhInteriorState } from '../types/space';
import {
  BH_ARCHIVE_FRAG, BH_ARCHIVE_VERT, BH_CORE_FRAG, BH_CORE_VERT,
  BH_FOLD_FRAG, BH_FOLD_VERT, BH_VEIL_FRAG, BH_VEIL_VERT,
} from '../shaders/blackHoleShaders';

export interface BhInteriorRig {
  readonly group: THREE.Group;
  update(time: number, exposure: number, interior: BhInteriorState | undefined, blend01: number): void;
  dispose(): void;
}

const ARCHIVE_EDGE = 0.38;
const FOLD_EDGE = 0.72;
const FADE_HALF = 0.08;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / Math.max(edge1 - edge0, 1e-5), 0), 1);
  return t * t * (3 - 2 * t);
}

function buildTesseractRibbonGeometry(): THREE.BufferGeometry {
  const verts4: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 16; i += 1) {
    verts4.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
  }
  const edges: Array<[number, number, number]> = [];
  for (let i = 0; i < 16; i += 1) {
    for (let bit = 0; bit < 4; bit += 1) {
      const j = i ^ (1 << bit);
      if (j > i) edges.push([i, j, bit === 3 ? 1 : 0]);
    }
  }
  const edgeCount = edges.length;
  const vertCount = edgeCount * 4;
  const pos = new Float32Array(vertCount * 3);
  const pos4A = new Float32Array(vertCount * 4);
  const pos4B = new Float32Array(vertCount * 4);
  const edgeEnd = new Float32Array(vertCount);
  const edgeSide = new Float32Array(vertCount);
  const edgeKind = new Float32Array(vertCount);
  const indices = new Uint16Array(edgeCount * 6);

  for (let e = 0; e < edgeCount; e += 1) {
    const [ia, ib, kind] = edges[e];
    const va = verts4[ia];
    const vb = verts4[ib];
    const bv = e * 4;
    for (let c = 0; c < 4; c += 1) {
      const v = bv + c;
      const o4 = v * 4;
      pos4A[o4] = va[0]; pos4A[o4 + 1] = va[1]; pos4A[o4 + 2] = va[2]; pos4A[o4 + 3] = va[3];
      pos4B[o4] = vb[0]; pos4B[o4 + 1] = vb[1]; pos4B[o4 + 2] = vb[2]; pos4B[o4 + 3] = vb[3];
      edgeEnd[v] = c >= 2 ? 1 : 0;
      edgeSide[v] = c % 2 === 0 ? -1 : 1;
      edgeKind[v] = kind;
    }
    const bi = e * 6;
    indices[bi] = bv; indices[bi + 1] = bv + 1; indices[bi + 2] = bv + 2;
    indices[bi + 3] = bv + 2; indices[bi + 4] = bv + 1; indices[bi + 5] = bv + 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aPos4A', new THREE.BufferAttribute(pos4A, 4));
  geo.setAttribute('aPos4B', new THREE.BufferAttribute(pos4B, 4));
  geo.setAttribute('aEdgeEnd', new THREE.BufferAttribute(edgeEnd, 1));
  geo.setAttribute('aEdgeSide', new THREE.BufferAttribute(edgeSide, 1));
  geo.setAttribute('aEdgeKind', new THREE.BufferAttribute(edgeKind, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 22);
  return geo;
}

function makeLayer(
  name: string,
  geo: THREE.BufferGeometry,
  vert: string,
  frag: string,
  uniforms: Record<string, THREE.IUniform>,
  side: THREE.Side,
  blending: THREE.Blending,
  order: number,
): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms,
    side,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  return { mesh, mat };
}

export function createBhInteriorRig(): BhInteriorRig {
  const group = new THREE.Group();
  group.name = 'bh_interior_rig';
  group.visible = false;

  const veilGeo = new THREE.SphereGeometry(20, 24, 16);
  const archiveGeo = new THREE.SphereGeometry(18, 24, 16);
  const foldGeo = buildTesseractRibbonGeometry();
  const coreGeo = new THREE.SphereGeometry(16, 24, 16);

  const veilU = { uTime: { value: 0 }, uExposure: { value: 1 }, uBlend: { value: 0 }, uDepth: { value: 0 }, uEject: { value: 0 } };
  const archiveU = { uTime: { value: 0 }, uExposure: { value: 1 }, uWeight: { value: 0 }, uDepth: { value: 0 } };
  const foldU = { uTime: { value: 0 }, uExposure: { value: 1 }, uWeight: { value: 0 }, uDepth: { value: 0 } };
  const coreU = { uTime: { value: 0 }, uExposure: { value: 1 }, uWeight: { value: 0 }, uEject: { value: 0 } };

  const veil = makeLayer('bh_interior_veil', veilGeo, BH_VEIL_VERT, BH_VEIL_FRAG, veilU, THREE.BackSide, THREE.NormalBlending, 10);
  const archive = makeLayer('bh_interior_archive', archiveGeo, BH_ARCHIVE_VERT, BH_ARCHIVE_FRAG, archiveU, THREE.BackSide, THREE.AdditiveBlending, 11);
  const fold = makeLayer('bh_interior_fold', foldGeo, BH_FOLD_VERT, BH_FOLD_FRAG, foldU, THREE.DoubleSide, THREE.AdditiveBlending, 12);
  const core = makeLayer('bh_interior_core', coreGeo, BH_CORE_VERT, BH_CORE_FRAG, coreU, THREE.BackSide, THREE.AdditiveBlending, 13);

  group.add(veil.mesh, archive.mesh, fold.mesh, core.mesh);
  let disposed = false;

  return {
    group,
    update(time: number, exposure: number, interior: BhInteriorState | undefined, blend01: number): void {
      if (disposed || !interior || blend01 <= 0.001) {
        group.visible = false;
        return;
      }
      group.visible = true;
      const b = Math.min(Math.max(blend01, 0), 1);
      const d = Math.min(Math.max(interior.depth01, 0), 1);
      const eject = interior.ejecting ? Math.min(Math.max(interior.ejectProg, 0), 1) : 0;

      const wArchive = b * (1 - smoothstep(ARCHIVE_EDGE - FADE_HALF, ARCHIVE_EDGE + FADE_HALF, d));
      const wFold = b * smoothstep(ARCHIVE_EDGE - FADE_HALF, ARCHIVE_EDGE + FADE_HALF, d) * (1 - smoothstep(FOLD_EDGE - FADE_HALF, FOLD_EDGE + FADE_HALF, d));
      const wCore = b * smoothstep(FOLD_EDGE - FADE_HALF, FOLD_EDGE + FADE_HALF, d);

      veilU.uTime.value = time; veilU.uExposure.value = exposure; veilU.uBlend.value = b; veilU.uDepth.value = d; veilU.uEject.value = eject;
      archiveU.uTime.value = time; archiveU.uExposure.value = exposure; archiveU.uWeight.value = wArchive; archiveU.uDepth.value = d;
      foldU.uTime.value = time; foldU.uExposure.value = exposure; foldU.uWeight.value = wFold; foldU.uDepth.value = d;
      coreU.uTime.value = time; coreU.uExposure.value = exposure; coreU.uWeight.value = wCore; coreU.uEject.value = eject;

      veil.mesh.visible = true;
      archive.mesh.visible = wArchive > 0.002;
      fold.mesh.visible = wFold > 0.002;
      core.mesh.visible = wCore > 0.002;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      group.visible = false;
      veilGeo.dispose(); archiveGeo.dispose(); foldGeo.dispose(); coreGeo.dispose();
      veil.mat.dispose(); archive.mat.dispose(); fold.mat.dispose(); core.mat.dispose();
    },
  };
}
