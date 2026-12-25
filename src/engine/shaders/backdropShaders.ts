import * as THREE from 'three';
import type { BlackHoleDef } from '../types';

const DUST_VERT = /* glsl */ `
precision highp float;
attribute float aSize;
attribute vec3 aColor;
uniform float uBoxSize;
uniform vec3 uOffset;
uniform float uSpeedStretch;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec3 wrapped = mod(position - uOffset + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
  float dist = length(wrapped);
  float fadeNear = smoothstep(4.0, 26.0, dist);
  float fadeFar = 1.0 - smoothstep(uBoxSize * 0.34, uBoxSize * 0.5, dist);
  vAlpha = fadeNear * fadeFar * (0.42 + 0.45 * uSpeedStretch);
  vColor = aColor;

  vec4 mvPos = modelViewMatrix * vec4(wrapped, 1.0);
  float pSize = aSize * (220.0 / max(10.0, -mvPos.z)) * (1.0 + 0.45 * uSpeedStretch);
  gl_PointSize = clamp(pSize, 1.2, 6.5);
  gl_Position = projectionMatrix * mvPos;
}
`;

const DUST_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  float soft = (1.0 - smoothstep(0.15, 1.0, d));
  gl_FragColor = vec4(vColor, soft * soft * vAlpha);
}
`;

const BILLBOARD_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BLACKHOLE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uTime;
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.2;
  float r = length(p);
  float angle = atan(p.y, p.x);

  float s = sin(0.22);
  float c = cos(0.22);
  vec2 tp = vec2(p.x * c - p.y * s, p.x * s + p.y * c);

  // Shadow core (event horizon)
  float shadowR = 0.27;
  float horizonMask = 1.0 - smoothstep(shadowR * 0.94, shadowR * 1.04, r);

  // Photon ring & gravitational lensing arch above/below shadow
  float photonRing = exp(-pow((r - shadowR * 1.08) * 18.0, 2.0));
  float lensHalo = exp(-pow((r - shadowR * 1.48) * 5.8, 2.0)) * (0.45 + 0.55 * abs(tp.y / max(0.08, r)));

  // Thin relativistic accretion disk with Doppler asymmetry
  float diskEllipse = length(vec2(tp.x * 0.98, tp.y * 5.2));
  float diskBand = exp(-pow((diskEllipse - 0.56) * 5.2, 2.0));
  float streaks = 0.72 + 0.28 * sin(angle * 7.0 - diskEllipse * 18.0 + uTime * 1.2);
  float doppler = 0.65 + 0.45 * smoothstep(-0.8, 0.8, -tp.x);
  float diskBack = smoothstep(-0.04, 0.08, tp.y);

  vec3 col = mix(uColorB, uColorA, clamp(photonRing * 1.1 + diskBand * 0.85, 0.0, 1.0));
  float energy = (diskBand * streaks * doppler * 1.05 + photonRing * 1.45 + lensHalo * 0.62);

  // Soft outer falloff to zero alpha (no discard)
  float outerFade = 1.0 - smoothstep(0.68, 1.06, r);
  float diskAlpha = energy * outerFade;
  float frontDisk = diskBand * streaks * doppler * (1.0 - diskBack);
  vec3 finalCol = col * (energy * 0.92 + frontDisk * 0.42);
  float shadowOcc = horizonMask * (1.0 - clamp(frontDisk * 1.4, 0.0, 1.0));
  finalCol *= (1.0 - shadowOcc);
  float alpha = clamp(max(diskAlpha * 0.95, horizonMask * outerFade), 0.0, 1.0);

  gl_FragColor = vec4(finalCol, alpha);
}
`;

export function createStarDustMaterial(boxSize: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBoxSize: { value: boxSize },
      uOffset: { value: new THREE.Vector3() },
      uSpeedStretch: { value: 0 },
    },
    vertexShader: DUST_VERT,
    fragmentShader: DUST_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export function createBlackHoleMaterial(def: BlackHoleDef): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColorA: { value: new THREE.Color(...def.colorA) },
      uColorB: { value: new THREE.Color(...def.colorB) },
      uTime: { value: 0 },
    },
    vertexShader: BILLBOARD_VERT,
    fragmentShader: BLACKHOLE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}
