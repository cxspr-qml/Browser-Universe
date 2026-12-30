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
float fbm2Oct(vec3 p) {
  float v = 0.55 * noise3(p);
  return v + 0.45 * noise3(p * 2.07 + vec3(7.3, 3.9, 5.1));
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
highp float ignUnit(highp vec2 fc) {
  return fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715))));
}`;

export const BAKE_FRAG = /* glsl */ `
precision highp float;
uniform mat3 uGalRot;
uniform float uBandWidth, uDiskR, uDiskH, uVoidFactor;
uniform vec3 uLocalPos, uCoreDir, uGalUp, uSeedOffset, uNebulaA, uNebulaB, uVoidA, uVoidB;
uniform vec3 uNeighborsDir[4];
uniform vec4 uNeighborsInfo[4];
uniform vec4 uNeighborsCol[4];
varying vec3 vDir;
${SHARED_NOISE_GLSL}

vec3 evalNeighbor(vec3 rd, vec3 gDir, vec4 info, vec4 gCol, float idx) {
  float bright = gCol.a;
  if (bright <= 0.001) return vec3(0.0);
  vec3 d = normalize(gDir);
  float ca = dot(rd, d);
  if (ca < 0.45) return vec3(0.0);
  vec3 helper = abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tx = normalize(cross(helper, d));
  vec3 ty = cross(d, tx);
  float angR = max(0.014, info.x);
  vec2 p = vec2(dot(rd, tx), dot(rd, ty)) / angR;
  float cr = cos(info.z), sr = sin(info.z);
  p = vec2(p.x * cr - p.y * sr, p.x * sr + p.y * cr);
  vec2 q = vec2(p.x, p.y / max(0.18, info.y));
  float r = length(q);
  if (r > 2.2) return vec3(0.0);
  float bulge = exp(-r * r * 14.0) * 1.45 + exp(-r * 3.8) * 0.36;
  float disk = 0.0;
  if (info.w > 0.5) {
    float ang = atan(q.y, q.x);
    float sw = 0.5 + 0.5 * cos(2.0 * ang - 4.4 * log(r + 0.14) + idx * 1.7);
    float cl = fbm2Oct(vec3(q * 3.2, idx * 2.3));
    float dust = 1.0 - 0.52 * exp(-r * r * 3.2) * smoothstep(0.42, 0.78, cl);
    disk = exp(-r * r * 2.4) * (0.28 + 0.72 * sw * sw) * dust;
  } else {
    disk = exp(-r * 2.7) * 0.68;
  }
  float edge = 1.0 - smoothstep(1.15, 2.0, r);
  vec3 coreC = mix(vec3(1.0, 0.88, 0.68), gCol.rgb, 0.25);
  float voidBoost = mix(0.42, 1.05, uVoidFactor);
  return (coreC * bulge + gCol.rgb * disk * 0.85) * edge * bright * voidBoost * 0.36;
}

