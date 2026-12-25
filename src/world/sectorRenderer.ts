import * as THREE from 'three';
import { createBlackHoleMaterial, createStarDustMaterial } from '../engine/shaders/backdropShaders';
import {
  createAtmosphereMaterial,
  createPlanetMaterial,
  createRingMaterial,
} from '../engine/shaders/celestialShaders';
import type { BlackHoleDef, PlanetDef, SectorData, StarDef } from '../engine/types';
import {
  createCoronaSpriteMaterial,
  createPinpointMaterial,
  createProminenceMaterial,
  createStarSurfaceMaterial,
} from '../shaders/starShaders';
import { buildBeltRingMesh, buildOrbitClusterMesh } from './asteroidField';

export interface PlanetVisual {
  def: PlanetDef;
  group: THREE.Group;
  surface: THREE.Mesh;
  surfaceMat: THREE.ShaderMaterial;
  atmoMat: THREE.ShaderMaterial;
  ringMat: THREE.ShaderMaterial | null;
  clusterMesh: THREE.InstancedMesh | null;
  pinpoint: THREE.Mesh;
  pinpointMat: THREE.ShaderMaterial;
}

export interface StarVisual {
  def: StarDef;
  group: THREE.Group;
  surfaceMat: THREE.ShaderMaterial;
  promMat: THREE.ShaderMaterial;
  coronaInner: THREE.Mesh;
  coronaOuter: THREE.Mesh;
  coronaInnerMat: THREE.ShaderMaterial;
  coronaOuterMat: THREE.ShaderMaterial;
  pinpoint: THREE.Mesh;
  pinpointMat: THREE.ShaderMaterial;
}

export interface BlackHoleVisual {
  def: BlackHoleDef;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  pinpoint: THREE.Mesh;
  pinpointMat: THREE.ShaderMaterial;
}

export interface BeltVisual {
  center: { x: number; y: number; z: number };
  spinSpeed: number;
  mesh: THREE.InstancedMesh;
}

export interface SharedGeoKit {
  sphereGeo: THREE.SphereGeometry;
  quadGeo: THREE.PlaneGeometry;
  asteroidGeo: THREE.BufferGeometry;
  asteroidMat: THREE.ShaderMaterial;
}

export interface SectorVisual {
  key: string;
  data: SectorData;
  root: THREE.Group;
  planets: PlanetVisual[];
  stars: StarVisual[];
  blackHoles: BlackHoleVisual[];
  belt: BeltVisual | null;
  rogueMesh: THREE.InstancedMesh;
  disposables: { dispose: () => void }[];
}

export function buildStarDustField(): { points: THREE.Points; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const dustCount = 420;
  const boxSize = 460;
  const dustPos = new Float32Array(dustCount * 3);
  const dustSize = new Float32Array(dustCount);
  const dustColor = new Float32Array(dustCount * 3);
  let seed = 1337;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (rand() - 0.5) * boxSize;
    dustPos[i * 3 + 1] = (rand() - 0.5) * boxSize;
    dustPos[i * 3 + 2] = (rand() - 0.5) * boxSize;
    dustSize[i] = 1.1 + rand() * 2.5;
    const warm = rand() > 0.62;
    dustColor[i * 3] = warm ? 1.0 : 0.72;
    dustColor[i * 3 + 1] = warm ? 0.88 : 0.87;
    dustColor[i * 3 + 2] = warm ? 0.68 : 1.0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(dustColor, 3));
  const mat = createStarDustMaterial(boxSize);
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, geo, mat };
}

