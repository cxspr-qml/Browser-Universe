import * as THREE from 'three';
import { AnalyticStarQuad } from '../shaders/analyticStar';
import { createGranulationTexture } from '../shaders/granulationTex';
import { createCoronalVeilMaterial, createProminenceMaterial, createStarSurfaceMaterial } from '../shaders/starShaders';
import { createAccretionDiscMaterial, createAntiAliasedRingMaterial, createBlackHoleCoreMaterial, createDualPlanetMaterial } from '../shaders/systemShaders';
import { BELT_MAX_DESKTOP, BELT_MAX_MOBILE } from '../sim/constants';
import { smoothstep } from '../sim/math';
import type { MoonBody, PlanetBody, StarBody, StarSystem, Vec3d } from '../types/space';
import { createAsteroidGeometry, createAsteroidMaterial } from './asteroidField';
import { createAtmosphereMaterial } from './atmosphereShader';
import { FrostBelt } from './frostBelt';
import { compressWorldToCamera, type CompressedPoint } from './horizonCompress';
import { PlanetGlints } from './planetGlints';
import { aberrateDirFwd, type RelativisticWarpState } from './relativisticWarp';

const BH_LIGHT_FALLBACK: [number, number, number] = [1.0, 0.78, 0.48];
const ZERO_LIGHT: [number, number, number] = [0, 0, 0];
const NEAR_ANG_SIN = 0.061; // sin(3.5 deg): upgrade only the single hero body above this angular radius.

export interface CruisePinpoint { rx: number; ry: number; rz: number; r: number; g: number; b: number; }
export interface InterstellarRenderState { hideSystem: boolean; expandPos: number; expandScale: number; cruiseOrigin?: CruisePinpoint; cruiseTarget?: CruisePinpoint; }
interface StarNode { body: StarBody; group: THREE.Group; surface: THREE.Mesh; prom: THREE.Mesh; surfaceMat: THREE.ShaderMaterial; promMat: THREE.ShaderMaterial; veil: THREE.Mesh; veilMat: THREE.ShaderMaterial; }
interface MoonNode { body: MoonBody; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; }
interface PlanetNode { body: PlanetBody; group: THREE.Group; surface: THREE.Mesh; mat: THREE.ShaderMaterial; atmoMat: THREE.ShaderMaterial; ringMat: THREE.ShaderMaterial | null; moons: MoonNode[]; }

function writeUnitDir(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, out: THREE.Vector3): void {
  const dx = tx - fx, dy = ty - fy, dz = tz - fz, len = Math.hypot(dx, dy, dz);
  if (len > 1e-4) out.set(dx / len, dy / len, dz / len); else out.set(0, 1, 0);
}
function applyStarLight(u: Record<string, THREE.IUniform>, dA: THREE.Vector3, cA: [number, number, number], dB: THREE.Vector3, cB: [number, number, number]): void {
  u.uStarADir.value.copy(dA); u.uStarAColor.value.setRGB(cA[0], cA[1], cA[2]); u.uStarBDir.value.copy(dB); u.uStarBColor.value.setRGB(cB[0], cB[1], cB[2]);
}
function applyWarpExpand(cp: CompressedPoint, warp: RelativisticWarpState | undefined, skip: boolean, abDir: Vec3d, ePos: number, oX: number, oY: number, oZ: number): number {
  let tp = 1;
  if (!skip && warp && warp.betaVis > 0.001) {
    const dFac = aberrateDirFwd(cp.rx, cp.ry, cp.rz, warp, abDir);
    cp.rx = abDir.x * cp.renderDist; cp.ry = abDir.y * cp.renderDist; cp.rz = abDir.z * cp.renderDist;
    tp = Math.min(2.5, Math.max(0.25, 1 / Math.max(0.2, dFac)));
  }
  if (ePos < 0.999) { cp.rx = oX + (cp.rx - oX) * ePos; cp.ry = oY + (cp.ry - oY) * ePos; cp.rz = oZ + (cp.rz - oZ) * ePos; }
  return tp;
}

