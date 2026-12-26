import * as THREE from 'three';
import { SHARED_NOISE_GLSL } from '../engine/shaders/glslNoise';
import type { BlackHoleBody, MoonBody, PlanetBody, RingDef } from '../sim/types';

const DUAL_PLANET_VERT = /* glsl */ `
precision highp float;
varying vec3 vObjPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vObjPos = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DUAL_PLANET_FRAG = /* glsl */ `
${SHARED_NOISE_GLSL}
uniform vec3 uStarAPos;
uniform vec3 uStarAColor;
uniform vec3 uStarBPos;
uniform vec3 uStarBColor;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uAccent;
uniform vec3 uAtmoColor;
uniform float uKind;
uniform float uSeed;
uniform float uTime;

varying vec3 vObjPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

vec3 starContribution(vec3 n, vec3 starPos, vec3 starCol) {
  float power = dot(starCol, starCol);
  if (power < 0.0001) return vec3(0.0);
  vec3 l = normalize(starPos - vWorldPos);
  float ndotl = dot(n, l);
  float b1 = smoothstep(-0.18, -0.06, ndotl);
  float b2 = smoothstep(0.10, 0.24, ndotl);
  float b3 = smoothstep(0.54, 0.68, ndotl);
  float shade = b1 * 0.20 + b2 * 0.42 + b3 * 0.46;
  return starCol * shade;
}

