import * as THREE from 'three';
import type { BeltRingDef, OrbitClusterDef, RogueAsteroidDef } from '../engine/types';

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
  vNormal = normalize(mat3(modelMatrix) * instMat * normal);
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
  vec3 l = normalize(uSunDir);
  float ndotl = max(0.0, dot(n, l));
  // Crisp flat-shaded Lambert stepped slightly for Moebius rock readability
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

const ASTEROID_PALETTE = [0x6d6660, 0x8b8178, 0x544e4a, 0x8da0b0];

export function createAsteroidGeometry(): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1, 0);
  const base = raw.index ? raw.toNonIndexed() : raw;
  const pos = base.attributes.position as THREE.BufferAttribute;
  // Deterministic ±18% vertex jitter welded by original vertex coordinates so faces stay closed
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
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uLightColor: { value: new THREE.Color(0.85, 0.90, 1.0) },
    },
    vertexShader: ASTEROID_VERT,
    fragmentShader: ASTEROID_FRAG,
    side: THREE.FrontSide,
  });
}

const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _euler = new THREE.Euler();

export function buildOrbitClusterMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.ShaderMaterial,
  def: OrbitClusterDef
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, def.count);
  mesh.frustumCulled = false;
  for (let i = 0; i < def.count; i++) {
    const a = (i / def.count) * Math.PI * 2 + hash(def.seed + i * 3.1) * 0.45;
    const r = def.innerR + hash(def.seed + i * 7.3) * (def.outerR - def.innerR);
    const y = (hash(def.seed + i * 11.7) - 0.5) * 0.28;
    _pos.set(Math.cos(a) * r, y, Math.sin(a) * r);
    _euler.set(hash(i * 2.1) * 3.1, hash(i * 4.3) * 3.1, hash(i * 6.7) * 3.1);
    _quat.setFromEuler(_euler);
    const s = 0.045 + hash(def.seed + i * 13.9) * 0.075;
    _scale.set(s * (0.85 + hash(i) * 0.35), s * (0.75 + hash(i + 9) * 0.4), s);
    _mat.compose(_pos, _quat, _scale);
    mesh.setMatrixAt(i, _mat);
    _color.setHex(ASTEROID_PALETTE[Math.floor(hash(def.seed + i * 5.9) * ASTEROID_PALETTE.length)]);
    mesh.setColorAt(i, _color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

export function buildBeltRingMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.ShaderMaterial,
  def: BeltRingDef
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, def.count);
  mesh.frustumCulled = false;
  for (let i = 0; i < def.count; i++) {
    const a = (i / def.count) * Math.PI * 2 + (hash(def.seed + i * 2.7) - 0.5) * 0.14;
    const r = def.innerR + hash(def.seed + i * 6.1) * (def.outerR - def.innerR);
    const y = (hash(def.seed + i * 10.3) - 0.5) * 18;
    _pos.set(Math.cos(a) * r, y, Math.sin(a) * r);
    _euler.set(hash(i * 3.1) * 6.2, hash(i * 5.3) * 6.2, hash(i * 7.7) * 6.2);
    _quat.setFromEuler(_euler);
    const s = 1.6 + hash(def.seed + i * 14.1) * 3.8;
    _scale.set(s * (0.8 + hash(i + 1) * 0.45), s * (0.7 + hash(i + 2) * 0.45), s);
    _mat.compose(_pos, _quat, _scale);
    mesh.setMatrixAt(i, _mat);
    _color.setHex(ASTEROID_PALETTE[Math.floor(hash(def.seed + i * 4.7) * ASTEROID_PALETTE.length)]);
    mesh.setColorAt(i, _color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

export function updateRogueAsteroidInstances(
  mesh: THREE.InstancedMesh,
  asteroids: readonly RogueAsteroidDef[],
  shipX: number,
  shipY: number,
  shipZ: number,
  elapsed: number,
  axisScratch: THREE.Vector3
): void {
  const count = Math.min(asteroids.length, mesh.count);
  for (let i = 0; i < count; i++) {
    const a = asteroids[i];
    _pos.set(a.x - shipX, a.y - shipY, a.z - shipZ);
    axisScratch.set(a.spinAxisX, a.spinAxisY, a.spinAxisZ);
    _quat.setFromAxisAngle(axisScratch, a.phase + elapsed * a.spinSpeed);
    _scale.setScalar(a.radius);
    _mat.compose(_pos, _quat, _scale);
    mesh.setMatrixAt(i, _mat);
    _color.setHex(a.colorHex);
    mesh.setColorAt(i, _color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