export class SystemRenderer {
  readonly root = new THREE.Group();
  readonly analyticStar = new AnalyticStarQuad();
  private readonly sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  private nearSphereGeo = new THREE.SphereGeometry(1, 64, 48);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly asteroidGeo = createAsteroidGeometry();
  private readonly asteroidMat = createAsteroidMaterial(new THREE.Vector3(0, 1, 0));
  private readonly glints = new PlanetGlints();
  private nearIsHighEnd = false; private granTex: THREE.DataTexture | null = null; private granIsHighEnd: boolean | null = null;
  private system: StarSystem | null = null; private starNodes: StarNode[] = []; private planetNodes: PlanetNode[] = [];
  private bhGroup: THREE.Group | null = null; private bhDiscMat: THREE.ShaderMaterial | null = null; private belt: FrostBelt | null = null;
  private disposables: { dispose: () => void }[] = []; private activeNearMesh: THREE.Mesh | null = null;
  private exposure = 1.0; private veilStrength = 0.25; private magLimit = 6.5; private nearestStarHR = 999;
  private readonly cp: CompressedPoint = { rx: 0, ry: 0, rz: 0, trueDist: 1, renderDist: 1, scale: 1 };
  private readonly wpA: Vec3d = { x: 0, y: 0, z: 0 }; private readonly wpB: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly starAWorld: Vec3d = { x: 0, y: 0, z: 0 }; private readonly starBWorld: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly abDir: Vec3d = { x: 0, y: 0, z: -1 };
  private readonly starADir = new THREE.Vector3(0, 1, 0); private readonly starBDir = new THREE.Vector3(0, 1, 0); private readonly domStarDir = new THREE.Vector3(0, 0, -1);

  getNearestStarHR(): number { return this.nearestStarHR; }

  private ensureGranTex(isHighEnd: boolean): THREE.DataTexture {
    if (!this.granTex || this.granIsHighEnd !== isHighEnd) {
      this.granTex?.dispose(); this.granTex = createGranulationTexture(isHighEnd);
      this.granIsHighEnd = isHighEnd; this.analyticStar.setTexture(this.granTex);
    }
    return this.granTex;
  }

