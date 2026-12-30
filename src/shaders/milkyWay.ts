import * as THREE from 'three';
import type { RelativisticWarpState } from '../render/relativisticWarp';
import type { GalacticSample } from '../types/space';
import { BAKE_FRAG, BAKE_VERT, SKY_FRAG, SKY_VERT } from './milkyWayShader';

const SKY_RADIUS = 41200;
const DEFAULT_DISK_R = 900;
const DEFAULT_DISK_H = 26;

// Exact WebGLCoordinateSystem face orientations matching THREE.CubeCamera.
const CUBE_FACES: readonly [readonly number[], readonly number[]][] = [
  [[0, 1, 0], [1, 0, 0]],
  [[0, 1, 0], [-1, 0, 0]],
  [[0, 0, -1], [0, 1, 0]],
  [[0, 0, 1], [0, -1, 0]],
  [[0, 1, 0], [0, 0, 1]],
  [[0, 1, 0], [0, 0, -1]],
];

// Curated 2-hue nebula pairs (max 2 hues per procedural sky).
const NEBULA_PALETTES: readonly [readonly number[], readonly number[]][] = [
  [[0.157, 0.722, 0.722], [0.910, 0.604, 0.275]],
  [[0.204, 0.776, 0.851], [0.608, 0.420, 1.000]],
  [[0.851, 0.357, 0.541], [0.910, 0.651, 0.329]],
  [[0.306, 0.486, 0.910], [0.851, 0.518, 0.306]],
  [[0.196, 0.722, 0.588], [0.784, 0.314, 0.557]],
  [[0.463, 0.576, 0.949], [0.886, 0.761, 0.494]],
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BakedSky {
  mesh: THREE.Mesh;
  cubeTarget: THREE.WebGLCubeRenderTarget;
  geometry: THREE.SphereGeometry;
  material: THREE.ShaderMaterial;
  triggerRebake: (seed: number, sample?: GalacticSample) => void;
  setGalacticSample: (sample: GalacticSample) => void;
  updateBake: (renderer: THREE.WebGLRenderer) => void;
  flushBake: (renderer: THREE.WebGLRenderer) => void;
  setGlare: (eGlare: number, starDir: THREE.Vector3, exposure: number) => void;
  setStarWash: (wash: number) => void;
  setWarp: (warp: RelativisticWarpState) => void;
  getGalacticNormal: () => THREE.Vector3;
  dispose: () => void;
}

export function bakeMilkyWaySky(
  renderer: THREE.WebGLRenderer,
  initialSeed = 140308,
  isHighEnd = false,
  isSoftwareGl = false
): BakedSky {
  const rawSize = isSoftwareGl ? 256 : isHighEnd ? 1024 : 512;
  const cubeSize = renderer.capabilities.maxTextureSize >= 4096 ? rawSize : Math.min(rawSize, 512);
  const cubeTarget = new THREE.WebGLCubeRenderTarget(cubeSize, {
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.UnsignedByteType,
  });

  const nDirs = [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)];
  const nInfos = [new THREE.Vector4(0.05, 0.5, 0, 1), new THREE.Vector4(0.05, 0.5, 0, 1), new THREE.Vector4(0.05, 0.5, 0, 1), new THREE.Vector4(0.05, 0.5, 0, 1)];
  const nCols = [new THREE.Vector4(1, 1, 1, 0), new THREE.Vector4(1, 1, 1, 0), new THREE.Vector4(1, 1, 1, 0), new THREE.Vector4(1, 1, 1, 0)];

  const bakeScene = new THREE.Scene();
  const bakeGeo = new THREE.SphereGeometry(20, 48, 32);
  const bakeMat = new THREE.ShaderMaterial({
    uniforms: {
      uGalRot: { value: new THREE.Matrix3() },
      uBandWidth: { value: 0.18 },
      uDiskR: { value: DEFAULT_DISK_R },
      uDiskH: { value: DEFAULT_DISK_H },
      uVoidFactor: { value: 0 },
      uLocalPos: { value: new THREE.Vector3(14, -3, 408) },
      uCoreDir: { value: new THREE.Vector3(-0.034, 0.007, -0.999).normalize() },
      uGalUp: { value: new THREE.Vector3(0, 1, 0) },
      uSeedOffset: { value: new THREE.Vector3() },
      uNebulaA: { value: new THREE.Vector3() },
      uNebulaB: { value: new THREE.Vector3() },
      uVoidA: { value: new THREE.Vector3(0.043, 0.055, 0.141) },
      uVoidB: { value: new THREE.Vector3(0.106, 0.078, 0.200) },
      uNeighborsDir: { value: nDirs },
      uNeighborsInfo: { value: nInfos },
      uNeighborsCol: { value: nCols },
    },
    vertexShader: BAKE_VERT,
    fragmentShader: BAKE_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
  });
  bakeScene.add(new THREE.Mesh(bakeGeo, bakeMat));

  // Negative FOV (-90) matches THREE.CubeCamera so faces align seamlessly with textureCube (det=+1).
  const faceCam = new THREE.PerspectiveCamera(-90, 1, 0.1, 100);
  const galNormal = new THREE.Vector3(0, 1, 0);
  const scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scratchMat4 = new THREE.Matrix4();
  const starDirUniform = new THREE.Vector3(0, 0, -1);
  const velDirUniform = new THREE.Vector3(0, 0, -1);
  const bhDirUniform = new THREE.Vector3(0, 0, -1);
  let hasSample = false;
  let nextFace = 6;

  const applySampleUniforms = (sample: GalacticSample): void => {
    hasSample = true;
    const u = bakeMat.uniforms;
    (u.uLocalPos.value as THREE.Vector3).set(sample.localPos.x, sample.localPos.y, sample.localPos.z);
    const cd = u.uCoreDir.value as THREE.Vector3;
    cd.set(sample.coreDir.x, sample.coreDir.y, sample.coreDir.z);
    if (cd.lengthSq() < 1e-6) cd.set(0, 0, -1);
    cd.normalize();
    const gu = u.uGalUp.value as THREE.Vector3;
    gu.set(sample.galacticUp.x, sample.galacticUp.y, sample.galacticUp.z);
    if (gu.lengthSq() < 1e-6) gu.set(0, 1, 0);
    gu.normalize();
    u.uVoidFactor.value = Math.max(0, Math.min(1, sample.voidFactor));
    u.uDiskR.value = DEFAULT_DISK_R;
    u.uDiskH.value = DEFAULT_DISK_H;
    // Keep galactic frame anchored to real sky axes so coreDir and neighbor directions stay consistent across jumps.
    galNormal.copy(gu);
    (u.uGalRot.value as THREE.Matrix3).identity();

    const list = sample.neighbors;
    for (let i = 0; i < 4; i++) {
      if (i < list.length) {
        const nb = list[i];
        nDirs[i].set(nb.dirX, nb.dirY, nb.dirZ);
        if (nDirs[i].lengthSq() < 1e-6) nDirs[i].set(0, 0, -1);
        nDirs[i].normalize();
        nInfos[i].set(nb.angRadius, nb.tilt, nb.roll, nb.spiral);
        nCols[i].set(nb.colorR, nb.colorG, nb.colorB, nb.brightness);
      } else {
        nCols[i].set(0, 0, 0, 0);
      }
    }
  };

  const configureSeed = (seed: number, sample?: GalacticSample): void => {
    if (sample) applySampleUniforms(sample);
    const rng = mulberry32(seed);
    if (!hasSample) {
      scratchEuler.set((rng() - 0.5) * Math.PI * 0.9, rng() * Math.PI * 2, (rng() - 0.5) * Math.PI, 'YXZ');
      galNormal.set(0, 1, 0).applyEuler(scratchEuler).normalize();
      scratchMat4.makeRotationFromEuler(scratchEuler).invert();
      (bakeMat.uniforms.uGalRot.value as THREE.Matrix3).setFromMatrix4(scratchMat4);
      const az = rng() * Math.PI * 2;
      (bakeMat.uniforms.uCoreDir.value as THREE.Vector3).set(Math.cos(az), (rng() - 0.5) * 0.12, Math.sin(az)).normalize();
    } else {
      // Advance PRNG by the same slot count so palette/nebula selection stays deterministic.
      rng(); rng(); rng(); rng(); rng();
    }
    bakeMat.uniforms.uBandWidth.value = 0.10 + rng() * 0.18;
    (bakeMat.uniforms.uSeedOffset.value as THREE.Vector3).set(rng() * 37.1, rng() * 29.7, rng() * 43.3);
    const [nA, nB] = NEBULA_PALETTES[Math.floor(rng() * NEBULA_PALETTES.length)];
    (bakeMat.uniforms.uNebulaA.value as THREE.Vector3).set(nA[0], nA[1], nA[2]);
    (bakeMat.uniforms.uNebulaB.value as THREE.Vector3).set(nB[0], nB[1], nB[2]);
    const tint = (rng() - 0.5) * 0.024;
    (bakeMat.uniforms.uVoidA.value as THREE.Vector3).set(0.04 + tint * 0.4, 0.052, 0.135 - tint * 0.6);
    (bakeMat.uniforms.uVoidB.value as THREE.Vector3).set(0.098 + tint * 0.6, 0.072, 0.188 - tint * 0.4);
  };

  const renderFace = (r: THREE.WebGLRenderer, faceIndex: number): void => {
    const [up, look] = CUBE_FACES[faceIndex];
    const prevTarget = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevMip = r.getActiveMipmapLevel();
    const prevAutoClear = r.autoClear;
    const prevXr = r.xr.enabled;
    faceCam.position.set(0, 0, 0);
    faceCam.up.set(up[0], up[1], up[2]);
    faceCam.lookAt(look[0], look[1], look[2]);
    faceCam.updateMatrixWorld();
    r.xr.enabled = false;
    r.autoClear = true;
    r.setRenderTarget(cubeTarget, faceIndex, 0);
    r.render(bakeScene, faceCam);
    r.setRenderTarget(prevTarget, prevFace, prevMip);
    r.autoClear = prevAutoClear;
    r.xr.enabled = prevXr;
  };

  configureSeed(initialSeed);
  for (let i = 0; i < 6; i++) renderFace(renderer, i);

  const geometry = new THREE.SphereGeometry(SKY_RADIUS, 32, 20);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uCube: { value: cubeTarget.texture },
      uStarDir: { value: starDirUniform },
      uGlare: { value: 0 },
      uStarWash: { value: 0 },
      uExposure: { value: 1.0 },
      uVelDir: { value: velDirUniform },
      uBeta: { value: 0 },
      uInvGamma: { value: 1 },
      uBhActive: { value: 0 },
      uBhDir: { value: bhDirUniform },
      uCosSkyHalf: { value: -1 },
      uBlueShift: { value: 0 },
      uRingStrength: { value: 0 },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  return {
    mesh,
    cubeTarget,
    geometry,
    material,
    triggerRebake(seed: number, sample?: GalacticSample): void { configureSeed(seed, sample); nextFace = 0; },
    setGalacticSample(sample: GalacticSample): void { applySampleUniforms(sample); nextFace = 0; },
    updateBake(r: THREE.WebGLRenderer): void { if (nextFace < 6) renderFace(r, nextFace++); },
    flushBake(r: THREE.WebGLRenderer): void { while (nextFace < 6) renderFace(r, nextFace++); },
    setGlare(eGlare: number, starDir: THREE.Vector3, exposure: number): void {
      material.uniforms.uGlare.value = eGlare;
      starDirUniform.copy(starDir);
      material.uniforms.uExposure.value = exposure;
    },
    setStarWash(wash: number): void {
      material.uniforms.uStarWash.value = Math.max(0, Math.min(1, wash));
    },
    setWarp(warp: RelativisticWarpState): void {
      const u = material.uniforms;
      u.uBeta.value = warp.betaVis;
      u.uInvGamma.value = warp.invGammaVis;
      velDirUniform.set(warp.velDirX, warp.velDirY, warp.velDirZ);
      u.uBhActive.value = warp.bhActive;
      bhDirUniform.set(warp.bhDirX, warp.bhDirY, warp.bhDirZ);
      u.uCosSkyHalf.value = warp.cosSkyHalf;
      u.uBlueShift.value = warp.blueShift;
      u.uRingStrength.value = warp.ringStrength;
    },
    getGalacticNormal: () => galNormal,
    dispose(): void {
      bakeGeo.dispose(); bakeMat.dispose(); geometry.dispose(); material.dispose(); cubeTarget.dispose();
    },
  };
}
