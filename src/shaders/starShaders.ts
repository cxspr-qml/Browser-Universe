import * as THREE from 'three';
import { SHARED_NOISE_GLSL } from '../engine/shaders/glslNoise';
import type { StarDef } from '../engine/types';

const STAR_VERT = /* glsl */ `
precision highp float;
varying vec3 vObjPos;
varying vec3 vNormal;
varying vec3 vViewDir;

void main() {
  vObjPos = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STAR_FRAG = /* glsl */ `
${SHARED_NOISE_GLSL}
uniform vec3 uCoreColor;
uniform vec3 uCoronaColor;
uniform float uTime;
uniform float uSeed;
varying vec3 vObjPos;
varying vec3 vNormal;
varying vec3 vViewDir;

void main() {
  vec3 p = vObjPos;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewDir);

  // Boiling photosphere granulation
  float flow = fbm(p * 3.8 + vec3(uTime * 0.08, -uTime * 0.05, uTime * 0.06) + uSeed);
  float cells = fbm(p * 9.5 + vec3(flow * 1.4) - uTime * 0.12 + uSeed * 0.3);
  float gran = clamp(flow * 0.55 + cells * 0.45, 0.0, 1.0);

  // Incandescent center & fiery corona limb without bloom
  float ndotv = clamp(dot(n, v), 0.0, 1.0);
  float limb = pow(1.0 - ndotv, 1.9);
  vec3 hotCore = mix(uCoronaColor, uCoreColor, smoothstep(0.18, 0.72, gran));
  vec3 whiteHot = mix(hotCore, vec3(1.0), smoothstep(0.68, 0.96, gran) * 0.52);
  vec3 col = mix(whiteHot * 1.08, uCoronaColor * 1.25, limb * 0.78);
  gl_FragColor = vec4(col, 1.0);
}
`;

const PROMINENCE_FRAG = /* glsl */ `
${SHARED_NOISE_GLSL}
uniform vec3 uCoronaColor;
uniform vec3 uCoreColor;
uniform float uTime;
uniform float uSeed;
varying vec3 vObjPos;
varying vec3 vNormal;
varying vec3 vViewDir;

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewDir);
  float rim = pow(clamp(dot(-n, v), 0.0, 1.0), 3.6);
  float flare = 0.65 + 0.55 * fbm(vObjPos * 5.2 + vec3(uTime * 0.25, -uTime * 0.18, 0.0) + uSeed);
  float alpha = rim * flare * 0.85;
  vec3 col = mix(uCoronaColor, uCoreColor, rim * 0.55) * 1.35;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
}
`;

const SPRITE_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CORONA_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCoronaColor;
uniform vec3 uCoreColor;
uniform float uSpikeStrength;
uniform float uOpacity;
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float angle = atan(p.y, p.x);

  float glow = exp(-r * r * 5.2) * 0.95 + exp(-r * 3.0) * 0.45;
  float spikes = (pow(abs(cos(angle * 2.0)), 18.0) + pow(abs(sin(angle * 2.0)), 18.0)) * exp(-r * 2.8) * uSpikeStrength;
  float outerFade = 1.0 - smoothstep(0.65, 1.0, r);

  float energy = (glow + spikes) * outerFade * uOpacity;
  vec3 col = mix(uCoronaColor, uCoreColor, clamp(exp(-r * 3.2), 0.0, 1.0));
  gl_FragColor = vec4(col * energy, clamp(energy, 0.0, 1.0));
}
`;

const PINPOINT_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float dotCore = exp(-r * r * 26.0);
  float halo = exp(-r * 4.5) * 0.48;
  float outerFade = 1.0 - smoothstep(0.65, 1.0, r);
  float alpha = (dotCore + halo) * outerFade * uAlpha;
  gl_FragColor = vec4(mix(uColor, vec3(1.0), dotCore * 0.55) * 1.15, clamp(alpha, 0.0, 1.0));
}
`;

export function createStarSurfaceMaterial(def: StarDef): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(...def.coreColor) },
      uCoronaColor: { value: new THREE.Color(...def.coronaColor) },
      uTime: { value: 0 },
      uSeed: { value: def.seed },
    },
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    side: THREE.FrontSide,
  });
}

export function createProminenceMaterial(def: StarDef): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(...def.coreColor) },
      uCoronaColor: { value: new THREE.Color(...def.coronaColor) },
      uTime: { value: 0 },
      uSeed: { value: def.seed },
    },
    vertexShader: STAR_VERT,
    fragmentShader: PROMINENCE_FRAG,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export function createCoronaSpriteMaterial(
  coreColor: [number, number, number],
  coronaColor: [number, number, number],
  spikeStrength: number,
  opacity: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(...coreColor) },
      uCoronaColor: { value: new THREE.Color(...coronaColor) },
      uSpikeStrength: { value: spikeStrength },
      uOpacity: { value: opacity },
    },
    vertexShader: SPRITE_VERT,
    fragmentShader: CORONA_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createPinpointMaterial(color: [number, number, number]): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(...color) },
      uAlpha: { value: 0 },
    },
    vertexShader: SPRITE_VERT,
    fragmentShader: PINPOINT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
