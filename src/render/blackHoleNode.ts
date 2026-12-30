import * as THREE from 'three';
import type { BhVariant, BlackHoleBody } from '../types/space';
import {
  BH_DISC_FRAG, BH_DISC_VERT, BH_JET_FRAG, BH_JET_VERT, BH_LENS_FRAG, BH_LENS_VERT,
} from '../shaders/blackHoleShaders';

export interface BlackHoleNodeRig {
  readonly group: THREE.Group;
  readonly variant: BhVariant;
  update(time: number, exposure: number, camDistRatio?: number): void;
  dispose(): void;
}

const LENS_SHELL_SCALE = 5.6;
const JET_HEIGHT_RS = 18.0;
const JET_BASE_Y_RS = 0.85;

function resolveVariant(bh: BlackHoleBody): BhVariant {
  if (bh.variant) return bh.variant;
  return bh.discOuterR > bh.discInnerR ? 'gargantua' : 'dormant';
}

function buildDiscAndTorusGeo(innerR: number, outerR: number, includeTorus: boolean): THREE.BufferGeometry {
  const ringSegs = 72;
  const ringVerts = (ringSegs + 1) * 2;
  const ringIdxCount = ringSegs * 6;
  const tMaj = includeTorus ? 48 : 0;
  const tMin = includeTorus ? 10 : 0;
  const tVerts = includeTorus ? (tMaj + 1) * (tMin + 1) : 0;
  const totalVerts = ringVerts + tVerts;

  const pos = new Float32Array(totalVerts * 3);
  const part = new Float32Array(totalVerts);
  const indices = new Uint16Array(ringIdxCount + tMaj * tMin * 6);

  for (let i = 0; i <= ringSegs; i += 1) {
    const phi = (i / ringSegs) * Math.PI * 2;
    const cx = Math.cos(phi);
    const cz = Math.sin(phi);
    const vi = i * 2;
    const oi = vi * 3;
    const oo = (vi + 1) * 3;
    pos[oi] = cx * innerR; pos[oi + 1] = 0; pos[oi + 2] = cz * innerR;
    pos[oo] = cx * outerR; pos[oo + 1] = 0; pos[oo + 2] = cz * outerR;
    if (i < ringSegs) {
      const bi = i * 6;
      indices[bi] = vi; indices[bi + 1] = vi + 1; indices[bi + 2] = vi + 2;
      indices[bi + 3] = vi + 2; indices[bi + 4] = vi + 1; indices[bi + 5] = vi + 3;
    }
  }

  if (includeTorus) {
    const tInner = innerR * 1.95;
    const tCenter = (tInner + outerR) * 0.5;
    const tTubeR = (outerR - tInner) * 0.52;
    const tTubeH = tTubeR * 0.68;
    const stride = tMin + 1;
    for (let u = 0; u <= tMaj; u += 1) {
      const phi = (u / tMaj) * Math.PI * 2;
      const cphi = Math.cos(phi);
      const sphi = Math.sin(phi);
      for (let v = 0; v <= tMin; v += 1) {
        const theta = (v / tMin) * Math.PI * 2;
        const rad = tCenter + Math.cos(theta) * tTubeR;
        const vi = ringVerts + u * stride + v;
        const o = vi * 3;
        pos[o] = cphi * rad; pos[o + 1] = Math.sin(theta) * tTubeH; pos[o + 2] = sphi * rad;
        part[vi] = 1;
        if (u < tMaj && v < tMin) {
          const b = vi + stride;
          const bi = ringIdxCount + (u * tMin + v) * 6;
          indices[bi] = vi; indices[bi + 1] = b; indices[bi + 2] = vi + 1;
          indices[bi + 3] = vi + 1; indices[bi + 4] = b; indices[bi + 5] = b + 1;
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

function buildInstancedJetGeometry(rs: number): THREE.InstancedBufferGeometry {
  const base = new THREE.CylinderGeometry(rs * 1.45, rs * 0.28, rs * JET_HEIGHT_RS, 20, 1, true);
  base.translate(0, rs * (JET_BASE_Y_RS + JET_HEIGHT_RS * 0.5), 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.getAttribute('position'));
  geo.setAttribute('normal', base.getAttribute('normal'));
  geo.setAttribute('uv', base.getAttribute('uv'));
  geo.setAttribute('aJetSign', new THREE.InstancedBufferAttribute(new Float32Array([1, -1]), 1));
  geo.instanceCount = 2;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rs * (JET_BASE_Y_RS + JET_HEIGHT_RS + 1.5));
  base.dispose();
  return geo;
}

export function buildTieredBlackHoleNode(
  bh: BlackHoleBody,
  sphereGeo: THREE.BufferGeometry,
  exposure: number,
): BlackHoleNodeRig {
  const variant = resolveVariant(bh);
  const variantIdx = variant === 'dormant' ? 0 : variant === 'gargantua' ? 1 : 2;
  const rs = Math.max(bh.radius, 1);

  const group = new THREE.Group();
  group.name = `bh_node_${bh.id}_${variant}`;

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.ShaderMaterial[] = [];

  const lensU = {
    uTime: { value: 0 },
    uExposure: { value: exposure },
    uVariant: { value: variantIdx },
    uShellScale: { value: LENS_SHELL_SCALE },
    uColorA: { value: new THREE.Color(bh.colorA[0], bh.colorA[1], bh.colorA[2]) },
    uColorB: { value: new THREE.Color(bh.colorB[0], bh.colorB[1], bh.colorB[2]) },
  };
  const lensMat = new THREE.ShaderMaterial({
    vertexShader: BH_LENS_VERT, fragmentShader: BH_LENS_FRAG, uniforms: lensU,
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.NormalBlending,
  });
  ownedMats.push(lensMat);

  const lensMesh = new THREE.Mesh(sphereGeo, lensMat);
  lensMesh.name = 'bh_lens_shell';
  lensMesh.scale.setScalar(rs * LENS_SHELL_SCALE);
  lensMesh.renderOrder = 2;
  group.add(lensMesh);

  let discU: { uTime: THREE.IUniform<number>; uExposure: THREE.IUniform<number> } | null = null;
  let jetU: { uTime: THREE.IUniform<number>; uExposure: THREE.IUniform<number> } | null = null;

  if (variant !== 'dormant') {
    const rawIn = bh.discInnerR > 0 ? bh.discInnerR : rs * 1.65;
    const rawOut = bh.discOuterR > rawIn ? bh.discOuterR : rs * 4.95;
    const innerR = Math.min(Math.max(rawIn, rs * 1.55), rs * 2.4);
    const outerR = Math.max(rawOut, rs * 4.95);
    const discGeo = buildDiscAndTorusGeo(innerR, outerR, variant === 'agn_torus');
    ownedGeos.push(discGeo);

    const du = {
      uTime: { value: 0 }, uExposure: { value: exposure },
      uInnerR: { value: innerR }, uOuterR: { value: outerR },
      uIsAgn: { value: variant === 'agn_torus' ? 1 : 0 },
      uColorA: { value: new THREE.Color(bh.colorA[0], bh.colorA[1], bh.colorA[2]) },
      uColorB: { value: new THREE.Color(bh.colorB[0], bh.colorB[1], bh.colorB[2]) },
    };
    discU = du;
    const discMat = new THREE.ShaderMaterial({
      vertexShader: BH_DISC_VERT, fragmentShader: BH_DISC_FRAG, uniforms: du,
      side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    ownedMats.push(discMat);

    const discMesh = new THREE.Mesh(discGeo, discMat);
    discMesh.name = variant === 'agn_torus' ? 'bh_disc_torus' : 'bh_disc';
    discMesh.rotation.set(bh.tiltX, 0, bh.tiltZ);
    discMesh.renderOrder = 3;
    group.add(discMesh);
  }

  if (variant === 'agn_torus') {
    const jetGeo = buildInstancedJetGeometry(rs);
    ownedGeos.push(jetGeo);
    const ju = { uTime: { value: 0 }, uExposure: { value: exposure } };
    jetU = ju;
    const jetMat = new THREE.ShaderMaterial({
      vertexShader: BH_JET_VERT, fragmentShader: BH_JET_FRAG, uniforms: ju,
      side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    ownedMats.push(jetMat);

    const jetMesh = new THREE.Mesh(jetGeo, jetMat);
    jetMesh.name = 'bh_polar_jets';
    jetMesh.rotation.set(bh.tiltX, 0, bh.tiltZ);
    jetMesh.renderOrder = 4;
    group.add(jetMesh);
  }

  let disposed = false;

  return {
    group,
    variant,
    update(time: number, nextExposure: number, camDistRatio = 2): void {
      if (disposed) return;
      const hiddenInside = camDistRatio < 0.995;
      group.visible = !hiddenInside;
      if (hiddenInside) return;
      lensU.uTime.value = time; lensU.uExposure.value = nextExposure;
      if (discU) { discU.uTime.value = time; discU.uExposure.value = nextExposure; }
      if (jetU) { jetU.uTime.value = time; jetU.uExposure.value = nextExposure; }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (let i = 0; i < ownedGeos.length; i += 1) ownedGeos[i].dispose();
      for (let i = 0; i < ownedMats.length; i += 1) ownedMats[i].dispose();
    },
  };
}
