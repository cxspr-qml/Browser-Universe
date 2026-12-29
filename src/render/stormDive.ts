import * as THREE from 'three';
import type { PhaseResult } from '../sim/surfacePhase';
import type { PlanetBody } from '../types/space';

const FLASH_SLOTS = 4;
const BRANCHES_PER_SLOT = 3;
const BOLT_INSTANCES = FLASH_SLOTS * BRANCHES_PER_SLOT;
const SHELLS = [[180, 2.6, 0.16, 0.62], [310, 1.65, 0.095, 0.48], [480, 1.0, 0.048, 0.36]] as const;

const SKY_VERT = /* glsl */ `precision highp float;
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position * 100.0, 1.0);
  gl_Position = vec4(clip.xy, clip.w * 0.999, clip.w);
}`;

const SKY_FRAG = /* glsl */ `precision mediump float;
uniform vec3 uUpDir, uSunDir, uAtmoCol, uPrimaryCol;
uniform float uAtmo, uStorm, uCore, uIsGas, uAtmoInt;
uniform vec4 uFlash[4];
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float mu = dot(d, uUpDir), sunCos = max(1e-4, dot(d, uSunDir));
  float dayF = 0.24 + 0.76 * (max(0.0, dot(uSunDir, uUpDir)) * 0.5 + 0.5);
  float horizon = exp(-abs(mu) * (4.6 - uStorm * 2.0));
  float mie = pow(sunCos, 10.0) * 0.55 + pow(sunCos, 42.0) * 0.45;
  vec3 skyCol = mix(uAtmoCol * 0.48, uAtmoCol * 1.18, horizon * 0.75 + 0.25 * (1.0 - max(0.0, mu))) * (0.32 + 0.68 * (0.5 + 0.5 * sunCos * sunCos));
  skyCol += mix(vec3(1.0, 0.88, 0.72), uAtmoCol, 0.35) * mie * (0.5 + 0.5 * horizon);
  vec3 col = mix(skyCol * dayF, mix(uPrimaryCol * 0.14, uAtmoCol * 0.09, 0.45) + uPrimaryCol * 0.03 * horizon, clamp(uStorm * 0.72 + uCore * 0.28, 0.0, 0.94));
  float fGlow = 0.0;
  for (int i = 0; i < 4; i++) { float c = max(0.0, dot(d, uFlash[i].xyz)); fGlow += uFlash[i].w * (0.14 + 0.86 * c * c * c); }
  col += vec3(0.56, 0.74, 1.0) * min(fGlow, 1.4) * 0.52;
  float bandA = mix(0.14, 0.40, horizon) + mie * 0.14;
  float gasA = mix(bandA * uAtmo, 0.84, clamp(uStorm * 0.72 + uCore * 0.28, 0.0, 1.0));
  float solidA = bandA * uAtmo * mix(0.06, 1.0, smoothstep(-0.38, 0.08, mu)) * clamp(0.45 + uAtmoInt * 0.55, 0.25, 1.0);
  gl_FragColor = vec4(col, clamp(mix(solidA, gasA, uIsGas), 0.0, 0.92));
}`;

const CLOUD_VERT = /* glsl */ `precision highp float;
uniform vec3 uEast, uUpDir, uNorth;
uniform float uShellR;
varying vec3 vWorldDir, vLocalDir;
void main() {
  vec3 d = normalize(position);
  vWorldDir = d;
  vLocalDir = vec3(dot(d, uEast), dot(d, uUpDir), dot(d, uNorth));
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position * uShellR, 1.0);
  gl_Position = vec4(clip.xy, clip.w * 0.998, clip.w);
}`;

