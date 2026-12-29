import * as THREE from 'three';
import type { BeltQuerySource } from '../sim/beltCollision';
import type { BeltDef } from '../types/space';
import { compressWorldToCamera, type CompressedPoint } from './horizonCompress';

const PALETTE = [0x6d6660, 0x8b8178, 0x544e4a, 0x8da0b0];
const BELT_BETA_MAX = 0.68;

interface OptionalDisposable {
  dispose?: () => void;
}

export class FrostBelt implements BeltQuerySource {
  readonly mesh: THREE.InstancedMesh;
  readonly innerR: number;
  readonly outerR: number;
  readonly thickness: number;
  readonly spinSpeed: number;
  readonly positions: Float32Array;
  readonly scales: Float32Array;
  private readonly quats: Float32Array;
  private readonly mat: THREE.ShaderMaterial;
  private readonly collisionSource: BeltQuerySource;

  private readonly cp: CompressedPoint = { rx: 0, ry: 0, rz: 0, trueDist: 1, renderDist: 1, scale: 1 };
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();

  constructor(def: BeltDef, geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial, count: number) {
    this.mat = mat;
    this.innerR = def.innerR;
    this.outerR = def.outerR;
    this.thickness = def.thickness;
    this.spinSpeed = def.spinSpeed;
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.frustumCulled = false;
    this.positions = new Float32Array(count * 3);
    this.scales = new Float32Array(count);
    this.quats = new Float32Array(count * 4);

    const color = new THREE.Color();
    const euler = new THREE.Euler();
    let s = Math.floor(def.seed * 9973) >>> 0;
    const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = def.innerR + rng() * (def.outerR - def.innerR);
      this.positions[i * 3] = Math.cos(a) * r;
      this.positions[i * 3 + 1] = (rng() - 0.5) * def.thickness;
      this.positions[i * 3 + 2] = Math.sin(a) * r;
      this.scales[i] = 40 + rng() * 110;
      euler.set(rng() * 6.2, rng() * 6.2, rng() * 6.2);
      this.tmpQuat.setFromEuler(euler);
      this.quats[i * 4] = this.tmpQuat.x;
      this.quats[i * 4 + 1] = this.tmpQuat.y;
      this.quats[i * 4 + 2] = this.tmpQuat.z;
      this.quats[i * 4 + 3] = this.tmpQuat.w;
      color.setHex(PALETTE[Math.floor(rng() * PALETTE.length)]);
      this.mesh.setColorAt(i, color);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    this.collisionSource = {
      innerR: this.innerR,
      outerR: this.outerR,
      thickness: this.thickness,
      spinSpeed: this.spinSpeed,
      count: this.mesh.count,
      positions: this.positions,
      scales: this.scales,
    };
  }

  get count(): number {
    return this.mesh.count;
  }

  getCount(): number {
    return this.mesh.count;
  }

  getCollisionSource(): BeltQuerySource {
    this.collisionSource.count = this.mesh.count;
    return this.collisionSource;
  }

  shatterRock(index: number): void {
    if (index < 0 || index >= this.mesh.count) return;
    this.scales[index] = 0;
    this.tmpMat.makeScale(0, 0, 0);
    this.mesh.setMatrixAt(index, this.tmpMat);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(
    camX: number,
    camY: number,
    camZ: number,
    simTime: number,
    starCol: [number, number, number],
    beta = 0
  ): void {
    if (beta > BELT_BETA_MAX) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    const spin = simTime * this.spinSpeed;
    const cs = Math.cos(spin);
    const sn = Math.sin(spin);
    const count = this.mesh.count;
    for (let i = 0; i < count; i++) {
      const rockScale = this.scales[i];
      if (rockScale <= 0) {
        this.tmpMat.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.tmpMat);
        continue;
      }
      const bx = this.positions[i * 3];
      const by = this.positions[i * 3 + 1];
      const bz = this.positions[i * 3 + 2];
      compressWorldToCamera(bx * cs - bz * sn, by, bx * sn + bz * cs, camX, camY, camZ, this.cp);
      this.tmpPos.set(this.cp.rx, this.cp.ry, this.cp.rz);
      this.tmpQuat.set(this.quats[i * 4], this.quats[i * 4 + 1], this.quats[i * 4 + 2], this.quats[i * 4 + 3]);
      this.tmpScale.setScalar(rockScale * this.cp.scale);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.mesh.setMatrixAt(i, this.tmpMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mat.uniforms.uLightColor.value.setRGB(starCol[0], starCol[1], starCol[2]);

    const len = Math.hypot(camX, camY, camZ);
    if (len > 1e-4) {
      const inv = 1 / len;
      this.mat.uniforms.uSunDir.value.set(-camX * inv, -camY * inv, -camZ * inv);
    } else {
      this.mat.uniforms.uSunDir.value.set(0, 1, 0);
    }
  }

  dispose(): void {
    const im = this.mesh.instanceMatrix as OptionalDisposable;
    if (typeof im.dispose === 'function') im.dispose();
    const ic = this.mesh.instanceColor as OptionalDisposable | null;
    if (ic && typeof ic.dispose === 'function') ic.dispose();
    this.mesh.dispose();
  }
}
