import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createRearStickersMesh } from '../cockpit/rearStickers';
import { CockpitScreen } from './CockpitScreen';
import {
  createCockpitFrameMaterial,
  createCockpitScreenMaterial,
  createEdgeStripMaterial,
} from './shaders/cockpitShaders';
import type { ShipState } from './types';

function buildStrut(from: THREE.Vector3, to: THREE.Vector3, radius: number, radialSegments = 6): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius * 1.06, len, radialSegments, 1);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5),
    quat,
    new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(mat);
  return geo.toNonIndexed();
}

function buildBoxPart(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  const mat = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), quat, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);
  return geo.toNonIndexed();
}

function buildGlowStrip(from: THREE.Vector3, to: THREE.Vector3, inwardDir: THREE.Vector3, width: number): THREE.BufferGeometry {
  const p0 = from.clone();
  const p1 = from.clone().addScaledVector(inwardDir, width);
  const p2 = to.clone();
  const p3 = to.clone().addScaledVector(inwardDir, width);
  const positions = new Float32Array([
    p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z,
    p1.x, p1.y, p1.z, p3.x, p3.y, p3.z, p2.x, p2.y, p2.z,
  ]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export class CockpitRig {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly screen: CockpitScreen;
  private readonly root: THREE.Group;
  private readonly frameMaterial: THREE.ShaderMaterial;
  private readonly edgeMaterial: THREE.ShaderMaterial;
  private readonly screenMaterial: THREE.ShaderMaterial;
  private readonly frameGeometry: THREE.BufferGeometry;
  private readonly edgeGeometry: THREE.BufferGeometry;
  private readonly screenGeometry: THREE.BufferGeometry;
  private readonly stickers: ReturnType<typeof createRearStickersMesh>;
  private readonly tmpSun = new THREE.Vector3();
  private readonly tmpQuatInv = new THREE.Quaternion();

  constructor(aspect: number) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(54, aspect, 0.05, 20);
    this.camera.position.set(0, 0, 0);

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.screen = new CockpitScreen();

    // 1 merged opaque structural frame/ribs BufferGeometry (center canopy & rear glass open!)
    const parts: THREE.BufferGeometry[] = [
      // Front left & right sweeping A-pillars
      buildStrut(new THREE.Vector3(-1.38, -0.58, -1.16), new THREE.Vector3(-1.04, 0.36, -1.42), 0.042),
      buildStrut(new THREE.Vector3(-1.04, 0.36, -1.42), new THREE.Vector3(-0.62, 0.88, -1.18), 0.036),
      buildStrut(new THREE.Vector3(1.38, -0.58, -1.16), new THREE.Vector3(1.04, 0.36, -1.42), 0.042),
      buildStrut(new THREE.Vector3(1.04, 0.36, -1.42), new THREE.Vector3(0.62, 0.88, -1.18), 0.036),
      // Front upper canopy arch rib + collar gussets
      buildStrut(new THREE.Vector3(-0.62, 0.88, -1.18), new THREE.Vector3(0.0, 0.96, -1.12), 0.034),
      buildStrut(new THREE.Vector3(0.0, 0.96, -1.12), new THREE.Vector3(0.62, 0.88, -1.18), 0.034),
      buildBoxPart(0.14, 0.09, 0.09, 0.0, 0.96, -1.12),
      buildBoxPart(0.10, 0.09, 0.10, -1.04, 0.36, -1.42, 0, 0.15, -0.22),
      buildBoxPart(0.10, 0.09, 0.10, 1.04, 0.36, -1.42, 0, -0.15, 0.22),
      buildBoxPart(0.09, 0.08, 0.09, -0.62, 0.88, -1.18, 0, 0, -0.45),
      buildBoxPart(0.09, 0.08, 0.09, 0.62, 0.88, -1.18, 0, 0, 0.45),
      // Side wing braces connecting front toward cabin flanks
      buildStrut(new THREE.Vector3(-1.46, -0.22, -0.95), new THREE.Vector3(-1.04, 0.36, -1.42), 0.026),
      buildStrut(new THREE.Vector3(1.46, -0.22, -0.95), new THREE.Vector3(1.04, 0.36, -1.42), 0.026),
      // Slim overhead spine rib connecting front arch peak to rear arch peak
      buildStrut(new THREE.Vector3(0.0, 0.96, -1.12), new THREE.Vector3(0.0, 1.06, 0.18), 0.026),
      buildStrut(new THREE.Vector3(0.0, 1.06, 0.18), new THREE.Vector3(0.0, 0.94, 1.38), 0.026),
      buildBoxPart(0.09, 0.06, 0.11, 0.0, 1.06, 0.18),
      // Rear glass arch at z = +1.4 framing weathered Earth stickers
      buildStrut(new THREE.Vector3(-1.12, -0.82, 1.40), new THREE.Vector3(-1.02, 0.34, 1.40), 0.036),
      buildStrut(new THREE.Vector3(-1.02, 0.34, 1.40), new THREE.Vector3(-0.62, 0.86, 1.40), 0.032),
      buildStrut(new THREE.Vector3(-0.62, 0.86, 1.40), new THREE.Vector3(0.0, 0.94, 1.38), 0.032),
      buildStrut(new THREE.Vector3(0.0, 0.94, 1.38), new THREE.Vector3(0.62, 0.86, 1.40), 0.032),
      buildStrut(new THREE.Vector3(0.62, 0.86, 1.40), new THREE.Vector3(1.02, 0.34, 1.40), 0.032),
      buildStrut(new THREE.Vector3(1.02, 0.34, 1.40), new THREE.Vector3(1.12, -0.82, 1.40), 0.036),
      buildBoxPart(0.12, 0.08, 0.09, 0.0, 0.94, 1.38),
      buildBoxPart(0.09, 0.08, 0.09, -1.02, 0.34, 1.40),
      buildBoxPart(0.09, 0.08, 0.09, 1.02, 0.34, 1.40),
      buildBoxPart(2.40, 0.16, 0.24, 0, -0.92, 1.40),
      // Side lower sills linking front dash flanks to rear arch base
      buildStrut(new THREE.Vector3(-1.38, -0.62, -1.16), new THREE.Vector3(-1.12, -0.82, 1.40), 0.044),
      buildStrut(new THREE.Vector3(1.38, -0.62, -1.16), new THREE.Vector3(1.12, -0.82, 1.40), 0.044),
      // Lower dash apron extending deep enough to prevent star gaps on tall portrait screens
      buildBoxPart(3.4, 1.15, 0.34, 0, -1.28, -1.30, -0.10, 0, 0),
      // Upper cowl flanks flanking the console recess
      buildBoxPart(0.95, 0.14, 0.46, -0.94, -0.64, -1.34, -0.12, 0.24, 0.10),
      buildBoxPart(0.95, 0.14, 0.46, 0.94, -0.64, -1.34, -0.12, -0.24, -0.10),
      // Console recessed backplate housing positioned behind angled screen
      buildBoxPart(0.98, 0.50, 0.10, 0, -0.46, -1.28, -0.24, 0, 0),
      // Slim bezel rails framing all 4 edges of the screen
      buildBoxPart(1.00, 0.04, 0.06, 0, -0.23, -1.29, -0.24, 0, 0),
      buildBoxPart(1.00, 0.04, 0.08, 0, -0.685, -1.18, -0.24, 0, 0),
      buildBoxPart(0.055, 0.48, 0.07, -0.465, -0.46, -1.23, -0.24, 0, 0),
      buildBoxPart(0.055, 0.48, 0.07, 0.465, -0.46, -1.23, -0.24, 0, 0),
    ];
    const mergedFrame = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!mergedFrame) throw new Error('Failed to merge cockpit frame BufferGeometry');
    this.frameGeometry = mergedFrame;
    this.frameMaterial = createCockpitFrameMaterial();
    this.root.add(new THREE.Mesh(this.frameGeometry, this.frameMaterial));

    // Narrow Fresnel edge-glow strips hugging strut inner edges (front + rear)
    const strips: THREE.BufferGeometry[] = [
      buildGlowStrip(new THREE.Vector3(-1.35, -0.55, -1.16), new THREE.Vector3(-1.01, 0.35, -1.42), new THREE.Vector3(0.95, -0.18, 0.12).normalize(), 0.095),
      buildGlowStrip(new THREE.Vector3(-1.01, 0.35, -1.42), new THREE.Vector3(-0.61, 0.85, -1.18), new THREE.Vector3(0.72, -0.62, 0.22).normalize(), 0.09),
      buildGlowStrip(new THREE.Vector3(1.35, -0.55, -1.16), new THREE.Vector3(1.01, 0.35, -1.42), new THREE.Vector3(-0.95, -0.18, 0.12).normalize(), 0.095),
      buildGlowStrip(new THREE.Vector3(1.01, 0.35, -1.42), new THREE.Vector3(0.61, 0.85, -1.18), new THREE.Vector3(-0.72, -0.62, 0.22).normalize(), 0.09),
      buildGlowStrip(new THREE.Vector3(-0.61, 0.85, -1.18), new THREE.Vector3(0.0, 0.93, -1.12), new THREE.Vector3(0.0, -1.0, 0.15).normalize(), 0.075),
      buildGlowStrip(new THREE.Vector3(0.0, 0.93, -1.12), new THREE.Vector3(0.61, 0.85, -1.18), new THREE.Vector3(0.0, -1.0, 0.15).normalize(), 0.075),
      buildGlowStrip(new THREE.Vector3(-0.99, 0.33, 1.40), new THREE.Vector3(-0.60, 0.83, 1.40), new THREE.Vector3(0.70, -0.70, -0.10).normalize(), 0.07),
      buildGlowStrip(new THREE.Vector3(0.99, 0.33, 1.40), new THREE.Vector3(0.60, 0.83, 1.40), new THREE.Vector3(-0.70, -0.70, -0.10).normalize(), 0.07),
    ];
    const mergedEdges = mergeGeometries(strips, false);
    strips.forEach((g) => g.dispose());
    if (!mergedEdges) throw new Error('Failed to merge cockpit Fresnel edge strips');
    this.edgeGeometry = mergedEdges;
    this.edgeMaterial = createEdgeStripMaterial();
    this.root.add(new THREE.Mesh(this.edgeGeometry, this.edgeMaterial));

    // Weathered Earth-memory stickers on rear interior glass arch (z = +1.38)
    this.stickers = createRearStickersMesh();
    this.root.add(this.stickers.mesh);

    // Angled opaque diegetic console display (512x256 CanvasTexture, 2:1 aspect)
    this.screenGeometry = new THREE.PlaneGeometry(0.86, 0.43);
    this.screenMaterial = createCockpitScreenMaterial(this.screen.texture);
    const screenMesh = new THREE.Mesh(this.screenGeometry, this.screenMaterial);
    screenMesh.position.set(0, -0.46, -1.21);
    screenMesh.rotation.x = -0.24;
    this.root.add(screenMesh);

    this.setAspect(aspect);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    if (aspect < 0.75) {
      // Portrait phone: raise console cleanly above bottom touch zone (136..176px)
      this.camera.fov = 74;
      this.root.position.set(0, 0.16, -0.28);
    } else if (aspect < 1.0) {
      this.camera.fov = 66;
      this.root.position.set(0, 0.08, -0.14);
    } else {
      // Landscape: keep entire console bezel (incl. SECTOR/B-STAR/NOMINAL) visible between Engine On & STICK
      this.camera.fov = 56;
      this.root.position.set(0, 0.11, -0.09);
    }
    this.camera.updateProjectionMatrix();
  }

  update(
    state: ShipState,
    worldSunDir: THREE.Vector3,
    freeLookQuat: THREE.Quaternion,
    elapsed: number,
    dt: number,
    forceScreen = false
  ): void {
    this.screen.update(state, dt, forceScreen);
    this.tmpQuatInv.set(state.quat.x, state.quat.y, state.quat.z, state.quat.w).invert();
    this.tmpSun.copy(worldSunDir).applyQuaternion(this.tmpQuatInv).normalize();
    this.frameMaterial.uniforms.uSunDir.value.copy(this.tmpSun);
    this.frameMaterial.uniforms.uLightColor.value.setRGB(state.starLightR, state.starLightG, state.starLightB);
    this.frameMaterial.uniforms.uEngineGlow.value = state.throttleBlend;
    this.edgeMaterial.uniforms.uAlpha.value = 0.34 + 0.16 * state.throttleBlend;
    this.screenMaterial.uniforms.uTime.value = elapsed;

    this.camera.quaternion.copy(freeLookQuat);
    this.root.rotation.set(-state.leadPitch * 0.45, -state.leadYaw * 0.45, state.bankAngle * 0.18);
  }

  dispose(): void {
    this.screen.dispose();
    this.frameGeometry.dispose();
    this.frameMaterial.dispose();
    this.edgeGeometry.dispose();
    this.edgeMaterial.dispose();
    this.screenGeometry.dispose();
    this.screenMaterial.dispose();
    this.stickers.geometry.dispose();
    this.stickers.material.dispose();
    this.stickers.texture.dispose();
  }
}
