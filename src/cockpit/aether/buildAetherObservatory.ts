import * as THREE from 'three';
import { buildAetherConsole } from './aetherConsole';
import { buildAetherHull } from './aetherHull';
import { createStaticAtlas, createStudioMetalMaterial } from './aetherMaterials';
import { buildRearSanctuary } from './aetherRearSanctuary';
import { buildAetherSpearAndSeat } from './aetherSpearAndSeat';
import { buildAetherThrusters } from './aetherThrusters';
import type { AetherHudState, AetherObservatoryHandle, AetherZoneBHandle } from './aetherTypes';

const DEG2RAD = Math.PI / 180;
const ZONE_B_ENTER_RAD = 55 * DEG2RAD;
const ZONE_B_EXIT_RAD = 48 * DEG2RAD;

export function buildAetherObservatory(): AetherObservatoryHandle {
  const root = new THREE.Group();
  root.name = 'Aether_Observatory_Root';
  // Align Aether pilot eye (0, 0.14, -2.0) with Browser-Universe cockpit origin (0, 0, 0).
  root.position.set(0, -0.14, 2.0);

  const studioMat = createStudioMetalMaterial();
  const atlasTex = createStaticAtlas();

  const hull = buildAetherHull(studioMat, atlasTex);
  const thrusters = buildAetherThrusters(studioMat, atlasTex);
  const spearAndSeat = buildAetherSpearAndSeat(studioMat);
  const consoleHandle = buildAetherConsole(studioMat, atlasTex);

  // Ensure rear-mounted thrusters remain frustum-culled in forward view.
  thrusters.group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const pts = obj as THREE.Points;
    if (!mesh.isMesh && !pts.isPoints) return;
    obj.frustumCulled = true;
    const geo = mesh.geometry ?? pts.geometry;
    if (!geo) return;
    if (pts.isPoints) {
      // Vertex shader shifts particles along +Z [0.92, 1.87]; pad bounds so aft view never clips them
      // while keeping the sphere strictly behind the forward camera plane.
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 1.4), 1.2);
    } else if (!geo.boundingSphere) {
      geo.computeBoundingSphere();
    }
  });

  root.add(hull.group, thrusters.group, spearAndSeat.group, consoleHandle.group);

  let zoneB: AetherZoneBHandle | null = null;
  let zoneBVisible = false;
  let disposed = false;

  const tmpQuat = new THREE.Quaternion();
  const tmpSun = new THREE.Vector3();
  const sunUniform = studioMat.uniforms.uSunDir.value as THREE.Vector3;
  const lightColorUniform = studioMat.uniforms.uLightColor.value as THREE.Color;

  return {
    root,
    hudTexture: consoleHandle.hudTexture,

    update(
      hud: AetherHudState,
      throttle: number,
      stickX: number,
      stickY: number,
      headYawRad: number,
      elapsed: number,
      dt: number,
      forceScreen = false,
    ): void {
      if (disposed) return;

      const s = hud.state;
      tmpQuat.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w).invert();
      tmpSun.set(s.starLightDirX, s.starLightDirY, s.starLightDirZ);
      if (tmpSun.lengthSq() > 1e-8) {
        tmpSun.normalize().applyQuaternion(tmpQuat);
        sunUniform.copy(tmpSun);
      }
      lightColorUniform.setRGB(s.starLightR, s.starLightG, s.starLightB);
      studioMat.uniforms.uEngineGlow.value = s.throttleBlend;
      studioMat.uniforms.uWarpPulse.value = hud.warp.warpPulse;
      studioMat.uniforms.uTime.value = elapsed;

      thrusters.update(elapsed, throttle, hud.warp.warpPulse, s.surgeTimer > 0);
      spearAndSeat.update(elapsed, s.throttleBlend);
      consoleHandle.update(hud, throttle, stickX, stickY, elapsed, dt, forceScreen);

      const absYaw = Math.abs(headYawRad);
      if (!zoneB) {
        if (absYaw > ZONE_B_ENTER_RAD) {
          zoneB = buildRearSanctuary(studioMat, atlasTex);
          zoneBVisible = true;
          zoneB.group.visible = true;
          root.add(zoneB.group);
          zoneB.update(elapsed, dt, true);
        }
      } else {
        if (!zoneBVisible && absYaw > ZONE_B_ENTER_RAD) {
          zoneBVisible = true;
          zoneB.group.visible = true;
        } else if (zoneBVisible && absYaw < ZONE_B_EXIT_RAD) {
          zoneBVisible = false;
          zoneB.group.visible = false;
        }
        zoneB.update(elapsed, dt, zoneBVisible);
      }
    },

    setAnisotropy(n: number): void {
      if (disposed) return;
      consoleHandle.setAnisotropy(n);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      hull.dispose();
      thrusters.dispose();
      spearAndSeat.dispose();
      consoleHandle.dispose();
      if (zoneB) {
        zoneB.dispose();
        zoneB = null;
      }
      studioMat.dispose();
      atlasTex.dispose();
    },
  };
}
