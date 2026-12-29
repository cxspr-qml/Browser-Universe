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

// HDR center radiance spans 6.0 (M) to 14.0 (O) so Minimal AgX desaturates cores to #FFFFFF with pure spectral fringes.
const STAR_PRESETS: Record<StarClass, StarSurfacePreset> = {
  O: { freqLo: 3.0, freqHi: 22.0, contrast: 0.14, spotStrength: 0.0, spotThresh: 0.99, boilSpeed: 0.09, u1: 0.34, u2: 0.16, rimStrength: 0.95, laneSharpness: 0.20, hdrGain: 14.0, warpStrength: 0.30 },
  B: { freqLo: 3.2, freqHi: 24.0, contrast: 0.18, spotStrength: 0.03, spotThresh: 0.22, boilSpeed: 0.10, u1: 0.38, u2: 0.18, rimStrength: 0.90, laneSharpness: 0.24, hdrGain: 12.2, warpStrength: 0.36 },
  A: { freqLo: 3.4, freqHi: 26.0, contrast: 0.24, spotStrength: 0.06, spotThresh: 0.24, boilSpeed: 0.11, u1: 0.44, u2: 0.20, rimStrength: 0.82, laneSharpness: 0.30, hdrGain: 10.6, warpStrength: 0.42 },
  F: { freqLo: 3.5, freqHi: 30.0, contrast: 0.56, spotStrength: 0.18, spotThresh: 0.28, boilSpeed: 0.18, u1: 0.50, u2: 0.22, rimStrength: 0.78, laneSharpness: 0.62, hdrGain: 9.2, warpStrength: 0.58 },
  G: { freqLo: 3.6, freqHi: 34.0, contrast: 0.58, spotStrength: 0.34, spotThresh: 0.30, boilSpeed: 0.14, u1: 0.56, u2: 0.24, rimStrength: 0.80, laneSharpness: 0.66, hdrGain: 8.2, warpStrength: 0.56 },
  K: { freqLo: 3.6, freqHi: 36.0, contrast: 0.46, spotStrength: 0.46, spotThresh: 0.34, boilSpeed: 0.11, u1: 0.62, u2: 0.24, rimStrength: 0.84, laneSharpness: 0.56, hdrGain: 7.0, warpStrength: 0.48 },
  M: { freqLo: 3.4, freqHi: 38.0, contrast: 0.40, spotStrength: 0.56, spotThresh: 0.37, boilSpeed: 0.08, u1: 0.66, u2: 0.24, rimStrength: 0.90, laneSharpness: 0.50, hdrGain: 6.0, warpStrength: 0.44 },
};

// Low log-g giants carry oversized convection plumes and strong convective darkening.
const GIANT_PRESET: StarSurfacePreset = {
  freqLo: 2.2, freqHi: 12.0, contrast: 0.64, spotStrength: 0.58, spotThresh: 0.38,
  boilSpeed: 0.06, u1: 0.68, u2: 0.24, rimStrength: 0.96, laneSharpness: 0.60, hdrGain: 6.4, warpStrength: 0.70,
};

export function getStarSurfacePreset(cls: StarClass, isGiant = false): StarSurfacePreset {
  return isGiant ? GIANT_PRESET : STAR_PRESETS[cls];
}

// Per-channel Claret RGB coefficients enforce u_blue > u_green > u_red for physical limb reddening.
const CLARET_RGB_SCALE = [0.76, 1.0, 1.28] as const;
const SOLAR_WEIGHT: Record<StarClass, number> = { O: 0, B: 0, A: 0.05, F: 0.72, G: 1, K: 0.42, M: 0.16 };

const STAR_SURFACE_VERT = /* glsl */ `
precision highp float;
varying highp vec3 vUnitPos, vNormal, vViewDir;

void main() {
  vUnitPos = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wn = mat3(modelMatrix) * normal;
  vNormal = length(wn) > 1e-5 ? normalize(wn) : vec3(0.0, 1.0, 0.0);
  vec3 vd = cameraPosition - wp.xyz;
  vViewDir = length(vd) > 1e-5 ? normalize(vd) : vec3(0.0, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const STAR_SHARED_GLSL = /* glsl */ `
