import * as THREE from 'three';
import { buildObservationBridgeGeometry } from '../cockpit/cockpitGeometry';
import { buildCanopyGlassGeometry, buildRearStickersGeometry } from '../cockpit/cockpitGlass';
import { createRearStickersTexture } from '../cockpit/rearStickers';
import { MicroImpacts } from '../render/microImpacts';
import { COCKPIT_FAR, COCKPIT_NEAR } from '../sim/constants';
import { stepSpring } from '../sim/math';
import type { ShipState, StarSystem, WarpSnapshot } from '../types/space';
import { CockpitScreen } from './CockpitScreen';
import {
  createCanopyGlassMaterial,
  createCockpitHullMaterial,
  createCockpitScreenMaterial,
  createFallbackCubeTexture,
} from './shaders/cockpitShaders';

interface SpringState {
  value: number;
  velocity: number;
}

export class CockpitRig {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly screen: CockpitScreen;

  private readonly root: THREE.Group;
  private readonly hullGeometry: THREE.BufferGeometry;
  private readonly hullMaterial: THREE.ShaderMaterial;
  private readonly glassGeometry: THREE.BufferGeometry;
  private readonly glassMaterial: THREE.ShaderMaterial;
  private readonly stickersGeometry: THREE.BufferGeometry;
  private readonly stickersMaterial: THREE.MeshBasicMaterial;
  private readonly stickersTexture: THREE.CanvasTexture;
  private readonly screenGeometry: THREE.BufferGeometry;
  private readonly screenMaterial: THREE.ShaderMaterial;
  private readonly microImpacts: MicroImpacts;
  private readonly fallbackEnvMap: THREE.CubeTexture | null;

  private readonly baseRootPos = new THREE.Vector3();
  private readonly impX: SpringState = { value: 0, velocity: 0 };
  private readonly impY: SpringState = { value: 0, velocity: 0 };
  private readonly impRoll: SpringState = { value: 0, velocity: 0 };
  private readonly impScratch: SpringState = { value: 0, velocity: 0 };
  private impSign = 1;

  private readonly tmpSun = new THREE.Vector3();
  private readonly tmpShipQuatInv = new THREE.Quaternion();
  private readonly tmpSkyInv = new THREE.Quaternion();
  private readonly tmpEnvQuat = new THREE.Quaternion();
  private readonly tmpEnvMat4 = new THREE.Matrix4();
  private screenTime = 0;
  private disposed = false;

