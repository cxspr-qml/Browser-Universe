import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const HUMANOID_WIRE_COUNT = 27;
export const HUMANOID_PART_COUNT = 12;

/**
 * Canonical 3 ft (0.915 m) humanoid joint anchors in body space (+Y up, +Z forward).
 * Values represent the +X side; mirror X by -1 for the left limb.
 * uPartMats[12]: 0=torso/collar/heart/pelvis/spine/canisters/hoses, 1=head/brain/dome,
 * 2/3=L/R upper arm, 4/5=L/R forearm, 6/7=L/R palm+fingers, 8/9=L/R thigh, 10/11=L/R shin+boot.
 */
export const HUMANOID_JOINTS = {
  shoulder: [0.115, 0.536, 0.005] as readonly [number, number, number],
  elbow: [0.162, 0.452, -0.008] as readonly [number, number, number],
  wrist: [0.195, 0.355, 0.025] as readonly [number, number, number],
  knee: [0.083, 0.192, 0.006] as readonly [number, number, number],
  ankle: [0.091, 0.068, -0.014] as readonly [number, number, number],
} as const;

export interface HumanoidMaterialSpec {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly metalness: number;
  readonly roughness: number;
  readonly emissive: number;
}

export const HUMANOID_COLORS = {
  gunmetal_clean: { r: 0.055, g: 0.058, b: 0.064, metalness: 0.85, roughness: 0.30, emissive: 0.0 },
  titanium_dark: { r: 0.085, g: 0.090, b: 0.102, metalness: 0.88, roughness: 0.34, emissive: 0.0 },
  steel_satin: { r: 0.360, g: 0.375, b: 0.400, metalness: 0.92, roughness: 0.28, emissive: 0.0 },
  steel: { r: 0.260, g: 0.255, b: 0.250, metalness: 1.0, roughness: 0.26, emissive: 0.0 },
  gold: { r: 0.586, g: 0.334, b: 0.068, metalness: 1.0, roughness: 0.30, emissive: 0.0 },
  copper: { r: 0.437, g: 0.142, b: 0.034, metalness: 1.0, roughness: 0.30, emissive: 0.0 },

  visor_clean: { r: 0.008, g: 0.009, b: 0.012, metalness: 0.08, roughness: 0.09, emissive: 0.0 },
  eye: { r: 1.0, g: 0.511, b: 0.041, metalness: 0.0, roughness: 0.12, emissive: 1.0 },
  amber: { r: 1.0, g: 0.453, b: 0.034, metalness: 0.0, roughness: 0.18, emissive: 0.88 },
  heartred: { r: 0.95, g: 0.42, b: 0.08, metalness: 0.0, roughness: 0.20, emissive: 0.92 },

  purple: { r: 0.36, g: 0.12, b: 0.68, metalness: 0.15, roughness: 0.38, emissive: 0.22 },
  green: { r: 0.08, g: 0.58, b: 0.26, metalness: 0.15, roughness: 0.38, emissive: 0.22 },
  orange: { r: 0.92, g: 0.36, b: 0.04, metalness: 0.15, roughness: 0.36, emissive: 0.30 },
  magenta: { r: 0.72, g: 0.09, b: 0.48, metalness: 0.15, roughness: 0.36, emissive: 0.26 },
  red: { r: 0.78, g: 0.08, b: 0.08, metalness: 0.15, roughness: 0.36, emissive: 0.25 },
  crimson_vessel: { r: 0.46, g: 0.04, b: 0.07, metalness: 0.10, roughness: 0.42, emissive: 0.18 },
  rose_vessel: { r: 0.66, g: 0.16, b: 0.28, metalness: 0.10, roughness: 0.40, emissive: 0.20 },
  coral_nerve: { r: 0.88, g: 0.30, b: 0.18, metalness: 0.08, roughness: 0.34, emissive: 0.28 },
  subbrain_diffuser: { r: 0.42, g: 0.34, b: 0.28, metalness: 0.35, roughness: 0.48, emissive: 0.16 },
  midline_seam_glow: { r: 1.0, g: 0.54, b: 0.10, metalness: 0.0, roughness: 0.15, emissive: 0.95 },

  glass_dome: { r: 0.82, g: 0.88, b: 0.94, metalness: 0.04, roughness: 0.46, emissive: 0.0 },
  heart_capsule: { r: 0.86, g: 0.84, b: 0.82, metalness: 0.04, roughness: 0.42, emissive: 0.0 },
  carbon_hose: { r: 0.038, g: 0.040, b: 0.046, metalness: 0.32, roughness: 0.56, emissive: 0.0 },
  rubber_joint: { r: 0.025, g: 0.027, b: 0.032, metalness: 0.18, roughness: 0.68, emissive: 0.0 },
} as const satisfies Record<string, HumanoidMaterialSpec>;

