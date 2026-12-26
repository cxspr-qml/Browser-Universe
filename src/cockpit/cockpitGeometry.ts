import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const REAR_CANT_RAD = (8 * Math.PI) / 180;
const REAR_SILL_Z = 1.42;
const REAR_SILL_Y = -0.34;
const REAR_BROW_Y = 0.72;
const REAR_BROW_Z = REAR_SILL_Z - (REAR_BROW_Y - REAR_SILL_Y) * Math.tan(REAR_CANT_RAD);

export const REAR_BULKHEAD = {
  halfW: 0.62,
  yMin: -0.30,
  yMax: 0.66,
  glassInset: -0.002,
  stickerInset: -0.018,
} as const;

export const NODES = {
  S_FC_L: [-0.74, -0.34, -1.86], S_FC_R: [0.74, -0.34, -1.86],
  S_FQ_L: [-1.28, -0.34, -1.24], S_FQ_R: [1.28, -0.34, -1.24],
  S_MD_L: [-1.36, -0.34, -0.06], S_MD_R: [1.36, -0.34, -0.06],
  S_AQ_L: [-1.18, -0.34, 1.02], S_AQ_R: [1.18, -0.34, 1.02],
  S_RB_L: [-0.82, -0.34, REAR_SILL_Z], S_RB_R: [0.82, -0.34, REAR_SILL_Z],
  B_FC_L: [-0.56, 0.58, -1.10], B_FC_R: [0.56, 0.58, -1.10],
  B_SP_F_L: [-0.46, 0.58, -1.10], B_SP_F_R: [0.46, 0.58, -1.10],
  B_SP_M_L: [-0.46, 0.74, -0.06], B_SP_M_R: [0.46, 0.74, -0.06],
  B_SP_A_L: [-0.46, REAR_BROW_Y, REAR_BROW_Z], B_SP_A_R: [0.46, REAR_BROW_Y, REAR_BROW_Z],
  B_FQ_L: [-0.9589, 0.62, -0.60], B_FQ_R: [0.9589, 0.62, -0.60],
  B_MD_L: [-0.9803, 0.66, -0.06], B_MD_R: [0.9803, 0.66, -0.06],
  B_AQ_L: [-0.8251, 0.70, 0.78], B_AQ_R: [0.8251, 0.70, 0.78],
  B_RB_L: [-0.82, REAR_BROW_Y, REAR_BROW_Z], B_RB_R: [0.82, REAR_BROW_Y, REAR_BROW_Z],
  F_FC_L: [-0.58, -0.92, -1.52], F_FC_R: [0.58, -0.92, -1.52],
  F_FQ_L: [-0.98, -0.92, -1.04], F_FQ_R: [0.98, -0.92, -1.04],
  F_MD_L: [-1.06, -0.92, -0.06], F_MD_R: [1.06, -0.92, -0.06],
  F_AQ_L: [-0.94, -0.92, 0.88], F_AQ_R: [0.94, -0.92, 0.88],
  F_RB_L: [-0.70, -0.92, 1.28], F_RB_R: [0.70, -0.92, 1.28],
} as const;

export type NodeTuple = readonly [number, number, number];
type NodeKey = keyof typeof NODES;

// Perpendicular offset along inward normal [0, -sin(8°), -cos(8°)] preserves exact glass-to-sticker gap.
export function rearBulkheadPoint(x: number, y: number, inset: number): [number, number, number] {
  const zBase = REAR_SILL_Z - (y - REAR_SILL_Y) * Math.tan(REAR_CANT_RAD);
  const d = -inset;
  return [x, y - d * Math.sin(REAR_CANT_RAD), zBase - d * Math.cos(REAR_CANT_RAD)];
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _ab = new THREE.Vector3(), _ac = new THREE.Vector3(), _n = new THREE.Vector3(), _ref = new THREE.Vector3();

function attachTrim(raw: THREE.BufferGeometry, mask: number, col: number): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw;
  g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
  const trim = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) { trim[i * 2] = mask; trim[i * 2 + 1] = col; }
  g.setAttribute('aTrim', new THREE.BufferAttribute(trim, 2));
  return g;
}

