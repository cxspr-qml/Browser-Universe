import * as THREE from 'three';
import type { StarBody, StarClass } from '../types/space';

export interface StarSurfacePreset {
  freqLo: number;
  freqHi: number;
  contrast: number;
  spotStrength: number;
  spotThresh: number;
  boilSpeed: number;
  u1: number;
  u2: number;
  rimStrength: number;
  laneSharpness: number;
  hdrGain: number;
  warpStrength: number;
}

export type StarSurfaceDef = Pick<StarBody, 'cls' | 'coreColor' | 'coronaColor' | 'seed'> & {
  isGiant?: boolean;
};

const STAR_PRESETS: Record<StarClass, StarSurfacePreset> = {
  // Radiative envelopes (O/B/A) stay smooth and luminous without harsh solar honeycomb cells.
  O: {
    freqLo: 2.6, freqHi: 7.4, contrast: 0.08, spotStrength: 0.0, spotThresh: 0.99,
    boilSpeed: 0.06, u1: 0.24, u2: 0.16, rimStrength: 0.35, laneSharpness: 0.18,
    hdrGain: 1.95, warpStrength: 0.35,
  },
  B: {
    freqLo: 2.8, freqHi: 7.8, contrast: 0.10, spotStrength: 0.02, spotThresh: 0.20,
    boilSpeed: 0.07, u1: 0.28, u2: 0.18, rimStrength: 0.36, laneSharpness: 0.22,
    hdrGain: 1.85, warpStrength: 0.40,
  },
  A: {
    freqLo: 3.0, freqHi: 8.4, contrast: 0.13, spotStrength: 0.04, spotThresh: 0.22,
    boilSpeed: 0.08, u1: 0.34, u2: 0.20, rimStrength: 0.38, laneSharpness: 0.26,
    hdrGain: 1.72, warpStrength: 0.45,
  },
  // F-dwarfs carry peak main-sequence granulation contrast and rapid convective overturn.
  F: {
    freqLo: 3.4, freqHi: 9.8, contrast: 0.46, spotStrength: 0.16, spotThresh: 0.28,
    boilSpeed: 0.19, u1: 0.38, u2: 0.24, rimStrength: 0.45, laneSharpness: 0.52,
    hdrGain: 1.65, warpStrength: 0.68,
  },
  G: {
    freqLo: 3.6, freqHi: 11.2, contrast: 0.36, spotStrength: 0.28, spotThresh: 0.30,
    boilSpeed: 0.13, u1: 0.46, u2: 0.24, rimStrength: 0.48, laneSharpness: 0.48,
    hdrGain: 1.60, warpStrength: 0.62,
  },
  // Higher surface gravity on K/M dwarfs suppresses quiet granulation while amplifying cool starspots.
  K: {
    freqLo: 3.4, freqHi: 12.6, contrast: 0.12, spotStrength: 0.58, spotThresh: 0.44,
    boilSpeed: 0.09, u1: 0.56, u2: 0.22, rimStrength: 0.50, laneSharpness: 0.36,
    hdrGain: 1.50, warpStrength: 0.50,
  },
  M: {
    freqLo: 3.0, freqHi: 13.5, contrast: 0.08, spotStrength: 0.72, spotThresh: 0.49,
    boilSpeed: 0.07, u1: 0.64, u2: 0.20, rimStrength: 0.54, laneSharpness: 0.30,
    hdrGain: 1.42, warpStrength: 0.44,
  },
};

// Low log-g giants form huge convective plumes spanning ~25-50% of the stellar diameter.
const GIANT_PRESET: StarSurfacePreset = {
  freqLo: 1.85, freqHi: 2.85, contrast: 0.56, spotStrength: 0.38, spotThresh: 0.36,
  boilSpeed: 0.055, u1: 0.62, u2: 0.24, rimStrength: 0.62, laneSharpness: 0.55,
  hdrGain: 1.55, warpStrength: 0.76,
};

export function getStarSurfacePreset(cls: StarClass, isGiant = false): StarSurfacePreset {
  return isGiant ? GIANT_PRESET : STAR_PRESETS[cls];
}

const STAR_SURFACE_VERT = /* glsl */ `
precision highp float;
varying highp vec3 vUnitPos;
varying highp vec3 vNormal;
varying highp vec3 vViewDir;

void main() {
  vUnitPos = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wn = mat3(modelMatrix) * normal;
  float nLen = length(wn);
  vNormal = nLen > 1e-5 ? wn / nLen : vec3(0.0, 1.0, 0.0);
  vec3 vd = cameraPosition - wp.xyz;
  float vLen = length(vd);
  vViewDir = vLen > 1e-5 ? vd / vLen : vec3(0.0, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STAR_SURFACE_FRAG = /* glsl */ `
precision mediump float;

uniform vec3 uCoreColor;
uniform vec3 uCoronaColor;
uniform float uTime;
uniform float uSeed;
uniform float uAltBlend;
uniform float uExposure;
uniform float uFreqLo;
uniform float uFreqHi;
uniform float uContrast;
uniform float uSpotStrength;
uniform float uSpotThresh;
uniform float uBoilSpeed;
uniform float uLimbU1;
uniform float uLimbU2;
uniform float uRimStrength;
uniform float uLaneSharpness;
uniform float uHdrGain;
uniform float uWarpStrength;

varying highp vec3 vUnitPos;
varying highp vec3 vNormal;
varying highp vec3 vViewDir;

