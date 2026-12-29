import { BIOME_HEIGHT_GLSL } from '../sim/biomeHeight';

export const GRID_SEG = 24;
export const INNER_SEG = 22;

export const TERRAIN_VERT = /* glsl */ `
precision highp float;
attribute float aFace;
attribute vec4 aBounds;
uniform float uPlanetR, uAmp, uBaseBias, uSeed, uBodyScale;
uniform highp float uBiome;
uniform vec3 uCamLocal;
varying vec3 vSphereN, vWorldN, vCamRel;
varying float vHeightNorm;
${BIOME_HEIGHT_GLSL}
void faceBasis(float fIdx, out vec3 fn, out vec3 fr, out vec3 fu) {
  if (fIdx < 0.5) { fn = vec3(1,0,0); fr = vec3(0,0,-1); fu = vec3(0,1,0); }
  else if (fIdx < 1.5) { fn = vec3(-1,0,0); fr = vec3(0,0,1); fu = vec3(0,1,0); }
  else if (fIdx < 2.5) { fn = vec3(0,1,0); fr = vec3(1,0,0); fu = vec3(0,0,-1); }
  else if (fIdx < 3.5) { fn = vec3(0,-1,0); fr = vec3(1,0,0); fu = vec3(0,0,1); }
  else if (fIdx < 4.5) { fn = vec3(0,0,1); fr = vec3(1,0,0); fu = vec3(0,1,0); }
  else { fn = vec3(0,0,-1); fr = vec3(-1,0,0); fu = vec3(0,1,0); }
}
void main() {
  vec2 gIdx = floor(uv * ${GRID_SEG}.0 + 0.5);
  float isSkirt = min(1.0, step(gIdx.x, 0.5) + step(${GRID_SEG - 0.5}, gIdx.x) + step(gIdx.y, 0.5) + step(${GRID_SEG - 0.5}, gIdx.y));
  vec2 innerIdx = clamp(gIdx - 1.0, 0.0, ${INNER_SEG}.0);
  // Zero vertex morphing on patch boundary edges so neighboring patches never tear apart.
  float isBoundary = max(
    max(step(innerIdx.x, 0.001), step(${INNER_SEG}.0 - 0.001, innerIdx.x)),
    max(step(innerIdx.y, 0.001), step(${INNER_SEG}.0 - 0.001, innerIdx.y))
  );
  float morphK = aBounds.w * (1.0 - isBoundary);
  vec2 skirtDir = vec2(
    step(${GRID_SEG - 0.5}, gIdx.x) - step(gIdx.x, 0.5),
    step(${GRID_SEG - 0.5}, gIdx.y) - step(gIdx.y, 0.5)
  );
  vec2 morphedIdx = innerIdx - mod(innerIdx, 2.0) * morphK;
  // Tiny outward tangential overlap seals T-junctions and cube-face seams.
  vec2 cubeUv = aBounds.xy + (morphedIdx / ${INNER_SEG}.0) * aBounds.z + skirtDir * (0.002 * aBounds.z);
  vec3 fn, fr, fu;
  faceBasis(aFace, fn, fr, fu);
  vec3 sn = normalize(fn + fr * cubeUv.x + fu * cubeUv.y);
  float hC = evalBiomeHeightNorm(uBiome, sn, uSeed);
  vec3 refAxis = abs(sn.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t1 = normalize(cross(refAxis, sn));
  vec3 t2 = cross(sn, t1);
  float eps = clamp(aBounds.z * 0.032, 0.0008, 0.025);
  float h1 = evalBiomeHeightNorm(uBiome, normalize(sn + t1 * eps), uSeed);
  float h2 = evalBiomeHeightNorm(uBiome, normalize(sn + t2 * eps), uSeed);
  float sScale = uAmp / max(uPlanetR * eps, 0.001);
  vec3 wN = normalize(sn - t1 * ((h1 - hC) * sScale) - t2 * ((h2 - hC) * sScale));
  // Tuck skirt radially inward so overlapping skirts never z-fight adjacent patches.
  float skirtDrop = clamp(max(0.22, uAmp * 0.16), 0.15, aBounds.z * uPlanetR * 0.12);
  float radialBias = 0.0004 * aBounds.z * uPlanetR;
  float skirt = isSkirt * (skirtDrop + radialBias);
  vec3 pCam = (sn * (uPlanetR + uBaseBias + hC * uAmp - skirt) - uCamLocal) * uBodyScale;
  vSphereN = sn; vWorldN = wN; vCamRel = pCam; vHeightNorm = hC;
  gl_Position = projectionMatrix * viewMatrix * vec4(pCam, 1.0);
}
`;

