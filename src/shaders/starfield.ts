import * as THREE from 'three';
import type { RelativisticWarpState } from '../render/relativisticWarp';
import type { GalacticSample } from '../types/space';
import { MAG_MAX, MAG_MIN, sampleBlackbody, STAR_FRAG, STAR_VERT } from './starfieldShader';

const STAR_COUNT = 5000;
const ISO_FRACTION = 0.6;
const MAG_EXPONENT = 0.42;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class InstancedStarfield {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly dirArray = new Float32Array(STAR_COUNT * 3);
  private readonly colorArray = new Float32Array(STAR_COUNT * 3);
  private readonly magArray = new Float32Array(STAR_COUNT);
  private readonly dirAttr = new THREE.InstancedBufferAttribute(this.dirArray, 3);
  private readonly colorAttr = new THREE.InstancedBufferAttribute(this.colorArray, 3);
  private readonly magAttr = new THREE.InstancedBufferAttribute(this.magArray, 1);
  private readonly tangentU = new THREE.Vector3();
  private readonly tangentV = new THREE.Vector3();
  private readonly normalN = new THREE.Vector3();
  private readonly coreD = new THREE.Vector3();
  private readonly coreU = new THREE.Vector3();
  private readonly coreV = new THREE.Vector3();
  private readonly helperAxis = new THREE.Vector3();
  private readonly viewport = new THREE.Vector2(1280, 720);
  private readonly velDir = new THREE.Vector3(0, 0, -1);
  private readonly bhDir = new THREE.Vector3(0, 0, -1);

  constructor(initialSeed = 140308, galNormal?: THREE.Vector3, sample?: GalacticSample) {
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometry.instanceCount = STAR_COUNT;
    this.geometry.setAttribute('aDir', this.dirAttr);
    this.geometry.setAttribute('aColor', this.colorAttr);
    this.geometry.setAttribute('aMag', this.magAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMagLimit: { value: 6.5 }, uExposure: { value: 1.0 }, uViewportSize: { value: this.viewport },
        uFovDeg: { value: 60.0 }, uDpr: { value: 1.0 }, uStarWash: { value: 0.0 },
        uVelDir: { value: this.velDir }, uBeta: { value: 0 }, uInvGamma: { value: 1 },
        uBhActive: { value: 0 }, uBhDir: { value: this.bhDir }, uCosSkyHalf: { value: -1 }, uBlueShift: { value: 0 },
      },
      vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -8;
    this.normalN.set(0.34, 0.82, -0.46).normalize();
    this.rebuild(initialSeed, galNormal ?? this.normalN, sample);
  }

  private buildBasis(n: THREE.Vector3, outU: THREE.Vector3, outV: THREE.Vector3): void {
    this.helperAxis.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0);
    outU.crossVectors(this.helperAxis, n).normalize();
    outV.crossVectors(n, outU).normalize();
  }

  private writeDir(i3: number, u: THREE.Vector3, v: THREE.Vector3, n: THREE.Vector3, cu: number, cv: number, cn: number): void {
    this.dirArray[i3] = u.x * cu + v.x * cv + n.x * cn;
    this.dirArray[i3 + 1] = u.y * cu + v.y * cv + n.y * cn;
    this.dirArray[i3 + 2] = u.z * cu + v.z * cv + n.z * cn;
  }

  rebuild(seed: number, galNormal: THREE.Vector3, sample?: GalacticSample): void {
    const rng = mulberry32(seed ^ 0x9e3779b9);
    this.normalN.copy(galNormal);
    if (this.normalN.lengthSq() < 1e-6) this.normalN.set(0, 1, 0);
    this.normalN.normalize();
    this.buildBasis(this.normalN, this.tangentU, this.tangentV);

    if (!sample) {
      this.geometry.instanceCount = STAR_COUNT;
      const isoCount = Math.floor(STAR_COUNT * ISO_FRACTION);
      for (let i = 0; i < STAR_COUNT; i++) {
        const i3 = i * 3;
        if (i < isoCount) {
          const z = rng() * 2 - 1, r = Math.sqrt(Math.max(0, 1 - z * z)), phi = rng() * Math.PI * 2;
          this.dirArray[i3] = r * Math.cos(phi); this.dirArray[i3 + 1] = z; this.dirArray[i3 + 2] = r * Math.sin(phi);
        } else {
          const uLat = rng() * 2 - 1, lat = Math.sign(uLat) * Math.pow(Math.abs(uLat), 2.4) * 0.42;
          const r = Math.sqrt(Math.max(0, 1 - lat * lat)), phi = rng() * Math.PI * 2;
          this.writeDir(i3, this.tangentU, this.tangentV, this.normalN, r * Math.cos(phi), r * Math.sin(phi), lat);
        }
        this.magArray[i] = MAG_MIN + (MAG_MAX - MAG_MIN) * Math.pow(rng(), MAG_EXPONENT);
        sampleBlackbody(Math.pow(rng(), 1.15), this.colorArray, i3);
      }
    } else {
      const vf = Math.max(0, Math.min(1, sample.voidFactor));
      const cd = Math.max(0, Math.min(1, sample.coreDensity));
      const dd = Math.max(0, Math.min(1, sample.diskDensity));
      const activeCount = Math.max(120, Math.floor(STAR_COUNT * (1 - 0.86 * vf)));
      this.geometry.instanceCount = activeCount;

      this.coreD.set(sample.coreDir.x, sample.coreDir.y, sample.coreDir.z);
      if (this.coreD.lengthSq() < 1e-6) this.coreD.set(0, 0, -1);
      this.coreD.normalize();
      this.buildBasis(this.coreD, this.coreU, this.coreV);

      const coreEnd = Math.floor(activeCount * Math.min(0.64, cd * 0.58 * (1 - vf)));
      const diskEnd = coreEnd + Math.floor(activeCount * Math.min(0.86 - coreEnd / activeCount, (0.34 + 0.48 * dd) * (1 - vf)));
      const diskLatMax = 0.42 - dd * 0.16, diskPow = 2.4 + dd * 1.4;
      const coreAz = Math.atan2(this.coreD.dot(this.tangentV), this.coreD.dot(this.tangentU));

      for (let i = 0; i < activeCount; i++) {
        const i3 = i * 3;
        let magBias = vf * 1.45, warmMix = 0;
        if (i < coreEnd) {
          const ang = Math.pow(rng(), 1.75) * (0.32 + (1 - cd) * 0.85), sa = Math.sin(ang), phi = rng() * Math.PI * 2;
          this.writeDir(i3, this.coreU, this.coreV, this.coreD, sa * Math.cos(phi), sa * Math.sin(phi), Math.cos(ang));
          magBias = -0.35 * cd; warmMix = cd * 0.52;
        } else if (i < diskEnd) {
          const uLat = rng() * 2 - 1, lat = Math.sign(uLat) * Math.pow(Math.abs(uLat), diskPow) * diskLatMax;
          const r = Math.sqrt(Math.max(0, 1 - lat * lat)), uPhi = rng() * 2 - 1;
          const phi = rng() < 0.35 + cd * 0.35 ? coreAz + Math.sign(uPhi) * Math.pow(Math.abs(uPhi), 1.6) * Math.PI : rng() * Math.PI * 2;
          this.writeDir(i3, this.tangentU, this.tangentV, this.normalN, r * Math.cos(phi), r * Math.sin(phi), lat);
          warmMix = cd * 0.22;
        } else {
          const z = rng() * 2 - 1, r = Math.sqrt(Math.max(0, 1 - z * z)), phi = rng() * Math.PI * 2;
          this.dirArray[i3] = r * Math.cos(phi); this.dirArray[i3 + 1] = z; this.dirArray[i3 + 2] = r * Math.sin(phi);
        }
        const rawMag = MAG_MIN + (MAG_MAX - MAG_MIN) * Math.pow(rng(), MAG_EXPONENT) + magBias;
        this.magArray[i] = Math.max(MAG_MIN, Math.min(MAG_MAX, rawMag));
        sampleBlackbody(Math.pow(rng(), 1.15 + warmMix * 0.55), this.colorArray, i3);
        if (warmMix > 0.01) {
          this.colorArray[i3] += (1.0 - this.colorArray[i3]) * warmMix;
          this.colorArray[i3 + 1] += (0.80 - this.colorArray[i3 + 1]) * warmMix;
          this.colorArray[i3 + 2] += (0.50 - this.colorArray[i3 + 2]) * warmMix;
        }
      }
    }
    this.dirAttr.needsUpdate = true; this.colorAttr.needsUpdate = true; this.magAttr.needsUpdate = true;
  }

  setGlare(magLimit: number, exposure: number, viewportW: number, viewportH: number, fovDeg: number, dpr = 1.0): void {
    this.material.uniforms.uMagLimit.value = magLimit;
    this.material.uniforms.uExposure.value = exposure;
    this.viewport.set(Math.max(1, viewportW), Math.max(1, viewportH));
    this.material.uniforms.uFovDeg.value = fovDeg;
    this.material.uniforms.uDpr.value = Math.max(1.0, Math.min(2.5, dpr));
  }

  setStarWash(wash: number): void { this.material.uniforms.uStarWash.value = Math.max(0, Math.min(1, wash)); }

  setWarp(warp: RelativisticWarpState): void {
    const u = this.material.uniforms;
    this.velDir.set(warp.velDirX, warp.velDirY, warp.velDirZ);
    u.uBeta.value = warp.betaVis; u.uInvGamma.value = warp.invGammaVis;
    u.uBhActive.value = warp.bhActive; this.bhDir.set(warp.bhDirX, warp.bhDirY, warp.bhDirZ);
    u.uCosSkyHalf.value = warp.cosSkyHalf; u.uBlueShift.value = warp.blueShift;
  }

  dispose(): void { this.geometry.dispose(); this.material.dispose(); }
}