void main() {
  vec3 n = normalize(vWorldNormal);
  vec3 v = normalize(vViewDir);
  vec3 p = vObjPos;
  vec3 baseColor;
  float emissiveMask = 0.0;

  if (uKind < 0.5) {
    float warp = fbm(p * 2.2 + uSeed);
    float elev = fbm(p * 3.4 + vec3(warp * 1.15) + uSeed * 0.3);
    float lat = abs(p.y);
    vec3 ocean = mix(uColorB * 0.62, uAccent, smoothstep(0.32, 0.52, elev));
    vec3 land = mix(uColorA * 0.78, uColorA * 1.24, smoothstep(0.50, 0.78, elev));
    float landMask = smoothstep(0.47, 0.52, elev);
    baseColor = mix(ocean, land, landMask);
    float contour = 1.0 - smoothstep(0.02, 0.07, abs(fract(elev * 8.0) - 0.5));
    baseColor = mix(baseColor, baseColor * 0.74, contour * landMask * 0.42);
    float ice = smoothstep(0.70, 0.84, lat + (warp - 0.5) * 0.16);
    baseColor = mix(baseColor, vec3(0.92, 0.96, 1.0), ice);
    float cloud = fbm(vec3(p.x * 3.0 + uTime * 0.015, p.y * 4.2, p.z * 3.0 - uTime * 0.01) + uSeed * 2.0);
    baseColor = mix(baseColor, vec3(0.96, 0.95, 0.92), smoothstep(0.58, 0.67, cloud) * 0.55);
  } else if (uKind < 1.5) {
    float swirl = fbm(vec3(p.x * 2.6 + uTime * 0.02, p.y * 5.2, p.z * 2.6) + uSeed);
    float bands = sin(p.y * 14.0 + swirl * 2.8) * 0.5 + 0.5;
    float fine = sin(p.y * 32.0 - swirl * 1.7) * 0.5 + 0.5;
    baseColor = mix(uColorB, uColorA, smoothstep(0.2, 0.82, bands));
    baseColor = mix(baseColor, uAccent, smoothstep(0.65, 0.95, fine) * 0.46);
    float eyeD = length(vec2((p.x - 0.25) * 1.35, (p.y + 0.18) * 3.1));
    baseColor = mix(baseColor, vec3(0.76, 0.30, 0.20), (1.0 - smoothstep(0.08, 0.24, eyeD)) * smoothstep(0.1, 0.6, p.z + 0.5) * 0.68);
  } else if (uKind < 2.5) {
    float plates = fbm(p * 3.1 + uSeed);
    float ridge = abs(fbm(p * 4.8 + vec3(plates * 1.6) + uSeed * 0.5) - 0.5);
    emissiveMask = clamp((1.0 - smoothstep(0.025, 0.085, ridge)) * 0.95 + smoothstep(0.64, 0.78, plates) * 0.65, 0.0, 1.0);
    vec3 rock = mix(uColorA, uColorB, smoothstep(0.25, 0.65, noise3(p * 9.0 + uSeed)));
    baseColor = mix(rock, mix(uAccent * 0.72, vec3(1.0, 0.92, 0.56), smoothstep(0.35, 0.92, emissiveMask)), emissiveMask);
  } else {
    float cr = fbm(p * 4.5 + uSeed);
    float ridge = fbm(p * 10.0 + uSeed * 0.4);
    baseColor = mix(uColorB, uColorA, smoothstep(0.28, 0.76, cr * 0.7 + ridge * 0.3));
  }

  vec3 light = vec3(0.06, 0.08, 0.15)
    + starContribution(n, uStarAPos, uStarAColor)
    + starContribution(n, uStarBPos, uStarBColor);
  vec3 col = baseColor * light;

  float ndotv = clamp(dot(n, v), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.6);
  vec3 mainL = normalize(uStarAPos - vWorldPos);
  col += uAtmoColor * fresnel * (0.24 + 0.56 * smoothstep(-0.2, 0.55, dot(n, mainL)));
  col = mix(col, baseColor * (0.94 + 0.06 * sin(uTime * 1.9 + p.x * 5.0)) * 1.2, emissiveMask * 0.92);
  gl_FragColor = vec4(col, 1.0);
}
`;

const RING_AA_VERT = /* glsl */ `
precision highp float;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const RING_AA_FRAG = /* glsl */ `
precision highp float;
uniform float uInnerR;
uniform float uOuterR;
uniform float uPlanetR;
uniform vec3 uPlanetCenter;
uniform vec3 uStarAPos;
uniform vec3 uStarAColor;
uniform vec3 uStarBPos;
uniform vec3 uStarBColor;
uniform vec3 uColorA;
uniform vec3 uColorB;

varying vec3 vLocalPos;
varying vec3 vWorldPos;

float ringShadow(vec3 rel, vec3 starPos) {
  vec3 l = normalize(starPos - vWorldPos);
  float proj = dot(rel, l);
  float perp = length(rel - l * proj);
  return (1.0 - smoothstep(-0.08 * uPlanetR, 0.22 * uPlanetR, proj)) *
         (1.0 - smoothstep(uPlanetR * 0.90, uPlanetR * 1.12, perp));
}

void main() {
  float r = length(vLocalPos.xy);
  float dr = fwidth(r);
  float span = max(0.0001, uOuterR - uInnerR);
  float t = clamp((r - uInnerR) / span, 0.0, 1.0);
  float aa = clamp(dr * 1.8 / span, 0.002, 0.09);

  // Fade high-frequency bands gracefully when fwidth(r) exceeds ring band width (zero moiré)
  float hiFade = 1.0 - smoothstep(0.008, 0.045, dr / span);
  float bandA = 0.5 + 0.5 * sin(t * 34.0) * (0.45 + 0.55 * hiFade);
  float bandB = 0.5 + 0.5 * sin(t * 92.0 + 1.4) * hiFade;
  float edge = smoothstep(0.0, max(0.06, aa), t) * (1.0 - smoothstep(1.0 - max(0.06, aa), 1.0, t));
  float gap = 1.0 - smoothstep(0.55 - aa, 0.58 + aa, t) * (1.0 - smoothstep(0.62 - aa, 0.65 + aa, t)) * 0.85;

  vec3 rel = vWorldPos - uPlanetCenter;
  float litA = mix(1.0, 0.16, ringShadow(rel, uStarAPos));
  float hasB = step(0.0001, dot(uStarBColor, uStarBColor));
  float litB = mix(1.0, 0.16, ringShadow(rel, uStarBPos)) * hasB;
  vec3 lightCol = uStarAColor * litA + uStarBColor * litB;
  lightCol = mix(vec3(0.18, 0.20, 0.30), lightCol, clamp(max(litA, litB), 0.0, 1.0));

  vec3 col = mix(uColorB, uColorA, smoothstep(0.2, 0.8, bandA * 0.7 + bandB * 0.3)) * lightCol;
  float alpha = edge * gap * (0.46 + 0.44 * bandA);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
}
`;