class MeshAcc {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly trim: number[] = [];
  tri(p0: NodeTuple, p1: NodeTuple, p2: NodeTuple, refDir: NodeTuple, mask = 0, col = 0): void {
    _a.set(p0[0], p0[1], p0[2]); _b.set(p1[0], p1[1], p1[2]); _c.set(p2[0], p2[1], p2[2]);
    _ab.subVectors(_b, _a); _ac.subVectors(_c, _a); _n.crossVectors(_ab, _ac);
    if (_n.lengthSq() < 1e-12) return;
    _ref.set(refDir[0], refDir[1], refDir[2]);
    let b = _b, c = _c;
    if (_n.dot(_ref) < 0) { _n.negate(); b = _c; c = _b; }
    _n.normalize();
    this.pos.push(_a.x, _a.y, _a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.nrm.push(_n.x, _n.y, _n.z, _n.x, _n.y, _n.z, _n.x, _n.y, _n.z);
    this.trim.push(mask, col, mask, col, mask, col);
  }
  triInward(p0: NodeTuple, p1: NodeTuple, p2: NodeTuple, mask = 0, col = 0): void {
    this.tri(p0, p1, p2, [-(p0[0] + p1[0] + p2[0]) / 3, -(p0[1] + p1[1] + p2[1]) / 3, -(p0[2] + p1[2] + p2[2]) / 3], mask, col);
  }
  quadInward(p0: NodeTuple, p1: NodeTuple, p2: NodeTuple, p3: NodeTuple, mask = 0, col = 0): void {
    this.triInward(p0, p1, p2, mask, col);
    this.triInward(p0, p2, p3, mask, col);
  }
  quadOut(p0: NodeTuple, p1: NodeTuple, p2: NodeTuple, p3: NodeTuple, cx: number, cy: number, cz: number): void {
    const r: NodeTuple = [(p0[0] + p1[0] + p2[0] + p3[0]) * 0.25 - cx, (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25 - cy, (p0[2] + p1[2] + p2[2] + p3[2]) * 0.25 - cz];
    this.tri(p0, p1, p2, r); this.tri(p0, p2, p3, r);
  }
  toGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setAttribute('aTrim', new THREE.Float32BufferAttribute(this.trim, 2));
    return geo;
  }
}

function pushPrism(acc: MeshAcc, t: [NodeTuple, NodeTuple, NodeTuple, NodeTuple], b: [NodeTuple, NodeTuple, NodeTuple, NodeTuple]): void {
  let cx = 0; let cy = 0; let cz = 0;
  for (let i = 0; i < 4; i++) { cx += t[i][0] + b[i][0]; cy += t[i][1] + b[i][1]; cz += t[i][2] + b[i][2]; }
  cx *= 0.125; cy *= 0.125; cz *= 0.125;
  acc.quadOut(t[0], t[1], t[2], t[3], cx, cy, cz);
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; acc.quadOut(t[i], t[j], b[j], b[i], cx, cy, cz); }
}

function buildBeam(p0: NodeTuple, p1: NodeTuple, halfW: number, halfH: number, bevel: number, mask = 0, col = 0): THREE.BufferGeometry {
  const start = new THREE.Vector3(p0[0], p0[1], p0[2]);
  const end = new THREE.Vector3(p1[0], p1[1], p1[2]);
  const axis = end.clone().sub(start).normalize();
  const up = Math.abs(axis.y) > 0.94 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(axis, up).normalize();
  const norm = new THREE.Vector3().crossVectors(side, axis).normalize();
  const bw = Math.min(bevel, halfW * 0.45); const bh = Math.min(bevel, halfH * 0.45);
  const prof: [number, number][] = [
    [-halfW + bw, halfH], [halfW - bw, halfH], [halfW, halfH - bh], [halfW, -halfH + bh],
    [halfW - bw, -halfH], [-halfW + bw, -halfH], [-halfW, -halfH + bh], [-halfW, halfH - bh],
  ];
  const r0: NodeTuple[] = []; const r1: NodeTuple[] = []; const tmp = new THREE.Vector3();
  for (const [sx, sy] of prof) {
    tmp.copy(start).addScaledVector(side, sx).addScaledVector(norm, sy); r0.push([tmp.x, tmp.y, tmp.z]);
    tmp.copy(end).addScaledVector(side, sx).addScaledVector(norm, sy); r1.push([tmp.x, tmp.y, tmp.z]);
  }
  const acc = new MeshAcc(); const n = prof.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n; const mx = (prof[i][0] + prof[j][0]) * 0.5; const my = (prof[i][1] + prof[j][1]) * 0.5;
    const out: NodeTuple = [side.x * mx + norm.x * my, side.y * mx + norm.y * my, side.z * mx + norm.z * my];
    acc.tri(r0[i], r1[i], r1[j], out, mask, col); acc.tri(r0[i], r1[j], r0[j], out, mask, col);
  }
  for (let i = 1; i < n - 1; i++) {
    acc.tri(r0[0], r0[i], r0[i + 1], [-axis.x, -axis.y, -axis.z]); acc.tri(r1[0], r1[i], r1[i + 1], [axis.x, axis.y, axis.z]);
  }
  return acc.toGeometry();
}

