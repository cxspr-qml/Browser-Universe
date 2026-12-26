import * as THREE from 'three';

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
  float soft = 1.0 - smoothstep(0.15, 1.0, d);
  gl_FragColor = vec4(vColor, soft * soft * vAlpha);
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
