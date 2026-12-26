import * as THREE from 'three';
import { NODES, REAR_BULKHEAD, rearBulkheadPoint, type NodeTuple } from './cockpitGeometry';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _ab = new THREE.Vector3();
const _ac = new THREE.Vector3();
const _n = new THREE.Vector3();
const _ctr = new THREE.Vector3();

class GlassAcc {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly uv: number[] = [];
  readonly calm: number[] = [];

  triInward(
    p0: NodeTuple, p1: NodeTuple, p2: NodeTuple,
    uv0: [number, number], uv1: [number, number], uv2: [number, number],
    calm: number
  ): void {
    _a.set(p0[0], p0[1], p0[2]);
    _b.set(p1[0], p1[1], p1[2]);
    _c.set(p2[0], p2[1], p2[2]);
    _ab.subVectors(_b, _a);
    _ac.subVectors(_c, _a);
    _n.crossVectors(_ab, _ac);
    if (_n.lengthSq() < 1e-12) return;
    _ctr.set(
      (p0[0] + p1[0] + p2[0]) / 3,
      (p0[1] + p1[1] + p2[1]) / 3,
      (p0[2] + p1[2] + p2[2]) / 3
    );
    let b = _b;
    let c = _c;
    let uvb = uv1;
    let uvc = uv2;
    if (_n.dot(_ctr) > 0) {
      _n.negate();
      b = _c;
      c = _b;
      uvb = uv2;
      uvc = uv1;
    }
    _n.normalize();
    this.pos.push(_a.x, _a.y, _a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.nrm.push(_n.x, _n.y, _n.z, _n.x, _n.y, _n.z, _n.x, _n.y, _n.z);
    this.uv.push(uv0[0], uv0[1], uvb[0], uvb[1], uvc[0], uvc[1]);
    this.calm.push(calm, calm, calm);
  }

  quadInward(p0: NodeTuple, p1: NodeTuple, p2: NodeTuple, p3: NodeTuple, calm: number): void {
    this.triInward(p0, p1, p2, [0, 0], [1, 0], [1, 1], calm);
    this.triInward(p0, p2, p3, [0, 0], [1, 1], [0, 1], calm);
  }

  toGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('aCalm', new THREE.Float32BufferAttribute(this.calm, 1));
    return geo;
  }
}

