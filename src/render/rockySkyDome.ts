import * as THREE from 'three';
import { ACES_FILMIC_GLSL } from './glareState';
import type { RockySkyUniforms } from '../types/space';

export interface RockySkyDomeRig {
  readonly mesh: THREE.Mesh;
  readonly uniforms: RockySkyUniforms;
  update(
    time: number,
    exposure: number,
    altRatio: number,
    sunDir: readonly [number, number, number],
    upDir: readonly [number, number, number],
    atmoCol: readonly [number, number, number],
    sunCol: readonly [number, number, number]
  ): void;
  dispose(): void;
}

const SKY_VERT = /* glsl */ `
precision highp float;
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir, uUpDir, uAtmoCol, uSunCol;
uniform float uAltFade, uRayleigh, uMieG, uExposure, uTime;
varying vec3 vDir;
${ACES_FILMIC_GLSL}

float ignDither(vec2 fc) {
  return (fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}

void main() {
  vec3 v = normalize(vDir);
  vec3 u = normalize(uUpDir);
  vec3 s = normalize(uSunDir);

  float mu = clamp(dot(v, s), -1.0, 1.0);
  float cosZen = dot(v, u);
  float sunElev = dot(s, u);

  float elev = max(cosZen, 0.0);
  float horizonBand = exp(-elev * 5.2);
  float lowBand = exp(-elev * 14.0);
  float optDepth = 1.0 / (elev + 0.14);
  float groundMask = smoothstep(-0.22, 0.06, cosZen);

  // Analytic Rayleigh + Henyey-Greenstein Mie (g = 0.76) phase functions.
  float phaseR = 0.75 * (1.0 + mu * mu) * uRayleigh;
  float g = clamp(uMieG, -0.92, 0.92);
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * mu, 1e-4);
  float phaseM = (1.0 - g2) / (4.0 * 3.14159265 * denom * sqrt(max(denom, 1e-4)));

  float daylight = smoothstep(-0.24, 0.24, sunElev);
  float sunVisible = smoothstep(-0.14, 0.10, sunElev);
  float twilight = exp(-pow(max(abs(sunElev + 0.02), 1e-5), 1.35) * 18.0);
  float sunAz = pow(max(mu * 0.5 + 0.5, 1e-5), 2.8);

  // Zenith blends biome Rayleigh scattering down to deep twilight indigo and night airglow.
  vec3 twilightZenith = vec3(0.025, 0.055, 0.22);
  vec3 zenithCol = mix(twilightZenith, uAtmoCol * (0.14 + 0.38 * phaseR * 0.5), daylight * (1.0 - twilight * 0.82));
  vec3 sunsetTint = mix(vec3(0.92, 0.20, 0.04), vec3(1.0, 0.48, 0.08), clamp(sunElev * 5.0 + 0.45, 0.0, 1.0));
  vec3 termCol = mix(sunsetTint, vec3(1.0, 0.68, 0.22), 0.22);

  vec3 dayHorizon = mix(uAtmoCol * 0.92, uSunCol, 0.22 + 0.24 * sunAz) * (0.45 + 0.55 * daylight) * (1.0 - twilight * 0.92);
  vec3 twilightHorizon = mix(vec3(0.24, 0.08, 0.22), termCol * 1.32, pow(max(sunAz, 1e-5), 0.72)) * twilight;
  vec3 nightAirglow = uAtmoCol * 0.045;

  // Optical depth extinction thickens the horizon band relative to zenith.
  float horizonMix = clamp(horizonBand * 0.92 + lowBand * 0.34, 0.0, 1.0);
  vec3 scatter = mix(zenithCol, dayHorizon * daylight + twilightHorizon + nightAirglow, horizonMix);
  scatter *= clamp(0.68 + 0.08 * min(optDepth, 5.5), 0.68, 1.12);

  // Subtle forward-scattered Mie solar aureole warmly tinted copper-gold at sunset.
  float aureole = clamp(phaseM * 0.068, 0.0, 0.72) * sunVisible * (0.35 + 0.65 * horizonBand);
  float sunGlint = pow(max(mu, 1e-5), 160.0) * sunVisible * (0.35 + 0.65 * twilight);
  float shimmer = 1.0 + 0.015 * sin(uTime * 0.4 + v.x * 12.0 + v.z * 9.0) * twilight;
  vec3 col = (scatter + mix(uSunCol, termCol, clamp(twilight * 0.96, 0.0, 1.0)) * (aureole + sunGlint * 0.72)) * shimmer;

  float baseAlpha = mix(0.22, 0.92, daylight) + twilight * (0.40 + 0.38 * horizonBand);
  float alpha = clamp(baseAlpha * mix(0.84, 1.0, horizonMix) * groundMask * uAltFade, 0.0, 1.0);
  vec3 toned = clamp(acesFilm(col * uExposure) + vec3(ignDither(gl_FragCoord.xy)), 0.0, 1.0);
  gl_FragColor = vec4(toned, alpha);
}
`;

const MAX_ALT_RATIO = 2.2;

function smooth01(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / Math.max(1e-5, b - a)));
  return t * t * (3 - 2 * t);
}

export function createRockySkyDome(): RockySkyDomeRig {
  const geo = new THREE.SphereGeometry(40, 28, 18);
  const sunVec = new THREE.Vector3(0, 1, 0);
  const upVec = new THREE.Vector3(0, 1, 0);
  const atmoArr: [number, number, number] = [0.32, 0.56, 0.96];
  const sunArr: [number, number, number] = [1.0, 0.95, 0.86];

  const uniforms: RockySkyUniforms = {
    uSunDir: { value: sunVec },
    uUpDir: { value: upVec },
    uAtmoCol: { value: atmoArr },
    uSunCol: { value: sunArr },
    uAltFade: { value: 0 },
    uRayleigh: { value: 1.0 },
    uMieG: { value: 0.76 },
    uExposure: { value: 1.0 },
    uTime: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.NormalBlending,
    depthWrite: false,
    depthTest: false,
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  mesh.visible = false;

  let disposed = false;

  return {
    mesh,
    uniforms,
    update(time, exposure, altRatio, sunDir, upDir, atmoCol, sunCol) {
      if (disposed) return;
      const visible = altRatio < MAX_ALT_RATIO;
      mesh.visible = visible;
      if (!visible) {
        uniforms.uAltFade.value = 0;
        return;
      }

      const fade = 1 - smooth01(0.08, MAX_ALT_RATIO, Math.max(0, altRatio));
      uniforms.uAltFade.value = fade;
      uniforms.uTime.value = time % 600;
      uniforms.uExposure.value = exposure;

      const sLen = 1 / Math.max(1e-4, Math.hypot(sunDir[0], sunDir[1], sunDir[2]));
      sunVec.set(sunDir[0] * sLen, sunDir[1] * sLen, sunDir[2] * sLen);
      const uLen = 1 / Math.max(1e-4, Math.hypot(upDir[0], upDir[1], upDir[2]));
      upVec.set(upDir[0] * uLen, upDir[1] * uLen, upDir[2] * uLen);

      atmoArr[0] = atmoCol[0]; atmoArr[1] = atmoCol[1]; atmoArr[2] = atmoCol[2];
      sunArr[0] = sunCol[0]; sunArr[1] = sunCol[1]; sunArr[2] = sunCol[2];
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.visible = false;
      geo.dispose();
      mat.dispose();
    },
  };
}
