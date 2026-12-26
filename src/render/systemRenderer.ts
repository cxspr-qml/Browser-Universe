import * as THREE from 'three';
import { createCoronaSpriteMaterial, createProminenceMaterial, createStarSurfaceMaterial } from '../shaders/starShaders';
import { createAccretionDiscMaterial, createAntiAliasedRingMaterial, createBlackHoleCoreMaterial, createDualPlanetMaterial } from '../shaders/systemShaders';
import { BELT_MAX_DESKTOP, BELT_MAX_MOBILE } from '../sim/constants';
import { smoothstep } from '../sim/math';
import type { BlackHoleBody, MoonBody, PlanetBody, StarBody, StarSystem, Vec3d } from '../types/space';
import { createAsteroidGeometry, createAsteroidMaterial } from './asteroidField';
import { createAtmosphereMaterial } from './atmosphereShader';
import { FrostBelt } from './frostBelt';
import { compressWorldToCamera, type CompressedPoint } from './horizonCompress';

const BH_LIGHT_FALLBACK: [number, number, number] = [1.0, 0.78, 0.48];
const ZERO_LIGHT: [number, number, number] = [0, 0, 0];

interface StarNode {
  body: StarBody; group: THREE.Group; surface: THREE.Mesh;
  surfaceMat: THREE.ShaderMaterial; promMat: THREE.ShaderMaterial;
  coronaInner: THREE.Mesh; coronaOuter: THREE.Mesh;
}
interface MoonNode { body: MoonBody; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; }
interface PlanetNode {
  body: PlanetBody; group: THREE.Group; surface: THREE.Mesh;
  mat: THREE.ShaderMaterial; atmoMat: THREE.ShaderMaterial;
  ringMat: THREE.ShaderMaterial | null; moons: MoonNode[];
}

function writeUnitDir(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, out: THREE.Vector3): void {
  const dx = tx - fx;
  const dy = ty - fy;
  const dz = tz - fz;
  const len = Math.hypot(dx, dy, dz);
  if (len > 1e-4) out.set(dx / len, dy / len, dz / len);
  else out.set(0, 1, 0);
}

export class SystemRenderer {
  readonly root = new THREE.Group();
  private readonly sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly asteroidGeo = createAsteroidGeometry();
  private readonly asteroidMat = createAsteroidMaterial(new THREE.Vector3(0, 1, 0));

  private system: StarSystem | null = null;
  private starNodes: StarNode[] = [];
  private planetNodes: PlanetNode[] = [];
  private bhGroup: THREE.Group | null = null;
  private bhDiscMat: THREE.ShaderMaterial | null = null;
  private belt: FrostBelt | null = null;
  private disposables: { dispose: () => void }[] = [];

  private readonly cp: CompressedPoint = { rx: 0, ry: 0, rz: 0, trueDist: 1, renderDist: 1, scale: 1 };
  private readonly wpA: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly wpB: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly starAWorld: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly starBWorld: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly starADir = new THREE.Vector3(0, 1, 0);
  private readonly starBDir = new THREE.Vector3(0, 1, 0);