const CLOUD_FRAG = /* glsl */ `precision mediump float;
uniform vec3 uSunDir, uAtmoCol, uPrimaryCol, uSecondaryCol;
uniform vec4 uFlash[4];
uniform float uTime, uAtmo, uStorm, uCore, uDepth, uIsGas, uIsIceGiant, uAtmoInt, uParallax, uSpeed, uLayerAlpha;
varying vec3 vWorldDir, vLocalDir;
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec3 ld = normalize(vLocalDir), wd = normalize(vWorldDir);
  float mu = ld.y, drift = uTime * uSpeed, diveY = (uDepth * 1.45 - 0.35) * uParallax;
  vec2 h = ld.xz * uParallax;
  float w1 = sin(mu * (7.5 * uParallax) + h.x * 2.1 + drift + diveY);
  float w2 = cos(h.x * 3.4 - h.y * 2.8 + drift * 0.8 + w1 * 0.65);
  float band = 0.5 + 0.5 * sin((mu * 9.0 + diveY) * uParallax + w1 * 0.55 + w2 * 0.45);
  float billow = 0.5 + 0.5 * sin(h.x * 5.2 + w2 * 1.4 - drift * 1.1) * cos(h.y * 4.8 + w1 * 1.2 + drift * 0.7);
  float dens = smoothstep(0.26, 0.86, band * 0.58 + billow * 0.42);
  float sunLit = 0.32 + 0.68 * max(0.0, dot(wd, uSunDir) * 0.5 + 0.5);
  float pressure = clamp(uStorm * 0.68 + uCore * 0.32, 0.0, 1.0);
  vec3 col = mix(mix(uPrimaryCol, uSecondaryCol, band * 0.7 + billow * 0.3) * sunLit, mix(uPrimaryCol, uAtmoCol, 0.3) * (0.14 + 0.24 * billow), pressure);
  float fSum = 0.0;
  for (int i = 0; i < 4; i++) { float c = max(0.0, dot(wd, uFlash[i].xyz)); fSum += uFlash[i].w * (0.08 + 0.92 * c * c * c * c); }
  col += mix(vec3(0.72, 0.84, 1.0), vec3(0.55, 0.92, 1.0), uIsIceGiant) * min(fSum, 1.8) * (0.45 + 0.85 * dens);
  float hailMask = uIsIceGiant * smoothstep(0.18, 0.82, uStorm);
  if (hailMask > 0.02) {
    vec2 gp = vec2(ld.x * 16.0 + ld.z * 9.0, mu * 18.0 + uTime * 3.8);
    vec2 f = fract(gp) - 0.5;
    float r = hash21(floor(gp));
    vec2 off = vec2(r - 0.5, fract(r * 17.3) - 0.5) * 0.65;
    vec2 gd = (f - off) * 10.0;
    float glint = exp(-dot(gd, gd) * 1.9) * step(0.84, r);
    col += vec3(0.76, 0.94, 1.0) * glint * (0.45 + 0.85 * min(fSum, 1.0) + 0.35 * sunLit) * hailMask * 0.75;
  }
  float deckFade = smoothstep(-0.85, 0.12, -mu) * (0.45 + 0.55 * uStorm) + smoothstep(-0.08, 0.65, mu) * uStorm * 0.85;
  float gasA = dens * uLayerAlpha * clamp(uAtmo * 0.52 + deckFade * 0.58, 0.0, 1.0);
  float solidA = dens * uLayerAlpha * 0.24 * uAtmo * smoothstep(-0.06, 0.24, mu) * clamp(0.4 + uAtmoInt * 0.6, 0.2, 1.0);
  gl_FragColor = vec4(col, clamp(mix(solidA, gasA, uIsGas), 0.0, 0.88));
}`;

