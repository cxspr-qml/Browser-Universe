import * as THREE from 'three';
import { RELATIVISTIC_WARP_GLSL, type RelativisticWarpState } from '../render/relativisticWarp';

const STAR_COUNT = 5000;
const ISO_FRACTION = 0.6;
const STAR_RADIUS = 40800;
const MAG_MIN = -1.2;
const MAG_MAX = 6.2;
const MAG_EXPONENT = 0.42;

// Vivid Planckian blackbody LUT spanning M (~3200 K) through O (~35000 K).
const BLACKBODY_LUT: readonly (readonly [number, number, number])[] = [
  [1.00, 0.52, 0.28], // M
  [1.00, 0.72, 0.42], // K
  [1.00, 0.89, 0.66], // G
  [1.00, 0.96, 0.86], // F
  [0.94, 0.96, 1.00], // A
  [0.58, 0.74, 1.00], // B
  [0.42, 0.62, 1.00], // O
];

const STAR_VERT = /* glsl */ `
precision highp float;
attribute vec3 aDir;
attribute vec3 aColor;
attribute float aMag;

uniform float uMagLimit, uExposure, uFovDeg, uDpr, uStarWash;
uniform float uBeta, uInvGamma, uBhActive, uCosSkyHalf, uBlueShift;
uniform vec2 uViewportSize;
uniform vec3 uVelDir, uBhDir;

varying vec3 vColor;
varying vec2 vLocal;
varying float vCoreNorm, vBrightness, vHaloWeight;
${RELATIVISTIC_WARP_GLSL}

void main() {
  float vis = 1.0 - smoothstep(uMagLimit - 0.85, uMagLimit, aMag);
  if (uBhActive > 0.5 && uCosSkyHalf >= 0.998) vis = 0.0;
  vec3 dir = aDir;
  if (uBeta > 0.001) dir = applySRaberrationFwd(dir, uVelDir, uBeta, uInvGamma);
  if (uBhActive > 0.5 && uCosSkyHalf > -0.999) dir = remapBhSkyDirFwd(dir, uBhDir, uCosSkyHalf);
  vec3 viewCenter = mat3(modelViewMatrix) * (dir * ${STAR_RADIUS.toFixed(1)});
  if (vis <= 0.002 || viewCenter.z >= -10.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vColor = vec3(0.0); vLocal = vec2(0.0); vCoreNorm = 0.5; vBrightness = 0.0; vHaloWeight = 0.0;
    return;
  }

  float normMag = clamp((${MAG_MAX.toFixed(1)} - aMag) / ${(MAG_MAX - MAG_MIN).toFixed(1)}, 0.0, 1.0);
  float dpr = clamp(uDpr, 1.0, 2.5);
  float minCorePx = 1.15 * dpr;
  float fovScale = clamp(60.0 / max(15.0, uFovDeg), 0.7, 2.5);
  float magSq = normMag * normMag;
  float idealCorePx = (0.72 + 2.55 * magSq * sqrt(max(normMag, 0.0))) * fovScale * dpr;
  float corePx = max(minCorePx, idealCorePx);
  float energyScale = (idealCorePx / corePx) * (idealCorePx / corePx);

  float haloWeight = smoothstep(0.45, 0.95, normMag);
  float quadRadiusPx = corePx * mix(1.80, 2.25, haloWeight);
  vec2 ndcHalf = (vec2(quadRadiusPx) * 2.0) / max(vec2(1.0), uViewportSize);

  vec4 clipCenter = projectionMatrix * vec4(viewCenter, 1.0);
  gl_Position = clipCenter + vec4(position.xy * ndcHalf * clipCenter.w, 0.0, 0.0);

  vec3 col = aColor;
  if (uBeta > 0.001) col = applyDopplerTint(col, dot(dir, uVelDir), uBeta);
  if (uBlueShift > 0.001) col = mix(col, col * vec3(0.70, 0.90, 1.40), uBlueShift * 0.75);
  vLocal = position.xy;
  vCoreNorm = (corePx * 0.5) / max(0.001, quadRadiusPx);
  vColor = col;
  vHaloWeight = haloWeight;
  float washDim = 1.0 - clamp(uStarWash, 0.0, 1.0) * 0.85;
  float baseIntensity = 0.16 + 1.85 * magSq;
  vBrightness = baseIntensity * vis * energyScale * uExposure * washDim * (1.0 + uBlueShift * 0.45);
}
`;