  loadSystem(sys: StarSystem, isHighEnd = false): void {
    this.clearSystem(); this.system = sys;
    const granTex = this.ensureGranTex(isHighEnd);
    if (isHighEnd !== this.nearIsHighEnd) {
      this.nearSphereGeo.dispose(); this.nearIsHighEnd = isHighEnd;
      this.nearSphereGeo = isHighEnd ? new THREE.SphereGeometry(1, 96, 64) : new THREE.SphereGeometry(1, 64, 48);
    }

    for (let i = 0; i < sys.stars.length; i++) {
      const s = sys.stars[i], group = new THREE.Group();
      const surfaceMat = createStarSurfaceMaterial(s), promMat = createProminenceMaterial(s);
      const veilMat = createCoronalVeilMaterial(s.coreColor, s.coronaColor, this.veilStrength);
      surfaceMat.uniforms.uGranTex.value = granTex; surfaceMat.uniforms.uHasGranTex.value = 1;
      surfaceMat.uniforms.uExposure.value = promMat.uniforms.uExposure.value = veilMat.uniforms.uExposure.value = this.exposure;
      const surface = new THREE.Mesh(this.sphereGeo, surfaceMat);
      const prom = new THREE.Mesh(this.sphereGeo, promMat); prom.scale.setScalar(1.045); prom.renderOrder = 1;
      const veil = new THREE.Mesh(this.quadGeo, veilMat); veil.scale.setScalar(4.8); veil.renderOrder = 2;
      group.add(surface, prom, veil); this.root.add(group); this.disposables.push(surfaceMat, promMat, veilMat);
      this.starNodes.push({ body: s, group, surface, prom, surfaceMat, promMat, veil, veilMat });
    }

    if (sys.blackHole) {
      const bh = sys.blackHole, g = new THREE.Group(), coreMat = createBlackHoleCoreMaterial();
      const core = new THREE.Mesh(this.sphereGeo, coreMat); core.renderOrder = 1;
      const discGeo = new THREE.RingGeometry(bh.discInnerR / bh.radius, bh.discOuterR / bh.radius, 72, 1);
      const discMat = createAccretionDiscMaterial(bh); discMat.uniforms.uExposure.value = this.exposure;
      const disc = new THREE.Mesh(discGeo, discMat); disc.rotation.set(Math.PI * 0.5 - bh.tiltX, 0, bh.tiltZ); disc.renderOrder = 2;
      g.add(core, disc); this.root.add(g); this.bhGroup = g; this.bhDiscMat = discMat;
      this.disposables.push(coreMat, discGeo, discMat);
    }

    for (let i = 0; i < sys.planets.length; i++) {
      const p = sys.planets[i], group = new THREE.Group(); group.rotation.z = p.axialTilt;
      const mat = createDualPlanetMaterial(p, false); mat.uniforms.uExposure.value = this.exposure;
      const surface = new THREE.Mesh(this.sphereGeo, mat);
      const atmoMat = createAtmosphereMaterial({ atmoColor: p.atmoColor, atmoIntensity: p.atmoIntensity }, this.starADir);
      const atmo = new THREE.Mesh(this.sphereGeo, atmoMat);
      atmo.scale.setScalar(p.kind === 'gas' || p.kind === 'ice' ? 1.065 : 1.075); atmo.renderOrder = 1;
      group.add(surface, atmo);
      let ringMat: THREE.ShaderMaterial | null = null;
      if (p.ring) {
        const ringGeo = new THREE.RingGeometry(p.ring.innerScale, p.ring.outerScale, 72, 1);
        ringMat = createAntiAliasedRingMaterial(p.ring, p.radius); ringMat.uniforms.uExposure.value = this.exposure;
        const ringMesh = new THREE.Mesh(ringGeo, ringMat); ringMesh.rotation.set(p.ring.tiltX, 0, p.ring.tiltZ); ringMesh.renderOrder = 2;
        group.add(ringMesh); this.disposables.push(ringGeo, ringMat);
      }
      const moons: MoonNode[] = [];
      for (let m = 0; m < p.moons.length; m++) {
        const mb = p.moons[m], mMat = createDualPlanetMaterial(mb, true); mMat.uniforms.uExposure.value = this.exposure;
        const mMesh = new THREE.Mesh(this.sphereGeo, mMat); this.root.add(mMesh); this.disposables.push(mMat);
        moons.push({ body: mb, mesh: mMesh, mat: mMat });
      }
      this.root.add(group); this.disposables.push(mat, atmoMat);
      this.planetNodes.push({ body: p, group, surface, mat, atmoMat, ringMat, moons });
    }
    this.glints.init(Math.max(2, sys.planets.length)); this.root.add(this.glints.points);
    this.analyticStar.setVisible(sys.stars.length > 0);
    const beltCount = Math.min(isHighEnd ? BELT_MAX_DESKTOP : BELT_MAX_MOBILE, sys.belt.count);
    this.belt = new FrostBelt(sys.belt, this.asteroidGeo, this.asteroidMat, beltCount);
    this.root.add(this.belt.mesh); this.disposables.push(this.belt);
  }

  setExposure(exposure: number, veilStrength: number, magLimit: number): void {
    this.exposure = exposure; this.veilStrength = veilStrength; this.magLimit = magLimit;
    const starExp = 1.0 + (1.0 - Math.min(1, exposure)) * 0.55;
    for (let i = 0; i < this.starNodes.length; i++) {
      const sn = this.starNodes[i]; sn.veilMat.uniforms.uVeilStrength.value = veilStrength;
      sn.surfaceMat.uniforms.uExposure.value = sn.promMat.uniforms.uExposure.value = sn.veilMat.uniforms.uExposure.value = starExp;
    }
    if (this.bhDiscMat) this.bhDiscMat.uniforms.uExposure.value = exposure;
    for (let i = 0; i < this.planetNodes.length; i++) {
      const pn = this.planetNodes[i]; pn.mat.uniforms.uExposure.value = exposure;
      if (pn.ringMat) pn.ringMat.uniforms.uExposure.value = exposure;
      for (let m = 0; m < pn.moons.length; m++) pn.moons[m].mat.uniforms.uExposure.value = exposure;
    }
  }
  private renderCruise(interstellar: InterstellarRenderState): void {
    for (let i = 0; i < this.starNodes.length; i++) this.starNodes[i].group.visible = false;
    for (let i = 0; i < this.planetNodes.length; i++) {
      const pn = this.planetNodes[i]; pn.group.visible = false;
      for (let m = 0; m < pn.moons.length; m++) pn.moons[m].mesh.visible = false;
    }
    if (this.bhGroup) this.bhGroup.visible = false; if (this.belt) this.belt.mesh.visible = false;
    this.analyticStar.setVisible(false); this.nearestStarHR = 999;
    let gc = 0; const o = interstellar.cruiseOrigin, t = interstellar.cruiseTarget;
    if (o) this.glints.setGlint(gc++, o.rx, o.ry, o.rz, o.r, o.g, o.b, 4.0, 0.72);
    if (t) this.glints.setGlint(gc++, t.rx, t.ry, t.rz, t.r, t.g, t.b, 6.2, 0.98);
    this.glints.finalize(gc, 1.0);
  }