highp float starHash31(highp vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

// Analytic-derivative C2 3D value noise (zero sin() hashes) for seamless object-space granulation.
highp vec4 starNoised(highp vec3 x) {
  highp vec3 i = floor(x), w = fract(x);
  highp vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  highp vec3 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  highp float a = starHash31(i), b = starHash31(i + vec3(1, 0, 0));
  highp float c = starHash31(i + vec3(0, 1, 0)), d = starHash31(i + vec3(1, 1, 0));
  highp float e = starHash31(i + vec3(0, 0, 1)), f = starHash31(i + vec3(1, 0, 1));
  highp float g = starHash31(i + vec3(0, 1, 1)), h = starHash31(i + vec3(1, 1, 1));
  highp float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d;
  highp float k5 = a - c - e + g, k6 = a - b - e + f, k7 = -a + b + c - d + e - f - g + h;
  highp float val = a + k1*u.x + k2*u.y + k3*u.z + k4*u.x*u.y + k5*u.y*u.z + k6*u.z*u.x + k7*u.x*u.y*u.z;
  highp vec3 dv = du * vec3(k1 + k4*u.y + k6*u.z + k7*u.y*u.z, k2 + k5*u.z + k4*u.x + k7*u.z*u.x, k3 + k6*u.x + k5*u.y + k7*u.x*u.y);
  return vec4(val, dv);
}

highp float starIgn(highp vec2 xy) {
  return fract(52.9829189 * fract(dot(xy, vec2(0.06711056, 0.00583715))));
}

// Clamped Minimal AgX maps HDR cores (6-14) smoothly to #FFFFFF while keeping limb spectral fringes pure.
highp vec3 agxMinimal(highp vec3 color) {
  const highp mat3 inset = mat3(
    0.84247906, 0.04232824, 0.04237565,
    0.07843360, 0.87846864, 0.07843360,
    0.07922375, 0.07916613, 0.87914297
  );
  const highp mat3 outset = mat3(
    1.19687900, -0.05289685, -0.05297163,
    -0.09802088, 1.15190313, -0.09804345,
    -0.09902975, -0.09896118, 1.15107367
  );
  highp vec3 c = clamp(log2(max(inset * max(color, vec3(0.0)), vec3(1e-6))), -12.47393, 4.026069);
  c = (c + 12.47393) / 16.5;
  highp vec3 c2 = c * c, c4 = c2 * c2;
  c = 15.5 * c4 * c2 - 40.14 * c4 * c + 31.96 * c4 - 6.868 * c2 * c + 0.4298 * c2 + 0.1191 * c - 0.00232;
  return clamp(outset * c, 0.0, 1.0);
}

// Per-channel Claret RGB limb darkening (u_blue > u_green > u_red).
highp vec3 claretLimbRgb(highp float mu, highp float u1, highp float u2, highp vec3 rgbScale) {
  highp float om = 1.0 - clamp(mu, 0.0, 1.0), omSqrt = 1.0 - sqrt(max(mu, 0.0));
  highp vec3 uR = clamp(u1 * rgbScale, 0.05, 0.92), uQ = clamp(u2 * (0.85 + 0.15 * rgbScale), 0.02, 0.42);
  return clamp(1.0 - uR * (0.68 * om + 0.32 * omSqrt) - uQ * om * om, vec3(0.11, 0.08, 0.05), vec3(1.0));
}

// 3-scale object-space photosphere: sunspots, supergranulation, and LOD-faded DKIST boiling granules.
highp vec4 evalPhotosphere(
  highp vec3 p, highp float fw, highp float t, highp float seedOff,
  highp float freqSpot, highp float freqGran, highp float contrast,
  highp float spotStrength, highp float spotThresh, highp float laneSharp, highp float warpAmt
) {
  highp vec3 seedVec = vec3(seedOff, seedOff * 0.73, seedOff * 0.41);
  // Scale 1: sunspot umbra/penumbra anchored in active latitude belts (±15-35 deg).
  highp float absLat = abs(p.y);
  highp float belt = smoothstep(0.12, 0.30, absLat) * (1.0 - smoothstep(0.56, 0.78, absLat));
  highp vec4 nSpot = starNoised(p * freqSpot + seedVec + vec3(t * 0.05, 0.0, -t * 0.04));
  highp float penumbra = (1.0 - smoothstep(spotThresh - 0.06, spotThresh + 0.09, nSpot.x)) * belt * spotStrength;
  highp float umbra = (1.0 - smoothstep(spotThresh - 0.17, spotThresh - 0.07, nSpot.x)) * belt * spotStrength;

  // Scale 2: subtle supergranulation network & chromospheric faculae halo.
  highp float superFreq = freqSpot * 2.55;
  highp float lodSuper = 1.0 - smoothstep(0.08, 0.28, fw * superFreq);
  highp vec3 superWarp = vec3(0.0);
  highp float superNet = 0.5;
  if (lodSuper > 0.01) {
    highp vec4 nSuper = starNoised(p * superFreq + seedVec * 1.37 + vec3(-t * 0.12, t * 0.09, t * 0.10));
    superWarp = nSuper.yzw * (0.16 * warpAmt * lodSuper);
    superNet = mix(0.5, mix(nSuper.x, 1.0 - abs(nSuper.x * 2.0 - 1.0), 0.55), lodSuper);
  }

  // Scale 3: boiling DKIST granules + intergranular magnetic bright points, analytically LOD-faded.
  highp float lodGran = 1.0 - smoothstep(0.14, 0.44, fw * freqGran);
  highp float granHeat = 0.56, brightPt = 0.0;
  if (lodGran > 0.01) {
    highp vec4 nGran = starNoised(p * freqGran + superWarp + vec3(t * 0.45, -t * 0.36, t * 0.29) + seedVec * 0.53);
    highp float gRidge = 1.0 - abs(nGran.x * 2.0 - 1.0);
    highp float gradMag = clamp(length(nGran.yzw) * 0.55, 0.0, 1.0);
    highp float lane = smoothstep(mix(0.10, 0.24, laneSharp), mix(0.76, 0.58, laneSharp), gRidge * 0.72 + (1.0 - gradMag) * 0.28);
    granHeat = mix(0.56, lane, lodGran * clamp(contrast * 1.25, 0.0, 1.0));
    highp float fineFreq = freqGran * 1.92;
    highp float lodFine = 1.0 - smoothstep(0.14, 0.42, fw * fineFreq);
    if (lodFine > 0.01) {
      highp vec4 nFine = starNoised(p * fineFreq + nGran.yzw * 0.14 + vec3(-t * 0.72, t * 0.58, -t * 0.44));
      brightPt = smoothstep(0.66, 0.90, nFine.x) * (1.0 - smoothstep(0.18, 0.56, lane)) * lodFine * clamp(contrast * 1.8, 0.0, 1.0);
    }
  }
  highp float faculae = belt * smoothstep(0.62, 0.88, superNet) * (1.0 - umbra) * 0.26 * spotStrength;
  highp float spotAtten = clamp(1.0 - penumbra * 0.48 - umbra * 0.78, 0.08, 1.0);
  highp float heat = clamp(mix(0.58, granHeat, clamp(0.35 + contrast * 0.65, 0.0, 1.0)) + (superNet - 0.5) * 0.14 + faculae, 0.0, 1.0);
  return vec4(heat, spotAtten, brightPt, penumbra);
}
`;

const STAR_SURFACE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCoreColor, uCoronaColor, uClaretScale;
uniform float uTime, uSeed, uAltBlend, uExposure, uFreqLo, uFreqHi, uContrast, uSpotStrength, uSpotThresh;
uniform float uBoilSpeed, uLimbU1, uLimbU2, uRimStrength, uLaneSharpness, uHdrGain, uWarpStrength;
uniform sampler2D uGranTex;
uniform float uHasGranTex, uSolarWeight;
varying highp vec3 vUnitPos, vNormal, vViewDir;

${STAR_SHARED_GLSL}

void main() {
  highp vec3 p = normalize(vUnitPos);
  highp float fw = max(fwidth(p.x), max(fwidth(p.y), fwidth(p.z)));
  highp vec4 ph = evalPhotosphere(
    p, fw, uTime * uBoilSpeed, uSeed, uFreqLo, mix(uFreqHi * 0.62, uFreqHi, uAltBlend),
    uContrast, uSpotStrength, uSpotThresh, uLaneSharpness, uWarpStrength
  );
  highp vec3 laneCol = mix(uCoronaColor * 0.42, vec3(0.32, 0.08, 0.01), uSolarWeight);
  highp vec3 plasma = mix(laneCol, mix(uCoronaColor, uCoreColor, 0.72), smoothstep(0.08, 0.52, ph.x));
  plasma = mix(plasma, mix(uCoreColor, vec3(1.0, 0.99, 0.96), 0.48), smoothstep(0.50, 0.92, ph.x));
  plasma = mix(plasma, uCoronaColor * 0.52, clamp(ph.w * 0.55, 0.0, 0.55));
  plasma += mix(uCoreColor, vec3(1.0, 0.98, 0.90), 0.65) * ph.z * 0.85;

  highp float mu = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
  highp float om = 1.0 - mu;
  highp vec3 hdr = plasma * mix(0.58, 1.24, ph.x) * ph.y * claretLimbRgb(mu, uLimbU1, uLimbU2, uClaretScale) * uHdrGain;
  hdr += uCoronaColor * (om * om * om * om) * uRimStrength * 2.1;

  highp vec3 mapped = agxMinimal(hdr * max(0.85, uExposure)) + (starIgn(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(mapped, 0.0, 1.0), 1.0);
}
`;

export function createStarSurfaceMaterial(def: StarSurfaceDef): THREE.ShaderMaterial {
  const isGiant = Boolean(def.isGiant);
  const preset = getStarSurfacePreset(def.cls, isGiant);
  const wrappedSeed = ((def.seed % 19) + 19) % 19;
  const solarW = isGiant ? Math.min(0.65, SOLAR_WEIGHT[def.cls] + 0.25) : SOLAR_WEIGHT[def.cls];

  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(def.coreColor[0], def.coreColor[1], def.coreColor[2]) },
      uCoronaColor: { value: new THREE.Color(def.coronaColor[0], def.coronaColor[1], def.coronaColor[2]) },
      uClaretScale: { value: new THREE.Vector3(CLARET_RGB_SCALE[0], CLARET_RGB_SCALE[1], CLARET_RGB_SCALE[2]) },
      uTime: { value: 0 }, uSeed: { value: wrappedSeed }, uAltBlend: { value: 0.35 }, uExposure: { value: 1.0 },
      uFreqLo: { value: preset.freqLo }, uFreqHi: { value: preset.freqHi }, uContrast: { value: preset.contrast },
      uSpotStrength: { value: preset.spotStrength }, uSpotThresh: { value: preset.spotThresh }, uBoilSpeed: { value: preset.boilSpeed },
      uLimbU1: { value: preset.u1 }, uLimbU2: { value: preset.u2 }, uRimStrength: { value: preset.rimStrength },
      uLaneSharpness: { value: preset.laneSharpness }, uHdrGain: { value: preset.hdrGain }, uWarpStrength: { value: preset.warpStrength },
      uGranTex: { value: null }, uHasGranTex: { value: 0 }, uSolarWeight: { value: solarW },
    },
    vertexShader: STAR_SURFACE_VERT,
    fragmentShader: STAR_SURFACE_FRAG,
    side: THREE.FrontSide,
  });
}
