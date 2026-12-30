import * as THREE from 'three';
import { AnalyticStarQuad } from '../shaders/analyticStar';
import { createGranulationTexture } from '../shaders/granulationTex';
import { StarProminences } from '../shaders/starProminences';
import { BELT_MAX_DESKTOP, BELT_MAX_MOBILE } from '../sim/constants';
import { smoothstep } from '../sim/math';
import type { BhInteriorState, BhVariant, StarSystem, Vec3d } from '../types/space';
import { createAsteroidGeometry, createAsteroidMaterial } from './asteroidField';
import { createBhInteriorRig } from './bhInterior';
import type { BlackHoleNodeRig } from './blackHoleNode';
import { CoreClusterLayer } from './coreClusterLayer';
import { FrostBelt } from './frostBelt';
import { compressWorldToCamera, type CompressedPoint } from './horizonCompress';
import { PlanetGlints } from './planetGlints';
import type { RelativisticWarpState } from './relativisticWarp';
import {
  applyStarLight, applyWarpExpand, buildPlanetNodes, buildStarNodes, buildTieredBhNode,
  hideAllNodes, isBehindStarCone, setNodeExposure, writeUnitDir,
  type CruisePinpoint, type InterstellarRenderState, type PlanetNode, type StarNode,
} from './systemNodes';
import { createWormholePass } from './wormholePass';

export type { CruisePinpoint, InterstellarRenderState };

const BH_LIGHT_FALLBACK: [number, number, number] = [1.0, 0.78, 0.48];
const ZERO_LIGHT: [number, number, number] = [0, 0, 0];
const NEAR_ANG_SIN = 0.061; // sin(3.5 deg): upgrade only the single hero body above this angular radius.
const BELT_BETA_MAX = 0.68;

export class SystemRenderer {
  readonly root = new THREE.Group();
  readonly analyticStar = new AnalyticStarQuad();
  readonly coreCluster = new CoreClusterLayer();
  readonly bhInterior = createBhInteriorRig();
  readonly wormhole = createWormholePass();
  private readonly sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  private nearSphereGeo = new THREE.SphereGeometry(1, 64, 48);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly asteroidGeo = createAsteroidGeometry();
  private readonly asteroidMat = createAsteroidMaterial(new THREE.Vector3(0, 1, 0));
  private readonly glints = new PlanetGlints();
  private readonly prominences = new StarProminences();
  private nearIsHighEnd = false; private granTex: THREE.DataTexture | null = null;
  private system: StarSystem | null = null; private starNodes: StarNode[] = []; private planetNodes: PlanetNode[] = [];
  private bhRig: BlackHoleNodeRig | null = null; private belt: FrostBelt | null = null;
  private disposables: { dispose: () => void }[] = []; private activeNearMesh: THREE.Mesh | null = null;
  private exposure = 1.0; private veilStrength = 0.25; private magLimit = 6.5; private nearestStarHR = 999; private promStarIdx = -1;
  private readonly cp: CompressedPoint = { rx: 0, ry: 0, rz: 0, trueDist: 1, renderDist: 1, scale: 1 };
  private readonly wpA: Vec3d = { x: 0, y: 0, z: 0 }; private readonly wpB: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly starAWorld: Vec3d = { x: 0, y: 0, z: 0 }; private readonly starBWorld: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly abDir: Vec3d = { x: 0, y: 0, z: -1 }; private readonly whCamLocal = new THREE.Vector3();
  private readonly starADir = new THREE.Vector3(0, 1, 0); private readonly starBDir = new THREE.Vector3(0, 1, 0); private readonly domStarDir = new THREE.Vector3(0, 0, -1);

  getNearestStarHR(): number { return this.nearestStarHR; }
  getBelt(): FrostBelt | null { return this.belt; }

