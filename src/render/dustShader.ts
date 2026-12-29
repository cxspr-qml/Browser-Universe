import * as THREE from 'three';
import { smoothstep } from '../sim/math';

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

const STREAK_BOX = 480;
const MOBILE_STREAK_COUNT = 220;
const DESKTOP_STREAK_COUNT = 360;
const DEAD_STILL_SPEED = 15;
const NEAR_CLIP_Z = -1.5;

const STREAK_VERT = /* glsl */ `
precision highp float;
attribute vec3 aSeedPos;
attribute vec3 aMeta;
attribute vec3 aColor;

uniform float uBoxSize;
uniform vec3 uOffset;
uniform vec3 uVelViewDir;
uniform float uStretch;
uniform float uAlpha;
uniform float uBeta;

varying vec3 vColor;
varying float vAlpha;
varying vec2 vQuad;

void main() {
  float halfBox = uBoxSize * 0.5;
  vec3 wrapped = mod(aSeedPos - uOffset + halfBox, uBoxSize) - halfBox;
  float dist = length(wrapped);
  float fadeNear = smoothstep(8.0, 34.0, dist);
  float fadeFar = 1.0 - smoothstep(halfBox * 0.62, halfBox * 0.98, dist);

  vec3 mvCenter = (modelViewMatrix * vec4(wrapped, 1.0)).xyz;
  float halfLen = (1.6 + uStretch * aMeta.y) * 0.5;

  // Clip streak segment against view-space plane in front of near clip so radial lines stay exact.
  vec3 p0 = mvCenter - uVelViewDir * halfLen;
  vec3 p1 = mvCenter + uVelViewDir * halfLen;
  float behind = step(NEAR_Z, p0.z) * step(NEAR_Z, p1.z);
  float dz = p1.z - p0.z;
  float invDz = abs(dz) > 1e-4 ? 1.0 / dz : 0.0;
  float tClip = clamp((NEAR_Z - p0.z) * invDz, 0.0, 1.0);
  if (p0.z > NEAR_Z) p0 = mix(p0, p1, tClip);
  if (p1.z > NEAR_Z) p1 = mix(p0, p1, tClip);

  vec4 c0 = projectionMatrix * vec4(p0, 1.0);
  vec4 c1 = projectionMatrix * vec4(p1, 1.0);
  vec2 ndc0 = c0.xy / max(1e-4, c0.w);
  vec2 ndc1 = c1.xy / max(1e-4, c1.w);

  float aspect = projectionMatrix[1][1] / max(1e-5, projectionMatrix[0][0]);
  vec2 delta = vec2((ndc1.x - ndc0.x) * aspect, ndc1.y - ndc0.y);
  float segLen = length(delta);
  vec2 dir = segLen > 1e-4 ? delta / segLen : vec2(0.0, 1.0);
  vec2 perp = vec2(-dir.y, dir.x);

  float minLen = 0.012 + uBeta * 0.025;
  float finalHalfLen = max(segLen * 0.5, minLen * 0.5);
  vec2 centerNdc = (ndc0 + ndc1) * 0.5;

  float depthRef = max(14.0, -min(p0.z, p1.z));
  float halfW = clamp((0.0024 + 0.0022 * uBeta) * aMeta.x * (120.0 / depthRef), 0.0014, 0.0075);

  vec2 alongOff = dir * (position.y * 2.0 * finalHalfLen);
  vec2 sideOff = perp * (position.x * 2.0 * halfW);
  vec2 ndcPos = centerNdc + vec2((alongOff.x + sideOff.x) / aspect, alongOff.y + sideOff.y);
  vec4 cMid = projectionMatrix * vec4(mix(p0, p1, 0.5), 1.0);
  float ndcZ = cMid.z / max(1e-4, cMid.w);

  // Push fully behind-camera streaks out of clip volume without fragment rejection.
  gl_Position = behind > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(ndcPos, ndcZ, 1.0);
  vQuad = vec2(position.x * 2.0, position.y * 2.0);
  vAlpha = (1.0 - behind) * fadeNear * fadeFar * uAlpha * aMeta.z;
  vec3 tint = mix(aColor, vec3(0.76, 0.90, 1.0), uBeta * 0.48);
  vColor = tint;
}
`;

const STREAK_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vQuad;