  update(
    camX: number, camY: number, camZ: number, camQuat: THREE.Quaternion,
    simTime: number, elapsed: number, dt: number, viewportHeight = 844, fovDeg = 60, aspect = 1,
    warp?: RelativisticWarpState, interstellar?: InterstellarRenderState
  ): void {
    const sys = this.system; if (!sys) return;
    if (interstellar?.hideSystem) { this.renderCruise(interstellar); return; }
    const ePos = interstellar ? interstellar.expandPos : 1, eScale = interstellar ? interstellar.expandScale : 1;
    const expanding = ePos < 0.999 || eScale < 0.999;
    let origRx = 0, origRy = 0, origRz = 0;
    if (ePos < 0.999) {
      compressWorldToCamera(0, 0, 0, camX, camY, camZ, this.cp);
      applyWarpExpand(this.cp, warp, false, this.abDir, 1, 0, 0, 0);
      origRx = this.cp.rx; origRy = this.cp.ry; origRz = this.cp.rz;
    }
    const tWrap = elapsed % 1000, starExp = 1.0 + (1.0 - Math.min(1, this.exposure)) * 0.55;
    this.starAWorld.x = this.starAWorld.y = this.starAWorld.z = this.starBWorld.x = this.starBWorld.y = this.starBWorld.z = 0;
    let bestNearMesh: THREE.Mesh | null = null, bestAng = NEAR_ANG_SIN;
    let domIdx = -1, domHR = 999, domDist = 1, domX = 0, domY = 0, domZ = 0;

    for (let i = 0; i < this.starNodes.length; i++) {
      const sn = this.starNodes[i]; sn.body.getPosition(simTime, this.wpA);
      if (i === 0) { this.starAWorld.x = this.wpA.x; this.starAWorld.y = this.wpA.y; this.starAWorld.z = this.wpA.z; }
      else if (i === 1) { this.starBWorld.x = this.wpA.x; this.starBWorld.y = this.wpA.y; this.starBWorld.z = this.wpA.z; }
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      const sDist = Math.max(1, this.cp.trueDist), sAng = sn.body.radius / sDist;
      const hR = Math.max(0, (sDist - sn.body.radius) / Math.max(1, sn.body.radius));
      if (hR < domHR) { domIdx = i; domHR = hR; domDist = sDist; domX = this.wpA.x; domY = this.wpA.y; domZ = this.wpA.z; }
      if (sAng > bestAng) { bestAng = sAng; bestNearMesh = sn.surface; }
      const sTp = applyWarpExpand(this.cp, warp, hR < 0.8, this.abDir, ePos, origRx, origRy, origRz);
      sn.group.visible = eScale > 0.001;
      sn.group.position.set(this.cp.rx, this.cp.ry, this.cp.rz); sn.group.scale.setScalar(sn.body.radius * this.cp.scale * sTp * eScale);
      sn.surface.rotation.y += sn.body.spinSpeed * dt; sn.surfaceMat.uniforms.uTime.value = tWrap;
      sn.surfaceMat.uniforms.uAltBlend.value = 1 - smoothstep(0.55, 6.0, hR);
      const shellFade = smoothstep(0.18, 0.45, hR), veilFade = smoothstep(0.08, 0.35, hR);
      sn.promMat.uniforms.uTime.value = tWrap; sn.promMat.uniforms.uShellFade.value = shellFade;
      sn.prom.visible = shellFade > 0.002; sn.veil.quaternion.copy(camQuat);
      sn.veil.visible = veilFade > 0.002; sn.veilMat.uniforms.uVeilStrength.value = this.veilStrength * veilFade;
    }

    this.nearestStarHR = domHR;
    const closeOcclude = !expanding && domIdx >= 0 && domHR < 0.8;
    if (domIdx >= 0 && !expanding) {
      const dom = this.starNodes[domIdx].body, blend = 1 - smoothstep(0.65, 0.85, domHR);
      writeUnitDir(camX, camY, camZ, domX, domY, domZ, this.domStarDir);
      this.analyticStar.update(camX, camY, camZ, camQuat, fovDeg, aspect, domX, domY, domZ, dom.radius, dom.cls, dom.isGiant, dom.coreColor, dom.coronaColor, dom.seed, tWrap, starExp, blend);
      for (let i = 0; i < this.starNodes.length; i++) this.starNodes[i].surface.visible = i !== domIdx || domHR > 0.65;
    } else {
      this.analyticStar.setVisible(false);
      for (let i = 0; i < this.starNodes.length; i++) this.starNodes[i].surface.visible = eScale > 0.001;
    }

    if (sys.blackHole && this.bhGroup && this.bhDiscMat) {
      sys.blackHole.getPosition(simTime, this.wpA);
      this.starAWorld.x = this.wpA.x; this.starAWorld.y = this.wpA.y; this.starAWorld.z = this.wpA.z;
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      const bhTp = applyWarpExpand(this.cp, warp, this.cp.trueDist < sys.blackHole.radius * 3.5, this.abDir, ePos, origRx, origRy, origRz);
      this.bhGroup.visible = eScale > 0.001; this.bhGroup.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      this.bhGroup.scale.setScalar(sys.blackHole.radius * this.cp.scale * bhTp * eScale); this.bhDiscMat.uniforms.uTime.value = tWrap;
    }

    const starACol: [number, number, number] = sys.stars[0]?.lightColor ?? BH_LIGHT_FALLBACK;
    const hasStarB = sys.stars.length > 1, starBCol: [number, number, number] = hasStarB ? sys.stars[1].lightColor : ZERO_LIGHT;
    const pxScale = (viewportHeight * 0.5) / Math.max(1e-4, Math.tan((fovDeg * Math.PI) / 360));
    let glintCount = 0;

    for (let i = 0; i < this.planetNodes.length; i++) {
      const pn = this.planetNodes[i]; pn.body.getPosition(simTime, this.wpA);
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      const pDist = this.cp.trueDist, pScale = this.cp.scale;
      const behindCloseStar = closeOcclude && pDist > domDist &&
        ((this.wpA.x - camX) * this.domStarDir.x + (this.wpA.y - camY) * this.domStarDir.y + (this.wpA.z - camZ) * this.domStarDir.z) > 0;
      pn.group.visible = !behindCloseStar && eScale > 0.001;
      if (behindCloseStar) { for (let m = 0; m < pn.moons.length; m++) pn.moons[m].mesh.visible = false; continue; }

      const pTp = applyWarpExpand(this.cp, warp, pDist < pn.body.radius * 3.5, this.abDir, ePos, origRx, origRy, origRz);
      const pRx = this.cp.rx, pRy = this.cp.ry, pRz = this.cp.rz;
      const pEffScale = pScale * pTp * eScale, pAng = (pn.body.radius * pTp * eScale) / Math.max(1, pDist);
      if (pAng > bestAng || (pDist <= pn.body.soiRadius && bestNearMesh !== pn.surface && pAng > bestAng * 0.5)) {
        bestAng = Math.max(bestAng, pAng); bestNearMesh = pn.surface;
      }
      writeUnitDir(this.wpA.x, this.wpA.y, this.wpA.z, this.starAWorld.x, this.starAWorld.y, this.starAWorld.z, this.starADir);
      if (hasStarB) writeUnitDir(this.wpA.x, this.wpA.y, this.wpA.z, this.starBWorld.x, this.starBWorld.y, this.starBWorld.z, this.starBDir);
      else this.starBDir.set(0, 1, 0);

      pn.group.position.set(pRx, pRy, pRz); pn.group.scale.setScalar(pn.body.radius * pEffScale);
      pn.surface.rotation.y += pn.body.spinSpeed * dt; pn.mat.uniforms.uTime.value = tWrap;
      applyStarLight(pn.mat.uniforms, this.starADir, starACol, this.starBDir, starBCol);
      pn.atmoMat.uniforms.uSunDir.value.copy(this.starADir); pn.atmoMat.uniforms.uFade.value = smoothstep(0.5, 1.5, pAng * pxScale);

      const angDiamPx = pAng * 2 * pxScale;
      if (angDiamPx < 2.2) {
        const invR = 1 / Math.max(1e-4, Math.hypot(pRx, pRy, pRz));
        const phase = Math.max(0.14, 0.5 - 0.5 * (this.starADir.x * pRx + this.starADir.y * pRy + this.starADir.z * pRz) * invR);
        const fade = 1 - smoothstep(1.0, 2.2, angDiamPx), c = pn.body.primaryColor;
        this.glints.setGlint(glintCount++, pRx, pRy, pRz,
          Math.min(1, c[0] * (0.65 + 0.55 * starACol[0])), Math.min(1, c[1] * (0.65 + 0.55 * starACol[1])),
          Math.min(1, c[2] * (0.65 + 0.55 * starACol[2])), 2.0 + 1.8 * phase, fade * phase * 0.92);
      }
      if (pn.ringMat) {
        pn.ringMat.uniforms.uPlanetR.value = pn.body.radius * pEffScale;
        pn.ringMat.uniforms.uPlanetCenter.value.set(pRx, pRy, pRz);
        applyStarLight(pn.ringMat.uniforms, this.starADir, starACol, this.starBDir, starBCol);
      }
      const mOffScale = pScale * pTp * ePos;
      for (let m = 0; m < pn.moons.length; m++) {
        const mn = pn.moons[m]; mn.mesh.visible = eScale > 0.001; mn.body.getPosition(simTime, this.wpB);
        mn.mesh.position.set(pRx + (this.wpB.x - this.wpA.x) * mOffScale, pRy + (this.wpB.y - this.wpA.y) * mOffScale, pRz + (this.wpB.z - this.wpA.z) * mOffScale);
        mn.mesh.scale.setScalar(mn.body.radius * pEffScale);
        applyStarLight(mn.mat.uniforms, this.starADir, starACol, this.starBDir, starBCol);
      }
    }
    if (this.activeNearMesh !== bestNearMesh) {
      if (this.activeNearMesh) this.activeNearMesh.geometry = this.sphereGeo;
      if (bestNearMesh) bestNearMesh.geometry = this.nearSphereGeo;
      this.activeNearMesh = bestNearMesh;
    }
    this.glints.finalize(glintCount, smoothstep(0.6, 5.2, this.magLimit));
    if (this.belt) { this.belt.mesh.visible = ePos >= 0.95; if (this.belt.mesh.visible) this.belt.update(camX, camY, camZ, simTime, starACol); }
  }
  clearSystem(): void {
    if (this.activeNearMesh) { this.activeNearMesh.geometry = this.sphereGeo; this.activeNearMesh = null; }
    while (this.root.children.length > 0) this.root.remove(this.root.children[0]);
    for (let i = 0; i < this.disposables.length; i++) this.disposables[i].dispose();
    this.analyticStar.setVisible(false); this.nearestStarHR = 999; this.glints.finalize(0, 1);
    this.disposables = []; this.starNodes = []; this.planetNodes = []; this.bhGroup = null; this.bhDiscMat = null; this.belt = null; this.system = null;
  }
  dispose(): void {
    this.clearSystem(); this.analyticStar.dispose(); this.granTex?.dispose(); this.granTex = null;
    this.glints.dispose(); this.sphereGeo.dispose(); this.nearSphereGeo.dispose();
    this.quadGeo.dispose(); this.asteroidGeo.dispose(); this.asteroidMat.dispose();
  }
}
