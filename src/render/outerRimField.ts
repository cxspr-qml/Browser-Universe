import * as THREE from 'three';

const BOX_SIZE = 3200;
const HALF_BOX = BOX_SIZE * 0.5;
const MOBILE_COUNT = 360;
const DESKTOP_COUNT = 720;

const OUTER_RIM_VERT = /* glsl */ `
precision highp float;
attribute vec3 aSeedPos;
attribute vec4 aScaleRot;
uniform vec3 uShipPos;
uniform vec3 uVelDir;
uniform float uBeta;
uniform float uElapsed;
uniform float uBoxSize;
uniform float uDensity;
varying vec3 vNormal;
varying float vFade;
varying float vShade;
varying float vForward;

vec3 rotAxis(vec3 p, vec3 axis, float angle) {
  float c = cos(angle), s = sin(angle);
  return p * c + cross(axis, p) * s + axis * dot(axis, p) * (1.0 - c);
}

void main() {
  float instRank = clamp((aScaleRot.w - 0.55) / 0.75, 0.0, 1.0);
  float instAlive = step(instRank, uDensity);
  float halfBox = uBoxSize * 0.5;
  vec3 wrapped = mod(aSeedPos - uShipPos + halfBox, uBoxSize) - halfBox;
  float dist = length(wrapped);
  vFade = smoothstep(14.0, 52.0, dist) * (1.0 - smoothstep(halfBox * 0.58, halfBox * 0.96, dist)) * instAlive;
  vShade = aScaleRot.w;
  vec3 viewDir = dist > 1e-4 ? wrapped / dist : vec3(0.0, 0.0, -1.0);
  vForward = dot(viewDir, uVelDir);

  vec3 axis = normalize(vec3(sin(aScaleRot.z), 0.72, cos(aScaleRot.z * 1.37)));
  float ang = aScaleRot.z + uElapsed * aScaleRot.y;
  vec3 local = rotAxis(position, axis, ang) * (aScaleRot.x * instAlive);
  vec3 localN = rotAxis(normal, axis, ang);
  float stretch = 1.0 + uBeta * 3.4;
  local += uVelDir * dot(local, uVelDir) * (stretch - 1.0);
  vNormal = normalize(localN - uVelDir * dot(localN, uVelDir) * (1.0 - 1.0 / stretch));
  gl_Position = projectionMatrix * viewMatrix * vec4(wrapped + local, 1.0);
}
`;

const OUTER_RIM_FRAG = /* glsl */ `
precision mediump float;
uniform float uAlpha;
uniform highp float uBeta;
varying vec3 vNormal;
varying float vFade;
varying float vShade;
varying float vForward;

void main() {
  vec3 n = normalize(vNormal);
  float ndotl = max(0.0, dot(n, normalize(vec3(0.45, 0.68, 0.58))));
  float lit = 0.24 + smoothstep(0.05, 0.45, ndotl) * 0.48 + smoothstep(0.45, 0.92, ndotl) * 0.36;
  vec3 baseCol = mix(vec3(0.30, 0.32, 0.36), vec3(0.62, 0.68, 0.76), clamp(vShade - 0.5, 0.0, 1.0));
  vec3 col = baseCol * mix(vec3(0.20, 0.22, 0.32), vec3(0.84, 0.90, 1.0), lit);
  // Subtle relativistic tint cues travel direction without obscuring rock facets.
  vec3 doppler = mix(vec3(1.0, 0.58, 0.48), vec3(0.76, 0.88, 1.0), clamp(vForward * uBeta * 0.5 + 0.5, 0.0, 1.0));
  col *= mix(vec3(1.0), doppler, uBeta * 0.42);
  gl_FragColor = vec4(col, clamp(vFade * uAlpha, 0.0, 1.0));
}
`;

