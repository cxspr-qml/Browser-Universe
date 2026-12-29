import * as THREE from 'three';
import type { StarClass } from '../types/space';

const ARCH_COUNT = 16, ARCH_SEGS = 12, ARCH_SIDES = 3;
const CME_COUNT = 5, CME_RAD_SEGS = 14, CME_LEN_SEGS = 8;
const CLASS_ARCH_SCALE: Record<StarClass, number> = { O: 0.55, B: 0.68, A: 0.78, F: 0.92, G: 1.0, K: 1.18, M: 1.32 };

const PROM_SHARED_GLSL = /* glsl */ `
highp float promHash31(highp vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
highp float promVnoise(highp vec3 x) {
  highp vec3 i = floor(x), w = fract(x), u = w * w * (3.0 - 2.0 * w);
  highp float x00 = mix(promHash31(i), promHash31(i + vec3(1, 0, 0)), u.x);
  highp float x10 = mix(promHash31(i + vec3(0, 1, 0)), promHash31(i + vec3(1, 1, 0)), u.x);
  highp float x01 = mix(promHash31(i + vec3(0, 0, 1)), promHash31(i + vec3(1, 0, 1)), u.x);
  highp float x11 = mix(promHash31(i + vec3(0, 1, 1)), promHash31(i + vec3(1, 1, 1)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}
highp float promIgn(highp vec2 xy) { return fract(52.9829189 * fract(dot(xy, vec2(0.06711056, 0.00583715)))); }
highp float evalStarOcc(highp vec3 camPos, highp vec3 starCenter, highp float starR) {
  highp float invR = 1.0 / max(1e-3, starR);
  highp vec3 p = camPos * invR;
  highp vec3 c = starCenter * invR;
  highp float fragD = length(p);
  highp vec3 rd = p / max(1e-4, fragD);
  highp float b = dot(rd, c);
  highp vec3 perp = c - rd * b;
  highp float occR = 0.992;
  highp float disc = occR * occR - dot(perp, perp);
  highp float tHit = b - sqrt(max(0.0, disc));
  highp float hitMask = step(0.0, disc) * step(0.0, tHit);
  return mix(1.0, smoothstep(-0.02, 0.015, tHit - fragD), hitMask);
}
`;

const ARCH_VERT = /* glsl */ `
precision highp float;
attribute vec2 aArchUv;
attribute vec3 aFootA, aFootB;
attribute vec4 aArchSpec;
uniform float uTime;
varying highp vec2 vUv;
varying highp float vSeed, vFlow, vEdge;
varying highp vec3 vCamPos;
vec3 evalArch(vec3 a, vec3 b, float s, float h) { return normalize(mix(a, b, s)) * (0.992 + h * 4.0 * s * (1.0 - s)); }
void main() {
  float s = aArchUv.x, ang = aArchUv.y * 6.2831853, baseR = aArchSpec.y;
  vec3 pC = evalArch(aFootA, aFootB, s, aArchSpec.x);
  vec3 pT = normalize(evalArch(aFootA, aFootB, min(1.0, s + 0.025), aArchSpec.x) - evalArch(aFootA, aFootB, max(0.0, s - 0.025), aArchSpec.x));
  vec3 bNorm = normalize(cross(pT, normalize(pC)) + vec3(1e-5, 0.0, 0.0));
  vec3 nDir = normalize(cross(bNorm, pT));
  float taper = 0.55 + 0.78 * sin(3.14159265 * s);
  vec3 off = (cos(ang) * bNorm + sin(ang) * nDir) * (baseR * taper) + bNorm * (sin(uTime * 0.6 + aArchSpec.w * 6.28318 + s * 6.28318) * baseR * 0.25 * taper);
  vec4 wp = modelMatrix * vec4(pC + off, 1.0);
  vCamPos = wp.xyz;
  vEdge = abs(dot(normalize(mat3(modelMatrix) * normalize(off)), normalize(cameraPosition - wp.xyz)));
  vUv = aArchUv; vSeed = aArchSpec.w; vFlow = aArchSpec.z;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ARCH_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCoreColor, uCoronaColor;
uniform highp vec3 uStarCenter;
uniform highp float uStarR, uCamHR;
uniform float uTime, uArchGain;
varying highp vec2 vUv;
varying highp float vSeed, vFlow, vEdge;
varying highp vec3 vCamPos;
${PROM_SHARED_GLSL}
void main() {
  highp float occVis = evalStarOcc(vCamPos, uStarCenter, uStarR);
  highp float sinS = sin(3.14159265 * clamp(vUv.x, 0.0, 1.0));
  // Plasma drains downward from the loop apex (s = 0.5) toward both anchored footpoints.
  highp float downDist = abs(vUv.x - 0.5);
  highp float fA = promVnoise(vec3(downDist * 14.0 - uTime * vFlow, vUv.y * 4.0, vSeed * 11.3));
  highp float fB = promVnoise(vec3(downDist * 26.0 - uTime * vFlow * 1.45, vUv.y * 7.0 + 1.9, vSeed * 7.1));
  highp float strands = smoothstep(0.24, 0.88, fA * 0.62 + fB * 0.38);
  highp float alpha = (sinS * sinS) * strands * (0.30 + 0.70 * clamp(vEdge, 0.0, 1.0)) * uArchGain * 0.85 * occVis;
  highp vec3 hdr = mix(uCoronaColor, uCoreColor, clamp(strands * 0.68 + (1.0 - downDist * 2.0) * 0.24, 0.0, 1.0)) * (alpha * 2.4);
  highp vec3 mapped = hdr / (1.0 + hdr * 0.35) + (promIgn(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(mapped, 0.0, 1.0) * occVis, clamp(alpha, 0.0, 1.0));
}
`;

