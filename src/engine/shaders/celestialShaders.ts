import * as THREE from 'three';
import type { PlanetDef } from '../types';
import { SHARED_NOISE_GLSL } from './glslNoise';

const NOISE_GLSL = SHARED_NOISE_GLSL;

const PLANET_VERT = /* glsl */ `
precision highp float;
varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vObjPos = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const PLANET_FRAG = /* glsl */ `
${NOISE_GLSL}

uniform vec3 uSunDir;
uniform vec3 uLightColor;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uAccent;
uniform vec3 uAtmoColor;
uniform float uKind;
uniform float uSeed;
uniform float uTime;

varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vec3 n = normalize(vWorldNormal);
  vec3 v = normalize(vViewDir);
  vec3 l = normalize(uSunDir);

  vec3 p = vObjPos;
  vec3 baseColor;
  float emissiveMask = 0.0;
  float rimInk = 0.0;

  if (uKind < 0.5) {
    // Rocky Moebius world: stepped continents, coastal teal belts, polar caps, crater ridges.
    float warp = fbm(p * 2.2 + uSeed);
    float elevation = fbm(p * 3.4 + vec3(warp * 1.15) + uSeed * 0.3);
    float detail = noise3(p * 11.0 + uSeed);
    float lat = abs(p.y);
    vec3 ocean = mix(uColorB * 0.62, uAccent, smoothstep(0.32, 0.52, elevation));
    vec3 land = mix(uColorA * 0.78, uColorA * 1.24, smoothstep(0.50, 0.78, elevation + detail * 0.08));
    float landMask = smoothstep(0.47, 0.52, elevation);
    baseColor = mix(ocean, land, landMask);
    // Subtle topographic Moebius linework
    float contour = abs(fract(elevation * 8.0) - 0.5);
    float line = 1.0 - smoothstep(0.02, 0.07, contour);
    baseColor = mix(baseColor, baseColor * 0.72, line * landMask * 0.45);
    // Polar ice cap
    float ice = smoothstep(0.70, 0.84, lat + (warp - 0.5) * 0.16);
    baseColor = mix(baseColor, vec3(0.92, 0.95, 0.98), ice);
    // Cloud veil
    float cloud = fbm(vec3(p.x * 3.0 + uTime * 0.015, p.y * 4.2, p.z * 3.0 - uTime * 0.01) + uSeed * 2.0);
    float cloudMask = smoothstep(0.58, 0.67, cloud);
    baseColor = mix(baseColor, vec3(0.96, 0.95, 0.92), cloudMask * 0.58);
  } else if (uKind < 1.5) {
    // Gas giant: swirling zonal bands and anticyclonic storm eye.
    float swirl = fbm(vec3(p.x * 2.6 + uTime * 0.02, p.y * 5.2, p.z * 2.6) + uSeed);
    float bands = sin((p.y * 14.0 + swirl * 2.8) * 1.0) * 0.5 + 0.5;
    float fineBand = sin((p.y * 32.0 - swirl * 1.7)) * 0.5 + 0.5;
    baseColor = mix(uColorB, uColorA, smoothstep(0.2, 0.82, bands));
    baseColor = mix(baseColor, uAccent, smoothstep(0.65, 0.95, fineBand) * 0.48);
    // Subtle dark storm vortex
    float eyeDist = length(vec2((p.x - 0.25) * 1.35, (p.y + 0.18) * 3.1));
    float eye = (1.0 - smoothstep(0.08, 0.24, eyeDist)) * smoothstep(0.1, 0.6, p.z + 0.5);
    baseColor = mix(baseColor, vec3(0.76, 0.30, 0.20), eye * 0.72);
    float inkBand = 1.0 - smoothstep(0.015, 0.055, abs(fract(bands * 3.0) - 0.5));
    baseColor = mix(baseColor, baseColor * 0.78, inkBand * 0.26);
  } else {
    // Lava world: dark basalt plates split by bright glowing magma fissures.
    float plates = fbm(p * 3.1 + uSeed);
    float ridge = abs(fbm(p * 4.8 + vec3(plates * 1.6) + uSeed * 0.5) - 0.5);
    float crack = 1.0 - smoothstep(0.025, 0.085, ridge);
    float pool = smoothstep(0.64, 0.78, plates);
    emissiveMask = clamp(crack * 0.95 + pool * 0.65, 0.0, 1.0);
    vec3 rock = mix(uColorA, uColorB, smoothstep(0.25, 0.65, noise3(p * 9.0 + uSeed)));
    vec3 lava = mix(uAccent * 0.72, vec3(1.0, 0.92, 0.56), smoothstep(0.35, 0.92, emissiveMask));
    baseColor = mix(rock, lava, emissiveMask);
  }

  // Moebius-style stepped lighting with warm key and cool indigo terminator shadow
  float ndotl = dot(n, l);
  float band1 = smoothstep(-0.18, -0.10, ndotl);
  float band2 = smoothstep(0.12, 0.20, ndotl);
  float band3 = smoothstep(0.56, 0.64, ndotl);
  float shade = 0.11 + band1 * 0.22 + band2 * 0.34 + band3 * 0.36;

  vec3 shadowTint = vec3(0.12, 0.15, 0.28);
  vec3 keyTint = mix(vec3(1.06, 1.01, 0.94), uLightColor * 1.12, 0.55);
  vec3 litColor = mix(baseColor * shadowTint + baseColor * 0.14, baseColor * keyTint, band2 * 0.6 + band3 * 0.4);
  litColor *= shade / max(0.3, mix(0.28, 1.03, band2 * 0.5 + band3 * 0.5));

  // Stylized Fresnel edge rim & crisp dark Moebius silhouette contour
  float ndotv = clamp(dot(n, v), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.6);
  rimInk = smoothstep(0.76, 0.90, 1.0 - ndotv);
  float sunRim = smoothstep(-0.2, 0.55, ndotl);
  vec3 color = mix(litColor, baseColor * 0.22, rimInk * 0.38 * (1.0 - emissiveMask));
  color += uAtmoColor * fresnel * (0.28 + 0.52 * sunRim);

  // Add self-illumination for volcanic fissures
  float pulse = 0.92 + 0.08 * sin(uTime * 1.9 + p.x * 5.0 + p.y * 4.0);
  color = mix(color, baseColor * pulse * 1.18, emissiveMask * 0.92);

  gl_FragColor = vec4(color, 1.0);
}
`;

const ATMO_VERT = /* glsl */ `
precision highp float;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ATMO_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform vec3 uSunDir;
uniform float uIntensity;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vec3 n = normalize(vWorldNormal);
  vec3 v = normalize(vViewDir);
  vec3 l = normalize(uSunDir);
  // BackSide normal faces outward; dot(-n, v) is 0 at shell edge and positive toward center.
  float viewDot = clamp(dot(-n, v), 0.0, 1.0);
  float halo = pow(viewDot, 4.2);
  float sunBias = 0.28 + 0.72 * smoothstep(-0.32, 0.62, dot(n, l));
  float alpha = halo * sunBias * uIntensity * 0.92;
  gl_FragColor = vec4(uColor * (0.95 + 0.45 * halo), clamp(alpha, 0.0, 0.9));
}
`;

const RING_VERT = /* glsl */ `
precision highp float;
varying vec3 vLocalPos;
varying vec3 vWorldPos;