function buildBox(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, mask = 0, col = 0): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1)));
  return attachTrim(geo, mask, col);
}

function buildDeckAndDetails(parts: THREE.BufferGeometry[], consolePos: THREE.Vector3, consoleQuat: THREE.Quaternion): void {
  const acc = new MeshAcc();
  const sill: NodeTuple[] = [NODES.S_FC_L, NODES.S_FC_R, NODES.S_FQ_R, NODES.S_MD_R, NODES.S_AQ_R, NODES.S_RB_R, NODES.S_RB_L, NODES.S_AQ_L, NODES.S_MD_L, NODES.S_FQ_L];
  const floor: NodeTuple[] = [NODES.F_FC_L, NODES.F_FC_R, NODES.F_FQ_R, NODES.F_MD_R, NODES.F_AQ_R, NODES.F_RB_R, NODES.F_RB_L, NODES.F_AQ_L, NODES.F_MD_L, NODES.F_FQ_L];
  const mid: NodeTuple[] = sill.map((s, i) => [s[0] * 0.65 + floor[i][0] * 0.35, -0.62, s[2] * 0.65 + floor[i][2] * 0.35] as const);
  const center: NodeTuple = [0, -0.92, -0.10];
  for (let i = 0; i < sill.length; i++) {
    const j = (i + 1) % sill.length;
    acc.quadInward(sill[i], sill[j], mid[j], mid[i]);
    acc.quadInward(mid[i], mid[j], floor[j], floor[i]);
    acc.triInward(floor[i], floor[j], center);
  }
  const toWorld = (lx: number, ly: number, lz: number): NodeTuple => {
    const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(consoleQuat).add(consolePos);
    return [v.x, v.y, v.z];
  };
  const glL = toWorld(-0.46, 0.23, -0.02); const glR = toWorld(0.46, 0.23, -0.02);
  const gmL = toWorld(-0.46, -0.22, -0.05); const gmR = toWorld(0.46, -0.22, -0.05);
  // Diagonal split along (gl, S_FQ) keeps cheek wings sloping upward with the glare shield.
  acc.quadInward(glL, glR, NODES.S_FC_R, NODES.S_FC_L);
  acc.tri(glL, NODES.S_FC_L, NODES.S_FQ_L, [0.2, 0.92, 0.35]); acc.tri(gmL, glL, NODES.S_FQ_L, [0.26, 0.4, 0.88]);
  acc.tri(glR, NODES.S_FQ_R, NODES.S_FC_R, [-0.2, 0.92, 0.35]); acc.tri(glR, gmR, NODES.S_FQ_R, [-0.26, 0.4, 0.88]);
  acc.triInward(gmL, NODES.S_FQ_L, mid[9]); acc.triInward(gmR, mid[2], NODES.S_FQ_R);

  // Rear bulkhead opaque perimeter quads strictly outside [-halfW..+halfW] x [yMin..yMax].
  const { halfW, yMin, yMax } = REAR_BULKHEAD;
  const apBL = rearBulkheadPoint(halfW, yMin, 0); const apBR = rearBulkheadPoint(-halfW, yMin, 0);
  const apTR = rearBulkheadPoint(-halfW, yMax, 0); const apTL = rearBulkheadPoint(halfW, yMax, 0);
  acc.quadInward(NODES.S_RB_L, NODES.S_RB_R, apBL, apBR);
  acc.quadInward(apTL, apTR, NODES.B_RB_L, NODES.B_RB_R);
  acc.quadInward(apBL, NODES.S_RB_R, NODES.B_RB_R, apTL);
  acc.quadInward(NODES.S_RB_L, apBR, apTR, NODES.B_RB_L);
  const g = 0.045;
  acc.triInward(apTL, rearBulkheadPoint(halfW + g, yMax, -0.004), rearBulkheadPoint(halfW, yMax + g * 0.75, -0.004));
  acc.triInward(apTR, rearBulkheadPoint(-halfW, yMax + g * 0.75, -0.004), rearBulkheadPoint(-halfW - g, yMax, -0.004));

  // Tapered center plinth recessed below the lower MFD cyan bezel edge.
  pushPrism(acc,
    [[-0.17, -0.658, -1.52], [0.17, -0.658, -1.52], [0.15, -0.658, -1.33], [-0.15, -0.658, -1.33]],
    [[-0.23, -0.925, -1.54], [0.23, -0.925, -1.54], [0.19, -0.925, -1.27], [-0.19, -0.925, -1.27]]
  );
  // Twin tapered floor pedestals anchoring each side armrest strictly outside the cyan footwell line.
  for (const s of [-1, 1]) {
    const leg = (z0: number, z1: number, tIn: number, tOut: number, bIn: number, bOut: number, ty: number) =>
      pushPrism(acc,
        [[s * tIn, ty, z0], [s * tOut, ty - 0.06, z0], [s * tOut, ty - 0.05, z1], [s * tIn, ty + 0.012, z1]],
        [[s * bIn, -0.925, z0 + 0.03], [s * bOut, -0.925, z0 + 0.02], [s * bOut, -0.925, z1 - 0.02], [s * bIn, -0.925, z1 - 0.03]]
      );
    leg(-0.88, -0.62, 0.90, 1.13, 0.94, 1.07, -0.625);
    leg(-0.42, -0.16, 0.85, 1.08, 0.98, 1.10, -0.595);
    pushPrism(acc,
      [[s * 0.90, -0.610, -0.64], [s * 1.10, -0.660, -0.64], [s * 1.08, -0.650, -0.40], [s * 0.88, -0.595, -0.40]],
      [[s * 0.98, -0.82, -0.62], [s * 1.13, -0.82, -0.62], [s * 1.14, -0.82, -0.38], [s * 0.99, -0.82, -0.38]]
    );
  }
  parts.push(acc.toGeometry());

  // Cyan footwell LED channels (#3CE3F0) along inner forward floor perimeter
  const fw = (p: NodeTuple, dz: number): NodeTuple => [p[0] * 0.90, -0.902, p[2] + dz];
  const fwPts: NodeTuple[] = [fw(NODES.F_MD_L, 0), fw(NODES.F_FQ_L, 0.05), fw(NODES.F_FC_L, 0.06), fw(NODES.F_FC_R, 0.06), fw(NODES.F_FQ_R, 0.05), fw(NODES.F_MD_R, 0)];
  for (let i = 0; i < fwPts.length - 1; i++) parts.push(buildBeam(fwPts[i], fwPts[i + 1], 0.012, 0.008, 0.003, 1.0, 0.0));

  const cPart = (w: number, h: number, d: number, lx: number, ly: number, lz: number, m = 0, c = 0) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const off = new THREE.Vector3(lx, ly, lz).applyQuaternion(consoleQuat).add(consolePos);
    geo.applyMatrix4(new THREE.Matrix4().compose(off, consoleQuat, new THREE.Vector3(1, 1, 1)));
    return attachTrim(geo, m, c);
  };
  parts.push(
    cPart(0.92, 0.48, 0.12, 0, 0, -0.068),
    cPart(0.032, 0.48, 0.055, -0.448, 0, -0.022), cPart(0.032, 0.48, 0.055, 0.448, 0, -0.022),
    cPart(0.92, 0.028, 0.055, 0, 0.232, -0.022), cPart(0.92, 0.028, 0.055, 0, -0.232, -0.022),
    cPart(0.86, 0.012, 0.022, 0, 0.214, -0.008, 1.0, 0), cPart(0.86, 0.012, 0.022, 0, -0.214, -0.008, 1.0, 0),
    cPart(0.012, 0.428, 0.022, -0.426, 0, -0.008, 1.0, 0), cPart(0.012, 0.428, 0.022, 0.426, 0, -0.008, 1.0, 0)
  );
  // Angled side armrests / aux consoles with amber indicator bars (#F59E0B)
  for (const s of [-1, 1]) {
    parts.push(
      buildBox(0.32, 0.14, 0.84, s * 0.99, -0.57, -0.52, -0.06, s * -0.10, s * -0.24),
      buildBox(0.018, 0.016, 0.56, s * 0.84, -0.49, -0.52, -0.06, s * -0.10, s * -0.24, 1.0, 1.0),
      buildBox(0.016, 0.014, 0.16, s * 0.89, -0.49, -0.34, -0.06, s * -0.10, s * -0.24, 0.9, 1.0)
    );
  }
}

