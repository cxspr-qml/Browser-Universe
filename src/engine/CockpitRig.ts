import * as THREE from 'three';
import { buildCurvedRearGlassGeometry, buildObservationPodGeometry } from '../cockpit/cockpitGeometry';
import { createRearStickersTexture } from '../cockpit/rearStickers';
import type { ShipState, StarSystem, WarpSnapshot } from '../sim/types';
import { CockpitScreen } from './CockpitScreen';
import { createCockpitFrameMaterial, createCockpitScreenMaterial } from './shaders/cockpitShaders';

export class CockpitRig {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly screen: CockpitScreen;
  private readonly root: THREE.Group;
  private readonly frameMaterial: THREE.ShaderMaterial;
  private readonly screenMaterial: THREE.ShaderMaterial;
  private readonly frameGeometry: THREE.BufferGeometry;
  private readonly screenGeometry: THREE.BufferGeometry;
  private readonly rearGlassGeometry: THREE.BufferGeometry;
  private readonly rearGlassMaterial: THREE.MeshBasicMaterial;
  private readonly rearStickersTexture: THREE.CanvasTexture;
  private readonly tmpSun = new THREE.Vector3();
  private readonly tmpQuatInv = new THREE.Quaternion();

  constructor(aspect: number) {
    this.scene = new THREE.Scene();
    // Pass 2 camera strictly near = 0.08, far = 12.0
    this.camera = new THREE.PerspectiveCamera(56, aspect, 0.08, 12.0);
    this.camera.position.set(0, 0, 0);

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.screen = new CockpitScreen();

    // Draw call 1: Single-piece watertight brushed-titanium observation pod (<3,500 tris)
    const pod = buildObservationPodGeometry();
    this.frameGeometry = pod.geometry;
    this.frameMaterial = createCockpitFrameMaterial();
    this.root.add(new THREE.Mesh(this.frameGeometry, this.frameMaterial));

    // Draw call 2: Curved rear observation glass with the 6 weathered Earth stickers mapped radially inward
    this.rearStickersTexture = createRearStickersTexture();
    this.rearGlassGeometry = buildCurvedRearGlassGeometry();
    this.rearGlassMaterial = new THREE.MeshBasicMaterial({
      map: this.rearStickersTexture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.FrontSide,
    });
    const rearGlassMesh = new THREE.Mesh(this.rearGlassGeometry, this.rearGlassMaterial);
    this.root.add(rearGlassMesh);

    // Draw call 3: Sculpted 512x256 MFD screen seated flush in the 28°-tilted console pod
    this.screenGeometry = new THREE.PlaneGeometry(0.84, 0.42);
    this.screenMaterial = createCockpitScreenMaterial(this.screen.texture);
    const screenMesh = new THREE.Mesh(this.screenGeometry, this.screenMaterial);
    screenMesh.position.copy(pod.consolePos);
    screenMesh.rotation.x = pod.consoleRotX;
    this.root.add(screenMesh);

    this.setAspect(aspect);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    if (aspect < 0.75) {
      // Portrait: lift sculpted console pod cleanly above WARP + Engine On + STICK zone
      this.camera.fov = 74;
      this.root.position.set(0, 0.18, -0.26);
    } else if (aspect < 1.0) {
      this.camera.fov = 66;
      this.root.position.set(0, 0.08, -0.14);
    } else {
      // Landscape: lower slightly for wider panoramic view while keeping full cyan bezel clear
      this.camera.fov = 56;
      this.root.position.set(0, 0.05, -0.06);
    }
    this.camera.updateProjectionMatrix();
  }

  update(
    state: ShipState,
    system: StarSystem,
    warp: WarpSnapshot,
    worldSunDir: THREE.Vector3,
    freeLookQuat: THREE.Quaternion,
    elapsed: number,
    dt: number,
    forceScreen = false
  ): void {
    this.screen.update(state, system, warp, dt, forceScreen);
    this.tmpQuatInv.set(state.quat.x, state.quat.y, state.quat.z, state.quat.w).invert();
    this.tmpSun.copy(worldSunDir).applyQuaternion(this.tmpQuatInv).normalize();
    this.frameMaterial.uniforms.uSunDir.value.copy(this.tmpSun);
    this.frameMaterial.uniforms.uLightColor.value.setRGB(state.starLightR, state.starLightG, state.starLightB);
    this.frameMaterial.uniforms.uEngineGlow.value = state.throttleBlend;
    this.frameMaterial.uniforms.uWarpPulse.value = warp.warpPulse;
    this.frameMaterial.uniforms.uHeatGlow.value = state.starHeat;
    this.screenMaterial.uniforms.uTime.value = elapsed;
    this.screenMaterial.uniforms.uWarpPulse.value = warp.warpPulse;

    this.camera.quaternion.copy(freeLookQuat);
    this.root.rotation.set(-state.leadPitch * 0.45, -state.leadYaw * 0.45, state.bankAngle * 0.18);
  }

  dispose(): void {
    this.screen.dispose();
    this.frameGeometry.dispose();
    this.frameMaterial.dispose();
    this.screenGeometry.dispose();
    this.screenMaterial.dispose();
    this.rearGlassGeometry.dispose();
    this.rearGlassMaterial.dispose();
    this.rearStickersTexture.dispose();
  }
}
