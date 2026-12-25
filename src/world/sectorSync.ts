import * as THREE from 'three';
import { D_MAX, compressPlacement } from '../engine/Physics';
import type { CompressedPlacement, ShipState } from '../engine/types';
import { updateRogueAsteroidInstances } from './asteroidField';
import type { SectorVisual } from './sectorRenderer';

const _placement: CompressedPlacement = {
  relX: 0, relY: 0, relZ: 0, renderRadius: 1, trueDistance: 1, renderDistance: 1,
};
const _spinQuat = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);

const _planetSun = new THREE.Vector3();

export function syncSectorVisuals(
  sectorVisuals: Map<string, SectorVisual>,
  s: ShipState,
  sunDir: THREE.Vector3,
  camQuat: THREE.Quaternion,
  elapsed: number,
  dt: number
): void {
  const p = _placement;
  // Find primary local star world position for accurate per-planet lighting
  let starX = s.posX + sunDir.x * 1800;
  let starY = s.posY + sunDir.y * 1800;
  let starZ = s.posZ + sunDir.z * 1800;
  let bestStarDist = Number.POSITIVE_INFINITY;
  for (const sec of sectorVisuals.values()) {
    for (let i = 0; i < sec.stars.length; i++) {
      const sp = sec.stars[i].def.position;
      const d = Math.hypot(sp.x - s.posX, sp.y - s.posY, sp.z - s.posZ);
      if (d < bestStarDist) {
        bestStarDist = d;
        starX = sp.x; starY = sp.y; starZ = sp.z;
      }
    }
  }

  for (const sec of sectorVisuals.values()) {
    for (let i = 0; i < sec.planets.length; i++) {
      const node = sec.planets[i];
      const def = node.def;
      compressPlacement(def.position.x, def.position.y, def.position.z, def.radius, s.posX, s.posY, s.posZ, p);
      node.group.position.set(p.relX, p.relY, p.relZ);
      node.group.scale.setScalar(p.renderRadius);
      node.surface.rotation.y += def.spinSpeed * dt;
      _planetSun.set(starX - def.position.x, starY - def.position.y, starZ - def.position.z);
      if (_planetSun.lengthSq() > 0.01) _planetSun.normalize();
      else _planetSun.copy(sunDir);
      node.surfaceMat.uniforms.uTime.value = elapsed;
      node.surfaceMat.uniforms.uSunDir.value.copy(_planetSun);
      node.surfaceMat.uniforms.uLightColor.value.setRGB(s.starLightR, s.starLightG, s.starLightB);
      node.atmoMat.uniforms.uSunDir.value.copy(_planetSun);
      if (node.ringMat) {
        node.ringMat.uniforms.uPlanetR.value = p.renderRadius;
        node.ringMat.uniforms.uPlanetCenter.value.set(p.relX, p.relY, p.relZ);
        node.ringMat.uniforms.uSunDir.value.copy(_planetSun);
      }
      if (node.clusterMesh && def.orbitCluster) {
        node.clusterMesh.rotation.y += def.orbitCluster.spinSpeed * dt;
      }
      const farFade = p.trueDistance > D_MAX ? Math.min(1, (p.trueDistance - D_MAX) / 1400) : 0;
      node.pinpoint.visible = farFade > 0.02;
      if (node.pinpoint.visible) {
        node.pinpoint.position.set(p.relX, p.relY, p.relZ);
        node.pinpoint.scale.setScalar(Math.max(12, p.renderRadius * 2.2));
        node.pinpoint.quaternion.copy(camQuat);
        node.pinpointMat.uniforms.uAlpha.value = farFade * 0.65;
      }
    }

    for (let i = 0; i < sec.stars.length; i++) {
      const st = sec.stars[i];
      const def = st.def;
      compressPlacement(def.position.x, def.position.y, def.position.z, def.radius, s.posX, s.posY, s.posZ, p);
      st.group.position.set(p.relX, p.relY, p.relZ);
      st.group.scale.setScalar(p.renderRadius);
      st.surfaceMat.uniforms.uTime.value = elapsed;
      st.promMat.uniforms.uTime.value = elapsed;
      _spinQuat.copy(st.group.quaternion).invert().multiply(camQuat);
      st.coronaInner.quaternion.copy(_spinQuat);
      st.coronaOuter.quaternion.copy(_spinQuat);
      const starFar = p.trueDistance > D_MAX ? Math.min(1, (p.trueDistance - D_MAX) / 1600) : 0;
      st.pinpoint.visible = starFar > 0.02;
      if (st.pinpoint.visible) {
        st.pinpoint.position.set(p.relX, p.relY, p.relZ);
        st.pinpoint.scale.setScalar(Math.max(36, p.renderRadius * 4.5));
        st.pinpoint.quaternion.copy(camQuat);
        st.pinpointMat.uniforms.uAlpha.value = starFar * 0.9;
      }
    }

    for (let i = 0; i < sec.blackHoles.length; i++) {
      const bh = sec.blackHoles[i];
      const def = bh.def;
      compressPlacement(def.position.x, def.position.y, def.position.z, def.radius * 4.6, s.posX, s.posY, s.posZ, p);
      bh.mesh.position.set(p.relX, p.relY, p.relZ);
      bh.mesh.scale.setScalar(p.renderRadius);
      _spinQuat.setFromAxisAngle(_zAxis, def.rotation);
      bh.mesh.quaternion.copy(camQuat).multiply(_spinQuat);
      bh.mat.uniforms.uTime.value = elapsed;
      const bhFar = p.trueDistance > D_MAX * 1.4 ? Math.min(1, (p.trueDistance - D_MAX * 1.4) / 1800) : 0;
      bh.pinpoint.visible = bhFar > 0.02;
      if (bh.pinpoint.visible) {
        bh.pinpoint.position.set(p.relX, p.relY, p.relZ);
        bh.pinpoint.scale.setScalar(Math.max(18, p.renderRadius * 1.1));
        bh.pinpoint.quaternion.copy(camQuat);
        bh.pinpointMat.uniforms.uAlpha.value = bhFar * 0.85;
      }
    }

    if (sec.belt) {
      const b = sec.belt;
      b.mesh.position.set(b.center.x - s.posX, b.center.y - s.posY, b.center.z - s.posZ);
      b.mesh.rotation.y += b.spinSpeed * dt;
    }

    const secDist = Math.hypot(
      (sec.data.sx + 0.5) * 4000 - s.posX,
      (sec.data.sy + 0.5) * 4000 - s.posY,
      (sec.data.sz + 0.5) * 4000 - s.posZ
    );
    sec.rogueMesh.visible = secDist < 4800;
    if (sec.rogueMesh.visible) {
      updateRogueAsteroidInstances(sec.rogueMesh, sec.data.rogueAsteroids, s.posX, s.posY, s.posZ, elapsed, _axis);
    }
  }
}