const SILL_EDGES: [NodeKey, NodeKey][] = [
  ['S_FC_L', 'S_FC_R'], ['S_FC_L', 'S_FQ_L'], ['S_FC_R', 'S_FQ_R'], ['S_FQ_L', 'S_MD_L'],
  ['S_FQ_R', 'S_MD_R'], ['S_MD_L', 'S_AQ_L'], ['S_MD_R', 'S_AQ_R'], ['S_AQ_L', 'S_RB_L'],
  ['S_AQ_R', 'S_RB_R'], ['S_RB_L', 'S_RB_R'],
];
const BROW_EDGES: [NodeKey, NodeKey][] = [
  ['B_FC_L', 'B_SP_F_L'], ['B_SP_F_R', 'B_FC_R'], ['B_SP_F_L', 'B_SP_F_R'],
  ['B_FC_L', 'B_FQ_L'], ['B_FC_R', 'B_FQ_R'], ['B_FQ_L', 'B_MD_L'], ['B_FQ_R', 'B_MD_R'],
  ['B_MD_L', 'B_AQ_L'], ['B_MD_R', 'B_AQ_R'], ['B_AQ_L', 'B_RB_L'], ['B_AQ_R', 'B_RB_R'],
  ['B_RB_L', 'B_SP_A_L'], ['B_SP_A_R', 'B_RB_R'], ['B_SP_A_L', 'B_SP_A_R'],
  ['B_SP_F_L', 'B_SP_M_L'], ['B_SP_F_R', 'B_SP_M_R'], ['B_SP_M_L', 'B_SP_A_L'],
  ['B_SP_M_R', 'B_SP_A_R'], ['B_SP_M_L', 'B_SP_M_R'],
];
const PILLAR_EDGES: [NodeKey, NodeKey, number, number][] = [
  ['S_FC_L', 'B_FC_L', 0.036, 0.040], ['S_FC_R', 'B_FC_R', 0.036, 0.040],
  ['S_FQ_L', 'B_FQ_L', 0.032, 0.036], ['S_FQ_R', 'B_FQ_R', 0.032, 0.036],
  ['S_MD_L', 'B_MD_L', 0.034, 0.038], ['S_MD_R', 'B_MD_R', 0.034, 0.038],
  ['S_AQ_L', 'B_AQ_L', 0.032, 0.036], ['S_AQ_R', 'B_AQ_R', 0.032, 0.036],
  ['S_RB_L', 'B_RB_L', 0.038, 0.042], ['S_RB_R', 'B_RB_R', 0.038, 0.042],
];
const GUSSET_KEYS: NodeKey[] = [
  'S_FC_L', 'S_FC_R', 'S_FQ_L', 'S_FQ_R', 'S_MD_L', 'S_MD_R', 'S_AQ_L', 'S_AQ_R',
  'S_RB_L', 'S_RB_R', 'B_FC_L', 'B_FC_R', 'B_FQ_L', 'B_FQ_R', 'B_MD_L', 'B_MD_R',
  'B_AQ_L', 'B_AQ_R', 'B_RB_L', 'B_RB_R', 'B_SP_M_L', 'B_SP_M_R',
];