  constructor(aspect: number, envMap: THREE.CubeTexture | null = null) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, aspect, COCKPIT_NEAR, COCKPIT_FAR);
    this.camera.position.set(0, 0, 0);

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.screen = new CockpitScreen();

    // Draw call 1: Watertight faceted titanium-carbon bridge hull & recessed flight deck
    const bridge = buildObservationBridgeGeometry();
    this.hullGeometry = bridge.geometry;
    this.hullMaterial = createCockpitHullMaterial();
    const hullMesh = new THREE.Mesh(this.hullGeometry, this.hullMaterial);
    hullMesh.renderOrder = 0;
    this.root.add(hullMesh);

    // Draw call 2: Planar faceted canopy, skylight, shoulder facets, and 0.6x-calm rear glass
    this.fallbackEnvMap = envMap ? null : createFallbackCubeTexture();
    this.glassGeometry = buildCanopyGlassGeometry();
    this.glassMaterial = createCanopyGlassMaterial(envMap ?? this.fallbackEnvMap);
    if (!envMap) this.glassMaterial.uniforms.uHasEnv.value = 0.0;
    const glassMesh = new THREE.Mesh(this.glassGeometry, this.glassMaterial);
    glassMesh.renderOrder = 1;
    this.root.add(glassMesh);

    // Draw call 3: Planar 8°-canted rear bulkhead Earth stickers (16 mm inward of rear glass)
    this.stickersTexture = createRearStickersTexture();
    this.stickersGeometry = buildRearStickersGeometry();
    this.stickersMaterial = new THREE.MeshBasicMaterial({
      map: this.stickersTexture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.FrontSide,
    });
    const stickersMesh = new THREE.Mesh(this.stickersGeometry, this.stickersMaterial);
    stickersMesh.renderOrder = 2;
    this.root.add(stickersMesh);

    // Draw call 4: 512x256 CanvasTexture MFD screen seated flush in the sloped forward console
    this.screenGeometry = new THREE.PlaneGeometry(0.84, 0.42);
    this.screenMaterial = createCockpitScreenMaterial(this.screen.texture);
    const screenMesh = new THREE.Mesh(this.screenGeometry, this.screenMaterial);
    screenMesh.position.copy(bridge.consolePos);
    screenMesh.rotation.x = bridge.consoleRotX;
    screenMesh.renderOrder = 0;
    this.root.add(screenMesh);

    // Clip-space additive hypervelocity dust impact sparks (auto-visible above 0.60c).
    this.microImpacts = new MicroImpacts();
    this.scene.add(this.microImpacts.mesh);

    this.setAspect(aspect);
  }

  setEnvMap(envMap: THREE.CubeTexture): void {
    this.glassMaterial.uniforms.uEnvMap.value = envMap;
    this.glassMaterial.uniforms.uHasEnv.value = 1.0;
  }

  updateEnvRotation(skyQuat: THREE.Quaternion, shipQuat: THREE.Quaternion): void {
    this.tmpSkyInv.copy(skyQuat).invert();
    this.tmpEnvQuat.copy(this.tmpSkyInv).multiply(shipQuat);
    this.tmpEnvMat4.makeRotationFromQuaternion(this.tmpEnvQuat);
    (this.glassMaterial.uniforms.uEnvRot.value as THREE.Matrix3).setFromMatrix4(this.tmpEnvMat4);
  }

  addImpactImpulse(strength = 1.0): void {
    const s = Math.max(0, Math.min(2.0, Number.isFinite(strength) ? strength : 1.0));
    this.impSign = -this.impSign;
    this.impX.velocity = Math.max(-0.55, Math.min(0.55, this.impX.velocity + this.impSign * 0.22 * s));
    this.impY.velocity = Math.max(-0.55, Math.min(0.55, this.impY.velocity - 0.30 * s));
    this.impRoll.velocity = Math.max(-0.80, Math.min(0.80, this.impRoll.velocity + this.impSign * 0.38 * s));
  }

  private stepImpactSpring(spring: SpringState, stiffness: number, damping: number, dt: number, maxAmp: number): void {
    if (Math.abs(spring.value) < 1e-5 && Math.abs(spring.velocity) < 1e-5) {
      spring.value = 0;
      spring.velocity = 0;
      return;
    }
    stepSpring(spring.value, spring.velocity, 0, stiffness, damping, dt, this.impScratch);
    spring.value = Math.max(-maxAmp, Math.min(maxAmp, this.impScratch.value));
    spring.velocity = this.impScratch.velocity;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    if (aspect < 0.75) {
      this.camera.fov = 74;
      this.baseRootPos.set(0, 0.04, -0.18);
    } else if (aspect < 1.0) {
      this.camera.fov = 66;
      this.baseRootPos.set(0, 0.01, -0.08);
    } else {
      this.camera.fov = 56;
      this.baseRootPos.set(0, -0.02, -0.02);
    }
    this.root.position.copy(this.baseRootPos);
    this.camera.updateProjectionMatrix();
  }

  update(
    state: ShipState,
    system: StarSystem,
    warp: WarpSnapshot,
    lookQuat: THREE.Quaternion,
    dt: number,
    forceScreen = false,
    onMicroImpact?: () => void
  ): void {
    this.screenTime += dt;
    this.screen.update(state, system, warp, dt, forceScreen);

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.stepImpactSpring(this.impX, 140, 14, safeDt, 0.03);
    this.stepImpactSpring(this.impY, 150, 14, safeDt, 0.035);
    this.stepImpactSpring(this.impRoll, 120, 12, safeDt, 0.055);

    this.tmpShipQuatInv.set(state.quat.x, state.quat.y, state.quat.z, state.quat.w).invert();
    this.tmpSun.set(state.starLightDirX, state.starLightDirY, state.starLightDirZ).normalize();
    this.tmpSun.applyQuaternion(this.tmpShipQuatInv);

    this.hullMaterial.uniforms.uSunDir.value.copy(this.tmpSun);
    this.hullMaterial.uniforms.uLightColor.value.setRGB(state.starLightR, state.starLightG, state.starLightB);
    this.hullMaterial.uniforms.uEngineGlow.value = state.throttleBlend;
    this.hullMaterial.uniforms.uWarpPulse.value = warp.warpPulse;
    this.hullMaterial.uniforms.uHeatGlow.value = state.starHeat;

    this.glassMaterial.uniforms.uEngineGlow.value = state.throttleBlend;
    this.glassMaterial.uniforms.uWarpPulse.value = warp.warpPulse;

    this.screenMaterial.uniforms.uTime.value = this.screenTime;
    this.screenMaterial.uniforms.uWarpPulse.value = warp.warpPulse;

    this.microImpacts.update(safeDt, warp.phase === 'idle' ? state.beta : 0, this.camera.aspect, onMicroImpact, this.screenTime % 60.0);

    this.camera.quaternion.copy(lookQuat);
    this.root.position.set(
      this.baseRootPos.x + this.impX.value,
      this.baseRootPos.y + this.impY.value,
      this.baseRootPos.z
    );
    this.root.rotation.set(
      -state.leadPitch * 0.45 + this.impY.value * 0.65,
      -state.leadYaw * 0.45,
      state.bankAngle * 0.18 + this.impRoll.value
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.screen.dispose();
    this.microImpacts.dispose();
    this.hullGeometry.dispose();
    this.hullMaterial.dispose();
    this.glassGeometry.dispose();
    this.glassMaterial.dispose();
    this.stickersGeometry.dispose();
    this.stickersMaterial.dispose();
    this.stickersTexture.dispose();
    this.screenGeometry.dispose();
    this.screenMaterial.dispose();
    if (this.fallbackEnvMap) this.fallbackEnvMap.dispose();
  }
}
