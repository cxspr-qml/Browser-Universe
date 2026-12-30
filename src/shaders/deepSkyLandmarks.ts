import * as THREE from 'three';
import { DECAL_VERT, FRAG_SHADERS, type LandmarkType } from './landmarkShaders';
import type { RelativisticWarpState } from '../render/relativisticWarp';
import type { GalacticSample } from '../types/space';

export type { LandmarkType };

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
  getActiveDir(type?: string): readonly [number, number, number] | null {
    const idx = type ? this.activeTypes.indexOf(type) : 0;
    const m = this.meshes[idx >= 0 ? idx : 0];
    if (!m) return null;
    const len = Math.max(1e-6, m.position.length());
    return [m.position.x / len, m.position.y / len, m.position.z / len];
  }
  dispose(): void { this.clearActive(); this.sharedQuad.dispose(); }
}
