import * as THREE from 'three';
import { createAtmosphereMaterial } from '../engine/shaders/celestialShaders';
import { createCoronaSpriteMaterial, createProminenceMaterial, createStarSurfaceMaterial } from '../shaders/starShaders';
import {
  createAccretionDiscMaterial,
  createAntiAliasedRingMaterial,
  createBlackHoleCoreMaterial,
  createDualPlanetMaterial,
} from '../shaders/systemShaders';
import type { BlackHoleBody, MoonBody, PlanetBody, StarBody, StarSystem, Vec3d } from '../sim/types';
import { createAsteroidGeometry, createAsteroidMaterial } from '../world/asteroidField';
import { FrostBelt } from './frostBelt';
import { compressWorldToCamera, type CompressedPoint } from './horizonCompress';

interface StarNode {
  body: StarBody; group: THREE.Group; surfaceMat: THREE.ShaderMaterial; promMat: THREE.ShaderMaterial;
  coronaInner: THREE.Mesh; coronaOuter: THREE.Mesh;
}
interface MoonNode { body: MoonBody; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; }
interface PlanetNode {
  body: PlanetBody; group: THREE.Group; surface: THREE.Mesh; mat: THREE.ShaderMaterial;
  atmoMat: THREE.ShaderMaterial; ringMat: THREE.ShaderMaterial | null; moons: MoonNode[];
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
  private readonly starAComp = new THREE.Vector3();
  private readonly starBComp = new THREE.Vector3();
  private readonly tmpSpin = new THREE.Quaternion();