const BOLT_VERT = /* glsl */ `precision highp float;
attribute float aSlot;
attribute vec3 aBranch;
uniform vec4 uFlash[4];
uniform float uBoltSeed[4];
uniform vec3 uUpDir;
varying vec2 vUv;
varying float vInt;
vec4 getFlash(float s) { return s < 0.5 ? uFlash[0] : s < 1.5 ? uFlash[1] : s < 2.5 ? uFlash[2] : uFlash[3]; }
float getSeed(float s) { return s < 0.5 ? uBoltSeed[0] : s < 1.5 ? uBoltSeed[1] : s < 2.5 ? uBoltSeed[2] : uBoltSeed[3]; }
void main() {
  vUv = uv;
  vec4 f = getFlash(aSlot);
  vInt = f.w;
  if (f.w <= 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float seed = getSeed(aSlot), t = uv.y, ang = aBranch.z * (seed > 0.5 ? 1.0 : -1.0);
  vec3 dir = normalize(f.xyz), ref = abs(dot(dir, uUpDir)) < 0.92 ? uUpDir : vec3(1.0, 0.0, 0.0);
  vec3 right = normalize(cross(ref, dir)), up = normalize(cross(dir, right));
  vec3 axis = normalize(up * cos(ang) + right * sin(ang)), perp = normalize(cross(dir, axis));
  float zig = sin(t * 19.0 + seed * 31.7 + aBranch.z * 7.0) * 0.6 + sin(t * 41.0 + seed * 13.3) * 0.4;
  float width = (aBranch.z == 0.0 ? 0.028 : 0.016) * (0.45 + 0.55 * f.w);
  vec3 pos = dir * 120.0 + up * ((0.38 - aBranch.x) * 58.0) - axis * (t * aBranch.y * 58.0) + perp * (zig * 4.4 * sin(t * 3.14159265) + (uv.x - 0.5) * width * 120.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`;

const BOLT_FRAG = /* glsl */ `precision mediump float;
uniform float uIsIceGiant;
varying vec2 vUv;
varying float vInt;
void main() {
  float d2x100 = (vUv.x - 0.5) * (vUv.x - 0.5) * 100.0;
  float core = exp(-d2x100 * 3.2), glow = exp(-d2x100 * 0.34) * 0.52;
  float tip = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.90, 1.0, vUv.y));
  vec3 col = mix(mix(vec3(0.46, 0.66, 1.0), vec3(0.50, 0.90, 1.0), uIsIceGiant), vec3(0.92, 0.96, 1.0), core) * 1.45;
  gl_FragColor = vec4(col, clamp((core + glow) * vInt * tip, 0.0, 1.0));
}`;

function buildBoltGeometry(): THREE.InstancedBufferGeometry {
  const base = new THREE.PlaneGeometry(1, 1, 1, 5), geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const slots = new Float32Array(BOLT_INSTANCES), br = new Float32Array(BOLT_INSTANCES * 3);
  for (let i = 0; i < FLASH_SLOTS; i++) {
    const k = i * BRANCHES_PER_SLOT;
    slots[k] = slots[k + 1] = slots[k + 2] = i;
    br.set([0.0, 0.56, 0.0, 0.52, 0.52, 0.14, 0.34, 0.42, 0.64], k * 3);
  }
  geo.setAttribute('aSlot', new THREE.InstancedBufferAttribute(slots, 1));
  geo.setAttribute('aBranch', new THREE.InstancedBufferAttribute(br, 3));
  geo.instanceCount = BOLT_INSTANCES;
  base.dispose();
  return geo;
}