export function buildMatProps(
  mat: HumanoidMaterialSpec,
  partId: number,
): [number, number, number, number] {
  return [mat.metalness, mat.roughness, mat.emissive, partId];
}

const STRIP_ATTRS = ['uv', 'uv1', 'uv2', 'color', 'tangent'] as const;
const UP = new THREE.Vector3(0, 1, 0);
const _pos = new THREE.Vector3();
const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();

export function composeTRS(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.Matrix4 {
  _pos.set(x, y, z);
  _euler.set(rx, ry, rz);
  _quat.setFromEuler(_euler);
  _scale.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_pos, _quat, _scale);
}

/** Orients local +Y axis from a to b so cylinders span exact joint endpoints. */
export function composeSegment(
  a: THREE.Vector3,
  b: THREE.Vector3,
  scaleX = 1,
  scaleZ = 1,
): THREE.Matrix4 {
  _dir.subVectors(b, a);
  const len = _dir.length();
  if (len < 1e-6) {
    return new THREE.Matrix4().makeTranslation(a.x, a.y, a.z);
  }
  _dir.multiplyScalar(1 / len);
  _mid.addVectors(a, b).multiplyScalar(0.5);
  if (_dir.y < -0.9999) {
    _quat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
  } else {
    _quat.setFromUnitVectors(UP, _dir);
  }
  _scale.set(scaleX, 1, scaleZ);
  return new THREE.Matrix4().compose(_mid, _quat, _scale);
}

export class HumanoidPartBuilder {
  private readonly geos: THREE.BufferGeometry[] = [];
  private triCount = 0;

  add(
    geo: THREE.BufferGeometry,
    mat: HumanoidMaterialSpec,
    partId: number,
    matrix?: THREE.Matrix4,
    ao = 1.0,
  ): void {
    const work = geo.index ? geo.toNonIndexed() : geo;
    if (work !== geo) {
      geo.dispose();
    }

    // Preserve vertex cavity AO baked into `color` by humanoidSculpt before stripping.
    const aoAttr = work.getAttribute('color');
    let vertAo: Float32Array | null = null;
    if (aoAttr) {
      vertAo = new Float32Array(aoAttr.count);
      for (let i = 0; i < aoAttr.count; i++) {
        vertAo[i] = Math.max(0.25, Math.min(1.15, aoAttr.getX(i)));
      }
    }

    for (let i = 0; i < STRIP_ATTRS.length; i++) {
      const name = STRIP_ATTRS[i];
      if (work.getAttribute(name)) {
        work.deleteAttribute(name);
      }
    }

    const posAttr = work.getAttribute('position');
    const count = posAttr.count;
    // Snapshot pre-transform local coordinates so frosted glass noise stays UV-free and symmetric.
    const objPos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      objPos[o] = posAttr.getX(i);
      objPos[o + 1] = posAttr.getY(i);
      objPos[o + 2] = posAttr.getZ(i);
    }

    if (matrix) {
      work.applyMatrix4(matrix);
    }

    if (!work.getAttribute('normal')) {
      work.computeVertexNormals();
    }

    const colors = new Float32Array(count * 3);
    const props = new Float32Array(count * 4);
    const [pm, pr, pe, pid] = buildMatProps(mat, partId);
    const clampedAo = Math.max(0.25, Math.min(1.15, ao));
    for (let i = 0; i < count; i++) {
      const k = vertAo ? vertAo[i] * clampedAo : clampedAo;
      const o3 = i * 3;
      colors[o3] = Math.min(1.0, mat.r * k);
      colors[o3 + 1] = Math.min(1.0, mat.g * k);
      colors[o3 + 2] = Math.min(1.0, mat.b * k);
      const o4 = i * 4;
      props[o4] = pm;
      props[o4 + 1] = pr;
      props[o4 + 2] = pe;
      props[o4 + 3] = pid;
    }

    work.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    work.setAttribute('aMatProps', new THREE.Float32BufferAttribute(props, 4));
    work.setAttribute('aObjPos', new THREE.Float32BufferAttribute(objPos, 3));

    this.geos.push(work);
    this.triCount += count / 3;
  }

  getTriCount(): number {
    return this.triCount;
  }

  build(): THREE.BufferGeometry {
    if (this.geos.length === 0) {
      const empty = new THREE.BufferGeometry();
      empty.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
      empty.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
      empty.setAttribute('aColor', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
      empty.setAttribute('aMatProps', new THREE.Float32BufferAttribute(new Float32Array(0), 4));
      empty.setAttribute('aObjPos', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
      return empty;
    }
    const merged = mergeGeometries(this.geos, false);
    this.dispose();
    if (!merged) {
      throw new Error('HumanoidPartBuilder: mergeGeometries returned null');
    }
    return merged;
  }

  dispose(): void {
    for (let i = 0; i < this.geos.length; i++) {
      this.geos[i].dispose();
    }
    this.geos.length = 0;
    this.triCount = 0;
  }
}
