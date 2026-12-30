import * as THREE from 'three';
import { ACES_FILMIC_GLSL } from '../render/glareState';
import type { RelativisticWarpState } from '../render/relativisticWarp';
import type { GalacticSample } from '../types/space';

export type LandmarkType =
  | 'spiral-galaxy' | 'globular-cluster' | 'ring-nebula'
  | 'horsehead-nebula' | 'pillars-of-creation' | 'crab-nebula' | 'einstein-ring';

interface LandmarkSpec {
  readonly type: LandmarkType;
  readonly prob: number;
  readonly minDeg: number;
  readonly maxDeg: number;
  readonly nearPlane: boolean;
  readonly silhouette: boolean;
}

const LANDMARK_SPECS: readonly LandmarkSpec[] = [
  { type: 'spiral-galaxy', prob: 0.050, minDeg: 10, maxDeg: 18, nearPlane: false, silhouette: false },
  { type: 'globular-cluster', prob: 0.040, minDeg: 4, maxDeg: 7, nearPlane: false, silhouette: false },
  { type: 'ring-nebula', prob: 0.025, minDeg: 3, maxDeg: 6, nearPlane: true, silhouette: false },
  { type: 'horsehead-nebula', prob: 0.015, minDeg: 7, maxDeg: 12, nearPlane: true, silhouette: true },
  { type: 'pillars-of-creation', prob: 0.013, minDeg: 8, maxDeg: 14, nearPlane: true, silhouette: true },
  { type: 'crab-nebula', prob: 0.012, minDeg: 4, maxDeg: 7, nearPlane: true, silhouette: false },
  { type: 'einstein-ring', prob: 0.010, minDeg: 2, maxDeg: 4, nearPlane: false, silhouette: false },
];
const TOTAL_PROB = LANDMARK_SPECS.reduce((sum, s) => sum + s.prob, 0);
const DECAL_RADIUS = 40200;

const COMMON_GLSL = /* glsl */ `
precision highp float;
uniform vec3 uStarDir, uBhDir;
uniform float uGlare, uStarWash, uExposure, uSeed, uTilt, uBhActive, uCosSkyHalf, uBeta, uBlueShift, uVoidFade;
varying vec2 vUv;
varying vec3 vWorldDir;
${ACES_FILMIC_GLSL}
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm2(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * n2(p); p = p * 2.04 + vec2(7.3, 4.1); a *= 0.5; }
  return v / 0.9375;
}
float rf2(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { float r = 1.0 - abs(n2(p) * 2.0 - 1.0); v += a * r * r; p = p * 2.08 + vec2(5.1, 8.7); a *= 0.5; }
  return v / 0.875;
}
float ignDither(vec2 fc) { return (fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float glareWash() {
  vec3 vd = normalize(vWorldDir);
  float cosT = max(0.0, dot(vd, normalize(uStarDir))), glareEff = max(uGlare, uStarWash);
  float w = clamp(1.0 - glareEff * (1.25 + 1.2 * cosT * cosT), 0.0, 1.0);
  float bhMask = uBhActive > 0.5 ? smoothstep(uCosSkyHalf - 0.08, uCosSkyHalf + 0.14, dot(vd, -uBhDir)) : 1.0;
  float warpFade = (1.0 - smoothstep(0.45, 0.78, uBeta) * 0.55) * (1.0 - smoothstep(-0.9, 0.65, uCosSkyHalf) * 0.85);
  return w * w * bhMask * warpFade * uVoidFade;
}
vec3 finishCol(vec3 c) {
  vec3 toned = acesFilm(mix(c, c * vec3(0.72, 0.90, 1.38), uBlueShift * 0.72) * uExposure);
  return clamp(toned + vec3(ignDither(gl_FragCoord.xy)), 0.0, 1.0);
}`;