export const TERRAIN_FRAG = /* glsl */ `
precision mediump float;
uniform highp float uBiome;
uniform float uTime, uFade;
uniform vec3 uSunDir, uStarCol, uPrimaryCol, uSecondaryCol, uAccentCol;
uniform vec4 uFlash[4];
varying vec3 vSphereN, vWorldN, vCamRel;
varying float vHeightNorm;
void main() {
  highp vec3 sn = normalize(vSphereN);
  highp vec3 N = normalize(vWorldN);
  highp vec3 V = normalize(-vCamRel);
  highp vec3 L = normalize(uSunDir);
  highp vec3 H = normalize(L + V);
  float hN = clamp(vHeightNorm, 0.0, 1.0);
  highp float macroLit = smoothstep(-0.18, 0.12, dot(sn, L));
  highp float diff = max(dot(N, L), 0.0) * macroLit;
  highp float ndv = clamp(dot(N, V), 0.0, 1.0);
  highp float ndh = max(dot(N, H), 0.0);
  highp float fres = pow(1.0 - ndv, 4.0);
  float flashLit = 0.0;
  for (int i = 0; i < 4; i++) {
    highp vec3 fDir = uFlash[i].xyz;
    highp vec3 df = sn - fDir;
    highp float fall = exp(-(dot(df, df) * 100.0) * 0.45) * uFlash[i].w;
    flashLit += fall * (0.4 + 0.6 * max(dot(N, normalize(fDir - sn * 0.1 + vec3(0.0, 0.0, 1e-5))), 0.0));
  }
  vec3 albedo = mix(uPrimaryCol, uSecondaryCol, hN), specTint = vec3(0.9), emis = vec3(0.0), rim = vec3(0.0);
  float specAmt = 0.15, specPow = 18.0;
  if (uBiome < 0.5) {
    // Diamond rain crystalline anvil with low-saturation Belcour-Barla thin-film Fresnel.
    vec3 cr = mix(vec3(0.36, 0.41, 0.48), vec3(0.68, 0.74, 0.80), smoothstep(0.25, 0.85, hN));
    albedo = mix(cr, uPrimaryCol, 0.18);
    highp float opd = 1.7 * sqrt(max(0.01, 1.0 - (1.0 - ndv * ndv) * 0.42));
    vec3 film = 0.5 + 0.5 * cos(6.2831853 * opd * vec3(1.18, 1.48, 1.88) + vec3(0.1, 1.2, 2.5));
    specTint = mix(vec3(0.82, 0.88, 0.96), film, 0.42);
    specAmt = 0.45 + 0.35 * fres; specPow = 36.0; rim = specTint * fres * 0.22;
  } else if (uBiome < 1.5) {
    // Metallic solid-hydrogen ocean with broad anisotropic specular ripples.
    highp float rip = sin(dot(sn, vec3(62.0, 19.0, 48.0)) + uTime * 1.15) * 0.5 + 0.5;
    albedo = mix(vec3(0.07, 0.10, 0.16), vec3(0.19, 0.25, 0.35), hN * 0.7 + rip * 0.3);
    specTint = mix(vec3(0.58, 0.72, 0.88), vec3(0.86, 0.92, 0.98), fres);
    specAmt = 0.62 * (0.65 + 0.35 * rip); specPow = 14.0; rim = vec3(0.26, 0.36, 0.52) * fres * 0.28;
  } else if (uBiome < 2.5) {
    // Basalt crust with narrow glowing ember fissures confined to low valleys.
    albedo = mix(vec3(0.06, 0.055, 0.055), vec3(0.18, 0.15, 0.13), smoothstep(0.18, 0.9, hN));
    float fis = 1.0 - smoothstep(0.07, 0.22, hN);
    highp float pls = 0.84 + 0.16 * sin(uTime * 1.8 + dot(sn, vec3(24.0, 14.0, 31.0)));
    emis = mix(vec3(0.95, 0.24, 0.03), vec3(1.0, 0.62, 0.16), fis * fis) * fis * pls * 1.15;
    specAmt = 0.12; specPow = 22.0;
  } else if (uBiome < 3.5) {
    // Cryo-methane sea: glossy dark indigo basins beneath frosty slate ridges.
    float isSea = 1.0 - smoothstep(0.12, 0.25, hN);
    albedo = mix(mix(vec3(0.32, 0.40, 0.48), vec3(0.64, 0.73, 0.81), smoothstep(0.22, 0.88, hN)), vec3(0.04, 0.07, 0.15), isSea);
    specTint = mix(vec3(0.75, 0.84, 0.94), vec3(0.55, 0.70, 0.92), isSea);
    specAmt = mix(0.16, 0.72, isSea); specPow = mix(16.0, 52.0, isSea); rim = vec3(0.42, 0.56, 0.72) * fres * 0.2;
  } else if (uBiome < 4.5) {
    // Wind-rippled aeolian dune desert with warm dusty grazing scattering.
    highp float micro = sin(dot(sn, vec3(180.0, 38.0, 125.0)) + hN * 14.0) * 0.04;
    albedo = clamp(mix(mix(vec3(0.38, 0.22, 0.12), uPrimaryCol, 0.28), mix(vec3(0.68, 0.44, 0.26), uSecondaryCol, 0.25), smoothstep(0.15, 0.88, hN)) + micro, 0.0, 1.0);
    specAmt = 0.08; specPow = 10.0; rim = vec3(0.72, 0.48, 0.28) * pow(1.0 - ndv, 3.0) * macroLit * 0.22;
  } else {
    // Deep teal-slate abyssal shelf with restrained bioluminescent valley veining.
    albedo = mix(vec3(0.03, 0.06, 0.09), vec3(0.09, 0.16, 0.20), smoothstep(0.14, 0.85, hN));
    float val = 1.0 - smoothstep(0.06, 0.28, hN);
    highp float vein = 0.55 + 0.45 * sin(dot(sn, vec3(42.0, 29.0, 37.0)) - uTime * 0.65);
    emis = mix(vec3(0.08, 0.48, 0.56), uAccentCol, 0.25) * val * val * vein * 0.52;
    specTint = vec3(0.46, 0.68, 0.78); specAmt = 0.34 * (0.4 + 0.6 * val); specPow = 32.0;
    rim = vec3(0.16, 0.36, 0.46) * fres * 0.16;
  }
  vec3 lit = albedo * (0.045 + 0.04 * (0.5 + 0.5 * sn.y)) + albedo * uStarCol * (diff * 1.15);
  lit += specTint * uStarCol * pow(ndh, specPow) * specAmt * macroLit;
  lit += (albedo * 0.9 + specTint * 0.35) * vec3(0.76, 0.86, 1.0) * flashLit * 0.65;
  lit += rim * (0.25 + 0.75 * macroLit) + emis;
  gl_FragColor = vec4(lit, clamp(uFade, 0.0, 1.0));
}
`;
