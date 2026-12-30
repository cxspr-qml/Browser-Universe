import { ACES_FILMIC_GLSL } from '../render/glareState';

export type LandmarkType =
  | 'spiral-galaxy' | 'globular-cluster' | 'ring-nebula'
  | 'horsehead-nebula' | 'pillars-of-creation' | 'crab-nebula' | 'einstein-ring';

export const COMMON_GLSL = /* glsl */ `
precision highp float;
uniform vec3 uStarDir, uBhDir;
uniform float uGlare, uStarWash, uExposure, uSeed, uTilt, uBhActive, uCosSkyHalf, uBeta, uBlueShift, uVoidFade;
varying vec2 vUv;
varying vec3 vWorldDir;
${ACES_FILMIC_GLSL}
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * n2(p); p = p * 2.04 + vec2(7.3, 4.1); a *= 0.5; }
  return v / 0.9375;
}
float rf2(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { float r = 1.0 - abs(n2(p) * 2.0 - 1.0); v += a * r * r; p = p * 2.08 + vec2(5.1, 8.7); a *= 0.5; }
  return v / 0.875;
}
float ignDither(vec2 fc) { return (fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / max(k, 1e-4), 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float safeAtan(float y, float x) { return atan(y, abs(x) < 1e-5 ? 1e-5 : x); }
float glareWash() {
  vec3 vd = normalize(vWorldDir);
  float cosT = max(0.0, dot(vd, normalize(uStarDir))), glareEff = max(uGlare, uStarWash);
  float w = clamp(1.0 - glareEff * (1.25 + 1.2 * cosT * cosT), 0.0, 1.0);
  float bhMask = uBhActive > 0.5 ? smoothstep(uCosSkyHalf - 0.08, uCosSkyHalf + 0.14, dot(vd, -uBhDir)) : 1.0;
  float warpFade = (1.0 - smoothstep(0.45, 0.78, uBeta) * 0.55) * (1.0 - smoothstep(-0.9, 0.65, uCosSkyHalf) * 0.85);
  return w * w * bhMask * warpFade * uVoidFade;
}
vec3 finishCol(vec3 c) {
  vec3 toned = acesFilm(mix(c, c * vec3(0.72, 0.90, 1.38), uBlueShift * 0.72) * uExposure);
  return clamp(toned + vec3(ignDither(gl_FragCoord.xy)), 0.0, 1.0);
}`;

export const DECAL_VERT = /* glsl */ `
precision highp float;
uniform vec3 uVelDir;
uniform float uBeta, uInvGamma;
varying vec2 vUv;
varying vec3 vWorldDir;
void main() {
  vUv = uv;
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  float rLen = max(1e-4, length(wp));
  vec3 d = wp / rLen;
  if (uBeta > 0.001) {
    float cp = dot(d, uVelDir);
    d = normalize(((d - cp * uVelDir) * uInvGamma + (cp + uBeta) * uVelDir) / max(1e-4, 1.0 + uBeta * cp));
  }
  vWorldDir = d;
  gl_Position = projectionMatrix * viewMatrix * vec4(d * rLen, 1.0);
}`;