void main() {
  vec3 rd = normalize(uGalRot * normalize(vDir));
  vec3 s = rd + uSeedOffset * 0.15;
  float vf = clamp(uVoidFactor, 0.0, 1.0);

  // Void background darkens in intergalactic space while keeping deep cosmic indigo tone.
  vec3 bgVoid = mix(uVoidA, uVoidB, smoothstep(-0.85, 0.85, rd.y * 0.72 + rd.x * 0.32));
  vec3 col = bgVoid * mix(0.92, 0.28, vf);

  vec3 gUp = normalize(uGalUp);
  float rdUp = dot(rd, gUp);
  float bandInv = 1.0 / max(0.08, uBandWidth);
  float galPlaneProx = exp(-(rdUp * rdUp) * (bandInv * bandInv * 0.42));

  // Diffuse domain-warped nebula wisps biased toward the galactic disk and fading in voids.
  vec3 warp = vec3(fbm(s * 2.1 + 1.7), fbm(s * 2.1 + 7.2), fbm(s * 2.1 + 13.4));
  float nebField = fbm(s * 2.8 + (warp - 0.5) * 1.45);
  vec3 nebCol = mix(uNebulaA, uNebulaB, smoothstep(0.32, 0.72, fbm(s * 1.6 + warp * 0.65)));
  col += nebCol * smoothstep(0.54, 0.85, nebField) * (0.20 + 0.22 * galPlaneProx) * (1.0 - vf * 0.86);

  // 12-step analytical volumetric raymarch through barred-spiral disk, bulge, and dust lanes.
  float galVis = 1.0 - smoothstep(0.52, 0.94, vf);
  if (galVis > 0.004) {
    float diskR = max(uDiskR, 400.0);
    float diskH = max(uDiskH, 16.0) * mix(0.85, 1.25, clamp((uBandWidth - 0.08) / 0.20, 0.0, 1.0));
    float rBound = diskR * 1.45;
    vec3 ro = uLocalPos;
    float b = dot(ro, rd);
    float c = dot(ro, ro) - rBound * rBound;
    float disc = b * b - c;
    if (disc > 0.0) {
      float sq = sqrt(disc);
      float tMin = max(0.0, -b - sq);
      float tMax = max(tMin, -b + sq);
      float span = tMax - tMin;
      if (span > 1.0) {
        vec3 refAx = abs(gUp.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
        vec3 gX = normalize(cross(gUp, refAx));
        vec3 gZ = cross(gX, gUp);
        float barAng = -0.345;
        vec3 barDir = gX * cos(barAng) + gZ * sin(barAng);
        vec3 barPerp = -gX * sin(barAng) + gZ * cos(barAng);
        float barLen = diskR * 0.19;
        float trans = 1.0;
        vec3 volAcc = vec3(0.0);
        float coreBoost = smoothstep(-0.15, 0.92, dot(rd, normalize(uCoreDir)));

        for (int i = 0; i < 12; i++) {
          // Smooth midpoint stepping avoids magnified checkerboard artifacts in 256-512 cubemaps.
          float u = (float(i) + 0.5) / 12.0;
          float t = tMin + span * (u * (0.42 + 0.58 * u));
          float dt = span * (0.42 + 1.16 * u) / 12.0;
          float dtNorm = dt / diskR;
          vec3 p = ro + rd * t;
          float py = dot(p, gUp);
          vec3 ph = p - gUp * py;
          float r = length(ph);
          float rn = r / diskR;
          float hScale = diskH * (1.0 + 0.45 * rn);
          float yn = abs(py) / hScale;
          float rb = length(vec2(rn, py / (diskR * 0.24)));

          if (rn < 1.32 && (yn < 3.6 || rb < 0.65)) {
            float px = dot(ph, gX);
            float pz = dot(ph, gZ);
            float theta = atan(pz, px);
            float spLog = 3.2 * log(max(0.2, r / (diskR * 0.14)));
            float armCos = 0.5 + 0.5 * cos(2.0 * (theta + 0.345) - spLog);
            float arm = armCos * armCos * smoothstep(0.05, 0.22, rn);

            float bx = dot(ph, barDir) / barLen;
            float bz = dot(ph, barPerp) / (barLen * 0.34);
            float by = py / (hScale * 1.95);
            float bar = exp(-(bx * bx + bz * bz + by * by));

            float radial = exp(-rn * 2.35) * (1.0 - smoothstep(0.86, 1.24, rn));
            float clump = fbm2Oct(p * 0.0085 + uSeedOffset);
            float diskD = radial * exp(-yn * yn * 1.30) * (0.28 + 0.92 * arm) * (0.62 + 0.72 * clump);
            float bulgeD = (exp(-rb * rb * 24.0) * 1.65 + exp(-rb * 7.2) * 0.62 + bar * 0.85) * (0.82 + 0.36 * clump);

            // Asymmetric Great-Rift dust lane shifted toward the inner trailing arm edge.
            float dustCos = 0.5 + 0.5 * cos(2.0 * (theta + 0.345) - spLog + 0.56);
            float dustN = fbm2Oct(p * 0.017 + uSeedOffset * 1.4 + vec3(4.1, -1.9, 8.7));
            float dustBand = exp(-yn * yn * 5.2) * smoothstep(0.04, 0.18, rn) * (1.0 - smoothstep(0.76, 1.08, rn));
            float dustD = dustBand * (0.30 + 0.75 * dustCos) * smoothstep(0.30, 0.74, dustN);

            vec3 armCol = mix(vec3(0.56, 0.70, 0.96), vec3(0.92, 0.79, 0.64), smoothstep(0.55, 0.12, rn));
            armCol = mix(armCol, uNebulaA, smoothstep(0.68, 0.95, clump) * arm * 0.28);
            armCol = mix(armCol, uNebulaB, smoothstep(0.72, 0.96, dustN) * arm * 0.22);
            vec3 bulgeCol = mix(vec3(0.98, 0.72, 0.44), vec3(1.00, 0.91, 0.76), exp(-rb * rb * 32.0));

            vec3 emit = armCol * diskD * 0.52 + bulgeCol * bulgeD * (0.44 + 0.22 * coreBoost);
            float sigma = dustD * 4.2 + diskD * 0.36;
            float stepT = exp(-sigma * dtNorm);
            volAcc += trans * emit * dtNorm;
            // Subtle warm scattering floor inside dark rifts keeps dust rich, never flat black.
            volAcc += trans * (1.0 - stepT) * vec3(0.032, 0.022, 0.048) * 0.32;
            trans *= stepT;
          }
        }
        col += volAcc * galVis;
      }
    }
  }

  // Analytical neighbor galaxies (including receding home galaxy in void).
  col += evalNeighbor(rd, uNeighborsDir[0], uNeighborsInfo[0], uNeighborsCol[0], 0.0);
  col += evalNeighbor(rd, uNeighborsDir[1], uNeighborsInfo[1], uNeighborsCol[1], 1.0);
  col += evalNeighbor(rd, uNeighborsDir[2], uNeighborsInfo[2], uNeighborsCol[2], 2.0);
  col += evalNeighbor(rd, uNeighborsDir[3], uNeighborsInfo[3], uNeighborsCol[3], 3.0);

  // Invertible soft HDR keeps bulge peak (~2.0-3.0) unclipped in RGBA8 for canopy reflections.
  vec3 hdr = max(vec3(0.0), col);
  vec3 enc = hdr / (1.0 + hdr);
  gl_FragColor = vec4(clamp(enc, 0.0, 0.88), 1.0);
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
  highp vec3 raw = clamp(textureCube(uCube, sDir).rgb, 0.0, 0.88);
  mediump vec3 col = raw / max(vec3(0.12), vec3(1.0) - raw);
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