const CME_VERT = /* glsl */ `
precision highp float;
attribute vec2 aPlumeUv;
attribute vec3 aPlumeAxis;
attribute vec4 aPlumeSpec;
attribute vec2 aPlumeTwist;
uniform float uTime;
varying highp vec2 vUv;
varying highp float vCycle, vSeed, vFacing;
varying highp vec3 vCamPos;
void main() {
  float v = aPlumeUv.y, cyc = fract(uTime / max(1.0, aPlumeSpec.x) + aPlumeSpec.y);
  vec3 ax = normalize(aPlumeAxis);
  vec3 tX = normalize(cross(abs(ax.y) < 0.85 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), ax));
  vec3 tY = cross(ax, tX);
  float theta = aPlumeUv.x * 6.2831853 + aPlumeTwist.x * v * (0.55 + 0.85 * cyc) + uTime * 0.14;
  float distAlong = v * aPlumeSpec.w * (0.30 + 0.70 * cyc);
  vec3 ringDir = cos(theta) * tX + sin(theta) * tY;
  vec4 wp = modelMatrix * vec4(ax * (1.01 + distAlong) + ringDir * ((0.09 + distAlong * 0.92) * tan(aPlumeSpec.z)), 1.0);
  vCamPos = wp.xyz;
  vFacing = abs(dot(normalize(mat3(modelMatrix) * ringDir), normalize(cameraPosition - wp.xyz)));
  vUv = aPlumeUv; vCycle = cyc; vSeed = aPlumeTwist.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CME_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCoreColor, uCoronaColor;
uniform highp vec3 uStarCenter;
uniform highp float uStarR, uCamHR;
uniform float uTime, uArchGain;
varying highp vec2 vUv;
varying highp float vCycle, vSeed, vFacing;
varying highp vec3 vCamPos;
${PROM_SHARED_GLSL}
void main() {
  highp float vis = evalStarOcc(vCamPos, uStarCenter, uStarR) * smoothstep(0.06, 0.28, uCamHR);
  highp float lifeFade = sin(3.14159265 * clamp(vCycle, 0.0, 1.0));
  highp float axial = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(0.52, 1.0, vUv.y));
  highp float ang = vUv.x * 6.2831853;
  highp vec3 np = vec3(cos(ang) * 2.2, sin(ang) * 2.2, vUv.y * 3.8 - vCycle * 4.2 + vSeed * 5.7);
  highp float wisps = smoothstep(0.26, 0.92, promVnoise(np) * 0.58 + promVnoise(np * 2.3 + vec3(1.7, -uTime * 0.18, 2.3)) * 0.42);
  highp float alpha = lifeFade * axial * wisps * (0.22 + 0.78 * clamp(vFacing, 0.0, 1.0)) * uArchGain * 0.42 * vis;
  highp vec3 hdr = mix(uCoronaColor, uCoreColor, (1.0 - vUv.y) * 0.65) * (alpha * 1.9);
  highp vec3 mapped = hdr / (1.0 + hdr * 0.42) + (promIgn(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(mapped, 0.0, 1.0) * vis, clamp(alpha, 0.0, 1.0));
}
`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildGridGeo(segsU: number, segsV: number, uvName: string, flipUv: boolean): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const cols = segsV + 1, rows = segsU + 1;
  const uv = new Float32Array(rows * cols * 2), idx: number[] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const k = (i * cols + j) * 2;
      uv[k] = flipUv ? j / segsV : i / segsU;
      uv[k + 1] = flipUv ? i / segsU : j / segsV;
    }
  }
  for (let i = 0; i < segsU; i++) {
    for (let j = 0; j < segsV; j++) {
      const a = i * cols + j, c = a + cols;
      idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * cols * 3), 3));
  geo.setAttribute(uvName, new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

function makeMat(vert: string, frag: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(1, 0.94, 0.78) },
      uCoronaColor: { value: new THREE.Color(1, 0.45, 0.12) },
      uStarCenter: { value: new THREE.Vector3() },
      uStarR: { value: 1 },
      uCamHR: { value: 10 },
      uTime: { value: 0 },
      uArchGain: { value: 1 },
    },
    vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

