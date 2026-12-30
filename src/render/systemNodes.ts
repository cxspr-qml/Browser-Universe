import * as THREE from 'three';
import { createCoronalVeilMaterial, createProminenceMaterial, createStarSurfaceMaterial } from '../shaders/starShaders';
import { createAccretionDiscMaterial, createAntiAliasedRingMaterial, createBlackHoleCoreMaterial, createDualPlanetMaterial } from '../shaders/systemShaders';
import type { BhVariant, BlackHoleBody, MoonBody, PlanetBody, StarBody, Vec3d } from '../types/space';
import { createAtmosphereMaterial } from './atmosphereShader';
import { buildTieredBlackHoleNode, type BlackHoleNodeRig } from './blackHoleNode';
import type { CompressedPoint } from './horizonCompress';
import { aberrateDirFwd, type RelativisticWarpState } from './relativisticWarp';

export interface CruisePinpoint { rx: number; ry: number; rz: number; r: number; g: number; b: number; }
export interface InterstellarRenderState { hideSystem: boolean; expandPos: number; expandScale: number; cruiseOrigin?: CruisePinpoint; cruiseTarget?: CruisePinpoint; }

export interface StarNode {
  body: StarBody; group: THREE.Group; surface: THREE.Mesh; prom: THREE.Mesh;
  surfaceMat: THREE.ShaderMaterial; promMat: THREE.ShaderMaterial; veil: THREE.Mesh; veilMat: THREE.ShaderMaterial;
}
export interface MoonNode { body: MoonBody; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; }
export interface PlanetNode {
  body: PlanetBody; group: THREE.Group; surface: THREE.Mesh;
  mat: THREE.ShaderMaterial; atmoMat: THREE.ShaderMaterial; ringMat: THREE.ShaderMaterial | null; moons: MoonNode[];
}

export function writeUnitDir(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, out: THREE.Vector3): void {
  const dx = tx - fx, dy = ty - fy, dz = tz - fz, len = Math.hypot(dx, dy, dz);
  if (len > 1e-4) out.set(dx / len, dy / len, dz / len);
  else out.set(0, 1, 0);
}

export function applyStarLight(u: Record<string, THREE.IUniform>, dA: THREE.Vector3, cA: [number, number, number], dB: THREE.Vector3, cB: [number, number, number]): void {
  u.uStarADir.value.copy(dA); u.uStarAColor.value.setRGB(cA[0], cA[1], cA[2]);
  u.uStarBDir.value.copy(dB); u.uStarBColor.value.setRGB(cB[0], cB[1], cB[2]);
}

export function applyWarpExpand(cp: CompressedPoint, warp: RelativisticWarpState | undefined, skip: boolean, abDir: Vec3d, ePos: number, oX: number, oY: number, oZ: number): number {
  let tp = 1;
  if (!skip && warp && warp.betaVis > 0.001) {
    const dFac = aberrateDirFwd(cp.rx, cp.ry, cp.rz, warp, abDir);
    cp.rx = abDir.x * cp.renderDist; cp.ry = abDir.y * cp.renderDist; cp.rz = abDir.z * cp.renderDist;
    tp = Math.min(1.0, Math.max(0.25, 1 / Math.max(0.2, dFac)));
  }
  if (ePos < 0.999) {
    cp.rx = oX + (cp.rx - oX) * ePos; cp.ry = oY + (cp.ry - oY) * ePos; cp.rz = oZ + (cp.rz - oZ) * ePos;
  }
  return tp;
}

// Tests whether a distant body center lies inside the true angular cone subtended by the dominant star.
export function isBehindStarCone(pDist: number, domDist: number, dot: number, domR: number): boolean {
  if (pDist <= domDist || domDist <= 0 || domR <= 0) return false;
  const sinStar = Math.min(1, domR / Math.max(domR, domDist));
  const cosCone = Math.sqrt(Math.max(0, 1 - sinStar * sinStar));
  return dot / Math.max(1e-4, pDist) > cosCone;
}

export function buildStarNodes(
  stars: StarBody[], sphereGeo: THREE.BufferGeometry, quadGeo: THREE.BufferGeometry,
  granTex: THREE.DataTexture, veilStrength: number, exposure: number,
  root: THREE.Group, disposables: { dispose: () => void }[]
): StarNode[] {
  const nodes: StarNode[] = [];
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i], group = new THREE.Group();
    const surfaceMat = createStarSurfaceMaterial(s);
    const promMat = createProminenceMaterial(s);
    const veilMat = createCoronalVeilMaterial(s.coreColor, s.coronaColor, veilStrength);
    surfaceMat.uniforms.uGranTex.value = granTex;
    surfaceMat.uniforms.uHasGranTex.value = 1;
    surfaceMat.uniforms.uExposure.value = promMat.uniforms.uExposure.value = veilMat.uniforms.uExposure.value = exposure;
    const surface = new THREE.Mesh(sphereGeo, surfaceMat);
    const prom = new THREE.Mesh(sphereGeo, promMat);
    prom.scale.setScalar(1.045); prom.renderOrder = 1;
    const veil = new THREE.Mesh(quadGeo, veilMat);
    veil.scale.setScalar(4.8); veil.renderOrder = 2;
    group.add(surface, prom, veil); root.add(group);
    disposables.push(surfaceMat, promMat, veilMat);
    nodes.push({ body: s, group, surface, prom, surfaceMat, promMat, veil, veilMat });
  }
  return nodes;
}

