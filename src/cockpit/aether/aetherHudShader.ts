import * as THREE from 'three';

const HUD_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Negative mip-LOD bias sharpens fine cockpit telemetry on curved 1024x512 POT textures
// without raising canvas dimensions or mobile bandwidth.
const HUD_FRAG = /* glsl */ `
precision mediump float;
uniform sampler2D uMap;
uniform float uLodBias;
varying vec2 vUv;
void main() {
  vec4 tex = texture2D(uMap, vUv, uLodBias);
  gl_FragColor = tex;
}`;

export function createAetherHudMaterial(
  map: THREE.CanvasTexture,
  lodBias = -0.75
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uLodBias: { value: lodBias },
    },
    vertexShader: HUD_VERT,
    fragmentShader: HUD_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}