export function buildObservationBridgeGeometry(): {
  geometry: THREE.BufferGeometry;
  consolePos: THREE.Vector3;
  consoleRotX: number;
} {
  const parts: THREE.BufferGeometry[] = [];
  for (const [a, b] of SILL_EDGES) parts.push(buildBeam(NODES[a], NODES[b], 0.044, 0.048, 0.016));
  for (const [a, b] of BROW_EDGES) parts.push(buildBeam(NODES[a], NODES[b], 0.034, 0.038, 0.012));
  for (const [a, b, hw, hh] of PILLAR_EDGES) parts.push(buildBeam(NODES[a], NODES[b], hw, hh, 0.013));
  parts.push(
    buildBeam([-0.46, 0.542, -1.04], [-0.46, 0.700, -0.06], 0.008, 0.006, 0.002, 0.85, 0),
    buildBeam([0.46, 0.542, -1.04], [0.46, 0.700, -0.06], 0.008, 0.006, 0.002, 0.85, 0)
  );
  for (const k of GUSSET_KEYS) {
    const p = NODES[k];
    parts.push(buildBox(0.098, 0.078, 0.098, p[0], p[1], p[2], 0, Math.PI * 0.25, 0));
  }

  const consoleRotX = -0.4887;
  const consolePos = new THREE.Vector3(0, -0.40, -1.42);
  const consoleQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(consoleRotX, 0, 0));
  buildDeckAndDetails(parts, consolePos, consoleQuat);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!merged) throw new Error('Failed to merge observation bridge geometry');
  return { geometry: merged, consolePos, consoleRotX };
}
