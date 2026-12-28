import * as THREE from 'three';
import type { StarBody } from '../types/space';

export { createStarSurfaceMaterial, getStarSurfacePreset } from './starSurface';
export type { StarSurfaceDef, StarSurfacePreset } from './starSurface';

type ProminenceDef = Pick<StarBody, 'coreColor' | 'coronaColor' | 'seed'>;

const PROMINENCE_VERT = /* glsl */ `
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

const PROMINENCE_FRAG = /* glsl */ `
precision mediump float;

uniform vec3 uCoronaColor;
uniform vec3 uCoreColor;
uniform float uTime;
uniform float uSeed;
uniform float uExposure;
uniform float uShellFade;

varying highp vec3 vUnitPos;
varying highp vec3 vNormal;
varying highp vec3 vViewDir;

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
  float x00 = mix(float(hash31(i)), float(hash31(i + vec3(1.0, 0.0, 0.0))), fx);
  float x10 = mix(float(hash31(i + vec3(0.0, 1.0, 0.0))), float(hash31(i + vec3(1.0, 1.0, 0.0))), fx);
  float x01 = mix(float(hash31(i + vec3(0.0, 0.0, 1.0))), float(hash31(i + vec3(1.0, 0.0, 1.0))), fx);
  float x11 = mix(float(hash31(i + vec3(0.0, 1.0, 1.0))), float(hash31(i + vec3(1.0, 1.0, 1.0))), fx);
  return mix(mix(x00, x10, fy), mix(x01, x11, fy), fz);
}

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  highp float ndotv = clamp(dot(-normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
  float rim2 = float(ndotv) * float(ndotv);
  float rim = rim2 * rim2;
  float flare = 0.60 + 0.55 * vnoise3(vUnitPos * 4.8 + vec3(uTime * 0.22, -uTime * 0.16, uSeed));
  float alpha = clamp(rim * flare * 0.78, 0.0, 0.90) * clamp(uShellFade, 0.0, 1.0);
  vec3 col = mix(uCoronaColor, uCoreColor, rim * 0.48) * 1.25;
  gl_FragColor = vec4(acesFilm(col * uExposure) * alpha, alpha);
}
`;

const VEIL_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Single-pass Stiles-Holladay 1/(theta^2 + eps) coronal glare veil with smooth zero edge fade.
const VEIL_FRAG = /* glsl */ `
precision mediump float;

uniform vec3 uCoreColor;
uniform vec3 uCoronaColor;
uniform float uVeilStrength;
uniform float uExposure;
uniform float uEps;

varying vec2 vUv;

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r2 = dot(p, p);
  float r = sqrt(r2);

  float raw = uEps / (r2 + uEps);
  float edgeBase = uEps / (1.0 + uEps);
  float invSq = max(0.0, (raw - edgeBase) / max(0.001, 1.0 - edgeBase));

  // Taper to exact zero before the quad border to avoid any square clip boundary.
  float outerFade = 1.0 - smoothstep(0.56, 0.99, r);
  outerFade = outerFade * outerFade;

  float energy = invSq * outerFade * (0.24 + uVeilStrength * 0.95);
  vec3 tint = mix(uCoronaColor, uCoreColor, clamp(invSq * 0.90, 0.0, 1.0));
  vec3 col = acesFilm(tint * energy * (0.85 + 0.35 * uExposure));
  gl_FragColor = vec4(col, clamp(energy, 0.0, 1.0));
}
`;

export function createProminenceMaterial(def: ProminenceDef): THREE.ShaderMaterial {
  const wrappedSeed = ((def.seed % 19) + 19) % 19;
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(def.coreColor[0], def.coreColor[1], def.coreColor[2]) },
      uCoronaColor: { value: new THREE.Color(def.coronaColor[0], def.coronaColor[1], def.coronaColor[2]) },
      uTime: { value: 0 },
      uSeed: { value: wrappedSeed },
      uExposure: { value: 1.0 },
      uShellFade: { value: 1.0 },
    },
    vertexShader: PROMINENCE_VERT,
    fragmentShader: PROMINENCE_FRAG,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export function createCoronalVeilMaterial(
  coreColor: [number, number, number],
  coronaColor: [number, number, number],
  veilStrength = 0.25,
  eps = 0.048
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(coreColor[0], coreColor[1], coreColor[2]) },
      uCoronaColor: { value: new THREE.Color(coronaColor[0], coronaColor[1], coronaColor[2]) },
      uVeilStrength: { value: veilStrength },
      uExposure: { value: 1.0 },
      uEps: { value: eps },
    },
    vertexShader: VEIL_VERT,
    fragmentShader: VEIL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
