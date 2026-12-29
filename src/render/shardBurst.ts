import * as THREE from 'three';

const SHARD_COUNT = 48;
const LIFE_S = 1.4;

const SHARD_VERT = /* glsl */ `
precision highp float;
attribute vec3 aVel;
attribute vec3 aAxis;
attribute float aSpin;
attribute float aScale;
attribute float aTone;

uniform vec3 uOrigin;
uniform vec3 uNormal;
uniform float uAge;
uniform float uBaseScale;

varying vec3 vNormal;
varying float vTone;
varying float vAgeNorm;

vec3 rodrigues(vec3 v, vec3 k, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

void main() {
  vec3 ref = abs(uNormal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t = normalize(cross(ref, uNormal));
  vec3 b = cross(uNormal, t);
  vec3 velWorld = t * aVel.x + b * aVel.y + uNormal * aVel.z;

  float ageNorm = clamp(uAge / ${LIFE_S.toFixed(1)}, 0.0, 1.0);
  float coast = uAge * (1.0 - 0.16 * ageNorm);
  float shrink = 1.0 - smoothstep(0.68, 1.0, ageNorm);
  float ang = aSpin * uAge;

  vec3 localPos = rodrigues(position, aAxis, ang) * (aScale * uBaseScale * shrink);
  vNormal = normalize(rodrigues(normal, aAxis, ang));
  vTone = aTone;
  vAgeNorm = ageNorm;

  vec3 worldPos = uOrigin + velWorld * (coast * max(0.6, uBaseScale * 0.45)) + localPos;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
}
`;

const SHARD_FRAG = /* glsl */ `
precision highp float;
uniform float uAge;
varying vec3 vNormal;
varying float vTone;
varying float vAgeNorm;

void main() {
  vec3 n = normalize(vNormal);
  float ndotl = max(0.0, dot(n, normalize(vec3(0.45, 0.68, 0.58))));
  float lit = 0.25 + smoothstep(0.08, 0.52, ndotl) * 0.55 + smoothstep(0.55, 0.95, ndotl) * 0.30;
  vec3 rock = mix(vec3(0.28, 0.27, 0.29), vec3(0.64, 0.60, 0.56), vTone) * lit;

  // Brief incandescent impact flash cools into dark silicate shards.
  float heat = exp(-uAge * 9.0);
  vec3 spark = mix(vec3(1.0, 0.52, 0.16), vec3(1.0, 0.92, 0.72), heat) * (heat * 1.45);
  float alpha = 1.0 - smoothstep(0.52, 1.0, vAgeNorm);
  gl_FragColor = vec4(rock + spark, alpha);
}
`;

function createShardGeometry(): THREE.BufferGeometry {
  const raw = new THREE.TetrahedronGeometry(1, 0);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  if (raw.index) raw.dispose();
  geo.computeVertexNormals();

  const vel = new Float32Array(SHARD_COUNT * 3);
  const axis = new Float32Array(SHARD_COUNT * 3);
  const spin = new Float32Array(SHARD_COUNT);
  const scale = new Float32Array(SHARD_COUNT);
  const tone = new Float32Array(SHARD_COUNT);

  let s = 0x7c3e9d15 >>> 0;
  const rng = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);

  for (let i = 0; i < SHARD_COUNT; i++) {
    const phi = rng() * Math.PI * 2;
    const spread = 0.25 + rng() * 0.95;
    const speed = 18 + rng() * 58;
    const fwd = 0.35 + rng() * 0.9;
    const norm = Math.hypot(Math.cos(phi) * spread, Math.sin(phi) * spread, fwd);
    vel[i * 3] = (Math.cos(phi) * spread / norm) * speed;
    vel[i * 3 + 1] = (Math.sin(phi) * spread / norm) * speed;
    vel[i * 3 + 2] = (fwd / norm) * speed;

    const ax = rng() * 2 - 1;
    const ay = rng() * 2 - 1;
    const az = rng() * 2 - 1;
    const aLen = Math.hypot(ax, ay, az) || 1;
    axis[i * 3] = ax / aLen;
    axis[i * 3 + 1] = ay / aLen;
    axis[i * 3 + 2] = az / aLen;

    spin[i] = 2.4 + rng() * 7.6;
    scale[i] = 0.26 + rng() * 0.78;
    tone[i] = rng();
  }

  geo.setAttribute('aVel', new THREE.InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aAxis', new THREE.InstancedBufferAttribute(axis, 3));
  geo.setAttribute('aSpin', new THREE.InstancedBufferAttribute(spin, 1));
  geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scale, 1));
  geo.setAttribute('aTone', new THREE.InstancedBufferAttribute(tone, 1));
  return geo;
}

export class ShardBurst {
  readonly mesh: THREE.InstancedMesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private origX = 0;
  private origY = 0;
  private origZ = 0;
  private age = LIFE_S;
  private disposed = false;

  constructor() {
    this.geo = createShardGeometry();
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uOrigin: { value: new THREE.Vector3() },
        uNormal: { value: new THREE.Vector3(0, 1, 0) },
        uAge: { value: LIFE_S },
        uBaseScale: { value: 1 },
      },
      vertexShader: SHARD_VERT,
      fragmentShader: SHARD_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
    });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, SHARD_COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  trigger(
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    ny: number,
    nz: number,
    baseScale: number,
    camX: number,
    camY: number,
    camZ: number
  ): void {
    if (this.disposed) return;
    this.origX = wx;
    this.origY = wy;
    this.origZ = wz;
    this.age = 0;

    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-4) this.mat.uniforms.uNormal.value.set(nx / nLen, ny / nLen, nz / nLen);
    else this.mat.uniforms.uNormal.value.set(0, 1, 0);

    // Keep float64 world anchor and upload only camera-relative delta to float32 uniform.
    this.mat.uniforms.uOrigin.value.set(wx - camX, wy - camY, wz - camZ);
    this.mat.uniforms.uBaseScale.value = Math.max(0.5, baseScale);
    this.mat.uniforms.uAge.value = 0;
    this.mesh.visible = true;
  }

  update(dt: number, camX: number, camY: number, camZ: number): void {
    if (this.disposed || !this.mesh.visible) return;
    this.age += Math.max(0, dt);
    if (this.age >= LIFE_S) {
      this.mesh.visible = false;
      return;
    }
    this.mat.uniforms.uAge.value = this.age;
    this.mat.uniforms.uOrigin.value.set(this.origX - camX, this.origY - camY, this.origZ - camZ);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.visible = false;
    this.geo.dispose();
    this.mat.dispose();
    const im = this.mesh.instanceMatrix as { dispose?: () => void };
    if (typeof im.dispose === 'function') im.dispose();
    this.mesh.dispose();
  }
}