/**
 * Two-draw-call instanced coronal prominences (16 parabolic arches, 832 total verts) and CME plumes (5 helical cones).
 * Zero discard, zero per-frame allocations; all instance attributes are baked once in `configure()`.
 */
export class StarProminences {
  readonly group = new THREE.Group();
  private readonly archGeo = buildGridGeo(ARCH_SEGS, ARCH_SIDES, 'aArchUv', false);
  private readonly archMat = makeMat(ARCH_VERT, ARCH_FRAG);
  private readonly plumeGeo = buildGridGeo(CME_LEN_SEGS, CME_RAD_SEGS, 'aPlumeUv', true);
  private readonly plumeMat = makeMat(CME_VERT, CME_FRAG);
  private readonly plumeMesh: THREE.InstancedMesh;
  private readonly footA = new THREE.InstancedBufferAttribute(new Float32Array(ARCH_COUNT * 3), 3);
  private readonly footB = new THREE.InstancedBufferAttribute(new Float32Array(ARCH_COUNT * 3), 3);
  private readonly archSpec = new THREE.InstancedBufferAttribute(new Float32Array(ARCH_COUNT * 4), 4);
  private readonly plumeAxis = new THREE.InstancedBufferAttribute(new Float32Array(CME_COUNT * 3), 3);
  private readonly plumeSpec = new THREE.InstancedBufferAttribute(new Float32Array(CME_COUNT * 4), 4);
  private readonly plumeTwist = new THREE.InstancedBufferAttribute(new Float32Array(CME_COUNT * 2), 2);
  private enabled = true;
  private disposed = false;

  constructor() {
    this.archGeo.setAttribute('aFootA', this.footA); this.archGeo.setAttribute('aFootB', this.footB); this.archGeo.setAttribute('aArchSpec', this.archSpec);
    const archMesh = new THREE.InstancedMesh(this.archGeo, this.archMat, ARCH_COUNT);
    archMesh.frustumCulled = false; archMesh.renderOrder = 2;
    this.plumeGeo.setAttribute('aPlumeAxis', this.plumeAxis); this.plumeGeo.setAttribute('aPlumeSpec', this.plumeSpec); this.plumeGeo.setAttribute('aPlumeTwist', this.plumeTwist);
    this.plumeMesh = new THREE.InstancedMesh(this.plumeGeo, this.plumeMat, CME_COUNT);
    this.plumeMesh.frustumCulled = false; this.plumeMesh.renderOrder = 3;
    this.group.add(archMesh, this.plumeMesh);
  }

