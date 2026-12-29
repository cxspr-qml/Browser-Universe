import { ACES_FILMIC_GLSL } from '../render/glareState';
import { RELATIVISTIC_WARP_GLSL } from '../render/relativisticWarp';

export const BAKE_VERT = /* glsl */ `
precision highp float;
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SHARED_NOISE_GLSL = /* glsl */ `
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
  return v / 0.9375;
}
float rfbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    float r = 1.0 - abs(noise3(p) * 2.0 - 1.0);
    v += a * r * r;
    p = p * 2.07 + vec3(7.9, 13.1, 4.3);
    a *= 0.5;
  }
  return v / 0.9375;
}
highp float ignDither(highp vec2 fc) {
  return (fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}`;

export const BAKE_FRAG = /* glsl */ `
precision highp float;
uniform mat3 uGalRot;
uniform float uBandWidth;
uniform vec3 uCoreDir, uSeedOffset, uNebulaA, uNebulaB, uVoidA, uVoidB;
varying vec3 vDir;
${SHARED_NOISE_GLSL}
void main() {
  vec3 d = normalize(uGalRot * normalize(vDir));
  vec3 s = d + uSeedOffset;
  vec3 col = mix(uVoidA, uVoidB, smoothstep(-0.85, 0.85, d.y * 0.72 + d.x * 0.32));

  // Diffuse domain-warped nebula wisps (zero baked stars; crisp stars render in Layer 1).
  vec3 warp = vec3(fbm(s * 2.2 + 1.7), fbm(s * 2.2 + 7.2), fbm(s * 2.2 + 13.4));
  float nebField = fbm(s * 2.9 + (warp - 0.5) * 1.45);
  vec3 nebCol = mix(uNebulaA, uNebulaB, smoothstep(0.32, 0.72, fbm(s * 1.6 + warp * 0.65)));
  col += nebCol * smoothstep(0.54, 0.85, nebField) * 0.27;

  // Luminous Milky Way band tinted subtly (12-18%) by sector nebula hues for distinct sectors.
  float bandInv = 1.0 / max(0.06, uBandWidth);
  float galWidth = exp(-(d.y * d.y) * (bandInv * bandInv));
  float coreFocus = smoothstep(-0.15, 0.88, dot(d, uCoreDir));
  float galTex = fbm(s * 4.8 + warp * 0.85);
  vec3 mwBase = mix(
    vec3(0.780, 0.612, 0.451),
    vec3(0.949, 0.875, 0.753),
    smoothstep(0.32, 0.82, galTex + coreFocus * 0.28)
  );
  vec3 sectorTint = mix(uNebulaA, uNebulaB, smoothstep(0.25, 0.75, coreFocus * 0.65 + galTex * 0.35));
  float tintMix = mix(0.12, 0.18, smoothstep(0.20, 0.80, galTex));
  vec3 mwCol = mix(mwBase, sectorTint * (0.78 + 0.35 * coreFocus), tintMix);
  col += mwCol * galWidth * (0.40 + 0.60 * galTex) * (0.52 + 0.74 * coreFocus) * 0.68;

  // 4-octave ridged multifractal Great Rift + 2-tap coreward gradient proxy for crisp backlit silhouettes.
  vec3 riftP = s * 7.2 + warp * 0.45 + vec3(3.1, -2.4, 8.8);
  float riftRidge = rfbm(riftP);
  vec3 coreProj = uCoreDir - d * dot(uCoreDir, d);
  float coreProjLen = length(coreProj);
  vec3 coreTang = coreProjLen > 0.01 ? coreProj / coreProjLen : vec3(1.0, 0.0, 0.0);
  float riftGrad = rfbm(riftP + coreTang * 0.085) - riftRidge;
  float riftDist = (d.y + (riftRidge - 0.46) * (uBandWidth * 0.62)) * (bandInv * 2.25);
  float riftLane = exp(-(riftDist * riftDist)) * smoothstep(0.26, 0.76, riftRidge);
  float absorb = clamp(riftLane * galWidth * 1.18, 0.0, 0.96);
  float backlit = clamp(riftGrad * 3.8, 0.0, 1.0) * galWidth * smoothstep(0.16, 0.60, riftLane) * (0.35 + 0.65 * coreFocus);
  col = mix(col, vec3(0.020, 0.016, 0.036), absorb);
  col += mix(vec3(0.96, 0.78, 0.56), sectorTint, 0.25) * backlit * 0.24;

  // IGN dither eliminates 8-bit banding across dark-space gradients inside the baked cubemap.
  col += ignDither(gl_FragCoord.xy);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

export const SKY_VERT = /* glsl */ `
precision highp float;
varying vec3 vDir;
varying vec3 vWorldDir;
void main() {
  vDir = normalize(position);
  vWorldDir = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const SKY_FRAG = /* glsl */ `
precision mediump float;
uniform samplerCube uCube;
uniform highp vec3 uStarDir, uVelDir, uBhDir;
uniform mediump float uGlare, uStarWash, uExposure;
uniform highp float uBeta, uInvGamma, uBhActive, uCosSkyHalf;
uniform mediump float uBlueShift, uRingStrength;
varying highp vec3 vDir, vWorldDir;
${ACES_FILMIC_GLSL}
${RELATIVISTIC_WARP_GLSL}
highp float ignDither(highp vec2 fc) {
  return (fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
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
  mediump float glareEff = max(uGlare, uStarWash);
  mediump float w = clamp(1.0 - glareEff * (1.25 + 1.2 * cosT * cosT), 0.0, 1.0);
  mediump vec3 outCol = col * (w * w) * skyMask + vec3(0.78, 0.92, 1.0) * ring * 1.45;
  highp vec3 toned = acesFilm(outCol * uExposure) + vec3(ignDither(gl_FragCoord.xy));
  gl_FragColor = vec4(clamp(toned, 0.0, 1.0), 1.0);
}`;