void main() {
  float across = 1.0 - smoothstep(0.0, 1.0, abs(vQuad.x));
  float along = 1.0 - smoothstep(0.1, 1.0, abs(vQuad.y));
  float core = across * across;
  float headBoost = mix(0.65, 1.25, smoothstep(-0.8, 0.5, vQuad.y));
  float alpha = core * along * vAlpha * headBoost;
  gl_FragColor = vec4(vColor * alpha, 1.0);
}
`;

function wrapMod(v: number, m: number): number {
  const r = v % m;
  return r < 0 ? r + m : r;
}

function createStreakGeometry(count: number): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  const quadVerts = new Float32Array([
    -0.5, -0.5, 0,
     0.5, -0.5, 0,
     0.5,  0.5, 0,
    -0.5,  0.5, 0,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(quadVerts, 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.instanceCount = count;

  const seedPos = new Float32Array(count * 3);
  const meta = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  let s = 0x1337a5b3 >>> 0;
  const rng = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);

  for (let i = 0; i < count; i++) {
    seedPos[i * 3] = rng() * STREAK_BOX;
    seedPos[i * 3 + 1] = rng() * STREAK_BOX;
    seedPos[i * 3 + 2] = rng() * STREAK_BOX;
    meta[i * 3] = 0.72 + rng() * 0.9;
    meta[i * 3 + 1] = 0.65 + rng() * 1.1;
    meta[i * 3 + 2] = 0.45 + rng() * 0.55;
    const warm = rng() > 0.68;
    color[i * 3] = warm ? 1.0 : 0.76;
    color[i * 3 + 1] = warm ? 0.90 : 0.90;
    color[i * 3 + 2] = warm ? 0.72 : 1.0;
  }

  geo.setAttribute('aSeedPos', new THREE.InstancedBufferAttribute(seedPos, 3));
  geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(meta, 3));
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(color, 3));
  return geo;
}

export class StarStreakField {
  readonly mesh: THREE.Mesh;
  readonly geo: THREE.InstancedBufferGeometry;
  readonly mat: THREE.ShaderMaterial;
  private accX = 0;
  private accY = 0;
  private accZ = 0;
  private readonly invQuat = new THREE.Quaternion();
  private readonly velView = new THREE.Vector3(0, 0, -1);
  private disposed = false;

  constructor(isMobile: boolean) {
    const count = isMobile ? MOBILE_STREAK_COUNT : DESKTOP_STREAK_COUNT;
    this.geo = createStreakGeometry(count);
    const vert = STREAK_VERT.replace(/NEAR_Z/g, NEAR_CLIP_Z.toFixed(1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uBoxSize: { value: STREAK_BOX },
        uOffset: { value: new THREE.Vector3() },
        uVelViewDir: { value: new THREE.Vector3(0, 0, -1) },
        uStretch: { value: 0 },
        uAlpha: { value: 0 },
        uBeta: { value: 0 },
      },
      vertexShader: vert,
      fragmentShader: STREAK_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  update(
    dt: number,
    vx: number,
    vy: number,
    vz: number,
    relSpeed: number,
    beta: number,
    betaEff: number,
    camQuat: THREE.Quaternion,
    streakBoost = 0
  ): void {
    if (this.disposed) return;

    // Gate accumulator strictly above dead-still threshold so SOI drift cannot creep dust at 0.00c.
    if (relSpeed > DEAD_STILL_SPEED && dt > 0) {
      this.accX = wrapMod(this.accX + vx * dt, STREAK_BOX);
      this.accY = wrapMod(this.accY + vy * dt, STREAK_BOX);
      this.accZ = wrapMod(this.accZ + vz * dt, STREAK_BOX);
    }

    const speedGate = smoothstep(0.015, 0.12, betaEff);
    const vis = speedGate > 0.002 && beta < 0.72;
    this.mesh.visible = vis;
    if (!vis) return;

    this.mat.uniforms.uOffset.value.set(this.accX, this.accY, this.accZ);

    const vLen = Math.hypot(vx, vy, vz);
    if (vLen > 1e-4) this.velView.set(vx / vLen, vy / vLen, vz / vLen);
    else this.velView.set(0, 0, -1);
    this.invQuat.copy(camQuat).invert();
    this.velView.applyQuaternion(this.invQuat).normalize();
    this.mat.uniforms.uVelViewDir.value.copy(this.velView);

    const b = Math.max(0, Math.min(0.99, beta));
    const stretch = (8.0 + 48.0 * Math.pow(Math.max(0, Math.min(1, betaEff)), 1.35)) * (1 + Math.max(0, streakBoost) * 0.85);
    this.mat.uniforms.uStretch.value = stretch;
    this.mat.uniforms.uAlpha.value = Math.min(1, speedGate * (0.85 + Math.max(0, streakBoost) * 0.35));
    this.mat.uniforms.uBeta.value = b;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.visible = false;
    this.geo.dispose();
    this.mat.dispose();
  }
}