export const FRAG_SHADERS: Record<LandmarkType, string> = {
  'spiral-galaxy': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float inc = mix(0.26, 0.54, uTilt);
  vec2 q = vec2(p.x, p.y / inc);
  float r = length(q), ang = safeAtan(q.y, q.x);
  float edge = 1.0 - smoothstep(0.60, 0.98, length(p));
  float w = fbm2(q * 3.6 + uSeed) - 0.5;
  float phase2 = ang * 2.0 - 5.4 * log(max(r + 0.14, 1e-4)) + w * 2.4;
  float primary = pow(max(0.5 + 0.5 * cos(phase2), 1e-5), 2.3);
  float spur = pow(max(0.5 + 0.5 * cos(phase2 * 2.0 + 1.1 + w * 1.6), 1e-5), 3.0) * 0.42;
  float arms = clamp(primary + spur * smoothstep(0.16, 0.55, r), 0.0, 1.25);
  float disc = exp(-r * r * 4.8) * (0.22 + 0.78 * arms);
  // Dark dust lanes hug the inner trailing edge of each spiral arm.
  float dustPhase = pow(max(0.5 + 0.5 * cos(phase2 + 0.55), 1e-5), 3.2);
  float dust = clamp(smoothstep(0.28, 0.78, rf2(q * 8.4 + uSeed * 1.3)) * (0.45 + 0.55 * dustPhase), 0.0, 1.0) * exp(-r * r * 3.6) * 0.78;
  float hAlpha = pow(max(fbm2(q * 11.5 - uSeed * 0.9), 1e-5), 2.6) * primary * exp(-r * r * 6.5);
  float bulge = exp(-r * r * 24.0) * 1.35 + exp(-r * 6.4) * 0.28;
  float bar = exp(-(q.x * q.x * 16.0 + q.y * q.y * 85.0)) * 0.52;
  vec3 col = vec3(0.46, 0.66, 0.98) * disc * 1.05
    + vec3(1.0, 0.86, 0.62) * (bulge + bar + disc * 0.22)
    + vec3(0.98, 0.36, 0.58) * hAlpha * 1.45;
  vec3 dustAtten = mix(vec3(1.0), vec3(0.32, 0.18, 0.12), dust);
  gl_FragColor = vec4(finishCol(col * dustAtten * edge * glareWash() * 1.12), 1.0);
}`,
  'globular-cluster': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p), env = exp(-r * r * 5.8) * (1.0 - smoothstep(0.64, 1.0, r));
  float kingCore = exp(-r * r * 32.0) * 1.25 + exp(-sqrt(max(r * r + 0.015, 0.0)) * 5.8) * 0.42;
  vec2 g1 = p * 10.0 + uSeed * 1.7, g2 = p * 18.0 + uSeed, g3 = p * 29.0 - uSeed * 2.1;
  float h1 = hash21(floor(g1)), h2 = hash21(floor(g2)), h3 = hash21(floor(g3));
  vec2 f1 = fract(g1) - 0.5 - (vec2(fract(h1 * 13.7), fract(h1 * 41.9)) - 0.5) * 0.58;
  vec2 f2 = fract(g2) - 0.5 - (vec2(fract(h2 * 17.3), fract(h2 * 29.7)) - 0.5) * 0.62;
  vec2 f3 = fract(g3) - 0.5 - (vec2(fract(h3 * 23.1), fract(h3 * 37.3)) - 0.5) * 0.60;
  float s1 = step(0.68 - env * 0.24, h1) * exp(-dot(f1, f1) * 92.0);
  float s2 = step(0.48 - env * 0.34, h2) * exp(-dot(f2, f2) * 115.0);
  float s3 = step(0.42 - env * 0.30, h3) * exp(-dot(f3, f3) * 130.0);
  vec3 giantCol = mix(vec3(1.0, 0.78, 0.48), vec3(0.72, 0.86, 1.0), smoothstep(0.72, 0.96, fract(h1 * 9.1)));
  vec3 midCol = mix(vec3(1.0, 0.88, 0.64), vec3(0.78, 0.88, 1.0), fract(h2 * 11.3));
  vec3 col = vec3(1.0, 0.89, 0.70) * kingCore + giantCol * s1 * 1.35 * env + midCol * (s2 * 1.1 + s3 * 0.72) * env;
  gl_FragColor = vec4(finishCol(col * glareWash()), 1.0);
}`,
  'ring-nebula': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  vec2 q = vec2(p.x, p.y / mix(0.70, 0.92, uTilt));
  float r = length(q), a = safeAtan(q.y, q.x);
  float f = fbm2(vec2(cos(a), sin(a)) * 3.2 + r * 3.8 + uSeed);
  float knots = rf2(vec2(cos(a), sin(a)) * 8.5 + r * 5.0 - uSeed * 0.7);
  float ri = (r - 0.45 + (f - 0.5) * 0.09) / 0.13;
  float ro = (r - 0.57 + (knots - 0.5) * 0.05) / 0.095;
  float ring = exp(-ri * ri) * (0.72 + 0.48 * f);
  float outer = exp(-ro * ro) * (0.48 + 0.72 * knots);
  float cavity = exp(-r * r * 12.0) * (0.42 + 0.25 * f);
  float lobes = exp(-pow(max(abs(r - 0.74), 1e-5), 1.8) * 28.0) * pow(max(abs(sin(a)), 1e-5), 4.0) * 0.34;
  float wd = exp(-r * r * 460.0) * 1.45;
  float spike = exp(-r * r * 95.0) * (exp(-abs(q.x) * 65.0) + exp(-abs(q.y) * 65.0)) * 0.35;
  float edge = 1.0 - smoothstep(0.74, 1.0, length(p));
  vec3 col = vec3(0.28, 0.56, 0.95) * cavity
    + vec3(0.16, 0.86, 0.88) * ring * 0.95
    + vec3(0.98, 0.30, 0.36) * (outer * 0.92 + lobes)
    + vec3(0.94, 0.97, 1.0) * (wd + spike);
  gl_FragColor = vec4(finishCol(col * edge * glareWash()), 1.0);
}`,
  'horsehead-nebula': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float edge = 1.0 - smoothstep(0.36, 0.98, length(p));
  vec2 w = vec2(fbm2(p * 2.5 + uSeed), fbm2(p * 2.5 + uSeed + 9.2)) - 0.5;
  float n1 = fbm2(p * 3.8 + w * 1.2 + uSeed);
  float n2 = rf2(p * 8.2 + w * 0.95 - uSeed * 0.6);
  float ripples = 0.5 + 0.5 * sin(p.y * 18.0 + w.x * 5.0 + n1 * 3.2);
  float curtain = smoothstep(-0.58, 0.46, p.y + w.y * 0.5) * (0.38 + 0.62 * n1) * (0.78 + 0.22 * ripples);
  vec2 q = p + w * 0.26;
  float bend = 0.11 * (1.0 - smoothstep(-0.55, 0.32, q.y));
  float neck = length(vec2((q.x + bend) * 1.95, max(0.0, q.y - 0.14) * 2.5 + max(0.0, -0.58 - q.y))) - (0.32 - q.y * 0.10);
  float muzzle = length((q - vec2(0.14, 0.18)) * vec2(1.42, 2.35)) - 0.23;
  float mane = length((q - vec2(-0.18, 0.06)) * vec2(2.3, 1.35)) - 0.20;
  float d = smin(smin(neck, muzzle, 0.22), mane, 0.16) + (n1 - 0.48) * 0.22 + (n2 - 0.45) * 0.12;
  float dust = (1.0 - smoothstep(-0.04, 0.055, d)) * smoothstep(-0.88, -0.34, p.y);
  float rimD = d / 0.055;
  float rim = exp(-rimD * rimD) * smoothstep(-0.22, 0.45, p.y + p.x * 0.38) * (0.45 + 0.55 * n2);
  float reflPocket = exp(-dot(p - vec2(-0.42, -0.44), p - vec2(-0.42, -0.44)) * 18.0) * (0.5 + 0.5 * n2);
  float wash = glareWash();
  vec3 bg = mix(vec3(0.58, 0.12, 0.24), vec3(0.96, 0.34, 0.40), n1) * curtain * 0.92;
  vec3 col = mix(bg, vec3(0.042, 0.024, 0.046), dust * 0.94)
    + vec3(1.0, 0.80, 0.66) * rim * 0.56
    + vec3(0.28, 0.54, 0.96) * reflPocket * (1.0 - dust * 0.5) * 0.62;
  float alpha = clamp(max(curtain * 0.68, dust * 0.90 + rim * 0.32 + reflPocket * 0.24) * edge * wash, 0.0, 1.0);
  gl_FragColor = vec4(finishCol(col * wash), alpha);
}`,
  'pillars-of-creation': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float edge = 1.0 - smoothstep(0.55, 0.98, length(p));
  float n = fbm2(p * 5.0 + uSeed);
  float er = rf2(p * 9.8 + uSeed * 1.4);
  vec2 wp = p + vec2(n - 0.5, er - 0.5) * 0.065;
  float p1 = length((wp - vec2(-0.34, -0.14)) * vec2(2.35, 0.64)) - 0.34;
  float cap1 = length((wp - vec2(-0.38, 0.34)) * vec2(2.1, 1.65)) - 0.21;
  float p2 = length((wp - vec2(0.04, -0.26)) * vec2(2.65, 0.80)) - 0.27;
  float cap2 = length((wp - vec2(0.02, 0.14)) * vec2(2.35, 1.8)) - 0.16;
  float p3 = length((wp - vec2(0.37, -0.44)) * vec2(2.75, 1.08)) - 0.23;
  float d = smin(smin(smin(p1, cap1, 0.14), smin(p2, cap2, 0.12), 0.13), p3, 0.13) + (n - 0.5) * 0.09 + (er - 0.45) * 0.065;
  float mask = 1.0 - smoothstep(-0.022, 0.036, d);
  float dr = d / 0.034;
  float rim = exp(-dr * dr) * smoothstep(-0.48, 0.45, p.y) * (0.48 + 0.52 * er);
  float strata = 0.72 + 0.28 * sin(p.y * 22.0 + n * 4.5);
  float veil = smoothstep(-0.62, 0.78, p.y + (n - 0.5) * 0.42) * (0.45 + 0.55 * n);
  float wash = glareWash();
  vec3 bg = mix(vec3(0.10, 0.48, 0.62), vec3(0.88, 0.56, 0.22), smoothstep(0.26, 0.76, n)) * veil * 0.88;
  vec3 trunk = mix(vec3(0.042, 0.030, 0.022), vec3(0.16, 0.10, 0.055), strata * (1.0 - er * 0.5));
  vec3 rimCol = mix(vec3(0.58, 0.94, 0.98), vec3(1.0, 0.82, 0.44), clamp(0.45 - p.y * 0.4, 0.0, 1.0));
  vec3 col = mix(bg, trunk, mask * 0.94) + rimCol * rim * 1.05;
  float alpha = clamp(max(veil * 0.64, mask * 0.94 + rim * 0.48) * edge * wash, 0.0, 1.0);
  gl_FragColor = vec4(finishCol(col * wash), alpha);
}`,
  'crab-nebula': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  vec2 q = vec2(p.x * 0.90, p.y * 1.18);
  float r = length(q), env = exp(-r * r * 3.5) * (1.0 - smoothstep(0.60, 0.98, length(p)));
  float w = fbm2(q * 3.4 + uSeed) - 0.5;
  vec2 qw = q + vec2(w, -w * 0.7) * 0.14;
  float fA = rf2(qw * 6.4 + uSeed), fB = rf2(qw * 11.4 - uSeed * 0.7);
  float fil = pow(max(fA * 0.60 + fB * 0.40, 1e-5), 2.8);
  float oiii = pow(max(fB, 1e-5), 2.4) * smoothstep(0.24, 0.68, fA);
  float syncWisp = 0.5 + 0.5 * sin(r * 26.0 - w * 4.0);
  float sync = exp(-r * r * 6.4) * (0.48 + 0.34 * fbm2(q * 4.2 + uSeed) + 0.18 * syncWisp);
  float pulsar = exp(-r * r * 380.0) * 1.45;
  float torus = exp(-pow(max(abs(r - 0.14), 1e-5), 1.6) * 110.0) * 0.55;
  vec3 col = vec3(0.24, 0.62, 0.98) * (sync * 0.88 + torus)
    + vec3(0.98, 0.34, 0.24) * fil * env * 1.55
    + vec3(0.28, 0.88, 0.68) * oiii * env * 0.72
    + vec3(0.95, 0.97, 1.0) * pulsar;
  gl_FragColor = vec4(finishCol(col * (0.55 + 0.45 * env) * 1.38 * glareWash()), 1.0);
}`,
  'einstein-ring': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float theta = max(length(p), 0.02), thetaE = 0.42;
  vec2 beta = p * (1.0 - (thetaE * thetaE) / max(theta * theta, 4e-4));
  vec2 srcOff = vec2(0.052 * cos(uSeed), 0.044 * sin(uSeed));
  float srcR = length(beta - srcOff);
  float srcR2 = length(beta + srcOff * 0.65);
  float arc = exp(-srcR * srcR * 96.0) * 1.38 + exp(-srcR * srcR * 22.0) * 0.42;
  float counterArc = exp(-srcR2 * srcR2 * 120.0) * 0.48;
  float lensGal = exp(-theta * theta * 44.0) * 0.92;
  vec3 col = vec3(0.54, 0.80, 1.0) * arc + vec3(0.76, 0.66, 1.0) * counterArc
    + vec3(1.0, 0.78, 0.48) * lensGal;
  gl_FragColor = vec4(finishCol(col * (1.0 - smoothstep(0.68, 0.98, theta)) * glareWash()), 1.0);
}`,
};