// Keep lattice hash highp so fract() never quantizes into bands on Mali FP16 ALUs.
highp float hash31(highp vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise3(highp vec3 x) {
  highp vec3 i = floor(x);
  highp vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float fx = float(f.x);
  float fy = float(f.y);
  float fz = float(f.z);
  float n000 = float(hash31(i));
  float n100 = float(hash31(i + vec3(1.0, 0.0, 0.0)));
  float n010 = float(hash31(i + vec3(0.0, 1.0, 0.0)));
  float n110 = float(hash31(i + vec3(1.0, 1.0, 0.0)));
  float n001 = float(hash31(i + vec3(0.0, 0.0, 1.0)));
  float n101 = float(hash31(i + vec3(1.0, 0.0, 1.0)));
  float n011 = float(hash31(i + vec3(0.0, 1.0, 1.0)));
  float n111 = float(hash31(i + vec3(1.0, 1.0, 1.0)));
  float x00 = mix(n000, n100, fx);
  float x10 = mix(n010, n110, fx);
  float x01 = mix(n001, n101, fx);
  float x11 = mix(n011, n111, fx);
  return mix(mix(x00, x10, fy), mix(x01, x11, fy), fz);
}

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  highp vec3 p = vUnitPos;
  float t = uTime * uBoilSpeed;
  float seedOff = uSeed;

  // Strictly two 3D value-noise evaluations per pixel: nLo warps nHi and doubles as the starspot mask.
  highp vec3 driftLo = vec3(t * 0.65, -t * 0.42, t * 0.51) + vec3(seedOff, seedOff * 0.73, seedOff * 0.41);
  float nLo = vnoise3(p * uFreqLo + driftLo);

  highp vec3 warp = vec3(nLo - 0.5, 0.5 - nLo, (nLo - 0.5) * 0.7) * uWarpStrength;
  highp vec3 driftHi = vec3(-t * 0.92, t * 0.78, -t * 0.61) + vec3(seedOff * 0.37);
  float nHi = vnoise3(p * uFreqHi + warp + driftHi);

  // Inverted-ridged shaping yields broad bright upflows separated by narrow dark cooling lanes.
  float ridgeLo = abs(nLo * 2.0 - 1.0);
  float ridgeHi = abs(nHi * 2.0 - 1.0);
  float cellLo = mix(nLo, ridgeLo, uLaneSharpness);
  float cellHi = mix(nHi, ridgeHi, uLaneSharpness + uAltBlend * 0.22);

  float octMix = mix(0.28, 0.74, uAltBlend);
  float gran = mix(cellLo, cellHi, octMix);
  float hotUpflow = smoothstep(0.18, 0.90, gran);
  float cellMod = mix(1.0 - uContrast * 0.65, 1.0 + uContrast * 0.55, hotUpflow);

  // Reuse nLo directly for dark magnetic starspots/pores at zero extra noise cost.
  float spotMask = (1.0 - smoothstep(uSpotThresh - 0.14, uSpotThresh, nLo)) * uSpotStrength;
  float surfaceTemp = clamp(hotUpflow * 0.82 + 0.18 - spotMask * 0.78, 0.0, 1.0);

  vec3 darkLane = uCoronaColor * 0.42;
  vec3 hotPlasma = mix(uCoreColor, vec3(1.0, 0.99, 0.96), smoothstep(0.66, 0.98, surfaceTemp) * 0.45);
  vec3 baseCol = mix(darkLane, hotPlasma, surfaceTemp) * cellMod * (1.0 - spotMask * 0.62);

  highp float mu = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
  float oneMinusMu = 1.0 - mu;
  float oneMinusMu2 = oneMinusMu * oneMinusMu;
  float limbDark = clamp(1.0 - uLimbU1 * oneMinusMu - uLimbU2 * oneMinusMu2, 0.10, 1.0);

  // Tight algebraic chromospheric rim avoids pow() on mobile ALUs.
  float rim = oneMinusMu2 * oneMinusMu2;
  vec3 hdr = baseCol * limbDark * uHdrGain + uCoronaColor * rim * uRimStrength;

  gl_FragColor = vec4(acesFilm(hdr * uExposure), 1.0);
}
`;

export function createStarSurfaceMaterial(def: StarSurfaceDef): THREE.ShaderMaterial {
  const isGiant = Boolean(def.isGiant);
  const preset = getStarSurfacePreset(def.cls, isGiant);
  const wrappedSeed = ((def.seed % 19) + 19) % 19;

  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(def.coreColor[0], def.coreColor[1], def.coreColor[2]) },
      uCoronaColor: { value: new THREE.Color(def.coronaColor[0], def.coronaColor[1], def.coronaColor[2]) },
      uTime: { value: 0 },
      uSeed: { value: wrappedSeed },
      uAltBlend: { value: 0.35 },
      uExposure: { value: 1.0 },
      uFreqLo: { value: preset.freqLo },
      uFreqHi: { value: preset.freqHi },
      uContrast: { value: preset.contrast },
      uSpotStrength: { value: preset.spotStrength },
      uSpotThresh: { value: preset.spotThresh },
      uBoilSpeed: { value: preset.boilSpeed },
      uLimbU1: { value: preset.u1 },
      uLimbU2: { value: preset.u2 },
      uRimStrength: { value: preset.rimStrength },
      uLaneSharpness: { value: preset.laneSharpness },
      uHdrGain: { value: preset.hdrGain },
      uWarpStrength: { value: preset.warpStrength },
    },
    vertexShader: STAR_SURFACE_VERT,
    fragmentShader: STAR_SURFACE_FRAG,
    side: THREE.FrontSide,
  });
}