const STAR_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying vec2 vLocal;
varying float vCoreNorm;
varying float vBrightness;
varying float vHaloWeight;

void main() {
  float r = length(vLocal);
  float u = r / max(0.01, vCoreNorm);

  // Crisp Gaussian Airy core with subtle monotonic skirt keeps stars vivid on mobile screens.
  float core = exp(-u * u * 2.35);
  float skirt = 0.065 * exp(-u * 1.75) * vHaloWeight;
  float edgeFade = 1.0 - smoothstep(0.76, 1.0, r);
  float psf = (core + skirt) * edgeFade;

  vec3 hotTint = mix(vColor, vec3(1.0), smoothstep(0.68, 1.0, core) * 0.28);
  vec3 hdr = hotTint * (psf * vBrightness);
  // Hue-preserving soft shoulder before AdditiveBlending keeps O/B/K/M spectral tint vibrant.
  vec3 col = hdr / (1.0 + hdr * 0.22);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleBlackbody(t: number, out: Float32Array, idx: number): void {
  const scaled = Math.max(0, Math.min(0.9999, t)) * (BLACKBODY_LUT.length - 1);
  const i0 = Math.floor(scaled);
  const i1 = Math.min(BLACKBODY_LUT.length - 1, i0 + 1);
  const f = scaled - i0;
  const c0 = BLACKBODY_LUT[i0];
  const c1 = BLACKBODY_LUT[i1];
  out[idx] = c0[0] + (c1[0] - c0[0]) * f;
  out[idx + 1] = c0[1] + (c1[1] - c0[1]) * f;
  out[idx + 2] = c0[2] + (c1[2] - c0[2]) * f;
}

export class InstancedStarfield {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly dirArray: Float32Array;
  private readonly colorArray: Float32Array;
  private readonly magArray: Float32Array;
  private readonly dirAttr: THREE.InstancedBufferAttribute;
  private readonly colorAttr: THREE.InstancedBufferAttribute;
  private readonly magAttr: THREE.InstancedBufferAttribute;
  private readonly tangentU = new THREE.Vector3();
  private readonly tangentV = new THREE.Vector3();
  private readonly normalN = new THREE.Vector3();
  private readonly helperAxis = new THREE.Vector3();
  private readonly viewport = new THREE.Vector2(1280, 720);
  private readonly velDir = new THREE.Vector3(0, 0, -1);
  private readonly bhDir = new THREE.Vector3(0, 0, -1);

  constructor(initialSeed = 140308, galNormal?: THREE.Vector3) {
    this.geometry = new THREE.InstancedBufferGeometry();
    const quadPos = new Float32Array([
      -1, -1, 0,
       1, -1, 0,
       1,  1, 0,
      -1,  1, 0,
    ]);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(quadPos, 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometry.instanceCount = STAR_COUNT;

    this.dirArray = new Float32Array(STAR_COUNT * 3);
    this.colorArray = new Float32Array(STAR_COUNT * 3);
    this.magArray = new Float32Array(STAR_COUNT);

    this.dirAttr = new THREE.InstancedBufferAttribute(this.dirArray, 3);
    this.colorAttr = new THREE.InstancedBufferAttribute(this.colorArray, 3);
    this.magAttr = new THREE.InstancedBufferAttribute(this.magArray, 1);

    this.geometry.setAttribute('aDir', this.dirAttr);
    this.geometry.setAttribute('aColor', this.colorAttr);
    this.geometry.setAttribute('aMag', this.magAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMagLimit: { value: 6.5 },
        uExposure: { value: 1.0 },
        uViewportSize: { value: this.viewport },
        uFovDeg: { value: 60.0 },
        uDpr: { value: 1.0 },
        uStarWash: { value: 0.0 },
        uVelDir: { value: this.velDir },
        uBeta: { value: 0 },
        uInvGamma: { value: 1 },
        uBhActive: { value: 0 },
        uBhDir: { value: this.bhDir },
        uCosSkyHalf: { value: -1 },
        uBlueShift: { value: 0 },
      },
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -8;

    this.normalN.set(0.34, 0.82, -0.46).normalize();
    this.rebuild(initialSeed, galNormal ?? this.normalN);
  }

  rebuild(seed: number, galNormal: THREE.Vector3): void {
    const rng = mulberry32(seed ^ 0x9e3779b9);
    this.normalN.copy(galNormal);
    if (this.normalN.lengthSq() < 1e-6) this.normalN.set(0, 1, 0);
    this.normalN.normalize();

    if (Math.abs(this.normalN.y) < 0.9) this.helperAxis.set(0, 1, 0);
    else this.helperAxis.set(1, 0, 0);
    this.tangentU.crossVectors(this.helperAxis, this.normalN).normalize();
    this.tangentV.crossVectors(this.normalN, this.tangentU).normalize();

    const isoCount = Math.floor(STAR_COUNT * ISO_FRACTION);
    for (let i = 0; i < STAR_COUNT; i++) {
      const i3 = i * 3;
      if (i < isoCount) {
        const z = rng() * 2 - 1;
        const r = Math.sqrt(Math.max(0, 1 - z * z));
        const phi = rng() * Math.PI * 2;
        this.dirArray[i3] = r * Math.cos(phi);
        this.dirArray[i3 + 1] = z;
        this.dirArray[i3 + 2] = r * Math.sin(phi);
      } else {
        const uLat = rng() * 2 - 1;
        const lat = Math.sign(uLat) * Math.pow(Math.abs(uLat), 2.4) * 0.42;
        const r = Math.sqrt(Math.max(0, 1 - lat * lat));
        const phi = rng() * Math.PI * 2;
        const cu = r * Math.cos(phi);
        const cv = r * Math.sin(phi);
        this.dirArray[i3] =
          this.tangentU.x * cu + this.tangentV.x * cv + this.normalN.x * lat;
        this.dirArray[i3 + 1] =
          this.tangentU.y * cu + this.tangentV.y * cv + this.normalN.y * lat;
        this.dirArray[i3 + 2] =
          this.tangentU.z * cu + this.tangentV.z * cv + this.normalN.z * lat;
      }

      const uMag = rng();
      this.magArray[i] = MAG_MIN + (MAG_MAX - MAG_MIN) * Math.pow(uMag, MAG_EXPONENT);

      // Weight spectral draw gently toward realistic F/G/K/M while preserving vivid O/B beacons.
      const tempU = Math.pow(rng(), 1.15);
      sampleBlackbody(tempU, this.colorArray, i3);
    }

    this.dirAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.magAttr.needsUpdate = true;
  }

  setGlare(
    magLimit: number,
    exposure: number,
    viewportW: number,
    viewportH: number,
    fovDeg: number,
    dpr = 1.0
  ): void {
    this.material.uniforms.uMagLimit.value = magLimit;
    this.material.uniforms.uExposure.value = exposure;
    this.viewport.set(Math.max(1, viewportW), Math.max(1, viewportH));
    this.material.uniforms.uFovDeg.value = fovDeg;
    this.material.uniforms.uDpr.value = Math.max(1.0, Math.min(2.5, dpr));
  }

  setStarWash(wash: number): void {
    this.material.uniforms.uStarWash.value = Math.max(0, Math.min(1, wash));
  }

  setWarp(warp: RelativisticWarpState): void {
    const u = this.material.uniforms;
    this.velDir.set(warp.velDirX, warp.velDirY, warp.velDirZ);
    u.uBeta.value = warp.betaVis;
    u.uInvGamma.value = warp.invGammaVis;
    u.uBhActive.value = warp.bhActive;
    this.bhDir.set(warp.bhDirX, warp.bhDirY, warp.bhDirZ);
    u.uCosSkyHalf.value = warp.cosSkyHalf;
    u.uBlueShift.value = warp.blueShift;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
