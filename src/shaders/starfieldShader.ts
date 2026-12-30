import { RELATIVISTIC_WARP_GLSL } from '../render/relativisticWarp';

export const STAR_RADIUS = 40800;
export const MAG_MIN = -1.2;
export const MAG_MAX = 6.2;

// Vivid Planckian blackbody LUT spanning M (~3200 K) through O (~35000 K).
export const BLACKBODY_LUT: readonly (readonly [number, number, number])[] = [
  [1.00, 0.52, 0.28], // M
  [1.00, 0.72, 0.42], // K
  [1.00, 0.89, 0.66], // G
  [1.00, 0.96, 0.86], // F
  [0.94, 0.96, 1.00], // A
  [0.58, 0.74, 1.00], // B
  [0.42, 0.62, 1.00], // O
];

export function sampleBlackbody(t: number, out: Float32Array, idx: number): void {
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

export const STAR_VERT = /* glsl */ `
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

export const STAR_FRAG = /* glsl */ `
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
