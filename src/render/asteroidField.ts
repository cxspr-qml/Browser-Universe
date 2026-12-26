import * as THREE from 'three';

const ASTEROID_VERT = /* glsl */ `
precision highp float;
varying vec3 vNormal;
varying vec3 vColor;

void main() {
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor;
  #else
    vColor = vec3(0.55, 0.50, 0.46);
  #endif
  mat3 instMat = mat3(instanceMatrix);
  vec3 rawN = mat3(modelMatrix) * instMat * normal;
  float nLen = length(rawN);
  vNormal = nLen > 1e-5 ? rawN / nLen : vec3(0.0, 1.0, 0.0);
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ASTEROID_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uLightColor;
varying vec3 vNormal;
varying vec3 vColor;

void main() {
  vec3 n = normalize(vNormal);
  float lLen = length(uSunDir);
  vec3 l = lLen > 1e-4 ? uSunDir / lLen : vec3(0.0, 1.0, 0.0);
  float ndotl = max(0.0, dot(n, l));
  float lit = 0.28 + smoothstep(0.02, 0.35, ndotl) * 0.42 + smoothstep(0.35, 0.85, ndotl) * 0.44;
  vec3 shadowTint = vec3(0.24, 0.26, 0.40);
  vec3 col = mix(vColor * shadowTint + vColor * 0.18, vColor * uLightColor * 1.18, lit);
  gl_FragColor = vec4(col, 1.0);
}
`;

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function createAsteroidGeometry(): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1, 0);
  const base = raw.index ? raw.toNonIndexed() : raw;
  if (raw.index) raw.dispose();

  const pos = base.attributes.position as THREE.BufferAttribute;
  // Deterministic vertex jitter keyed by original coordinates keeps adjacent faces watertight.
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = Math.round(x * 100) * 73 + Math.round(y * 100) * 151 + Math.round(z * 100) * 283;
    const jitter = 0.82 + hash(key) * 0.36;
    pos.setXYZ(i, x * jitter, y * jitter, z * jitter);
  }
  base.computeVertexNormals();
  return base;
}

export function createAsteroidMaterial(sunDir: THREE.Vector3): THREE.ShaderMaterial {
  const dir = sunDir.clone();
  if (dir.lengthSq() > 1e-6) dir.normalize();
  else dir.set(0, 1, 0);

  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: dir },
      uLightColor: { value: new THREE.Color(0.85, 0.90, 1.0) },
    },
    vertexShader: ASTEROID_VERT,
    fragmentShader: ASTEROID_FRAG,
    side: THREE.FrontSide,
  });
}