  loadSystem(sys: StarSystem, isHighEnd = false): void {
    this.clearSystem();
    this.system = sys;

    for (let i = 0; i < sys.stars.length; i++) {
      const s = sys.stars[i];
      const group = new THREE.Group();
      const surfaceMat = createStarSurfaceMaterial(s);
      const surface = new THREE.Mesh(this.sphereGeo, surfaceMat);
      const promMat = createProminenceMaterial(s);
      const prom = new THREE.Mesh(this.sphereGeo, promMat);
      prom.scale.setScalar(1.07); prom.renderOrder = 1;
      const cInMat = createCoronaSpriteMaterial(s.coreColor, s.coronaColor, 0.28, 0.72);
      const cIn = new THREE.Mesh(this.quadGeo, cInMat);
      cIn.scale.setScalar(3.3); cIn.renderOrder = 2;
      const cOutMat = createCoronaSpriteMaterial(s.coreColor, s.coronaColor, 0.90, 0.44);
      const cOut = new THREE.Mesh(this.quadGeo, cOutMat);
      cOut.scale.setScalar(5.8); cOut.renderOrder = 3;
      group.add(surface, prom, cIn, cOut);
      this.root.add(group);
      this.disposables.push(surfaceMat, promMat, cInMat, cOutMat);
      this.starNodes.push({ body: s, group, surface, surfaceMat, promMat, coronaInner: cIn, coronaOuter: cOut });
    }

    if (sys.blackHole) {
      const bh: BlackHoleBody = sys.blackHole;
      const g = new THREE.Group();
      const coreMat = createBlackHoleCoreMaterial();
      const core = new THREE.Mesh(this.sphereGeo, coreMat);
      core.renderOrder = 1;
      const discGeo = new THREE.RingGeometry(bh.discInnerR / bh.radius, bh.discOuterR / bh.radius, 72, 1);
      const discMat = createAccretionDiscMaterial(bh);
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.rotation.set(Math.PI * 0.5 - bh.tiltX, 0, bh.tiltZ); disc.renderOrder = 2;
      g.add(core, disc);
      this.root.add(g);
      this.bhGroup = g; this.bhDiscMat = discMat;
      this.disposables.push(coreMat, discGeo, discMat);
    }

    for (let i = 0; i < sys.planets.length; i++) {
      const p = sys.planets[i];
      const group = new THREE.Group();
      group.rotation.z = p.axialTilt;
      const mat = createDualPlanetMaterial(p, false);
      const surface = new THREE.Mesh(this.sphereGeo, mat);
      const atmoMat = createAtmosphereMaterial({ atmoColor: p.atmoColor, atmoIntensity: p.atmoIntensity }, this.starADir);
      const atmo = new THREE.Mesh(this.sphereGeo, atmoMat);
      atmo.scale.setScalar(p.kind === 'gas' || p.kind === 'ice' ? 1.065 : 1.075); atmo.renderOrder = 1;
      group.add(surface, atmo);

      let ringMat: THREE.ShaderMaterial | null = null;
      if (p.ring) {
        const ringGeo = new THREE.RingGeometry(p.ring.innerScale, p.ring.outerScale, 72, 1);
        ringMat = createAntiAliasedRingMaterial(p.ring, p.radius);
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.set(p.ring.tiltX, 0, p.ring.tiltZ); ringMesh.renderOrder = 2;
        group.add(ringMesh);
        this.disposables.push(ringGeo, ringMat);
      }

      const moons: MoonNode[] = [];
      for (let m = 0; m < p.moons.length; m++) {
        const mb = p.moons[m];
        const mMat = createDualPlanetMaterial(mb, true);
        const mMesh = new THREE.Mesh(this.sphereGeo, mMat);
        this.root.add(mMesh);
        this.disposables.push(mMat);
        moons.push({ body: mb, mesh: mMesh, mat: mMat });
      }
      this.root.add(group);
      this.disposables.push(mat, atmoMat);
      this.planetNodes.push({ body: p, group, surface, mat, atmoMat, ringMat, moons });
    }

    const beltCount = Math.min(isHighEnd ? BELT_MAX_DESKTOP : BELT_MAX_MOBILE, sys.belt.count);
    this.belt = new FrostBelt(sys.belt, this.asteroidGeo, this.asteroidMat, beltCount);
    this.root.add(this.belt.mesh);
    this.disposables.push(this.belt);
  }

