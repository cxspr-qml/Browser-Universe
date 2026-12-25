import * as THREE from 'three';

const FRAME_VERT = /* glsl */ `
precision highp float;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vObjPos;

void main() {
  vObjPos = position;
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

varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vObjPos;

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  vec3 l = normalize(uSunDir);

  float ndotl = dot(n, l);
  float step1 = smoothstep(-0.15, 0.05, ndotl);
  float step2 = smoothstep(0.42, 0.58, ndotl);

  vec3 darkAlloy = vec3(0.065, 0.082, 0.115);
  vec3 midAlloy = vec3(0.14, 0.17, 0.22) * mix(vec3(1.0), uLightColor, 0.45);
  vec3 lightAlloy = vec3(0.28, 0.32, 0.38) * mix(vec3(1.0), uLightColor, 0.72);

  vec3 col = mix(darkAlloy, midAlloy, step1);
  col = mix(col, lightAlloy, step2 * 0.72);

  float bounce = smoothstep(-0.2, -0.9, vObjPos.y) * smoothstep(0.9, 0.0, abs(vObjPos.x));
  col += vec3(0.05, 0.14, 0.22) * bounce * (0.45 + 0.55 * uEngineGlow);

  float fresnel = pow(clamp(1.0 - max(0.0, dot(n, v)), 0.0, 1.0), 3.0);
  col += mix(uLightColor * 0.65, uAccent, uEngineGlow * 0.48) * fresnel * 0.52;

  gl_FragColor = vec4(col, 1.0);
}
`;

const EDGE_STRIP_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vViewPos;
varying vec3 vNormal;

void main() {
  vUv = uv;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mvPos.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
}
`;

const EDGE_STRIP_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uGlowColor;
uniform float uAlpha;
varying vec2 vUv;
varying vec3 vViewPos;
varying vec3 vNormal;

void main() {
  float edgeFalloff = pow(1.0 - smoothstep(0.0, 1.0, vUv.x), 2.4);
  float endFade = smoothstep(0.0, 0.06, vUv.y) * (1.0 - smoothstep(0.94, 1.0, vUv.y));
  vec3 v = normalize(vViewPos);
  vec3 n = normalize(vNormal);
  float fresnel = 0.55 + 0.45 * pow(clamp(1.0 - abs(dot(n, v)), 0.0, 1.0), 1.6);
  float intensity = edgeFalloff * endFade * fresnel * uAlpha;
  gl_FragColor = vec4(uGlowColor * (1.0 + edgeFalloff * 0.65), clamp(intensity, 0.0, 0.68));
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
varying vec2 vUv;

void main() {
  vec4 tex = texture2D(uMap, vUv);
  float scan = 0.95 + 0.05 * sin(vUv.y * 240.0 + uTime * 2.0);
  float vig = 1.0 - 0.14 * dot(vUv - 0.5, vUv - 0.5) * 2.2;
  gl_FragColor = vec4(tex.rgb * scan * vig, 1.0);
}
`;

export function createCockpitFrameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.7, 0.4, 0.5).normalize() },
      uLightColor: { value: new THREE.Color(0.73, 0.84, 1.0) },
      uAccent: { value: new THREE.Color(0.96, 0.62, 0.16) },
      uEngineGlow: { value: 0 },
    },
    vertexShader: FRAME_VERT,
    fragmentShader: FRAME_FRAG,
  });
}

export function createEdgeStripMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uGlowColor: { value: new THREE.Color(0.38, 0.82, 1.0) },
      uAlpha: { value: 0.42 },
    },
    vertexShader: EDGE_STRIP_VERT,
    fragmentShader: EDGE_STRIP_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createCockpitScreenMaterial(map: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uTime: { value: 0 },
    },
    vertexShader: SCREEN_VERT,
    fragmentShader: SCREEN_FRAG,
  });
}