void main() {
  vLocalPos = position;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const RING_FRAG = /* glsl */ `
precision highp float;
uniform float uInnerR;
uniform float uOuterR;
uniform float uPlanetR;
uniform vec3 uPlanetCenter;
uniform vec3 uSunDir;
uniform vec3 uColorA;
uniform vec3 uColorB;

varying vec3 vLocalPos;
varying vec3 vWorldPos;

void main() {
  float r = length(vLocalPos.xy);
  float t = clamp((r - uInnerR) / max(0.0001, uOuterR - uInnerR), 0.0, 1.0);

  // Soft outer & inner edges without discard
  float edge = smoothstep(0.0, 0.07, t) * (1.0 - smoothstep(0.90, 1.0, t));
  float bandA = sin(t * 38.0) * 0.5 + 0.5;
  float bandB = sin(t * 96.0 + 1.2) * 0.5 + 0.5;
  float gap = 1.0 - smoothstep(0.55, 0.59, t) * (1.0 - smoothstep(0.63, 0.67, t)) * 0.85;
  float innerGap = 1.0 - smoothstep(0.24, 0.26, t) * (1.0 - smoothstep(0.28, 0.30, t)) * 0.55;

  vec3 rel = vWorldPos - uPlanetCenter;
  vec3 l = normalize(uSunDir);
  float proj = dot(rel, l);
  vec3 perp = rel - l * proj;
  float shadowDist = length(perp);
  float inShadow = (1.0 - smoothstep(-0.08 * uPlanetR, 0.22 * uPlanetR, proj)) * (1.0 - smoothstep(uPlanetR * 0.90, uPlanetR * 1.12, shadowDist));

  vec3 col = mix(uColorB, uColorA, smoothstep(0.18, 0.82, bandA * 0.72 + bandB * 0.28));
  col *= mix(1.0, 0.24, inShadow);

  float alpha = edge * gap * innerGap * (0.48 + 0.46 * bandA) * mix(1.0, 0.85, inShadow);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
}
`;

export function createPlanetMaterial(def: PlanetDef, sunDir: THREE.Vector3): THREE.ShaderMaterial {
  const kindValue = def.kind === 'rocky' ? 0 : def.kind === 'gas' ? 1 : 2;
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uLightColor: { value: new THREE.Color(0.85, 0.92, 1.0) },
      uColorA: { value: new THREE.Color(...def.primaryColor) },
      uColorB: { value: new THREE.Color(...def.secondaryColor) },
      uAccent: { value: new THREE.Color(...def.accentColor) },
      uAtmoColor: { value: new THREE.Color(...def.atmoColor) },
      uKind: { value: kindValue },
      uSeed: { value: def.seed },
      uTime: { value: 0 },
    },
    vertexShader: PLANET_VERT,
    fragmentShader: PLANET_FRAG,
    side: THREE.FrontSide,
  });
}

export function createAtmosphereMaterial(def: PlanetDef, sunDir: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(...def.atmoColor) },
      uSunDir: { value: sunDir.clone().normalize() },
      uIntensity: { value: def.atmoIntensity },
    },
    vertexShader: ATMO_VERT,
    fragmentShader: ATMO_FRAG,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export function createRingMaterial(
  def: PlanetDef,
  sunDir: THREE.Vector3
): THREE.ShaderMaterial | null {
  if (!def.ring) return null;
  return new THREE.ShaderMaterial({
    uniforms: {
      uInnerR: { value: def.ring.innerScale },
      uOuterR: { value: def.ring.outerScale },
      uPlanetR: { value: def.radius },
      uPlanetCenter: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone().normalize() },
      uColorA: { value: new THREE.Color(...def.ring.colorA) },
      uColorB: { value: new THREE.Color(...def.ring.colorB) },
    },
    vertexShader: RING_VERT,
    fragmentShader: RING_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });
}