function hashJitter(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

const wrapMod = (v: number, m: number): number => {
  const r = v % m;
  return r < 0 ? r + m : r;
};

const detectMobile = (): boolean =>
  typeof window !== 'undefined' && (window.innerWidth <= 900 || window.matchMedia?.('(pointer: coarse)').matches === true);

function createRockGeometry(count: number): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1, 0);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  if (raw.index) raw.dispose();

  const pos = geo.attributes.position as THREE.BufferAttribute;
  // Quantized coordinate hash keeps shared icosahedron corners watertight after jitter.
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = Math.round(x * 100) * 73 + Math.round(y * 100) * 151 + Math.round(z * 100) * 283;
    const jitter = 0.78 + hashJitter(key) * 0.42;
    pos.setXYZ(i, x * jitter, y * jitter, z * jitter);
  }
  geo.computeVertexNormals();

  const seedPos = new Float32Array(count * 3);
  const scaleRot = new Float32Array(count * 4);
  let s = 0x51f2c9a1 >>> 0;
  const rng = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    seedPos[i * 3] = rng() * BOX_SIZE;
    seedPos[i * 3 + 1] = rng() * BOX_SIZE;
    seedPos[i * 3 + 2] = rng() * BOX_SIZE;
    const sizeT = rng();
    scaleRot[i * 4] = 1.6 + sizeT * sizeT * 14.0;
    scaleRot[i * 4 + 1] = (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 1.15);
    scaleRot[i * 4 + 2] = rng() * Math.PI * 2;
    scaleRot[i * 4 + 3] = 0.55 + rng() * 0.75;
  }
  geo.setAttribute('aSeedPos', new THREE.InstancedBufferAttribute(seedPos, 3));
  geo.setAttribute('aScaleRot', new THREE.InstancedBufferAttribute(scaleRot, 4));
  return geo;
}

export class OuterRimField {
  readonly mesh: THREE.InstancedMesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private disposed = false;

  constructor(isMobile = detectMobile()) {
    const count = isMobile ? MOBILE_COUNT : DESKTOP_COUNT;
    this.geo = createRockGeometry(count);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uShipPos: { value: new THREE.Vector3(HALF_BOX, HALF_BOX, HALF_BOX) },
        uVelDir: { value: new THREE.Vector3(0, 0, -1) },
        uBeta: { value: 0 },
        uElapsed: { value: 0 },
        uAlpha: { value: 0 },
        uDensity: { value: 0 },
        uBoxSize: { value: BOX_SIZE },
      },
      vertexShader: OUTER_RIM_VERT,
      fragmentShader: OUTER_RIM_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
    });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, count);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  update(
    shipX: number, shipY: number, shipZ: number,
    velDirX: number, velDirY: number, velDirZ: number,
    beta: number, elapsed: number, alpha: number
  ): void {
    if (this.disposed) {
      this.mesh.visible = false;
      return;
    }
    const effBlend = Math.max(0, Math.min(1, alpha));
    if (effBlend <= 0.002) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    const safeBeta = Math.max(0, Math.min(0.99, beta));
    // Float64 modulo wrap before float32 uniform upload avoids jitter at 50+ AU.
    this.mat.uniforms.uShipPos.value.set(wrapMod(shipX, BOX_SIZE), wrapMod(shipY, BOX_SIZE), wrapMod(shipZ, BOX_SIZE));
    const len = Math.hypot(velDirX, velDirY, velDirZ);
    if (len > 1e-4) this.mat.uniforms.uVelDir.value.set(velDirX / len, velDirY / len, velDirZ / len);
    else this.mat.uniforms.uVelDir.value.set(0, 0, -1);
    this.mat.uniforms.uBeta.value = safeBeta;
    this.mat.uniforms.uElapsed.value = elapsed;
    this.mat.uniforms.uAlpha.value = effBlend;
    this.mat.uniforms.uDensity.value = Math.min(1, effBlend * 1.35);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geo.dispose();
    this.mat.dispose();
    const im = this.mesh.instanceMatrix as { dispose?: () => void };
    if (typeof im.dispose === 'function') im.dispose();
    this.mesh.dispose();
  }
}