export function buildSectorVisual(data: SectorData, kit: SharedGeoKit, sunDir: THREE.Vector3): SectorVisual {
  const root = new THREE.Group();
  const planets: PlanetVisual[] = [];
  const stars: StarVisual[] = [];
  const blackHoles: BlackHoleVisual[] = [];
  const disposables: { dispose: () => void }[] = [];

  for (let i = 0; i < data.planets.length; i++) {
    const def = data.planets[i];
    const group = new THREE.Group();
    group.rotation.z = def.axialTilt;

    const surfaceMat = createPlanetMaterial(def, sunDir);
    const surface = new THREE.Mesh(kit.sphereGeo, surfaceMat);
    group.add(surface);

    const atmoMat = createAtmosphereMaterial(def, sunDir);
    const atmo = new THREE.Mesh(kit.sphereGeo, atmoMat);
    atmo.scale.setScalar(def.kind === 'gas' ? 1.065 : 1.075);
    atmo.renderOrder = 1;
    group.add(atmo);

    let ringMat: THREE.ShaderMaterial | null = null;
    if (def.ring) {
      const ringGeo = new THREE.RingGeometry(def.ring.innerScale, def.ring.outerScale, 64, 1);
      ringMat = createRingMaterial(def, sunDir);
      if (ringMat) {
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = Math.PI * 0.30;
        ring.rotation.y = -0.18;
        ring.renderOrder = 2;
        group.add(ring);
        disposables.push(ringMat);
      }
      disposables.push(ringGeo);
    }

    let clusterMesh: THREE.InstancedMesh | null = null;
    if (def.orbitCluster) {
      clusterMesh = buildOrbitClusterMesh(kit.asteroidGeo, kit.asteroidMat, def.orbitCluster);
      clusterMesh.rotation.set(def.orbitCluster.tiltX, 0, def.orbitCluster.tiltZ);
      group.add(clusterMesh);
      disposables.push(clusterMesh);
    }

    const pinpointMat = createPinpointMaterial(def.atmoColor);
    const pinpoint = new THREE.Mesh(kit.quadGeo, pinpointMat);
    pinpoint.frustumCulled = false;
    root.add(pinpoint, group);

    disposables.push(surfaceMat, atmoMat, pinpointMat);
    planets.push({ def, group, surface, surfaceMat, atmoMat, ringMat, clusterMesh, pinpoint, pinpointMat });
  }

  for (let i = 0; i < data.stars.length; i++) {
    const def = data.stars[i];
    const group = new THREE.Group();
    const surfaceMat = createStarSurfaceMaterial(def);
    group.add(new THREE.Mesh(kit.sphereGeo, surfaceMat));

    const promMat = createProminenceMaterial(def);
    const prom = new THREE.Mesh(kit.sphereGeo, promMat);
    prom.scale.setScalar(1.08);
    prom.renderOrder = 1;
    group.add(prom);

    const coronaInnerMat = createCoronaSpriteMaterial(def.coreColor, def.coronaColor, 0.25, 0.72);
    const coronaInner = new THREE.Mesh(kit.quadGeo, coronaInnerMat);
    coronaInner.scale.setScalar(3.6);
    coronaInner.renderOrder = 2;

    const coronaOuterMat = createCoronaSpriteMaterial(def.coreColor, def.coronaColor, 0.85, 0.45);
    const coronaOuter = new THREE.Mesh(kit.quadGeo, coronaOuterMat);
    coronaOuter.scale.setScalar(6.4);
    coronaOuter.renderOrder = 3;

    group.add(coronaInner, coronaOuter);

    const pinpointMat = createPinpointMaterial(def.coronaColor);
    const pinpoint = new THREE.Mesh(kit.quadGeo, pinpointMat);
    pinpoint.frustumCulled = false;
    root.add(pinpoint, group);

    disposables.push(surfaceMat, promMat, coronaInnerMat, coronaOuterMat, pinpointMat);
    stars.push({ def, group, surfaceMat, promMat, coronaInner, coronaOuter, coronaInnerMat, coronaOuterMat, pinpoint, pinpointMat });
  }

  for (let i = 0; i < data.blackHoles.length; i++) {
    const def = data.blackHoles[i];
    const mat = createBlackHoleMaterial(def);
    const mesh = new THREE.Mesh(kit.quadGeo, mat);
    mesh.frustumCulled = false;
    const pinpointMat = createPinpointMaterial(def.colorA);
    const pinpoint = new THREE.Mesh(kit.quadGeo, pinpointMat);
    pinpoint.frustumCulled = false;
    root.add(pinpoint, mesh);
    disposables.push(mat, pinpointMat);
    blackHoles.push({ def, mesh, mat, pinpoint, pinpointMat });
  }

  let belt: BeltVisual | null = null;
  if (data.beltRing) {
    const mesh = buildBeltRingMesh(kit.asteroidGeo, kit.asteroidMat, data.beltRing);
    mesh.rotation.set(data.beltRing.tiltX, 0, data.beltRing.tiltZ);
    root.add(mesh);
    disposables.push(mesh);
    belt = { center: data.beltRing.center, spinSpeed: data.beltRing.spinSpeed, mesh };
  }

  const rogueMesh = new THREE.InstancedMesh(kit.asteroidGeo, kit.asteroidMat, Math.max(1, data.rogueAsteroids.length));
  rogueMesh.frustumCulled = false;
  rogueMesh.count = data.rogueAsteroids.length;
  root.add(rogueMesh);
  disposables.push(rogueMesh);

  return { key: data.key, data, root, planets, stars, blackHoles, belt, rogueMesh, disposables };
}

export function disposeSectorVisual(v: SectorVisual): void {
  for (let i = 0; i < v.disposables.length; i++) {
    v.disposables[i].dispose();
  }
}
