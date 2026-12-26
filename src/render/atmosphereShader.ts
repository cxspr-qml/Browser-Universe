import * as THREE from 'three';

const ATMO_VERT = /* glsl */ `
precision highp float;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec3 wn = mat3(modelMatrix) * normal;
  float nLen = length(wn);
  vWorldNormal = nLen > 1e-5 ? wn / nLen : vec3(0.0, 1.0, 0.0);
  vec3 vd = cameraPosition - worldPos.xyz;
  float vLen = length(vd);
  vViewDir = vLen > 1e-5 ? vd / vLen : vec3(0.0, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ATMO_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform vec3 uSunDir;
uniform float uIntensity;
uniform float uFade;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vec3 n = normalize(vWorldNormal);
  vec3 v = normalize(vViewDir);
  float lLen = length(uSunDir);
  vec3 l = lLen > 1e-4 ? uSunDir / lLen : vec3(0.0, 1.0, 0.0);
  // BackSide normal faces outward; dot(-n, v) rises inward from the limb.
  float viewDot = clamp(dot(-n, v), 0.0, 1.0);
  float halo = pow(viewDot, 4.2);
  float sunBias = 0.28 + 0.72 * smoothstep(-0.32, 0.62, dot(n, l));
  float alpha = halo * sunBias * uIntensity * 0.92 * uFade;
  gl_FragColor = vec4(uColor * (0.95 + 0.45 * halo), clamp(alpha, 0.0, 0.9));
}
`;

export interface AtmosphereParams {
  atmoColor: [number, number, number];
  atmoIntensity: number;
}

export function createAtmosphereMaterial(
  def: AtmosphereParams,
  sunDir: THREE.Vector3
): THREE.ShaderMaterial {
  const dir = sunDir.clone();
  if (dir.lengthSq() > 1e-6) dir.normalize();
  else dir.set(0, 1, 0);

  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(def.atmoColor[0], def.atmoColor[1], def.atmoColor[2]) },
      uSunDir: { value: dir },
      uIntensity: { value: def.atmoIntensity },
      uFade: { value: 1.0 },
    },
    vertexShader: ATMO_VERT,
    fragmentShader: ATMO_FRAG,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