export function buildBlackHoleNodes(
  bh: BlackHoleBody, sphereGeo: THREE.BufferGeometry, exposure: number,
  root: THREE.Group, disposables: { dispose: () => void }[]
): { group: THREE.Group; discMat: THREE.ShaderMaterial } {
  const group = new THREE.Group();
  const coreMat = createBlackHoleCoreMaterial();
  const core = new THREE.Mesh(sphereGeo, coreMat); core.renderOrder = 1;
  const discGeo = new THREE.RingGeometry(bh.discInnerR / bh.radius, bh.discOuterR / bh.radius, 72, 1);
  const discMat = createAccretionDiscMaterial(bh);
  discMat.uniforms.uExposure.value = exposure;
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.rotation.set(Math.PI * 0.5 - bh.tiltX, 0, bh.tiltZ); disc.renderOrder = 2;
  group.add(core, disc); root.add(group);
  disposables.push(coreMat, discGeo, discMat);
  return { group, discMat };
}

export function buildTieredBhNode(
  bh: BlackHoleBody, sysBadge: string | undefined, sphereGeo: THREE.BufferGeometry,
  exposure: number, root: THREE.Group, variantOverride?: BhVariant,
): BlackHoleNodeRig {
  const variant: BhVariant = variantOverride ?? bh.variant ?? (sysBadge === 'DORMANT BH' ? 'dormant' : 'gargantua');
  const rig = buildTieredBlackHoleNode(bh.variant === variant ? bh : { ...bh, variant }, sphereGeo, exposure);
  root.add(rig.group);
  return rig;
}

export function buildPlanetNodes(
  planets: PlanetBody[], sphereGeo: THREE.BufferGeometry, starADir: THREE.Vector3,
  exposure: number, root: THREE.Group, disposables: { dispose: () => void }[]
): PlanetNode[] {
  const nodes: PlanetNode[] = [];
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i], group = new THREE.Group(); group.rotation.z = p.axialTilt;
    const mat = createDualPlanetMaterial(p, false); mat.uniforms.uExposure.value = exposure;
    const surface = new THREE.Mesh(sphereGeo, mat);
    const atmoMat = createAtmosphereMaterial({ atmoColor: p.atmoColor, atmoIntensity: p.atmoIntensity }, starADir);
    const atmo = new THREE.Mesh(sphereGeo, atmoMat);
    atmo.scale.setScalar(p.kind === 'gas' || p.kind === 'ice' ? 1.065 : 1.075); atmo.renderOrder = 1;
    group.add(surface, atmo);
    let ringMat: THREE.ShaderMaterial | null = null;
    if (p.ring) {
      const ringGeo = new THREE.RingGeometry(p.ring.innerScale, p.ring.outerScale, 72, 1);
      ringMat = createAntiAliasedRingMaterial(p.ring, p.radius);
      ringMat.uniforms.uExposure.value = exposure;
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.set(p.ring.tiltX, 0, p.ring.tiltZ); ringMesh.renderOrder = 2;
      group.add(ringMesh); disposables.push(ringGeo, ringMat);
    }
    const moons: MoonNode[] = [];
    for (let m = 0; m < p.moons.length; m++) {
      const mb = p.moons[m], mMat = createDualPlanetMaterial(mb, true); mMat.uniforms.uExposure.value = exposure;
      const mMesh = new THREE.Mesh(sphereGeo, mMat); root.add(mMesh); disposables.push(mMat);
      moons.push({ body: mb, mesh: mMesh, mat: mMat });
    }
    root.add(group); disposables.push(mat, atmoMat);
    nodes.push({ body: p, group, surface, mat, atmoMat, ringMat, moons });
  }
  return nodes;
}

export function setNodeExposure(
  starNodes: StarNode[], bhDiscMat: THREE.ShaderMaterial | null, planetNodes: PlanetNode[],
  exposure: number, veilStrength: number
): void {
  const starExp = 1.0 + (1.0 - Math.min(1, exposure)) * 0.55;
  for (let i = 0; i < starNodes.length; i++) {
    const sn = starNodes[i];
    sn.veilMat.uniforms.uVeilStrength.value = veilStrength;
    sn.surfaceMat.uniforms.uExposure.value = sn.promMat.uniforms.uExposure.value = sn.veilMat.uniforms.uExposure.value = starExp;
  }
  if (bhDiscMat) bhDiscMat.uniforms.uExposure.value = exposure;
  for (let i = 0; i < planetNodes.length; i++) {
    const pn = planetNodes[i]; pn.mat.uniforms.uExposure.value = exposure;
    if (pn.ringMat) pn.ringMat.uniforms.uExposure.value = exposure;
    for (let m = 0; m < pn.moons.length; m++) pn.moons[m].mat.uniforms.uExposure.value = exposure;
  }
}

export function hideAllNodes(
  starNodes: StarNode[], planetNodes: PlanetNode[], bhGroup: THREE.Group | null
): void {
  for (let i = 0; i < starNodes.length; i++) starNodes[i].group.visible = false;
  for (let i = 0; i < planetNodes.length; i++) {
    const pn = planetNodes[i]; pn.group.visible = false;
    for (let m = 0; m < pn.moons.length; m++) pn.moons[m].mesh.visible = false;
  }
  if (bhGroup) bhGroup.visible = false;
}