  loadSystem(sys: StarSystem, isHighEnd = false): void {
    this.clearSystem();
    this.system = sys;

    for (let i = 0; i < sys.stars.length; i++) {
      const s = sys.stars[i];
      const group = new THREE.Group();
      const compat = {
        id: s.id, name: s.name, cls: s.cls, position: { x: 0, y: 0, z: 0 },
        radius: s.radius, mass: s.mass, coreColor: s.coreColor, coronaColor: s.coronaColor, lightColor: s.lightColor, seed: s.seed,
      };
      const surfaceMat = createStarSurfaceMaterial(compat);
      group.add(new THREE.Mesh(this.sphereGeo, surfaceMat));

      const promMat = createProminenceMaterial(compat);
      const prom = new THREE.Mesh(this.sphereGeo, promMat);
      prom.scale.setScalar(1.07); prom.renderOrder = 1;
      group.add(prom);

      const cInMat = createCoronaSpriteMaterial(s.coreColor, s.coronaColor, 0.28, 0.72);
      const cIn = new THREE.Mesh(this.quadGeo, cInMat);
      cIn.scale.setScalar(3.3); cIn.renderOrder = 2;
      const cOutMat = createCoronaSpriteMaterial(s.coreColor, s.coronaColor, 0.90, 0.44);
      const cOut = new THREE.Mesh(this.quadGeo, cOutMat);
      cOut.scale.setScalar(5.8); cOut.renderOrder = 3;

      group.add(cIn, cOut);
      this.root.add(group);
      this.disposables.push(surfaceMat, promMat, cInMat, cOutMat);
      this.starNodes.push({ body: s, group, surfaceMat, promMat, coronaInner: cIn, coronaOuter: cOut });
    }

    if (sys.blackHole) {
      const bh: BlackHoleBody = sys.blackHole;
      const g = new THREE.Group();
      const coreMat = createBlackHoleCoreMaterial();
      const core = new THREE.Mesh(this.sphereGeo, coreMat);
      core.renderOrder = 1;
      g.add(core);
      const discGeo = new THREE.RingGeometry(bh.discInnerR / bh.radius, bh.discOuterR / bh.radius, 72, 1);
      const discMat = createAccretionDiscMaterial(bh);
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.rotation.set(Math.PI * 0.5 - bh.tiltX, 0, bh.tiltZ);
      disc.renderOrder = 2;
      g.add(disc);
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
      group.add(surface);

      const atmoCompat = { atmoColor: p.atmoColor, atmoIntensity: p.atmoIntensity } as Parameters<typeof createAtmosphereMaterial>[0];
      const atmoMat = createAtmosphereMaterial(atmoCompat, new THREE.Vector3(0, 1, 0));
      const atmo = new THREE.Mesh(this.sphereGeo, atmoMat);
      atmo.scale.setScalar(p.kind === 'gas' || p.kind === 'ice' ? 1.065 : 1.075);
      atmo.renderOrder = 1;
      group.add(atmo);

      let ringMat: THREE.ShaderMaterial | null = null;
      if (p.ring) {
        const ringGeo = new THREE.RingGeometry(p.ring.innerScale, p.ring.outerScale, 72, 1);
        ringMat = createAntiAliasedRingMaterial(p.ring, p.radius);
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.set(p.ring.tiltX, 0, p.ring.tiltZ);
        ringMesh.renderOrder = 2;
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

    this.belt = new FrostBelt(sys.belt, this.asteroidGeo, this.asteroidMat, isHighEnd ? 1400 : 880);
    this.root.add(this.belt.mesh);
    this.disposables.push(this.belt);
  }

  update(camX: number, camY: number, camZ: number, camQuat: THREE.Quaternion, simTime: number, elapsed: number, dt: number): void {
    const sys = this.system;
    if (!sys) return;

    for (let i = 0; i < this.starNodes.length; i++) {
      const sn = this.starNodes[i];
      sn.body.getPosition(simTime, this.wpA);
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      sn.group.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      sn.group.scale.setScalar(sn.body.radius * this.cp.scale);
      sn.surfaceMat.uniforms.uTime.value = elapsed;
      sn.promMat.uniforms.uTime.value = elapsed;
      this.tmpSpin.copy(sn.group.quaternion).invert().multiply(camQuat);
      sn.coronaInner.quaternion.copy(this.tmpSpin);
      sn.coronaOuter.quaternion.copy(this.tmpSpin);
      if (i === 0) this.starAComp.set(this.cp.rx, this.cp.ry, this.cp.rz);
      if (i === 1) this.starBComp.set(this.cp.rx, this.cp.ry, this.cp.rz);
    }

    if (sys.blackHole && this.bhGroup && this.bhDiscMat) {
      sys.blackHole.getPosition(simTime, this.wpA);
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      this.bhGroup.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      this.bhGroup.scale.setScalar(sys.blackHole.radius * this.cp.scale);
      this.bhDiscMat.uniforms.uTime.value = elapsed;
      this.starAComp.set(this.cp.rx, this.cp.ry, this.cp.rz);
    }

    const starACol = sys.stars[0]?.lightColor ?? [1.0, 0.78, 0.48];
    const starBCol: [number, number, number] = sys.stars.length > 1 ? sys.stars[1].lightColor : [0, 0, 0];

    for (let i = 0; i < this.planetNodes.length; i++) {
      const pn = this.planetNodes[i];
      pn.body.getPosition(simTime, this.wpA);
      compressWorldToCamera(this.wpA.x, this.wpA.y, this.wpA.z, camX, camY, camZ, this.cp);
      pn.group.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
      pn.group.scale.setScalar(pn.body.radius * this.cp.scale);
      pn.surface.rotation.y += pn.body.spinSpeed * dt;
      pn.mat.uniforms.uTime.value = elapsed;
      pn.mat.uniforms.uStarAPos.value.copy(this.starAComp);
      pn.mat.uniforms.uStarAColor.value.setRGB(...starACol);
      pn.mat.uniforms.uStarBPos.value.copy(this.starBComp);
      pn.mat.uniforms.uStarBColor.value.setRGB(...starBCol);
      pn.atmoMat.uniforms.uSunDir.value.subVectors(this.starAComp, pn.group.position).normalize();
      if (pn.ringMat) {
        pn.ringMat.uniforms.uPlanetR.value = pn.body.radius * this.cp.scale;
        pn.ringMat.uniforms.uPlanetCenter.value.set(this.cp.rx, this.cp.ry, this.cp.rz);
        pn.ringMat.uniforms.uStarAPos.value.copy(this.starAComp);
        pn.ringMat.uniforms.uStarAColor.value.setRGB(...starACol);
        pn.ringMat.uniforms.uStarBPos.value.copy(this.starBComp);
        pn.ringMat.uniforms.uStarBColor.value.setRGB(...starBCol);
      }
      for (let m = 0; m < pn.moons.length; m++) {
        const mn = pn.moons[m];
        mn.body.getPosition(simTime, this.wpB);
        compressWorldToCamera(this.wpB.x, this.wpB.y, this.wpB.z, camX, camY, camZ, this.cp);
        mn.mesh.position.set(this.cp.rx, this.cp.ry, this.cp.rz);
        mn.mesh.scale.setScalar(mn.body.radius * this.cp.scale);
        mn.mat.uniforms.uStarAPos.value.copy(this.starAComp);
        mn.mat.uniforms.uStarAColor.value.setRGB(...starACol);
        mn.mat.uniforms.uStarBPos.value.copy(this.starBComp);
        mn.mat.uniforms.uStarBColor.value.setRGB(...starBCol);
      }
    }

    if (this.belt) this.belt.update(camX, camY, camZ, simTime, starACol);
  }

  clearSystem(): void {
    while (this.root.children.length > 0) this.root.remove(this.root.children[0]);
    for (let i = 0; i < this.disposables.length; i++) this.disposables[i].dispose();
    this.disposables = [];
    this.starNodes = []; this.planetNodes = [];
    this.bhGroup = null; this.bhDiscMat = null; this.belt = null; this.system = null;
  }

  dispose(): void {
    this.clearSystem();
    this.sphereGeo.dispose(); this.quadGeo.dispose();
    this.asteroidGeo.dispose(); this.asteroidMat.dispose();
  }
}