const DECAL_VERT = /* glsl */ `
precision highp float;
uniform vec3 uVelDir;
uniform float uBeta, uInvGamma;
varying vec2 vUv;
varying vec3 vWorldDir;
void main() {
  vUv = uv;
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  float rLen = max(1e-4, length(wp));
  vec3 d = wp / rLen;
  if (uBeta > 0.001) {
    float cp = dot(d, uVelDir);
    d = normalize(((d - cp * uVelDir) * uInvGamma + (cp + uBeta) * uVelDir) / max(1e-4, 1.0 + uBeta * cp));
  }
  vWorldDir = d;
  gl_Position = projectionMatrix * viewMatrix * vec4(d * rLen, 1.0);
}`;

const FRAG_SHADERS: Record<LandmarkType, string> = {
  'spiral-galaxy': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0, q = vec2(p.x, p.y / mix(0.28, 0.52, uTilt));
  float r = length(q), edge = 1.0 - smoothstep(0.62, 0.98, length(p));
  float w = fbm2(q * 3.8 + uSeed) - 0.5;
  float wave = 0.5 + 0.5 * cos(atan(q.y, q.x) * 2.0 - 5.2 * log(r + 0.14) + w * 2.2);
  float arms = wave * wave * sqrt(max(wave, 0.0)), disc = exp(-r * r * 5.2) * (0.28 + 0.72 * arms);
  float dust = smoothstep(0.32, 0.78, rf2(q * 7.8 + uSeed * 1.3)) * exp(-r * r * 3.8) * 0.72;
  vec3 col = vec3(0.55, 0.68, 0.96) * disc + vec3(1.0, 0.86, 0.64) * (exp(-r * r * 26.0) * 1.25 + disc * 0.28);
  gl_FragColor = vec4(finishCol(col * (1.0 - dust) * edge * glareWash() * 1.08), 1.0);
}`,
  'globular-cluster': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p), env = exp(-r * r * 6.5) * (1.0 - smoothstep(0.65, 1.0, r));
  float core = exp(-r * r * 28.0) * 1.15 + exp(-r * 6.2) * 0.36;
  vec2 g1 = p * 18.0 + uSeed, g2 = p * 11.0 + uSeed * 2.1;
  float h1 = hash21(floor(g1)), h2 = hash21(floor(g2));
  vec2 f1 = fract(g1) - 0.5 - (vec2(fract(h1 * 17.3), fract(h1 * 29.7)) - 0.5) * 0.62;
  vec2 f2 = fract(g2) - 0.5 - (vec2(fract(h2 * 13.7), fract(h2 * 41.9)) - 0.5) * 0.55;
  float s1 = step(0.46 - env * 0.35, h1) * exp(-dot(f1, f1) * 110.0);
  float s2 = step(0.64 - env * 0.25, h2) * exp(-dot(f2, f2) * 85.0);
  vec3 starCol = mix(vec3(1.0, 0.84, 0.58), vec3(0.74, 0.86, 1.0), fract(h1 * 9.1));
  gl_FragColor = vec4(finishCol((vec3(1.0, 0.88, 0.68) * core + starCol * (s1 * 1.1 + s2 * 1.3) * env) * glareWash()), 1.0);
}`,
  'ring-nebula': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0, q = vec2(p.x, p.y / mix(0.72, 0.95, uTilt));
  float r = length(q), a = atan(q.y, q.x), f = fbm2(vec2(cos(a), sin(a)) * 3.0 + r * 3.5 + uSeed);
  float ri = (r - 0.48 + (f - 0.5) * 0.08) / 0.14, ro = (r - 0.58) / 0.10;
  float ring = exp(-ri * ri), outer = exp(-ro * ro) * (0.5 + 0.5 * f);
  vec3 col = vec3(0.18, 0.80, 0.88) * (ring * 0.85 + exp(-r * r * 11.0) * 0.36)
    + vec3(0.95, 0.32, 0.42) * outer * 0.78 + vec3(0.92, 0.96, 1.0) * exp(-r * r * 420.0) * 1.3;
  gl_FragColor = vec4(finishCol(col * (1.0 - smoothstep(0.72, 1.0, length(p))) * glareWash()), 1.0);
}`,
  'horsehead-nebula': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0; float edge = 1.0 - smoothstep(0.32, 0.96, length(p));
  vec2 w = vec2(fbm2(p * 2.6 + uSeed), fbm2(p * 2.6 + uSeed + 9.2)) - 0.5;
  float n1 = fbm2(p * 3.8 + w * 1.15 + uSeed), n2 = rf2(p * 7.8 + w * 0.9 - uSeed * 0.6);
  float curtain = smoothstep(-0.55, 0.42, p.y + w.y * 0.55) * (0.42 + 0.58 * n1) * smoothstep(0.20, 0.85, n1 + 0.18);
  vec2 q = p + w * 0.28; float bend = 0.08 * (1.0 - smoothstep(-0.55, 0.35, q.y));
  float colBody = length(vec2((q.x + bend) * 1.9, max(0.0, q.y - 0.14) * 2.6 + max(0.0, -0.58 - q.y))) - (0.34 - q.y * 0.10);
  float ridge = length((q - vec2(0.11, 0.16)) * vec2(1.45, 2.25)) - 0.24, d = smin(colBody, ridge, 0.24) + (n1 - 0.48) * 0.26 + (n2 - 0.45) * 0.12;
  float dust = (1.0 - smoothstep(-0.04, 0.06, d)) * smoothstep(-0.85, -0.35, p.y), rimD = d / 0.065;
  float rim = exp(-rimD * rimD) * smoothstep(-0.20, 0.42, p.y + p.x * 0.35) * (0.42 + 0.58 * n2), wash = glareWash();
  vec3 bg = mix(vec3(0.62, 0.15, 0.26), vec3(0.92, 0.38, 0.42), n1) * curtain * 0.85;
  vec3 col = mix(bg, vec3(0.048, 0.028, 0.052), dust * 0.92) + vec3(0.96, 0.78, 0.68) * rim * 0.42;
  gl_FragColor = vec4(finishCol(col * wash), clamp(max(curtain * 0.65, dust * 0.88 + rim * 0.28) * edge * wash, 0.0, 1.0));
}`,
  'pillars-of-creation': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0; float edge = 1.0 - smoothstep(0.55, 0.98, length(p)), n = fbm2(p * 5.2 + uSeed), er = rf2(p * 9.5 + uSeed * 1.4);
  float p1 = length((p - vec2(-0.34, -0.18)) * vec2(2.3, 0.66)) - 0.34;
  float p2 = length((p - vec2(0.04, -0.28)) * vec2(2.6, 0.82)) - 0.28;
  float p3 = length((p - vec2(0.36, -0.44)) * vec2(2.7, 1.10)) - 0.24;
  float d = smin(smin(p1, p2, 0.14), p3, 0.14) + (n - 0.5) * 0.10 + (er - 0.45) * 0.068, dr = d / 0.036;
  float mask = 1.0 - smoothstep(-0.02, 0.04, d), rim = exp(-dr * dr) * smoothstep(-0.45, 0.42, p.y) * (0.5 + 0.5 * er);
  float veil = smoothstep(-0.6, 0.75, p.y + (n - 0.5) * 0.4) * (0.45 + 0.55 * n), wash = glareWash();
  vec3 bg = mix(vec3(0.14, 0.48, 0.56), vec3(0.84, 0.54, 0.24), smoothstep(0.3, 0.75, n)) * veil * 0.78;
  vec3 col = mix(bg, vec3(0.048, 0.036, 0.028), mask * 0.95) + mix(vec3(0.72, 0.92, 0.96), vec3(1.0, 0.82, 0.48), 0.3) * rim * 0.94;
  gl_FragColor = vec4(finishCol(col * wash), clamp(max(veil * 0.62, mask * 0.94 + rim * 0.46) * edge * wash, 0.0, 1.0));
}`,
  'crab-nebula': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0, q = vec2(p.x * 0.92, p.y * 1.18);
  float r = length(q), env = exp(-r * r * 3.8) * (1.0 - smoothstep(0.60, 0.96, length(p)));
  float fb = clamp(rf2(q * 6.8 + uSeed) * 0.62 + rf2(q * 11.8 - uSeed * 0.7) * 0.38, 0.0, 1.0), fil = fb * fb * fb;
  float sync = exp(-r * r * 7.2) * (0.55 + 0.45 * fbm2(q * 4.0 + uSeed));
  vec3 col = vec3(0.28, 0.64, 0.95) * sync * 0.82 + vec3(0.96, 0.38, 0.26) * fil * env * 1.45
    + vec3(0.94, 0.96, 1.0) * exp(-r * r * 360.0) * 1.25;
  gl_FragColor = vec4(finishCol(col * env * 1.48 * glareWash()), 1.0);
}`,
  'einstein-ring': `${COMMON_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0; float theta = max(length(p), 0.02), thetaE = 0.42;
  // Exact thin-lens deflection mapping: beta = theta - thetaE^2 / theta.
  vec2 beta = p * (1.0 - (thetaE * thetaE) / (theta * theta));
  float srcR = length(beta - vec2(0.055 * cos(uSeed), 0.045 * sin(uSeed)));
  float arc = exp(-srcR * srcR * 95.0) * 1.35 + exp(-srcR * srcR * 22.0) * 0.42;
  vec3 col = vec3(0.56, 0.78, 1.0) * arc + vec3(1.0, 0.78, 0.50) * exp(-theta * theta * 46.0) * 0.85;
  gl_FragColor = vec4(finishCol(col * (1.0 - smoothstep(0.68, 0.98, theta)) * glareWash()), 1.0);
}`,
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pickSpec(rng: () => number, exclude?: LandmarkType): LandmarkSpec {
  let pool = 0;
  for (const s of LANDMARK_SPECS) if (s.type !== exclude) pool += s.prob;
  let target = rng() * pool;
  for (const s of LANDMARK_SPECS) { if (s.type !== exclude && (target -= s.prob) <= 0) return s; }
  return LANDMARK_SPECS[0];
}