const DISC_FRAG = /* glsl */ `
precision highp float;
uniform float uInnerR;
uniform float uOuterR;
uniform float uTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec3 vLocalPos;

void main() {
  float r = length(vLocalPos.xy);
  float span = max(0.001, uOuterR - uInnerR);
  float t = clamp((r - uInnerR) / span, 0.0, 1.0);
  float ang = atan(vLocalPos.y, vLocalPos.x);

  float edge = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.72, 1.0, t));
  float swirlA = 0.55 + 0.45 * sin(ang * 5.0 - t * 18.0 + uTime * 0.9);
  float swirlB = 0.65 + 0.35 * sin(ang * 11.0 - t * 34.0 + uTime * 1.4);
  float hotInner = exp(-t * 4.2);
  vec3 col = mix(uColorB, uColorA, clamp(hotInner * 1.2 + swirlA * 0.45, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.96, 0.88), hotInner * 0.55);

  float alpha = edge * (0.55 + 0.45 * swirlA * swirlB) * (0.72 + 0.55 * hotInner);
  gl_FragColor = vec4(col * (0.95 + 0.95 * hotInner), clamp(alpha, 0.0, 0.96));
}
`;

const BH_CORE_VERT = /* glsl */ `
precision highp float;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const BH_CORE_FRAG = /* glsl */ `
precision highp float;
void main() {
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
}
`;

export function createDualPlanetMaterial(def: PlanetBody | MoonBody, isMoon = false): THREE.ShaderMaterial {
  const kindValue = isMoon ? 3 : (def as PlanetBody).kind === 'rocky' ? 0 : (def as PlanetBody).kind === 'gas' ? 1 : (def as PlanetBody).kind === 'lava' ? 2 : 3;
  const p = def as PlanetBody;
  return new THREE.ShaderMaterial({
    uniforms: {
      uStarAPos: { value: new THREE.Vector3(0, 0, 0) },
      uStarAColor: { value: new THREE.Color(1, 0.95, 0.9) },
      uStarBPos: { value: new THREE.Vector3(0, 0, 0) },
      uStarBColor: { value: new THREE.Color(0, 0, 0) },
      uColorA: { value: new THREE.Color(...(isMoon ? (def as MoonBody).colorA : p.primaryColor)) },
      uColorB: { value: new THREE.Color(...(isMoon ? (def as MoonBody).colorB : p.secondaryColor)) },
      uAccent: { value: new THREE.Color(...(isMoon ? [0.5, 0.55, 0.65] : p.accentColor)) },
      uAtmoColor: { value: new THREE.Color(...(isMoon ? [0.22, 0.28, 0.38] : p.atmoColor)) },
      uKind: { value: kindValue },
      uSeed: { value: def.seed },
      uTime: { value: 0 },
    },
    vertexShader: DUAL_PLANET_VERT,
    fragmentShader: DUAL_PLANET_FRAG,
  });
}

export function createAntiAliasedRingMaterial(ring: RingDef, radius: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInnerR: { value: ring.innerScale },
      uOuterR: { value: ring.outerScale },
      uPlanetR: { value: radius },
      uPlanetCenter: { value: new THREE.Vector3() },
      uStarAPos: { value: new THREE.Vector3(0, 0, 0) },
      uStarAColor: { value: new THREE.Color(1, 0.95, 0.9) },
      uStarBPos: { value: new THREE.Vector3(0, 0, 0) },
      uStarBColor: { value: new THREE.Color(0, 0, 0) },
      uColorA: { value: new THREE.Color(...ring.colorA) },
      uColorB: { value: new THREE.Color(...ring.colorB) },
    },
    vertexShader: RING_AA_VERT,
    fragmentShader: RING_AA_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });
}

export function createBlackHoleCoreMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: BH_CORE_VERT, fragmentShader: BH_CORE_FRAG });
}

export function createAccretionDiscMaterial(bh: BlackHoleBody): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInnerR: { value: bh.discInnerR / bh.radius },
      uOuterR: { value: bh.discOuterR / bh.radius },
      uTime: { value: 0 },
      uColorA: { value: new THREE.Color(...bh.colorA) },
      uColorB: { value: new THREE.Color(...bh.colorB) },
    },
    vertexShader: RING_AA_VERT,
    fragmentShader: DISC_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