  private ensureGranTex(isHighEnd: boolean): THREE.DataTexture {
    if (!this.granTex) {
      this.granTex = createGranulationTexture(isHighEnd);
      this.analyticStar.setTexture(this.granTex);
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
    this.starNodes = buildStarNodes(sys.stars, this.sphereGeo, this.quadGeo, granTex, this.veilStrength, this.exposure, this.root, this.disposables);
    if (sys.blackHole) this.bhRig = buildTieredBhNode(sys.blackHole, sys.badge, this.sphereGeo, this.exposure, this.root);
    this.planetNodes = buildPlanetNodes(sys.planets, this.sphereGeo, this.starADir, this.exposure, this.root, this.disposables);
    this.glints.init(Math.max(2, sys.planets.length)); this.root.add(this.glints.points);
    this.analyticStar.setVisible(sys.stars.length > 0);
    this.root.add(this.prominences.group);
    if (sys.stars.length > 0) {
      const s0 = sys.stars[0];
      this.promStarIdx = 0;
      this.prominences.configure(s0.radius, s0.seed, s0.coreColor, s0.coronaColor, s0.cls, s0.isGiant);
      this.prominences.setVisible(true);
    } else {
      this.promStarIdx = -1;
      this.prominences.setVisible(false);
    }
    const beltCount = Math.min(isHighEnd ? BELT_MAX_DESKTOP : BELT_MAX_MOBILE, sys.belt.count);
    this.belt = new FrostBelt(sys.belt, this.asteroidGeo, this.asteroidMat, beltCount);
    this.root.add(this.belt.mesh); this.disposables.push(this.belt);
    this.coreCluster.loadSystem(sys); this.root.add(this.coreCluster.group);
  }

  setBhVariant(variant: BhVariant): void {
    const sys = this.system; if (!sys?.blackHole) return;
    if (this.bhRig) { this.root.remove(this.bhRig.group); this.bhRig.dispose(); this.bhRig = null; }
    this.bhRig = buildTieredBhNode(sys.blackHole, sys.badge, this.sphereGeo, this.exposure, this.root, variant);
  }

  setExposure(exposure: number, veilStrength: number, magLimit: number): void {
    this.exposure = exposure; this.veilStrength = veilStrength; this.magLimit = magLimit;
    setNodeExposure(this.starNodes, null, this.planetNodes, exposure, veilStrength);
  }

  private hideExterior(): void {
    hideAllNodes(this.starNodes, this.planetNodes, this.bhRig?.group ?? null);
    if (this.belt) this.belt.mesh.visible = false;
    this.coreCluster.group.visible = false;
    this.analyticStar.setVisible(false); this.prominences.setVisible(false); this.nearestStarHR = 999;
    this.wormhole.update(0, this.exposure, null);
  }

  private renderCruise(interstellar: InterstellarRenderState): void {
    this.hideExterior();
    let gc = 0; const o = interstellar.cruiseOrigin, t = interstellar.cruiseTarget;
    if (o) this.glints.setGlint(gc++, o.rx, o.ry, o.rz, o.r, o.g, o.b, 4.0, 0.72);
    if (t) this.glints.setGlint(gc++, t.rx, t.ry, t.rz, t.r, t.g, t.b, 6.2, 0.98);
    this.glints.finalize(gc, 1.0);
  }

  update(
    camX: number, camY: number, camZ: number, camQuat: THREE.Quaternion,
    simTime: number, elapsed: number, dt: number, viewportHeight = 844, fovDeg = 60, aspect = 1,
    warp?: RelativisticWarpState, interstellar?: InterstellarRenderState, bhInteriorState?: BhInteriorState
  ): void {
    const sys = this.system; if (!sys) return;
    const tWrap = elapsed % 1000, intBlend = bhInteriorState?.blend01 ?? 0;
    this.bhInterior.update(tWrap, this.exposure, bhInteriorState, intBlend);
    if (intBlend >= 0.99) { this.hideExterior(); this.glints.finalize(0, 1); return; }
    if (interstellar?.hideSystem) { this.renderCruise(interstellar); return; }
    const ePos = interstellar ? interstellar.expandPos : 1, eScale = interstellar ? interstellar.expandScale : 1;
    const expanding = ePos < 0.999 || eScale < 0.999;
    let origRx = 0, origRy = 0, origRz = 0;
    if (ePos < 0.999) {
      compressWorldToCamera(0, 0, 0, camX, camY, camZ, this.cp);
      applyWarpExpand(this.cp, warp, false, this.abDir, 1, 0, 0, 0);
      origRx = this.cp.rx; origRy = this.cp.ry; origRz = this.cp.rz;
    }
    const starExp = 1.0 + (1.0 - Math.min(1, this.exposure)) * 0.55;
    this.starAWorld.x = this.starAWorld.y = this.starAWorld.z = this.starBWorld.x = this.starBWorld.y = this.starBWorld.z = 0;
    let bestNearMesh: THREE.Mesh | null = null, bestAng = NEAR_ANG_SIN;
    let domIdx = -1, domHR = 999, domDist = 1, domR = 0, domX = 0, domY = 0, domZ = 0, domEffScale = 0, domRx = 0, domRy = 0, domRz = 0;

    for (let i = 0; i < this.starNodes.length; i++) {
      const sn = this.starNodes[i]; sn.body.getPosition(simTime, this.wpA);
      if (i === 0) { this.starAWorld.x = this.wpA.x; this.starAWorld.y = this.wpA.y; this.starAWorld.z = this.wpA.z; }
      else if (i === 1) { this.starBWorld.x = this.wpA.x; this.starBWorld.y = this.wpA.y; this.starBWorld.z = this.wpA.z; }
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      const sDist = Math.max(1, this.cp.trueDist), sAng = sn.body.radius / sDist;
      const hR = Math.max(0, (sDist - sn.body.radius) / Math.max(1, sn.body.radius));
      if (hR < domHR) { domIdx = i; domHR = hR; domDist = sDist; domR = sn.body.radius; domX = this.wpA.x; domY = this.wpA.y; domZ = this.wpA.z; }
      if (sAng > bestAng) { bestAng = sAng; bestNearMesh = sn.surface; }
      const sTp = applyWarpExpand(this.cp, warp, hR < 0.8, this.abDir, ePos, origRx, origRy, origRz);
      const sEffScale = this.cp.scale * sTp * eScale;
      if (i === domIdx) { domEffScale = sEffScale; domRx = this.cp.rx; domRy = this.cp.ry; domRz = this.cp.rz; }
      sn.group.visible = eScale > 0.001;
      sn.group.position.set(this.cp.rx, this.cp.ry, this.cp.rz); sn.group.scale.setScalar(sn.body.radius * sEffScale);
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
    const showProm = domIdx >= 0 && eScale > 0.001 && !expanding && domEffScale > 0;
    if (showProm) {
      const dom = this.starNodes[domIdx].body;
      if (domIdx !== this.promStarIdx) {
        this.promStarIdx = domIdx;
        this.prominences.configure(dom.radius, dom.seed, dom.coreColor, dom.coronaColor, dom.cls, dom.isGiant);
      }
      this.starNodes[domIdx].prom.visible = false;
      this.prominences.setVisible(true);
      this.prominences.update(domRx, domRy, domRz, dom.radius * domEffScale, tWrap, domHR);
    } else {
      this.prominences.setVisible(false);
    }

    if (sys.blackHole && this.bhRig) {
      sys.blackHole.getPosition(simTime, this.wpA);
      this.starAWorld.x = this.wpA.x; this.starAWorld.y = this.wpA.y; this.starAWorld.z = this.wpA.z;
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      const bhTp = applyWarpExpand(this.cp, warp, this.cp.trueDist < sys.blackHole.radius * 3.5, this.abDir, ePos, origRx, origRy, origRz);
      this.bhRig.group.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      this.bhRig.group.scale.setScalar(this.cp.scale * bhTp * eScale);
      const distRatio = eScale > 0.001 ? this.cp.trueDist / Math.max(1, sys.blackHole.radius) : 0;
      this.bhRig.update(tWrap, this.exposure, distRatio);
    }
    if (sys.wormhole && eScale > 0.001) {
      const wh = sys.wormhole;
      compressWorldToCamera(wh.throatPos.x, wh.throatPos.y, wh.throatPos.z, camX, camY, camZ, this.cp);
      const whTp = applyWarpExpand(this.cp, warp, this.cp.trueDist < wh.b0 * 4, this.abDir, ePos, origRx, origRy, origRz);
      this.wormhole.group.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      this.wormhole.group.scale.setScalar(this.cp.scale * whTp * eScale);
      this.whCamLocal.set(camX - wh.throatPos.x, camY - wh.throatPos.y, camZ - wh.throatPos.z);
      this.wormhole.update(tWrap, this.exposure, wh, this.whCamLocal);
    } else {
      this.wormhole.update(tWrap, this.exposure, null);
    }

    const starACol: [number, number, number] = sys.stars[0]?.lightColor ?? BH_LIGHT_FALLBACK;
    const hasStarB = sys.stars.length > 1, starBCol: [number, number, number] = hasStarB ? sys.stars[1].lightColor : ZERO_LIGHT;
    const pxScale = (viewportHeight * 0.5) / Math.max(1e-4, Math.tan((fovDeg * Math.PI) / 360));
    let glintCount = 0;

    for (let i = 0; i < this.planetNodes.length; i++) {
      const pn = this.planetNodes[i]; pn.body.getPosition(simTime, this.wpA);
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      const pDist = this.cp.trueDist, pScale = this.cp.scale;
      const dot = (this.wpA.x - camX) * this.domStarDir.x + (this.wpA.y - camY) * this.domStarDir.y + (this.wpA.z - camZ) * this.domStarDir.z;
      const behindCloseStar = closeOcclude && isBehindStarCone(pDist, domDist, dot, domR);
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
    if (this.belt) {
      const beta = warp?.beta ?? 0;
      this.belt.mesh.visible = ePos >= 0.95 && beta <= BELT_BETA_MAX;
      if (this.belt.mesh.visible) this.belt.update(camX, camY, camZ, simTime, starACol, beta);
    }
    this.coreCluster.update(camX, camY, camZ, simTime, warp, interstellar);
  }

  clearSystem(): void {
    if (this.activeNearMesh) { this.activeNearMesh.geometry = this.sphereGeo; this.activeNearMesh = null; }
    while (this.root.children.length > 0) this.root.remove(this.root.children[0]);
    for (let i = 0; i < this.disposables.length; i++) this.disposables[i].dispose();
    if (this.bhRig) { this.bhRig.dispose(); this.bhRig = null; }
    this.wormhole.update(0, this.exposure, null);
    this.coreCluster.loadSystem(null);
    this.analyticStar.setVisible(false); this.prominences.setVisible(false); this.promStarIdx = -1; this.nearestStarHR = 999; this.glints.finalize(0, 1);
    this.disposables = []; this.starNodes = []; this.planetNodes = []; this.belt = null; this.system = null;
  }

  dispose(): void {
    this.clearSystem(); this.bhInterior.dispose(); this.wormhole.dispose(); this.coreCluster.dispose(); this.analyticStar.dispose(); this.prominences.dispose(); this.granTex?.dispose(); this.granTex = null;
    this.glints.dispose(); this.sphereGeo.dispose(); this.nearSphereGeo.dispose();
    this.quadGeo.dispose(); this.asteroidGeo.dispose(); this.asteroidMat.dispose();
  }
}
