import * as THREE from 'three';
import { AU_TO_U } from '../sim/constants';
import type { PhaseResult } from '../sim/surfacePhase';
import type { PlanetBody } from '../types/space';
import { buildDiveBiomeParams, resolveDiveBiome, type DiveBiomeId } from './stormDiveBiomes';
import {
  CORE_DOME_FRAG, CORE_DOME_VERT, PRECIP_FRAG, PRECIP_VERT,
  STORM_SHELL_FRAG, STORM_SHELL_VERT,
} from './stormDiveShaders';

const FLASH_SLOTS = 4;
const PRECIP_COUNT = 220;
const BOX_SIZE = 44;
const BOX_HALF = BOX_SIZE * 0.5;
const CORE_CULL_DEPTH = 0.82;

const smooth01 = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / Math.max(1e-5, b - a)));
  return t * t * (3 - 2 * t);
};
const wrapMod = (v: number, m: number): number => ((v % m) + m) % m;

function buildPrecipGeometry(): THREE.InstancedBufferGeometry {
  const base = new THREE.OctahedronGeometry(1, 0), geo = new THREE.InstancedBufferGeometry();
  if (base.index) geo.index = base.index;
  geo.setAttribute('position', base.attributes.position); geo.setAttribute('normal', base.attributes.normal);
  const offsets = new Float32Array(PRECIP_COUNT * 3), seeds = new Float32Array(PRECIP_COUNT * 3);
  let r = 0x5f3759df >>> 0;
  const rnd = (): number => ((r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < PRECIP_COUNT; i++) {
    const k = i * 3;
    offsets[k] = rnd() * BOX_SIZE; offsets[k + 1] = rnd() * BOX_SIZE; offsets[k + 2] = rnd() * BOX_SIZE;
    seeds[k] = rnd(); seeds[k + 1] = rnd(); seeds[k + 2] = rnd();
  }
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
  geo.instanceCount = PRECIP_COUNT; base.dispose(); return geo;
}

export class StormDiveRenderer {
  readonly group = new THREE.Group();
  readonly flashVecs: THREE.Vector4[] = [];
  private readonly shellGeo = new THREE.SphereGeometry(1, 24, 16);
  private readonly coreGeo = new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.42);
  private readonly precipGeo: THREE.InstancedBufferGeometry;
  private readonly shellMat: THREE.ShaderMaterial;
  private readonly precipMat: THREE.ShaderMaterial;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly coreMesh: THREE.Mesh;
  private readonly flashAges = new Float32Array(FLASH_SLOTS);
  private readonly flashLives = new Float32Array(FLASH_SLOTS);
  private readonly flashPeaks = new Float32Array(FLASH_SLOTS);
  private readonly shared = {
    uEast: { value: new THREE.Vector3(1, 0, 0) }, uUpDir: { value: new THREE.Vector3(0, 1, 0) },
    uNorth: { value: new THREE.Vector3(0, 0, 1) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uBoltDir: { value: new THREE.Vector3(0, 0, -1) }, uUpperCol: { value: new THREE.Color(0.3, 0.62, 0.88) },
    uStormCol: { value: new THREE.Color(0.06, 0.19, 0.38) }, uAbyssCol: { value: new THREE.Color(0.004, 0.008, 0.024) },
    uBoltCol: { value: new THREE.Color(0.56, 0.9, 1.0) }, uCoreCol: { value: new THREE.Color(0.1, 0.15, 0.22) },
    uCoreFissureCol: { value: new THREE.Color(0.28, 0.72, 1.0) }, uPrecipCol: { value: new THREE.Color(0.84, 0.96, 1.0) },
    uCameraPos: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3(0, -18, 0) },
    uBoxSize: { value: new THREE.Vector3(BOX_SIZE, BOX_SIZE, BOX_SIZE) }, uBoxHalf: { value: new THREE.Vector3(BOX_HALF, BOX_HALF, BOX_HALF) },
    uTime: { value: 0 }, uAtmo: { value: 0 }, uDepth: { value: 0 }, uIsGas: { value: 0 },
    uAtmoInt: { value: 0.7 }, uExtinction: { value: 2.35 }, uAlphaZ: { value: 1.6 },
    uLightning: { value: 0 }, uRedLamp: { value: 0 }, uEmissive: { value: 0 },
    uVirga: { value: 0 }, uPrecipScale: { value: 0.24 }, uPrecipStreak: { value: 2.3 },
  };
  private readonly _fwd = new THREE.Vector3();
  private readonly _ref = new THREE.Vector3();
  private biomeId: DiveBiomeId = 'GAS_MUSHBALL';
  private windTilt = 0.82; private dropSpeed = 18.0; private boltCadence = 1.0;
  private cockpitFlash = 0; private redLamp = 0; private rng = 0x9e3779b9 >>> 0;
  private spawnTimer = 0.45; private lastBodyId = ''; private disposed = false;

  constructor(_isMobile: boolean) {
    for (let i = 0; i < FLASH_SLOTS; i++) this.flashVecs.push(new THREE.Vector4(0, 0, -1, 0));
    const s = this.shared, opts = { transparent: true, depthTest: false, depthWrite: false };
    this.shellMat = new THREE.ShaderMaterial({ ...opts, uniforms: { ...s, uFlash: { value: this.flashVecs } }, vertexShader: STORM_SHELL_VERT, fragmentShader: STORM_SHELL_FRAG, side: THREE.BackSide });
    this.precipGeo = buildPrecipGeometry();
    this.precipMat = new THREE.ShaderMaterial({ ...opts, uniforms: s, vertexShader: PRECIP_VERT, fragmentShader: PRECIP_FRAG });
    this.coreMat = new THREE.ShaderMaterial({ ...opts, uniforms: s, vertexShader: CORE_DOME_VERT, fragmentShader: CORE_DOME_FRAG, side: THREE.FrontSide });
    const shellMesh = new THREE.Mesh(this.shellGeo, this.shellMat), precipMesh = new THREE.Mesh(this.precipGeo, this.precipMat);
    this.coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    shellMesh.frustumCulled = precipMesh.frustumCulled = this.coreMesh.frustumCulled = false;
    shellMesh.renderOrder = -1; this.coreMesh.renderOrder = 1; precipMesh.renderOrder = 2;
    this.coreMesh.visible = false; this.group.add(shellMesh, this.coreMesh, precipMesh); this.group.visible = false;
  }

  private nextRand(): number { return (this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0) / 4294967296; }
  private clearFlashes(): void {
    for (let i = 0; i < FLASH_SLOTS; i++) { this.flashVecs[i].set(0, 0, -1, 0); this.flashAges[i] = this.flashLives[i] = this.flashPeaks[i] = 0; }
    this.cockpitFlash = 0; this.shared.uLightning.value = 0; this.spawnTimer = 0.4;
  }
  isActive(): boolean { return this.group.visible; }
  getCockpitFlash(): number { return this.cockpitFlash; }
  getRedLampIntensity(): number { return this.redLamp; }
  getDiveBiomeId(): DiveBiomeId { return this.biomeId; }

  private applyBiome(body: PlanetBody, starLum: number): void {
    this.lastBodyId = body.id; this.clearFlashes();
    this.biomeId = resolveDiveBiome(body.kind, body.biome, body.semiMajor / AU_TO_U, starLum, body.seed);
    const bp = buildDiveBiomeParams(this.biomeId, body.seed), s = this.shared;
    this.windTilt = bp.windTilt; this.dropSpeed = bp.dropSpeed; this.boltCadence = bp.boltCadence;
    s.uUpperCol.value.setRGB(...bp.upperCol); s.uStormCol.value.setRGB(...bp.stormCol);
    s.uAbyssCol.value.setRGB(...bp.abyssCol); s.uBoltCol.value.setRGB(...bp.boltCol);
    s.uCoreCol.value.setRGB(...bp.coreCol); s.uCoreFissureCol.value.setRGB(...bp.coreFissureCol);
    s.uPrecipCol.value.setRGB(...bp.precipCol);
    s.uExtinction.value = bp.extinction; s.uAlphaZ.value = bp.alphaZ; s.uEmissive.value = bp.emissive;
    s.uVirga.value = bp.virga; s.uPrecipScale.value = bp.precipScale; s.uPrecipStreak.value = bp.precipStreak; s.uAtmoInt.value = body.atmoIntensity;
  }

  update(
    dt: number, elapsed: number, phase: PhaseResult, body: PlanetBody | null,
    camQuat: THREE.Quaternion, sunDir: THREE.Vector3, upDir: THREE.Vector3,
    onThunder?: (delayS: number, intensity: number) => void,
    starLum = 1, camX = 0, camY = 0, camZ = 0
  ): void {
    if (this.disposed) return;
    if (!body || !phase.isGasDive || phase.phase === 'orbit' || phase.atmo01 <= 0.002) {
      if (this.group.visible) this.clearFlashes();
      this.group.visible = false; this.coreMesh.visible = false;
      this.redLamp = 0; this.lastBodyId = ''; return;
    }
    const s = this.shared;
    this.group.visible = true;
    if (body.id !== this.lastBodyId) this.applyBiome(body, starLum);
    s.uUpDir.value.copy(upDir).normalize(); s.uSunDir.value.copy(sunDir).normalize();
    // Right-handed basis (uEast x uUpDir = uNorth) preserves front-face culling on coreDome.
    const useZ = Math.abs(s.uUpDir.value.z) < 0.9;
    this._ref.set(useZ ? 0 : 1, 0, useZ ? 1 : 0);
    s.uEast.value.crossVectors(s.uUpDir.value, this._ref).normalize();
    s.uNorth.value.crossVectors(s.uEast.value, s.uUpDir.value).normalize();
    s.uCameraPos.value.set(wrapMod(camX, BOX_SIZE), wrapMod(camY, BOX_SIZE), wrapMod(camZ, BOX_SIZE));
    s.uVel.value.copy(s.uUpDir.value).multiplyScalar(-this.dropSpeed).addScaledVector(s.uEast.value, this.windTilt * this.dropSpeed);
    s.uTime.value = elapsed % 600; s.uAtmo.value = phase.atmo01;
    s.uDepth.value = phase.depth01; s.uIsGas.value = phase.isGasDive ? 1 : 0;
    this.redLamp = phase.isGasDive ? smooth01(0.32, 0.68, phase.depth01) : 0.55 * smooth01(0.45, 0.90, phase.depth01);
    s.uRedLamp.value = this.redLamp;
    this.coreMesh.visible = phase.isGasDive && phase.depth01 > CORE_CULL_DEPTH;
    const safeDt = Math.min(0.1, Math.max(0, dt));
    let maxW = 0, domIdx = -1;
    for (let i = 0; i < FLASH_SLOTS; i++) {
      const life = this.flashLives[i]; if (life <= 0) continue;
      const age = (this.flashAges[i] += safeDt);
      if (age >= life) { this.flashLives[i] = 0; this.flashVecs[i].w = 0; continue; }
      const u = age / life;
      const w = Math.min(1, this.flashPeaks[i] * (Math.exp(-u * 6.5) + 0.62 * Math.exp(-Math.pow((u - 0.26) * 14.5, 2))));
      this.flashVecs[i].w = w; if (w > maxW) { maxW = w; domIdx = i; }
    }
    this.cockpitFlash = maxW; s.uLightning.value = maxW;
    if (domIdx >= 0) s.uBoltDir.value.set(this.flashVecs[domIdx].x, this.flashVecs[domIdx].y, this.flashVecs[domIdx].z);
    const canStorm = (phase.isGasDive && (phase.phase === 'stormDeck' || phase.phase === 'deepCore'))
      || (!phase.isGasDive && this.biomeId !== 'CRYO_TITAN' && phase.depth01 > 0.45);
    const canAnvil = phase.isGasDive && phase.phase === 'upperAtmo';
    if ((!canStorm && !canAnvil) || (this.spawnTimer -= safeDt) > 0) return;
    this.spawnTimer = (0.42 + this.nextRand() * 1.1) / Math.max(0.12, (canStorm ? 0.55 + 0.9 * phase.storm01 : 0.16) * this.boltCadence);
    let slot = -1;
    for (let i = 0; i < FLASH_SLOTS; i++) if (this.flashLives[i] <= 0) { slot = i; break; }
    if (slot < 0) return;
    this._fwd.set(0, 0, -1).applyQuaternion(camQuat);
    this._fwd.addScaledVector(s.uUpDir.value, -this._fwd.dot(s.uUpDir.value));
    if (this._fwd.lengthSq() < 1e-4) this._fwd.copy(s.uNorth.value); else this._fwd.normalize();
    const yaw = (this.nextRand() - 0.5) * 2.1, elev = -0.2 + this.nextRand() * 0.42;
    this._ref.crossVectors(s.uUpDir.value, this._fwd).normalize();
    const fx = this._fwd.x * Math.cos(yaw) + this._ref.x * Math.sin(yaw) + s.uUpDir.value.x * elev;
    const fy = this._fwd.y * Math.cos(yaw) + this._ref.y * Math.sin(yaw) + s.uUpDir.value.y * elev;
    const fz = this._fwd.z * Math.cos(yaw) + this._ref.z * Math.sin(yaw) + s.uUpDir.value.z * elev;
    const inv = 1 / Math.max(1e-4, Math.hypot(fx, fy, fz));
    const peak = canStorm ? 0.58 + this.nextRand() * 0.42 : 0.30 + this.nextRand() * 0.24;
    this.flashVecs[slot].set(fx * inv, fy * inv, fz * inv, peak);
    this.flashAges[slot] = 0; this.flashLives[slot] = 0.26 + this.nextRand() * 0.32; this.flashPeaks[slot] = peak;
    if (onThunder) onThunder(0.28 + (1 - peak) * 2.4 + this.nextRand() * 0.6, peak);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.group.visible = false;
    this.shellGeo.dispose(); this.coreGeo.dispose(); this.precipGeo.dispose();
    this.shellMat.dispose(); this.precipMat.dispose(); this.coreMat.dispose();
  }
}
