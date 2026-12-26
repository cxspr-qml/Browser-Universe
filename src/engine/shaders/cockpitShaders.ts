import * as THREE from 'three';

const FRAME_VERT = /* glsl */ `
precision highp float;
attribute float aCyanTrim;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vObjPos;
varying float vCyanTrim;

void main() {
  vObjPos = position;
  vCyanTrim = aCyanTrim;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mvPos.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
}
`;

const FRAME_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uLightColor;
uniform vec3 uAccent;
uniform float uEngineGlow;
uniform float uWarpPulse;
uniform float uHeatGlow;

varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vObjPos;
varying float vCyanTrim;

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  vec3 l = normalize(uSunDir);

  // Brushed titanium anisotropic sheen (zero MeshStandardMaterial)
  float grain = 0.94 + 0.06 * sin(vObjPos.x * 95.0 + vObjPos.z * 78.0);
  float ndotl = dot(n, l);
  float band1 = smoothstep(-0.22, 0.08, ndotl);
  float band2 = smoothstep(0.38, 0.68, ndotl);

  vec3 darkTi = vec3(0.065, 0.078, 0.108);
  vec3 midTi = vec3(0.16, 0.185, 0.23) * mix(vec3(1.0), uLightColor, 0.42);
  vec3 hiTi = vec3(0.34, 0.37, 0.42) * mix(vec3(1.0), uLightColor, 0.68);
  vec3 col = mix(darkTi, midTi, band1);
  col = mix(col, hiTi, band2 * 0.72) * grain;

  // Mask the recessed lower deck bowl so the floor stays deep matte gunmetal
  float bowlMask = smoothstep(-0.56, -0.78, vObjPos.y);
  vec3 floorMatte = vec3(0.024, 0.032, 0.048) * grain;

  // Soft half-vector specular glint along ribs (suppressed inside deck bowl)
  vec3 h = normalize(l + v);
  float spec = pow(max(0.0, dot(n, h)), 28.0);
  col += uLightColor * spec * 0.36 * (1.0 - bowlMask * 0.92);

  // Subtle upward console bounce on front cheeks & faint floor sheen
  float bounce = smoothstep(-0.18, -0.82, vObjPos.y) * smoothstep(1.25, 0.0, abs(vObjPos.x));
  col = mix(col, floorMatte, bowlMask * 0.86);
  col += vec3(0.025, 0.095, 0.15) * bounce * (0.20 + 0.24 * uEngineGlow) * (1.0 - bowlMask * 0.60);

  // Rim Fresnel lit by nearest star + warm solar heat glow near star surface
  float fresnel = pow(clamp(1.0 - max(0.0, dot(n, v)), 0.0, 1.0), 3.0);
  col += mix(uLightColor * 0.68, uAccent, uEngineGlow * 0.25) * fresnel * 0.56 * (1.0 - bowlMask * 0.80);
  col += vec3(1.0, 0.46, 0.12) * uHeatGlow * (0.22 + fresnel * 0.80) * (1.0 - bowlMask * 0.65);

  // Baked cyan trim (#3CE3F0) pulsing brightly during Warp spool/tunnel
  vec3 cyanTrim = vec3(0.235, 0.890, 0.941);
  float trimPower = 0.82 + uWarpPulse * 1.45;
  col = mix(col, cyanTrim * trimPower, clamp(vCyanTrim, 0.0, 1.0));
  col += cyanTrim * fresnel * uWarpPulse * 0.48;

  gl_FragColor = vec4(col, 1.0);
}
`;

const SCREEN_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SCREEN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform float uTime;
uniform float uWarpPulse;
varying vec2 vUv;

void main() {
  vec4 tex = texture2D(uMap, vUv);
  float scan = 0.95 + 0.05 * sin(vUv.y * 240.0 + uTime * 2.0);
  float vig = 1.0 - 0.12 * dot(vUv - 0.5, vUv - 0.5) * 2.0;
  vec3 warpTint = vec3(0.18, 0.65, 0.82) * uWarpPulse * 0.18;
  gl_FragColor = vec4(tex.rgb * scan * vig + warpTint, 1.0);
}
`;

export function createCockpitFrameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.5, 0.4, -0.6).normalize() },
      uLightColor: { value: new THREE.Color(0.80, 0.90, 1.0) },
      uAccent: { value: new THREE.Color(0.96, 0.62, 0.16) },
      uEngineGlow: { value: 0 },
      uWarpPulse: { value: 0 },
      uHeatGlow: { value: 0 },
    },
    vertexShader: FRAME_VERT,
    fragmentShader: FRAME_FRAG,
    side: THREE.DoubleSide,
  });
}

export function createCockpitScreenMaterial(map: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uTime: { value: 0 },
      uWarpPulse: { value: 0 },
    },
    vertexShader: SCREEN_VERT,
    fragmentShader: SCREEN_FRAG,
  });
}