export function buildCanopyGlassGeometry(): THREE.BufferGeometry {
  const acc = new GlassAcc();

  // Primary coplanar glazing panes (aCalm = 1.0)
  acc.quadInward(NODES.S_FC_L, NODES.S_FC_R, NODES.B_FC_R, NODES.B_FC_L, 1.0);
  acc.quadInward(NODES.S_FQ_L, NODES.S_FC_L, NODES.B_FC_L, NODES.B_FQ_L, 1.0);
  acc.quadInward(NODES.S_FC_R, NODES.S_FQ_R, NODES.B_FQ_R, NODES.B_FC_R, 1.0);
  acc.quadInward(NODES.S_MD_L, NODES.S_FQ_L, NODES.B_FQ_L, NODES.B_MD_L, 1.0);
  acc.quadInward(NODES.S_FQ_R, NODES.S_MD_R, NODES.B_MD_R, NODES.B_FQ_R, 1.0);
  acc.quadInward(NODES.S_AQ_L, NODES.S_MD_L, NODES.B_MD_L, NODES.B_AQ_L, 1.0);
  acc.quadInward(NODES.S_MD_R, NODES.S_AQ_R, NODES.B_AQ_R, NODES.B_MD_R, 1.0);
  acc.quadInward(NODES.S_RB_L, NODES.S_AQ_L, NODES.B_AQ_L, NODES.B_RB_L, 1.0);
  acc.quadInward(NODES.S_AQ_R, NODES.S_RB_R, NODES.B_RB_R, NODES.B_AQ_R, 1.0);

  // Twin-spine panoramic skylight panes
  acc.quadInward(NODES.B_SP_F_L, NODES.B_SP_F_R, NODES.B_SP_M_R, NODES.B_SP_M_L, 1.0);
  acc.quadInward(NODES.B_SP_M_L, NODES.B_SP_M_R, NODES.B_SP_A_R, NODES.B_SP_A_L, 1.0);

  // Explicit diagonal-creased stealth shoulder facets between spine and brow rails
  acc.triInward(NODES.B_SP_F_L, NODES.B_FC_L, NODES.B_FQ_L, [0, 0], [1, 0], [1, 0.5], 1.0);
  acc.triInward(NODES.B_SP_F_L, NODES.B_FQ_L, NODES.B_SP_M_L, [0, 0], [1, 0.5], [0, 1], 1.0);
  acc.triInward(NODES.B_SP_M_L, NODES.B_FQ_L, NODES.B_MD_L, [0, 0], [1, 0], [1, 1], 1.0);
  acc.triInward(NODES.B_SP_M_L, NODES.B_MD_L, NODES.B_AQ_L, [0, 0], [1, 0], [1, 0.6], 1.0);
  acc.triInward(NODES.B_SP_M_L, NODES.B_AQ_L, NODES.B_SP_A_L, [0, 0], [1, 0.6], [0, 1], 1.0);
  acc.triInward(NODES.B_SP_A_L, NODES.B_AQ_L, NODES.B_RB_L, [0, 0], [1, 0], [1, 1], 1.0);

  acc.triInward(NODES.B_SP_F_R, NODES.B_FQ_R, NODES.B_FC_R, [0, 0], [1, 0.5], [1, 0], 1.0);
  acc.triInward(NODES.B_SP_F_R, NODES.B_SP_M_R, NODES.B_FQ_R, [0, 0], [0, 1], [1, 0.5], 1.0);
  acc.triInward(NODES.B_SP_M_R, NODES.B_MD_R, NODES.B_FQ_R, [0, 0], [1, 1], [1, 0], 1.0);
  acc.triInward(NODES.B_SP_M_R, NODES.B_AQ_R, NODES.B_MD_R, [0, 0], [1, 0.6], [1, 0], 1.0);
  acc.triInward(NODES.B_SP_M_R, NODES.B_SP_A_R, NODES.B_AQ_R, [0, 0], [0, 1], [1, 0.6], 1.0);
  acc.triInward(NODES.B_SP_A_R, NODES.B_RB_R, NODES.B_AQ_R, [0, 0], [1, 1], [1, 0], 1.0);

  // Planar 8°-canted rear bulkhead glass pane attenuated to 0.6x reflection for sticker clarity
  const { halfW, yMin, yMax, glassInset } = REAR_BULKHEAD;
  const rBL = rearBulkheadPoint(halfW, yMin, glassInset);
  const rBR = rearBulkheadPoint(-halfW, yMin, glassInset);
  const rTR = rearBulkheadPoint(-halfW, yMax, glassInset);
  const rTL = rearBulkheadPoint(halfW, yMax, glassInset);
  acc.quadInward(rBL, rBR, rTR, rTL, 0.6);

  return acc.toGeometry();
}

// Explicit 4-corner quad avoids Euler sign ambiguity; u=0 at +X keeps stickers unmirrored facing +Z.
export function buildRearStickersGeometry(): THREE.BufferGeometry {
  const { halfW, yMin, yMax, stickerInset } = REAR_BULKHEAD;
  const bl = rearBulkheadPoint(halfW, yMin, stickerInset);
  const br = rearBulkheadPoint(-halfW, yMin, stickerInset);
  const tr = rearBulkheadPoint(-halfW, yMax, stickerInset);
  const tl = rearBulkheadPoint(halfW, yMax, stickerInset);

  const positions = new Float32Array([
    bl[0], bl[1], bl[2], br[0], br[1], br[2], tr[0], tr[1], tr[2],
    bl[0], bl[1], bl[2], tr[0], tr[1], tr[2], tl[0], tl[1], tl[2],
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}