export class StormDiveRenderer {
  readonly group = new THREE.Group();
  readonly flashVecs: THREE.Vector4[] = [];
  private readonly sphereGeo = new THREE.SphereGeometry(1, 24, 16);
  private readonly boltGeo: THREE.InstancedBufferGeometry;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly shellMats: THREE.ShaderMaterial[] = [];
  private readonly boltMat: THREE.ShaderMaterial;
  private readonly flashAges = new Float32Array(FLASH_SLOTS);
  private readonly flashLives = new Float32Array(FLASH_SLOTS);
  private readonly flashPeaks = new Float32Array(FLASH_SLOTS);
  private readonly boltSeeds = new Float32Array(FLASH_SLOTS);
  private readonly shared = {
    uUpDir: { value: new THREE.Vector3(0, 1, 0) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uEast: { value: new THREE.Vector3(1, 0, 0) }, uNorth: { value: new THREE.Vector3(0, 0, 1) },
    uAtmoCol: { value: new THREE.Color(0.45, 0.72, 1.0) }, uPrimaryCol: { value: new THREE.Color(0.65, 0.56, 0.44) },
    uSecondaryCol: { value: new THREE.Color(0.32, 0.40, 0.52) }, uTime: { value: 0 }, uAtmo: { value: 0 },
    uStorm: { value: 0 }, uCore: { value: 0 }, uDepth: { value: 0 }, uIsGas: { value: 0 },
    uIsIceGiant: { value: 0 }, uAtmoInt: { value: 0.7 },
  };
  private readonly _fwd = new THREE.Vector3();
  private readonly _ref = new THREE.Vector3();
  private rng = 0x9e3779b9 >>> 0;
  private spawnTimer = 0.45;
  private lastBodyId = '';
  private disposed = false;

  private addLayer(geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial, order: number): void {
    const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = order; this.group.add(m);
  }
  constructor(isMobile: boolean) {
    for (let i = 0; i < FLASH_SLOTS; i++) this.flashVecs.push(new THREE.Vector4(0, 0, -1, 0));
    const uFlash = { value: this.flashVecs }, s = this.shared;
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: { uUpDir: s.uUpDir, uSunDir: s.uSunDir, uAtmoCol: s.uAtmoCol, uPrimaryCol: s.uPrimaryCol, uAtmo: s.uAtmo, uStorm: s.uStorm, uCore: s.uCore, uIsGas: s.uIsGas, uAtmoInt: s.uAtmoInt, uFlash },
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false,
    });
    this.addLayer(this.sphereGeo, this.skyMat, -2);
    const shellCount = isMobile ? 2 : 3;
    for (let i = 0; i < shellCount; i++) {
      const [r, px, sp, al] = SHELLS[i];
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...s, uFlash, uShellR: { value: r }, uParallax: { value: px }, uSpeed: { value: sp }, uLayerAlpha: { value: al } },
        vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
        side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false,
      });
      this.shellMats.push(mat); this.addLayer(this.sphereGeo, mat, 3 - i);
    }
    this.boltGeo = buildBoltGeometry();
    this.boltMat = new THREE.ShaderMaterial({
      uniforms: { uFlash, uBoltSeed: { value: this.boltSeeds }, uUpDir: s.uUpDir, uIsIceGiant: s.uIsIceGiant },
      vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false,
    });
    this.addLayer(this.boltGeo, this.boltMat, 4);
    this.group.visible = false;
  }
  private nextRand(): number {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0; return this.rng / 4294967296;
  }
  private clearFlashes(): void {
    for (let i = 0; i < FLASH_SLOTS; i++) {
      this.flashVecs[i].set(0, 0, -1, 0); this.flashAges[i] = this.flashLives[i] = this.flashPeaks[i] = 0;
    }
    this.spawnTimer = 0.4;
  }
  isActive(): boolean { return this.group.visible; }

  update(
    dt: number, elapsed: number, phase: PhaseResult, body: PlanetBody | null,
    camQuat: THREE.Quaternion, sunDir: THREE.Vector3, upDir: THREE.Vector3,
    onThunder?: (delayS: number, intensity: number) => void
  ): void {
    if (this.disposed) return;
    if (!body || phase.phase === 'orbit' || phase.atmo01 <= 0.002) {
      if (this.group.visible) this.clearFlashes();
      this.group.visible = false;
      this.lastBodyId = '';
      return;
    }
    const s = this.shared;
    this.group.visible = true;
    if (body.id !== this.lastBodyId) {
      this.lastBodyId = body.id;
      this.clearFlashes();
      s.uAtmoCol.value.setRGB(body.atmoColor[0], body.atmoColor[1], body.atmoColor[2]);
      s.uPrimaryCol.value.setRGB(body.primaryColor[0], body.primaryColor[1], body.primaryColor[2]);
      s.uSecondaryCol.value.setRGB(body.secondaryColor[0], body.secondaryColor[1], body.secondaryColor[2]);
      s.uAtmoInt.value = body.atmoIntensity;
      s.uIsIceGiant.value = body.biome === 'icegiant' ? 1 : 0;
    }
    s.uUpDir.value.copy(upDir).normalize();
    s.uSunDir.value.copy(sunDir).normalize();
    const useY = Math.abs(s.uUpDir.value.y) < 0.9;
    this._ref.set(useY ? 0 : 1, useY ? 1 : 0, 0);
    s.uEast.value.crossVectors(this._ref, s.uUpDir.value).normalize();
    s.uNorth.value.crossVectors(s.uUpDir.value, s.uEast.value).normalize();
    s.uTime.value = elapsed % 600;
    s.uAtmo.value = phase.atmo01; s.uStorm.value = phase.storm01;
    s.uCore.value = phase.core01; s.uDepth.value = phase.depth01;
    s.uIsGas.value = phase.isGasDive ? 1 : 0;
    const safeDt = Math.min(0.1, Math.max(0, dt));
    for (let i = 0; i < FLASH_SLOTS; i++) {
      const life = this.flashLives[i];
      if (life <= 0) continue;
      const age = (this.flashAges[i] += safeDt);
      if (age >= life) { this.flashLives[i] = 0; this.flashVecs[i].w = 0; continue; }
      const u = age / life;
      this.flashVecs[i].w = Math.min(1, this.flashPeaks[i] * (Math.exp(-u * 6.5) + 0.55 * Math.exp(-Math.pow((u - 0.28) * 14, 2))));
    }
    const canStorm = phase.isGasDive && (phase.phase === 'stormDeck' || phase.phase === 'deepCore');
    const canAnvil = phase.isGasDive && body.biome === 'icegiant' && phase.phase === 'upperAtmo';
    if ((!canStorm && !canAnvil) || (this.spawnTimer -= safeDt) > 0) return;
    this.spawnTimer = (0.4 + this.nextRand() * 1.15) / (canStorm ? 0.5 + 0.9 * phase.storm01 : 0.14);
    let slot = -1;
    for (let i = 0; i < FLASH_SLOTS; i++) if (this.flashLives[i] <= 0) { slot = i; break; }
    if (slot < 0) return;
    this._fwd.set(0, 0, -1).applyQuaternion(camQuat);
    const fUp = this._fwd.dot(s.uUpDir.value);
    this._fwd.addScaledVector(s.uUpDir.value, -fUp);
    if (this._fwd.lengthSq() < 1e-4) this._fwd.copy(s.uNorth.value); else this._fwd.normalize();
    const yaw = (this.nextRand() - 0.5) * 2.1, elev = -0.22 + this.nextRand() * 0.42;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    this._ref.crossVectors(s.uUpDir.value, this._fwd).normalize();
    const fx = this._fwd.x * cy + this._ref.x * sy + s.uUpDir.value.x * elev;
    const fy = this._fwd.y * cy + this._ref.y * sy + s.uUpDir.value.y * elev;
    const fz = this._fwd.z * cy + this._ref.z * sy + s.uUpDir.value.z * elev;
    const inv = 1 / Math.max(1e-4, Math.hypot(fx, fy, fz));
    const peak = canStorm ? 0.55 + this.nextRand() * 0.45 : 0.30 + this.nextRand() * 0.22;
    this.flashVecs[slot].set(fx * inv, fy * inv, fz * inv, peak);
    this.flashAges[slot] = 0; this.flashLives[slot] = 0.26 + this.nextRand() * 0.32;
    this.flashPeaks[slot] = peak; this.boltSeeds[slot] = this.nextRand();
    if (onThunder) onThunder(0.28 + (1 - peak) * 2.4 + this.nextRand() * 0.6, peak);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.visible = false;
    this.sphereGeo.dispose(); this.boltGeo.dispose();
    this.skyMat.dispose(); this.boltMat.dispose();
    for (let i = 0; i < this.shellMats.length; i++) this.shellMats[i].dispose();
  }
}