export class DeepSkyLandmarks {
  readonly group = new THREE.Group();
  private readonly sharedQuad = new THREE.PlaneGeometry(2, 2);
  private readonly meshes: THREE.Mesh[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly activeTypes: string[] = [];
  private readonly basisU = new THREE.Vector3();
  private readonly basisV = new THREE.Vector3();
  private readonly basisN = new THREE.Vector3();
  private readonly helper = new THREE.Vector3();
  private readonly origin = new THREE.Vector3(0, 0, 0);
  private readonly bhDir = new THREE.Vector3(0, 0, -1);
  private readonly velDir = new THREE.Vector3(0, 0, -1);
  private bhActive = 0; private cosSkyHalf = -1; private beta = 0; private invGamma = 1; private blueShift = 0; private starWash = 0; private voidFade = 1;

  constructor(initialSeed = 140308, galNormal?: THREE.Vector3) {
    this.group.frustumCulled = false;
    this.rebuild(initialSeed, galNormal ?? new THREE.Vector3(0.34, 0.82, -0.46).normalize());
  }

  private clearActive(): void {
    for (const m of this.meshes) this.group.remove(m);
    for (const mat of this.materials) mat.dispose();
    this.meshes.length = 0; this.materials.length = 0; this.activeTypes.length = 0;
  }

  rebuild(seed: number, galNormal: THREE.Vector3): void {
    this.clearActive();
    const rng = mulberry32(seed ^ 0x517cc1b7);
    if (rng() >= TOTAL_PROB) return;
    const first = pickSpec(rng);
    const chosen: LandmarkSpec[] = rng() < 0.20 ? [first, pickSpec(rng, first.type)] : [first];

    this.basisN.copy(galNormal);
    if (this.basisN.lengthSq() < 1e-6) this.basisN.set(0, 1, 0);
    this.basisN.normalize();
    this.helper.set(Math.abs(this.basisN.y) < 0.9 ? 0 : 1, Math.abs(this.basisN.y) < 0.9 ? 1 : 0, 0);
    this.basisU.crossVectors(this.helper, this.basisN).normalize();
    this.basisV.crossVectors(this.basisN, this.basisU).normalize();

    let prevDir: THREE.Vector3 | null = null;
    for (const spec of chosen) {
      const dir = new THREE.Vector3();
      for (let attempt = 0; attempt < 6; attempt++) {
        const phi = rng() * Math.PI * 2;
        const lat = spec.nearPlane ? (rng() - 0.5) * 0.52 : Math.sign(rng() - 0.5) * (0.28 + rng() * 0.58);
        const r = Math.sqrt(Math.max(0, 1 - lat * lat));
        dir.set(
          this.basisU.x * r * Math.cos(phi) + this.basisV.x * r * Math.sin(phi) + this.basisN.x * lat,
          this.basisU.y * r * Math.cos(phi) + this.basisV.y * r * Math.sin(phi) + this.basisN.y * lat,
          this.basisU.z * r * Math.cos(phi) + this.basisV.z * r * Math.sin(phi) + this.basisN.z * lat
        ).normalize();
        if (!prevDir || dir.dot(prevDir) < 0.65) break;
      }
      prevDir = dir;

      const halfSpan = DECAL_RADIUS * Math.tan(((spec.minDeg + rng() * (spec.maxDeg - spec.minDeg)) * Math.PI) / 360);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uStarDir: { value: new THREE.Vector3(0, 0, -1) }, uBhDir: { value: this.bhDir }, uVelDir: { value: this.velDir },
          uGlare: { value: 0 }, uStarWash: { value: this.starWash }, uExposure: { value: 1.0 },
          uSeed: { value: rng() * 41.7 }, uTilt: { value: rng() },
          uBhActive: { value: this.bhActive }, uCosSkyHalf: { value: this.cosSkyHalf },
          uBeta: { value: this.beta }, uInvGamma: { value: this.invGamma }, uBlueShift: { value: this.blueShift }, uVoidFade: { value: this.voidFade },
        },
        vertexShader: DECAL_VERT, fragmentShader: FRAG_SHADERS[spec.type], transparent: true,
        blending: spec.silhouette ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false, depthTest: false,
      });
      const mesh = new THREE.Mesh(this.sharedQuad, mat);
      mesh.position.copy(dir).multiplyScalar(DECAL_RADIUS); mesh.lookAt(this.origin);
      mesh.rotateZ(rng() * Math.PI * 2); mesh.scale.set(halfSpan, halfSpan, 1);
      mesh.frustumCulled = false; mesh.renderOrder = -9;
      this.group.add(mesh); this.meshes.push(mesh); this.materials.push(mat); this.activeTypes.push(spec.type);
    }
  }

  setGlare(eGlare: number, starDir: THREE.Vector3, exposure: number): void {
    for (const mat of this.materials) {
      mat.uniforms.uGlare.value = eGlare; (mat.uniforms.uStarDir.value as THREE.Vector3).copy(starDir); mat.uniforms.uExposure.value = exposure;
    }
  }
  setStarWash(wash: number): void {
    this.starWash = Math.max(0, Math.min(1, wash));
    for (const mat of this.materials) mat.uniforms.uStarWash.value = this.starWash;
  }
  setWarp(warp: RelativisticWarpState): void {
    this.bhActive = warp.bhActive; this.cosSkyHalf = warp.cosSkyHalf;
    this.beta = warp.betaVis; this.invGamma = warp.invGammaVis; this.blueShift = warp.blueShift;
    this.bhDir.set(warp.bhDirX, warp.bhDirY, warp.bhDirZ); this.velDir.set(warp.velDirX, warp.velDirY, warp.velDirZ);
    for (const mat of this.materials) {
      const u = mat.uniforms;
      u.uBhActive.value = warp.bhActive; u.uCosSkyHalf.value = warp.cosSkyHalf;
      u.uBeta.value = warp.betaVis; u.uInvGamma.value = warp.invGammaVis; u.uBlueShift.value = warp.blueShift;
    }
  }
  setSample(sample?: GalacticSample): void {
    const vf = sample ? Math.max(0, Math.min(1, sample.voidFactor)) : 0;
    this.voidFade = 1 - vf * 0.88;
    for (const mat of this.materials) mat.uniforms.uVoidFade.value = this.voidFade;
  }
  getActiveTypes(): string[] { return this.activeTypes; }
  dispose(): void { this.clearActive(); this.sharedQuad.dispose(); }
}
