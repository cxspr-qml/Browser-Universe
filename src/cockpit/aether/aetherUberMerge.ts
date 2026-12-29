import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const MAT_MODE_ISO = 0;
export const MAT_MODE_LINEAR = 0.33;
export const MAT_MODE_RADIAL = 0.66;
export const MAT_MODE_EMISSIVE = 1.0;

const STRIP_ATTRS = ['uv', 'uv1', 'uv2', 'color', 'tangent'] as const;

const _tmpColor = new THREE.Color();
const _tmpMat = new THREE.Matrix4();

function clampByte(v: number): number {
  const n = Math.round(v * 255);
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

/**
 * Merges static opaque geometries into a single draw call with packed
 * Uint8 color (aColor) and material-property (aMatProps) vertex attributes.
 */
export class UberBatchBuilder {
  private readonly geos: THREE.BufferGeometry[] = [];

  add(
    geo: THREE.BufferGeometry,
    colorHex: number | THREE.Color,
    metal: number,
    rough: number,
    mode = MAT_MODE_ISO,
    ao = 1.0,
    matrix?: THREE.Matrix4,
  ): void {
    const work = geo.index ? geo.toNonIndexed() : geo;
    if (work !== geo) {
      geo.dispose();
    }

    for (let i = 0; i < STRIP_ATTRS.length; i++) {
      const attrName = STRIP_ATTRS[i];
      if (work.getAttribute(attrName)) {
        work.deleteAttribute(attrName);
      }
    }

    if (matrix) {
      work.applyMatrix4(matrix);
    }

    if (!work.getAttribute('normal')) {
      work.computeVertexNormals();
    }

    const pos = work.getAttribute('position');
    const count = pos.count;

    if (colorHex instanceof THREE.Color) {
      _tmpColor.copy(colorHex);
    } else {
      _tmpColor.setHex(colorHex);
    }

    const cr = clampByte(_tmpColor.r);
    const cg = clampByte(_tmpColor.g);
    const cb = clampByte(_tmpColor.b);
    const colors = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      colors[o] = cr;
      colors[o + 1] = cg;
      colors[o + 2] = cb;
    }

    const pm = clampByte(metal);
    const pr = clampByte(rough);
    const pa = clampByte(ao);
    const pd = clampByte(mode);
    const props = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      props[o] = pm;
      props[o + 1] = pr;
      props[o + 2] = pa;
      props[o + 3] = pd;
    }

    work.setAttribute('aColor', new THREE.Uint8BufferAttribute(colors, 3, true));
    work.setAttribute('aMatProps', new THREE.Uint8BufferAttribute(props, 4, true));
    this.geos.push(work);
  }

  addMesh(
    mesh: THREE.Mesh,
    colorHex: number | THREE.Color,
    metal: number,
    rough: number,
    mode = MAT_MODE_ISO,
    ao = 1.0,
  ): void {
    mesh.updateMatrix();
    _tmpMat.copy(mesh.matrix);
    let parent = mesh.parent;
    while (parent) {
      parent.updateMatrix();
      _tmpMat.premultiply(parent.matrix);
      parent = parent.parent;
    }
    this.add(mesh.geometry.clone(), colorHex, metal, rough, mode, ao, _tmpMat);
  }

  isEmpty(): boolean {
    return this.geos.length === 0;
  }

  build(material: THREE.ShaderMaterial, name = 'AetherUberMesh'): THREE.Mesh {
    const geometry = this.geos.length > 0 ? mergeGeometries(this.geos, false) : new THREE.BufferGeometry();
    this.dispose();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.frustumCulled = false;
    return mesh;
  }

  dispose(): void {
    for (let i = 0; i < this.geos.length; i++) {
      this.geos[i].dispose();
    }
    this.geos.length = 0;
  }
}
