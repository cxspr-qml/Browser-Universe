import * as THREE from 'three';
import { ACES_FILMIC_GLSL } from '../render/glareState';
import { RELATIVISTIC_WARP_GLSL, type RelativisticWarpState } from '../render/relativisticWarp';

const CUBE_SIZE = 512;
const SKY_RADIUS = 41200;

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

const BAKE_VERT = /* glsl */ `
precision highp float;
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BAKE_FRAG = /* glsl */ `
precision highp float;
uniform mat3 uGalRot;
uniform float uBandWidth;
uniform vec3 uCoreDir, uSeedOffset, uNebulaA, uNebulaB, uVoidA, uVoidB;
varying vec3 vDir;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x),
        mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x),
        mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.03 + vec3(11.3, 5.7, 3.1);
    a *= 0.5;
  }
  return v;
}
void main() {
  vec3 d = normalize(uGalRot * normalize(vDir));
  vec3 s = d + uSeedOffset;
  vec3 col = mix(uVoidA, uVoidB, smoothstep(-0.85, 0.85, d.y * 0.72 + d.x * 0.32));

  // Diffuse domain-warped nebula wisps (zero baked stars; crisp stars render in Layer 1).
  vec3 warp = vec3(fbm(s * 2.2 + 1.7), fbm(s * 2.2 + 7.2), fbm(s * 2.2 + 13.4));
  float nebField = fbm(s * 2.9 + (warp - 0.5) * 1.45);
  vec3 nebCol = mix(uNebulaA, uNebulaB, smoothstep(0.32, 0.72, fbm(s * 1.6 + warp * 0.65)));
  col += nebCol * smoothstep(0.54, 0.85, nebField) * 0.25;

  // Smooth Milky Way band split by the Great Rift dark absorption lane.
  float bandInv = 1.0 / max(0.06, uBandWidth);
  float galWidth = exp(-(d.y * d.y) * (bandInv * bandInv));
  float coreFocus = smoothstep(-0.15, 0.88, dot(d, uCoreDir));
  float galTex = fbm(s * 4.8 + warp * 0.85);
  vec3 mwCol = mix(vec3(0.780, 0.612, 0.451), vec3(0.949, 0.875, 0.753), smoothstep(0.35, 0.82, galTex + coreFocus * 0.28));
  col += mwCol * galWidth * (0.40 + 0.60 * galTex) * (0.50 + 0.72 * coreFocus) * 0.64;

  float riftNoise = fbm(s * 7.2 + vec3(3.1, -2.4, 8.8));
  float riftDist = (d.y + (riftNoise - 0.5) * (uBandWidth * 0.55)) * (bandInv * 2.15);
  float riftMask = exp(-(riftDist * riftDist)) * smoothstep(0.34, 0.72, riftNoise);
  col = mix(col, vec3(0.055, 0.043, 0.102), riftMask * galWidth * 0.88);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const SKY_VERT = /* glsl */ `
precision highp float;
varying vec3 vDir;
varying vec3 vWorldDir;
void main() {
  vDir = normalize(position);
  vWorldDir = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
precision mediump float;
uniform samplerCube uCube;
uniform highp vec3 uStarDir, uVelDir, uBhDir;
uniform mediump float uGlare, uExposure;
uniform highp float uBeta, uInvGamma, uBhActive, uCosSkyHalf;
uniform mediump float uBlueShift, uRingStrength;
varying highp vec3 vDir, vWorldDir;
${ACES_FILMIC_GLSL}
${RELATIVISTIC_WARP_GLSL}
void main() {
  highp vec3 wDir = normalize(vWorldDir);
  highp vec3 sDir = normalize(vDir);
  float skyMask = 1.0, ring = 0.0;
  if (uBhActive > 0.5) {
    skyMask = bhSkyWindowMask(wDir, uBhDir, uCosSkyHalf);
    ring = bhPhotonRing(wDir, uBhDir, uCosSkyHalf, uRingStrength);
    sDir = remapBhSkyDir(sDir, uBhDir, uCosSkyHalf);
  }
  if (uBeta > 0.001) sDir = applySRaberration(sDir, uVelDir, uBeta, uInvGamma);
  mediump vec3 col = textureCube(uCube, sDir).rgb;
  if (uBeta > 0.001) col = applyDopplerTint(col, dot(wDir, uVelDir), uBeta);
  if (uBlueShift > 0.001) {
    col = mix(col, col * vec3(0.72, 0.90, 1.38) + vec3(0.02, 0.06, 0.14) * uBlueShift, uBlueShift * 0.72);
  }
  highp float cosT = max(0.0, dot(wDir, normalize(uStarDir)));
  mediump float w = clamp(1.0 - uGlare * (1.25 + 1.2 * cosT * cosT), 0.0, 1.0);
  mediump vec3 outCol = col * (w * w) * skyMask + vec3(0.78, 0.92, 1.0) * ring * 1.45;
  gl_FragColor = vec4(acesFilm(outCol * uExposure), 1.0);
}`;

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
  triggerRebake: (seed: number) => void;
  updateBake: (renderer: THREE.WebGLRenderer) => void;
  setGlare: (eGlare: number, starDir: THREE.Vector3, exposure: number) => void;
  setWarp: (warp: RelativisticWarpState) => void;
  getGalacticNormal: () => THREE.Vector3;
  dispose: () => void;
}

export function bakeMilkyWaySky(renderer: THREE.WebGLRenderer, initialSeed = 140308): BakedSky {
  const cubeTarget = new THREE.WebGLCubeRenderTarget(CUBE_SIZE, {
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.UnsignedByteType,
  });

  const bakeScene = new THREE.Scene();
  const bakeGeo = new THREE.SphereGeometry(20, 48, 32);
  const bakeMat = new THREE.ShaderMaterial({
    uniforms: {
      uGalRot: { value: new THREE.Matrix3() },
      uBandWidth: { value: 0.18 },
      uCoreDir: { value: new THREE.Vector3(0.35, 0, -0.93).normalize() },
      uSeedOffset: { value: new THREE.Vector3() },
      uNebulaA: { value: new THREE.Vector3() },
      uNebulaB: { value: new THREE.Vector3() },
      uVoidA: { value: new THREE.Vector3(0.043, 0.055, 0.141) },
      uVoidB: { value: new THREE.Vector3(0.106, 0.078, 0.200) },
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
  let nextFace = 6;

  const configureSeed = (seed: number): void => {
    const rng = mulberry32(seed);
    scratchEuler.set((rng() - 0.5) * Math.PI * 0.9, rng() * Math.PI * 2, (rng() - 0.5) * Math.PI, 'YXZ');
    galNormal.set(0, 1, 0).applyEuler(scratchEuler).normalize();
    scratchMat4.makeRotationFromEuler(scratchEuler).invert();
    (bakeMat.uniforms.uGalRot.value as THREE.Matrix3).setFromMatrix4(scratchMat4);
    bakeMat.uniforms.uBandWidth.value = 0.08 + rng() * 0.20;
    const az = rng() * Math.PI * 2;
    (bakeMat.uniforms.uCoreDir.value as THREE.Vector3).set(Math.cos(az), (rng() - 0.5) * 0.12, Math.sin(az)).normalize();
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
    triggerRebake(seed: number): void { configureSeed(seed); nextFace = 0; },
    updateBake(r: THREE.WebGLRenderer): void { if (nextFace < 6) renderFace(r, nextFace++); },
    setGlare(eGlare: number, starDir: THREE.Vector3, exposure: number): void {
      material.uniforms.uGlare.value = eGlare;
      starDirUniform.copy(starDir);
      material.uniforms.uExposure.value = exposure;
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