  configure(
    starRadius: number, seed: number, coreRgb: [number, number, number],
    coronaRgb: [number, number, number], cls: StarClass, isGiant: boolean
  ): void {
    void starRadius;
    const rng = mulberry32(Math.floor(seed * 7919) ^ 0x51a7b3);
    const fA = this.footA.array as Float32Array, fB = this.footB.array as Float32Array, aS = this.archSpec.array as Float32Array;
    for (let i = 0; i < ARCH_COUNT; i++) {
      const latA = (i % 2 === 0 ? 1 : -1) * ((15 + rng() * 20) * Math.PI) / 180, lonA = rng() * Math.PI * 2;
      const span = ((12 + rng() * 18) * Math.PI) / 180, tilt = (rng() - 0.5) * 0.55;
      const latB = latA + Math.sin(tilt) * span, lonB = lonA + Math.cos(tilt) * span;
      fA[i * 3] = Math.cos(latA) * Math.cos(lonA); fA[i * 3 + 1] = Math.sin(latA); fA[i * 3 + 2] = Math.cos(latA) * Math.sin(lonA);
      fB[i * 3] = Math.cos(latB) * Math.cos(lonB); fB[i * 3 + 1] = Math.sin(latB); fB[i * 3 + 2] = Math.cos(latB) * Math.sin(lonB);
      aS[i * 4] = (isGiant ? 0.14 : 0.08) + rng() * (isGiant ? 0.28 : 0.20);
      aS[i * 4 + 1] = (isGiant ? 0.018 : 0.012) + rng() * 0.016;
      aS[i * 4 + 2] = 0.55 + rng() * 0.95; aS[i * 4 + 3] = rng();
    }
    this.footA.needsUpdate = this.footB.needsUpdate = this.archSpec.needsUpdate = true;

    const pA = this.plumeAxis.array as Float32Array, pS = this.plumeSpec.array as Float32Array, pT = this.plumeTwist.array as Float32Array;
    for (let i = 0; i < CME_COUNT; i++) {
      const lat = (i % 2 === 0 ? 1 : -1) * ((12 + rng() * 26) * Math.PI) / 180;
      const lon = (i / CME_COUNT) * Math.PI * 2 + (rng() - 0.5) * 0.8;
      pA[i * 3] = Math.cos(lat) * Math.cos(lon); pA[i * 3 + 1] = Math.sin(lat); pA[i * 3 + 2] = Math.cos(lat) * Math.sin(lon);
      pS[i * 4] = 12 + rng() * 18; pS[i * 4 + 1] = rng();
      pS[i * 4 + 2] = ((15 + rng() * 7.5) * Math.PI) / 180; // half-angle => 30-45 deg full cone
      pS[i * 4 + 3] = (isGiant ? 0.9 : 0.65) + rng() * 0.9;
      pT[i * 2] = (rng() > 0.5 ? 1 : -1) * (1.4 + rng() * 1.8); pT[i * 2 + 1] = rng();
    }
    this.plumeAxis.needsUpdate = this.plumeSpec.needsUpdate = this.plumeTwist.needsUpdate = true;

    const gain = CLASS_ARCH_SCALE[cls] * (isGiant ? 1.18 : 1.0);
    this.archMat.uniforms.uCoreColor.value.setRGB(coreRgb[0], coreRgb[1], coreRgb[2]);
    this.archMat.uniforms.uCoronaColor.value.setRGB(coronaRgb[0], coronaRgb[1], coronaRgb[2]);
    this.plumeMat.uniforms.uCoreColor.value.setRGB(coreRgb[0], coreRgb[1], coreRgb[2]);
    this.plumeMat.uniforms.uCoronaColor.value.setRGB(coronaRgb[0], coronaRgb[1], coronaRgb[2]);
    this.archMat.uniforms.uArchGain.value = this.plumeMat.uniforms.uArchGain.value = gain;
  }

  update(rx: number, ry: number, rz: number, scaledR: number, tWrap: number, camHR: number): void {
    const show = this.enabled && scaledR > 0;
    this.group.visible = show;
    if (!show) return;
    this.group.position.set(rx, ry, rz);
    this.group.scale.setScalar(scaledR);
    // analyticStar.ts transforms sampled normals by +tWrap * 0.008; counter-rotate object-space features to stay locked.
    this.group.rotation.y = -tWrap * 0.008;
    this.plumeMesh.visible = camHR > 0.06;
    this.archMat.uniforms.uStarCenter.value.set(rx, ry, rz);
    this.plumeMat.uniforms.uStarCenter.value.set(rx, ry, rz);
    this.archMat.uniforms.uStarR.value = this.plumeMat.uniforms.uStarR.value = scaledR;
    this.archMat.uniforms.uCamHR.value = this.plumeMat.uniforms.uCamHR.value = camHR;
    this.archMat.uniforms.uTime.value = this.plumeMat.uniforms.uTime.value = tWrap;
  }

  setVisible(v: boolean): void { this.enabled = v; this.group.visible = v; }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.archGeo.dispose(); this.archMat.dispose(); this.plumeGeo.dispose(); this.plumeMat.dispose();
  }
}
