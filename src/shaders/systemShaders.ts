import * as THREE from 'three';
import type { BlackHoleBody, MoonBody, PlanetBiome, PlanetBody, RingDef } from '../types/space';

const BIOME_TO_ID: Record<PlanetBiome, number> = {
  scorched: 0, barren: 1, desert: 2, earthlike: 3, ice: 4, gas: 5, icegiant: 6,
};

const ACES_GLSL = `vec3 acesFilm(vec3 x){return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0);}`;

const DUAL_PLANET_VERT = /* glsl */ `
precision highp float;
varying highp vec3 vObjPos, vWorldNormal, vViewDir;
void main() {
  vObjPos = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wn = mat3(modelMatrix) * normal;
  vWorldNormal = length(wn) > 1e-5 ? normalize(wn) : vec3(0.0, 1.0, 0.0);
  vec3 vd = cameraPosition - wp.xyz;
  vViewDir = length(vd) > 1e-5 ? normalize(vd) : vec3(0.0, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const DUAL_PLANET_FRAG = /* glsl */ `
precision mediump float;
uniform vec3 uStarADir, uStarAColor, uStarBDir, uStarBColor;
uniform vec3 uColorA, uColorB, uAccent, uAtmoColor;
uniform float uBiome, uSeed, uTime, uExposure;
varying highp vec3 vObjPos, vWorldNormal, vViewDir;

