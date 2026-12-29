import * as THREE from 'three';
import { buildAetherConsole, type GlowPartEntry } from './aetherConsole';
import { buildAetherHull } from './aetherHull';
import { createStaticAtlas, createStudioMetalMaterial, setStudioEnvFx } from './aetherMaterials';
import { buildRearSanctuary } from './aetherRearSanctuary';
import { buildAetherSpearAndSeat } from './aetherSpearAndSeat';
import { buildAetherThrusters } from './aetherThrusters';
import type { AetherHudState, AetherObservatoryHandle, AetherZoneBHandle } from './aetherTypes';
import { UberBatchBuilder } from './aetherUberMerge';

const DEG2RAD = Math.PI / 180;
const ZONE_B_ENTER_RAD = 55 * DEG2RAD;
const ZONE_B_EXIT_RAD = 48 * DEG2RAD;

export interface AetherObservatoryFullHandle extends AetherObservatoryHandle {
  setEnvironmentFx: (starWash: number, cockpitFlash: number, redLamp: number) => void;
}

const _envFxMap = new WeakMap<AetherObservatoryHandle, THREE.ShaderMaterial>();

export function setAetherEnvFx(
  handle: AetherObservatoryHandle,
  starWash: number,
  cockpitFlash: number,
  redLamp: number,
): void {
  const mat = _envFxMap.get(handle);
  if (mat) setStudioEnvFx(mat, starWash, cockpitFlash, redLamp);
}

/**
 * Forward-view visible draw calls (thrusters culled behind z=0, Belly_Iris_Hatch culled at z=+2.0, Zone B lazy):
 *   1. Aether_Hull_Uber       (hull + spear + chair + magPad solid + console static)
 *   2. Aether_Glass_In        (BackSide shell)
 *   3. Aether_Glass_Out       (FrontSide shell)
 *   4. Aether_Console_Scale   (curved throttle scale plates)
 *   5. Aether_Hud_Screen      (curved 1024x512 unified HUD with mipmaps + anisotropy)
 *   6. Aether_Lamp_Assembly   (2x2 lamp atlas: left/right caps, collars, moving indStrip)
 *   7. Aether_Throttle_Handle (dynamic Y)
 *   8. Aether_Flight_Stick    (dynamic XY)
 *   9. Aether_Additive_Glows  (console backlight, lamp halos, joystick ring, magPad disc + aura)
 * Total forward cockpit draw calls = 9 (<= 10).
 */
export function buildAetherObservatory(): AetherObservatoryFullHandle {
  const root = new THREE.Group();
  root.name = 'Aether_Observatory_Root';
  // Align Aether pilot eye (0, 0.14, -2.0) with Browser-Universe cockpit origin (0, 0, 0).
  root.position.set(0, -0.14, 2.0);

  const studioMat = createStudioMetalMaterial();
  const atlasTex = createStaticAtlas();
  const sharedUber = new UberBatchBuilder();
  const extraGlows: GlowPartEntry[] = [];
  const magGlowUniform = { value: 0.92 };

  const hull = buildAetherHull(studioMat, atlasTex, sharedUber);
  const thrusters = buildAetherThrusters(studioMat, atlasTex);
  const spearAndSeat = buildAetherSpearAndSeat(
    studioMat,
    sharedUber,
    (geo, kind) => { extraGlows.push({ geo, kind }); },
    magGlowUniform,
  );
  const consoleHandle = buildAetherConsole(studioMat, atlasTex, sharedUber, extraGlows, magGlowUniform);
  const hullUberMesh = sharedUber.build(studioMat, 'Aether_Hull_Uber');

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

  root.add(hullUberMesh, hull.group, thrusters.group, spearAndSeat.group, consoleHandle.group);
  if (consoleHandle.glowMesh) root.add(consoleHandle.glowMesh);

  let zoneB: AetherZoneBHandle | null = null;
  let zoneBVisible = false;
  let disposed = false;

  const tmpQuat = new THREE.Quaternion();
  const tmpSun = new THREE.Vector3();
  const sunUniform = studioMat.uniforms.uSunDir.value as THREE.Vector3;
  const lightColorUniform = studioMat.uniforms.uLightColor.value as THREE.Color;

  const handle: AetherObservatoryFullHandle = {
    root,
    hudTexture: consoleHandle.hudTexture,

    setEnvironmentFx(starWash: number, cockpitFlash: number, redLamp: number): void {
      if (disposed) return;
      setStudioEnvFx(studioMat, starWash, cockpitFlash, redLamp);
    },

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
      const next = Math.max(1, Math.min(4, Math.floor(n || 1)));
      if (atlasTex.anisotropy !== next) { atlasTex.anisotropy = next; atlasTex.needsUpdate = true; }
      consoleHandle.setAnisotropy(next);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      hullUberMesh.geometry.dispose();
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
  _envFxMap.set(handle, studioMat);
  return handle;
}