  update(
    camX: number, camY: number, camZ: number, camQuat: THREE.Quaternion,
    simTime: number, elapsed: number, dt: number, viewportHeight = 844, fovDeg = 60
  ): void {
    const sys = this.system;
    if (!sys) return;

    this.starAWorld.x = 0; this.starAWorld.y = 0; this.starAWorld.z = 0;
    this.starBWorld.x = 0; this.starBWorld.y = 0; this.starBWorld.z = 0;

    for (let i = 0; i < this.starNodes.length; i++) {
      const sn = this.starNodes[i];
      sn.body.getPosition(simTime, this.wpA);
      if (i === 0) { this.starAWorld.x = this.wpA.x; this.starAWorld.y = this.wpA.y; this.starAWorld.z = this.wpA.z; }
      else if (i === 1) { this.starBWorld.x = this.wpA.x; this.starBWorld.y = this.wpA.y; this.starBWorld.z = this.wpA.z; }
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      sn.group.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      sn.group.scale.setScalar(sn.body.radius * this.cp.scale);
      // Spin photosphere only so corona billboards stay aligned with the camera.
      sn.surface.rotation.y += sn.body.spinSpeed * dt;
      sn.surfaceMat.uniforms.uTime.value = elapsed;
      sn.promMat.uniforms.uTime.value = elapsed;
      sn.coronaInner.quaternion.copy(camQuat);
      sn.coronaOuter.quaternion.copy(camQuat);
    }

    if (sys.blackHole && this.bhGroup && this.bhDiscMat) {
      sys.blackHole.getPosition(simTime, this.wpA);
      this.starAWorld.x = this.wpA.x; this.starAWorld.y = this.wpA.y; this.starAWorld.z = this.wpA.z;
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      this.bhGroup.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      this.bhGroup.scale.setScalar(sys.blackHole.radius * this.cp.scale);
      this.bhDiscMat.uniforms.uTime.value = elapsed;
    }

    const starACol: [number, number, number] = sys.stars[0]?.lightColor ?? BH_LIGHT_FALLBACK;
    const hasStarB = sys.stars.length > 1;
    const starBCol: [number, number, number] = hasStarB ? sys.stars[1].lightColor : ZERO_LIGHT;
    const pxScale = (viewportHeight * 0.5) / Math.max(1e-4, Math.tan((fovDeg * Math.PI) / 360));

    for (let i = 0; i < this.planetNodes.length; i++) {
      const pn = this.planetNodes[i];
      pn.body.getPosition(simTime, this.wpA);
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      const { rx: pRx, ry: pRy, rz: pRz, scale: pScale, trueDist: pDist } = this.cp;

      // Compute light directions in uncompressed float64 space so terminators stay exact at AU scale.
      writeUnitDir(this.wpA.x, this.wpA.y, this.wpA.z, this.starAWorld.x, this.starAWorld.y, this.starAWorld.z, this.starADir);
      if (hasStarB) writeUnitDir(this.wpA.x, this.wpA.y, this.wpA.z, this.starBWorld.x, this.starBWorld.y, this.starBWorld.z, this.starBDir);
      else this.starBDir.set(0, 1, 0);

      pn.group.position.set(pRx, pRy, pRz);
      pn.group.scale.setScalar(pn.body.radius * pScale);
      pn.surface.rotation.y += pn.body.spinSpeed * dt;
      pn.mat.uniforms.uTime.value = elapsed;
      pn.mat.uniforms.uStarADir.value.copy(this.starADir);
      pn.mat.uniforms.uStarAColor.value.setRGB(starACol[0], starACol[1], starACol[2]);
      pn.mat.uniforms.uStarBDir.value.copy(this.starBDir);
      pn.mat.uniforms.uStarBColor.value.setRGB(starBCol[0], starBCol[1], starBCol[2]);

      pn.atmoMat.uniforms.uSunDir.value.copy(this.starADir);
      pn.atmoMat.uniforms.uFade.value = smoothstep(0.5, 1.5, (pn.body.radius / Math.max(1, pDist)) * pxScale);

      if (pn.ringMat) {
        pn.ringMat.uniforms.uPlanetR.value = pn.body.radius * pScale;
        pn.ringMat.uniforms.uPlanetCenter.value.set(pRx, pRy, pRz);
        pn.ringMat.uniforms.uStarADir.value.copy(this.starADir);
        pn.ringMat.uniforms.uStarAColor.value.setRGB(starACol[0], starACol[1], starACol[2]);
        pn.ringMat.uniforms.uStarBDir.value.copy(this.starBDir);
        pn.ringMat.uniforms.uStarBColor.value.setRGB(starBCol[0], starBCol[1], starBCol[2]);
      }

      // Cluster-scale moons with the parent planet's compression factor so they never clip rings or surface.
      for (let m = 0; m < pn.moons.length; m++) {
        const mn = pn.moons[m];
        mn.body.getPosition(simTime, this.wpB);
        mn.mesh.position.set(pRx + (this.wpB.x - this.wpA.x) * pScale, pRy + (this.wpB.y - this.wpA.y) * pScale, pRz + (this.wpB.z - this.wpA.z) * pScale);
        mn.mesh.scale.setScalar(mn.body.radius * pScale);
        mn.mat.uniforms.uStarADir.value.copy(this.starADir);
        mn.mat.uniforms.uStarAColor.value.setRGB(starACol[0], starACol[1], starACol[2]);
        mn.mat.uniforms.uStarBDir.value.copy(this.starBDir);
        mn.mat.uniforms.uStarBColor.value.setRGB(starBCol[0], starBCol[1], starBCol[2]);
      }
    }

    if (this.belt) this.belt.update(camX, camY, camZ, simTime, starACol);
  }

  clearSystem(): void {
    while (this.root.children.length > 0) this.root.remove(this.root.children[0]);
    for (let i = 0; i < this.disposables.length; i++) this.disposables[i].dispose();
    this.disposables = []; this.starNodes = []; this.planetNodes = [];
    this.bhGroup = null; this.bhDiscMat = null; this.belt = null; this.system = null;
  }

  dispose(): void {
    this.clearSystem();
    this.sphereGeo.dispose(); this.quadGeo.dispose();
    this.asteroidGeo.dispose(); this.asteroidMat.dispose();
  }
}