// Keep lattice hashing highp so procedural landforms never band on Mali FP16 ALUs.
highp float hash31(highp vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float n3(highp vec3 x) {
  highp vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float fx = float(f.x), fy = float(f.y), fz = float(f.z);
  float x00 = mix(float(hash31(i)), float(hash31(i + vec3(1.0, 0.0, 0.0))), fx);
  float x10 = mix(float(hash31(i + vec3(0.0, 1.0, 0.0))), float(hash31(i + vec3(1.0, 1.0, 0.0))), fx);
  float x01 = mix(float(hash31(i + vec3(0.0, 0.0, 1.0))), float(hash31(i + vec3(1.0, 0.0, 1.0))), fx);
  float x11 = mix(float(hash31(i + vec3(0.0, 1.0, 1.0))), float(hash31(i + vec3(1.0, 1.0, 1.0))), fx);
  return mix(mix(x00, x10, fy), mix(x01, x11, fy), fz);
}
float fbm3(highp vec3 p) {
  float v = 0.52 * n3(p);
  p = p * 2.06 + vec3(7.1, 4.3, 2.9);
  v += 0.30 * n3(p);
  return v + 0.18 * n3(p * 2.11 + vec3(3.7, 9.2, 5.1));
}
float craterField(highp vec3 p, float scale) {
  float bowl = abs(n3(p * scale) * 2.0 - 1.0);
  float rim = smoothstep(0.20, 0.32, bowl) * (1.0 - smoothstep(0.32, 0.44, bowl));
  return smoothstep(0.08, 0.24, bowl) + rim * 0.28;
}
vec3 safeDir(vec3 d) { float l = length(d); return l > 1e-4 ? d / l : vec3(0.0, 1.0, 0.0); }
vec3 starContrib(vec3 n, vec3 l, vec3 col) {
  if (dot(col, col) < 0.0001) return vec3(0.0);
  float d = dot(n, l);
  return col * (smoothstep(-0.24, -0.06, d) * 0.32 + smoothstep(-0.02, 0.16, d) * 0.56 + smoothstep(0.24, 0.56, d) * 0.50);
}
${ACES_GLSL}

void main() {
  highp vec3 p = vObjPos, sOff = vec3(uSeed, uSeed * 0.71, uSeed * 0.43);
  vec3 n = normalize(vWorldNormal), v = normalize(vViewDir), baseColor;
  float emissiveMask = 0.0, atmoScale = 1.0, oceanSpec = 0.0;

  if (uBiome < 0.5) {
    // 0: scorched basalt/obsidian crust with glowing magma fissures.
    float plates = fbm3(p * 3.1 + sOff);
    float crack = abs(fbm3(p * 5.2 + vec3(plates * 1.4) + sOff * 0.5) - 0.5);
    float pulse = 0.90 + 0.10 * sin(uTime * 1.8 + float(p.x) * 4.5);
    emissiveMask = clamp((1.0 - smoothstep(0.02, 0.08, crack)) * 0.96 + smoothstep(0.66, 0.80, plates) * 0.58, 0.0, 1.0);
    vec3 basalt = mix(uColorA * 0.42, uColorB * 0.68, smoothstep(0.25, 0.72, n3(p * 9.5 + sOff)));
    vec3 magma = mix(uAccent * 0.95, vec3(1.0, 0.90, 0.45), smoothstep(0.32, 0.92, emissiveMask)) * pulse;
    baseColor = mix(basalt, magma, emissiveMask);
    atmoScale = 0.42;
  } else if (uBiome < 1.5) {
    // 1: barren airless cratered regolith (zero ocean, zero clouds).
    float tone = clamp(fbm3(p * 2.8 + sOff) * 0.55 + craterField(p + sOff * 0.2, 6.2) * 0.28 + craterField(p + sOff * 0.7, 13.5) * 0.17, 0.0, 1.0);
    baseColor = mix(uColorB * 0.72, uColorA * 1.12, smoothstep(0.26, 0.82, tone));
    atmoScale = 0.10;
  } else if (uBiome < 2.5) {
    // 2: rusty desert canyons, dunes, subtle dust haze, polar frost caps.
    float lat = abs(float(p.y)), warp = fbm3(p * 2.6 + sOff);
    float canyon = abs(fbm3(p * 4.6 + vec3(warp * 1.1) + sOff * 0.4) - 0.5);
    float dunes = 0.5 + 0.5 * sin(float(p.y) * 19.0 + warp * 4.2);
    vec3 sand = mix(uColorB * 0.78, uColorA * 1.12, smoothstep(0.20, 0.82, warp));
    sand = mix(sand, uAccent * 0.85, (1.0 - smoothstep(0.03, 0.11, canyon)) * 0.52);
    sand = mix(sand, sand * 1.10, smoothstep(0.62, 0.92, dunes) * 0.28);
    baseColor = mix(sand, vec3(0.92, 0.89, 0.85), smoothstep(0.80, 0.92, lat + (warp - 0.5) * 0.14) * 0.82);
    atmoScale = 0.55;
  } else if (uBiome < 3.5) {
    // 3: rare earthlike ocean/continent world with polar ice and drifting clouds.
    float lat = abs(float(p.y)), warp = fbm3(p * 2.2 + sOff);
    float elev = fbm3(p * 3.5 + vec3(warp * 1.12) + sOff * 0.35);
    float landMask = smoothstep(0.47, 0.52, elev);
    baseColor = mix(mix(uColorB * 0.58, uAccent * 0.95, smoothstep(0.28, 0.50, elev)), mix(uColorA * 0.76, uColorA * 1.24, smoothstep(0.50, 0.80, elev)), landMask);
    float ice = smoothstep(0.72, 0.85, lat + (warp - 0.5) * 0.15);
    baseColor = mix(baseColor, vec3(0.92, 0.96, 1.0), ice);
    float cloudMask = smoothstep(0.57, 0.67, fbm3(vec3(p.x * 3.0 + uTime * 0.014, p.y * 4.2, p.z * 3.0 - uTime * 0.01) + sOff * 1.8)) * 0.58;
    baseColor = mix(baseColor, vec3(0.96, 0.96, 0.94), cloudMask);
    oceanSpec = (1.0 - landMask) * (1.0 - ice) * (1.0 - cloudMask);
  } else if (uBiome < 4.5) {
    // 4: fractured glacial ice shell with subsurface cyan/blue fissures.
    float warp = fbm3(p * 2.4 + sOff);
    float crack = abs(fbm3(p * 5.6 + vec3(warp * 1.2) + sOff * 0.6) - 0.5);
    baseColor = mix(mix(uColorB, uColorA, smoothstep(0.22, 0.78, warp)), mix(uAccent, vec3(0.32, 0.72, 0.94), 0.45), (1.0 - smoothstep(0.015, 0.075, crack)) * 0.76);
    atmoScale = 0.62;
  } else if (uBiome < 5.5) {
    // 5: turbulent banded gas giant with zonal eddies and storm vortex.
    float swirl = fbm3(vec3(p.x * 2.5 + uTime * 0.016, p.y * 5.4, p.z * 2.5) + sOff);
    baseColor = mix(uColorB, uColorA, smoothstep(0.18, 0.84, 0.5 + 0.5 * sin(float(p.y) * 14.5 + swirl * 3.1)));
    baseColor = mix(baseColor, uAccent, smoothstep(0.60, 0.94, 0.5 + 0.5 * sin(float(p.y) * 33.0 - swirl * 1.8)) * 0.48);
    float eyeMask = (1.0 - smoothstep(0.08, 0.23, length(vec2((float(p.x) - 0.24) * 1.45, (float(p.y) + 0.17) * 3.2)))) * smoothstep(0.05, 0.55, float(p.z) + 0.45);
    baseColor = mix(baseColor, mix(uAccent, vec3(0.78, 0.30, 0.20), 0.55), eyeMask * 0.72);
  } else if (uBiome < 6.5) {
    // 6: smooth cyan/teal/azure ice giant with subtle methane cirrus bands.
    float drift = fbm3(vec3(p.x * 1.8 + uTime * 0.009, p.y * 3.8, p.z * 1.8) + sOff);
    float cirrus = smoothstep(0.62, 0.84, fbm3(vec3(p.x * 3.2, p.y * 7.8, p.z * 3.2) + sOff * 0.5));
    baseColor = mix(mix(uColorB, uColorA, smoothstep(0.15, 0.85, 0.5 + 0.5 * cos(float(p.y) * 3.4 + drift * 0.6))), mix(uAccent, vec3(0.84, 0.96, 1.0), 0.45), cirrus * 0.24);
    atmoScale = 1.15;
  } else {
    // 7: crisp cratered rocky/icy moon with subtle maria basins.
    float tone = fbm3(p * 3.0 + sOff) * 0.58 + craterField(p + sOff * 0.3, 8.2) * 0.26 + craterField(p + sOff * 0.8, 16.0) * 0.16;
    baseColor = mix(uColorB * 0.74, uColorA * 1.08, smoothstep(0.24, 0.78, tone));
    atmoScale = 0.08;
  }

  vec3 lA = safeDir(uStarADir), lB = safeDir(uStarBDir);
  vec3 col = baseColor * (vec3(0.12, 0.16, 0.26) + starContrib(n, lA, uStarAColor) + starContrib(n, lB, uStarBColor));
  float ndotlA = dot(n, lA), oneMinusV = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float fresnel = oneMinusV * oneMinusV * oneMinusV;
  float fwd = max(0.0, dot(-v, lA)), termArg = (ndotlA + 0.05) * 4.5;
  col += uAtmoColor * baseColor * exp(-termArg * termArg) * 0.26 * atmoScale;
  col += mix(uAtmoColor, uStarAColor, 0.32) * fresnel * (0.24 + (0.70 + 0.48 * fwd * fwd) * smoothstep(-0.30, 0.32, ndotlA)) * atmoScale;
  if (oceanSpec > 0.01) {
    float ndh = max(0.0, dot(n, safeDir(lA + v))), s2 = ndh * ndh, s8 = s2 * s2 * s2 * s2;
    col += uStarAColor * s8 * s8 * oceanSpec * smoothstep(0.0, 0.25, ndotlA) * 0.48;
  }
  col = mix(col, baseColor * 1.45, emissiveMask * 0.92);
  gl_FragColor = vec4(acesFilm(col * uExposure), 1.0);
}`;

const RING_AA_VERT = /* glsl */ `
precision highp float;
varying highp vec3 vLocalPos, vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const RING_AA_FRAG = /* glsl */ `
precision highp float;
uniform float uInnerR, uOuterR, uPlanetR, uExposure;
uniform vec3 uPlanetCenter, uStarADir, uStarAColor, uStarBDir, uStarBColor, uColorA, uColorB;
varying highp vec3 vLocalPos, vWorldPos;
vec3 safeDir(vec3 d) { float l = length(d); return l > 1e-4 ? d / l : vec3(0.0, 1.0, 0.0); }
float ringShadow(vec3 rel, vec3 l) {
  float proj = dot(rel, l), perp = length(rel - l * proj);
  return (1.0 - smoothstep(-0.08 * uPlanetR, 0.22 * uPlanetR, proj)) * (1.0 - smoothstep(uPlanetR * 0.90, uPlanetR * 1.12, perp));
}
${ACES_GLSL}
void main() {
  float r = length(vLocalPos.xy), dr = fwidth(r), span = max(0.0001, uOuterR - uInnerR);
  float t = clamp((r - uInnerR) / span, 0.0, 1.0), aa = clamp(dr * 1.8 / span, 0.002, 0.09);
  float hiFade = 1.0 - smoothstep(0.008, 0.045, dr / span);
  float bandA = 0.5 + 0.5 * sin(t * 34.0) * (0.45 + 0.55 * hiFade);
  float bandB = 0.5 + 0.5 * sin(t * 92.0 + 1.4) * hiFade;
  float edge = smoothstep(0.0, max(0.06, aa), t) * (1.0 - smoothstep(1.0 - max(0.06, aa), 1.0, t));
  float gap = 1.0 - smoothstep(0.55 - aa, 0.58 + aa, t) * (1.0 - smoothstep(0.62 - aa, 0.65 + aa, t)) * 0.85;
  vec3 rel = vWorldPos - uPlanetCenter, lA = safeDir(uStarADir), lB = safeDir(uStarBDir);
  float litA = mix(1.0, 0.16, ringShadow(rel, lA));
  float litB = mix(1.0, 0.16, ringShadow(rel, lB)) * step(0.0001, dot(uStarBColor, uStarBColor));
  vec3 lightCol = mix(vec3(0.18, 0.20, 0.30), uStarAColor * litA + uStarBColor * litB, clamp(max(litA, litB), 0.0, 1.0));
  // Analytic planet occlusion avoids sub-LSB depth bleed across rings.
  vec3 viewDir = safeDir(cameraPosition - vWorldPos);
  float behindDist = dot(rel, -viewDir), perpView = length(rel + viewDir * behindDist);
  float occAA = max(0.015 * uPlanetR, fwidth(perpView));
  float occluded = smoothstep(0.0, 0.12 * uPlanetR, behindDist) * (1.0 - smoothstep(uPlanetR - occAA, uPlanetR + occAA * 0.5, perpView));
  vec3 col = mix(uColorB, uColorA, smoothstep(0.2, 0.8, bandA * 0.7 + bandB * 0.3)) * lightCol;
  gl_FragColor = vec4(acesFilm(col * uExposure), clamp(edge * gap * (0.46 + 0.44 * bandA) * (1.0 - occluded), 0.0, 0.92));
}`;

const DISC_FRAG = /* glsl */ `
precision mediump float;
uniform float uInnerR, uOuterR, uTime, uExposure;
uniform vec3 uColorA, uColorB;
varying highp vec3 vLocalPos;
${ACES_GLSL}
void main() {
  float r = length(vLocalPos.xy), t = clamp((r - uInnerR) / max(0.001, uOuterR - uInnerR), 0.0, 1.0);
  float ang = atan(float(vLocalPos.y), float(vLocalPos.x));
  float edge = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.72, 1.0, t));
  float swirlA = 0.55 + 0.45 * sin(ang * 5.0 - t * 18.0 + uTime * 0.9);
  float swirlB = 0.65 + 0.35 * sin(ang * 11.0 - t * 34.0 + uTime * 1.4);
  float hotInner = exp(-t * 4.2);
  vec3 col = mix(mix(uColorB, uColorA, clamp(hotInner * 1.2 + swirlA * 0.45, 0.0, 1.0)), vec3(1.0, 0.96, 0.88), hotInner * 0.55) * (1.0 + 1.05 * hotInner);
  gl_FragColor = vec4(acesFilm(col * uExposure), clamp(edge * (0.55 + 0.45 * swirlA * swirlB) * (0.72 + 0.55 * hotInner), 0.0, 0.96));
}`;

const BH_CORE_VERT = `precision highp float; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BH_CORE_FRAG = `precision mediump float; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }`;

function resolveBiomeId(def: PlanetBody | MoonBody, isMoon: boolean): number {
  if (isMoon) return 7;
  const p = def as PlanetBody;
  if (p.biome && p.biome in BIOME_TO_ID) return BIOME_TO_ID[p.biome];
  return p.kind === 'lava' ? 0 : p.kind === 'gas' ? 5 : p.kind === 'ice' ? 4 : 1;
}

export function createDualPlanetMaterial(def: PlanetBody | MoonBody, isMoon = false): THREE.ShaderMaterial {
  const p = def as PlanetBody;
  const m = def as MoonBody;
  const cA = isMoon ? m.colorA : p.primaryColor;
  const cB = isMoon ? m.colorB : p.secondaryColor;
  const acc: [number, number, number] = isMoon ? [0.5, 0.55, 0.65] : p.accentColor;
  const atmo: [number, number, number] = isMoon ? [0.22, 0.28, 0.38] : p.atmoColor;
  return new THREE.ShaderMaterial({
    uniforms: {
      uStarADir: { value: new THREE.Vector3(0, 1, 0) }, uStarAColor: { value: new THREE.Color(1, 0.95, 0.9) },
      uStarBDir: { value: new THREE.Vector3(0, 1, 0) }, uStarBColor: { value: new THREE.Color(0, 0, 0) },
      uColorA: { value: new THREE.Color(cA[0], cA[1], cA[2]) }, uColorB: { value: new THREE.Color(cB[0], cB[1], cB[2]) },
      uAccent: { value: new THREE.Color(acc[0], acc[1], acc[2]) }, uAtmoColor: { value: new THREE.Color(atmo[0], atmo[1], atmo[2]) },
      uBiome: { value: resolveBiomeId(def, isMoon) }, uSeed: { value: ((def.seed % 19) + 19) % 19 },
      uTime: { value: 0 }, uExposure: { value: 1.0 },
    },
    vertexShader: DUAL_PLANET_VERT, fragmentShader: DUAL_PLANET_FRAG,
  });
}

export function createAntiAliasedRingMaterial(ring: RingDef, radius: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInnerR: { value: ring.innerScale }, uOuterR: { value: ring.outerScale }, uPlanetR: { value: radius },
      uPlanetCenter: { value: new THREE.Vector3() },
      uStarADir: { value: new THREE.Vector3(0, 1, 0) }, uStarAColor: { value: new THREE.Color(1, 0.95, 0.9) },
      uStarBDir: { value: new THREE.Vector3(0, 1, 0) }, uStarBColor: { value: new THREE.Color(0, 0, 0) },
      uColorA: { value: new THREE.Color(ring.colorA[0], ring.colorA[1], ring.colorA[2]) },
      uColorB: { value: new THREE.Color(ring.colorB[0], ring.colorB[1], ring.colorB[2]) },
      uExposure: { value: 1.0 },
    },
    vertexShader: RING_AA_VERT, fragmentShader: RING_AA_FRAG,
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
  });
}

export function createBlackHoleCoreMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: BH_CORE_VERT, fragmentShader: BH_CORE_FRAG });
}

export function createAccretionDiscMaterial(bh: BlackHoleBody): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInnerR: { value: bh.discInnerR / bh.radius }, uOuterR: { value: bh.discOuterR / bh.radius },
      uTime: { value: 0 }, uExposure: { value: 1.0 },
      uColorA: { value: new THREE.Color(bh.colorA[0], bh.colorA[1], bh.colorA[2]) },
      uColorB: { value: new THREE.Color(bh.colorB[0], bh.colorB[1], bh.colorB[2]) },
    },
    vertexShader: RING_AA_VERT, fragmentShader: DISC_FRAG,
    side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}
