import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const SILL_Y = -0.58;
export const SILL_RX = 1.35;
export const SILL_RZ = 1.55;
export const CROWN_Y = 1.08;
export const CROWN_RX = 0.36;
export const CROWN_RZ = 0.42;
export const FLOOR_Y = -0.92;
export const FLOOR_RX = 0.96;
export const FLOOR_RZ = 1.10;

// Angles from +Z rear centerline: ±30° rear bay (60°), ±90° mid, ±145° front bay (70°)
const RIB_ANGLES_DEG = [-30, 30, -90, 90, -145, 145];

function sillPoint(angleRad: number, inset = 0): THREE.Vector3 {
  return new THREE.Vector3(
    Math.sin(angleRad) * (SILL_RX - inset),
    SILL_Y,
    Math.cos(angleRad) * (SILL_RZ - inset)
  );
}

function crownPoint(angleRad: number): THREE.Vector3 {
  return new THREE.Vector3(
    Math.sin(angleRad) * CROWN_RX,
    CROWN_Y,
    Math.cos(angleRad) * CROWN_RZ
  );
}

function prepGeo(raw: THREE.BufferGeometry, trimValue = 0): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw;
  g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
  const trim = new Float32Array(count);
  trim.fill(trimValue);
  g.setAttribute('aCyanTrim', new THREE.BufferAttribute(trim, 1));
  return g;
}

class ClosedEllipseCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private y: number, private rx: number, private rz: number) {
    super();
  }
  getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const a = t * Math.PI * 2;
    return target.set(Math.sin(a) * this.rx, this.y, Math.cos(a) * this.rz);
  }
}

class MeridianRibCurve extends THREE.Curve<THREE.Vector3> {
  private p0: THREE.Vector3;
  private p1: THREE.Vector3;
  constructor(angleRad: number) {
    super();
    this.p0 = sillPoint(angleRad);
    this.p1 = crownPoint(angleRad);
  }
  getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    // 1.08x mid-height bow tapering smoothly between exact Sill (t=0) and Crown (t=1) anchors
    const bow = 1 + 0.08 * Math.sin(Math.PI * t);
    const x = THREE.MathUtils.lerp(this.p0.x, this.p1.x, Math.pow(t, 0.92)) * bow;
    const z = THREE.MathUtils.lerp(this.p0.z, this.p1.z, Math.pow(t, 0.92)) * bow;
    const y = THREE.MathUtils.lerp(this.p0.y, this.p1.y, Math.sin(t * Math.PI * 0.5) * 0.45 + t * 0.55);
    return target.set(x, y, z);
  }
}

function buildCollarCuff(pos: THREE.Vector3, dir: THREE.Vector3, rTop: number, rBot: number, h: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, 8, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const m = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(m);
  return prepGeo(geo, 0.25);
}

function buildLowerDeckBowl(): THREE.BufferGeometry {
  const segs = 32;
  const positions: number[] = [];
  const trim: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ta: number, tb: number, tc: number) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    trim.push(ta, tb, tc);
  };
  const center = new THREE.Vector3(0, FLOOR_Y, 0);
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const s0 = new THREE.Vector3(Math.sin(a0) * SILL_RX, SILL_Y - 0.01, Math.cos(a0) * SILL_RZ);
    const s1 = new THREE.Vector3(Math.sin(a1) * SILL_RX, SILL_Y - 0.01, Math.cos(a1) * SILL_RZ);
    const m0 = new THREE.Vector3(Math.sin(a0) * 1.18, -0.76, Math.cos(a0) * 1.35);
    const m1 = new THREE.Vector3(Math.sin(a1) * 1.18, -0.76, Math.cos(a1) * 1.35);
    const f0 = new THREE.Vector3(Math.sin(a0) * FLOOR_RX, FLOOR_Y, Math.cos(a0) * FLOOR_RZ);
    const f1 = new THREE.Vector3(Math.sin(a1) * FLOOR_RX, FLOOR_Y, Math.cos(a1) * FLOOR_RZ);
    pushTri(s0, m0, s1, 0, 0, 0);
    pushTri(s1, m0, m1, 0, 0, 0);
    pushTri(m0, f0, m1, 0, 0, 0);
    pushTri(m1, f0, f1, 0, 0, 0);
    // Closed watertight floor pan cap
    pushTri(f0, center, f1, 0, 0, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aCyanTrim', new THREE.Float32BufferAttribute(trim, 1));
  geo.computeVertexNormals();
  return geo;
}

function buildTrimBox(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, trimVal = 0): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(m);
  return prepGeo(geo, trimVal);
}

/**
 * Builds ONE watertight merged BufferGeometry (<3,500 tris) for the futuristic observation pod.
 */
export function buildObservationPodGeometry(): {
  geometry: THREE.BufferGeometry;
  consolePos: THREE.Vector3;
  consoleRotX: number;
} {
  const parts: THREE.BufferGeometry[] = [];

  // Closed 360° Lower Sill Ring & Overhead Crown Ring
  parts.push(prepGeo(new THREE.TubeGeometry(new ClosedEllipseCurve(SILL_Y, SILL_RX, SILL_RZ), 40, 0.055, 8, true), 0.0));
  parts.push(prepGeo(new THREE.TubeGeometry(new ClosedEllipseCurve(CROWN_Y, CROWN_RX, CROWN_RZ), 24, 0.036, 8, true), 0.35));

  // 6 Continuous Teardrop Meridian Ribs + seated tapered collar cuffs at Sill & Crown
  for (let i = 0; i < RIB_ANGLES_DEG.length; i++) {
    const a = (RIB_ANGLES_DEG[i] * Math.PI) / 180;
    const curve = new MeridianRibCurve(a);
    parts.push(prepGeo(new THREE.TubeGeometry(curve, 12, 0.032, 6, false), 0.0));
    const tan0 = curve.getTangent(0.02);
    const tan1 = curve.getTangent(0.98);
    parts.push(buildCollarCuff(curve.getPoint(0.0), tan0, 0.044, 0.068, 0.14));
    parts.push(buildCollarCuff(curve.getPoint(1.0), tan1, 0.052, 0.038, 0.11));
  }

  // Watertight Lower Deck Bowl lofting down to floor pan at y = -0.92
  parts.push(buildLowerDeckBowl());

  // Sculpted Console Pod rising continuously out of the front sill arc (-Z) with 28° instrument tilt
  const consoleTilt = -0.4887; // ~ -28° facing pilot at (0,0,0)
  const consolePos = new THREE.Vector3(0, -0.44, -1.25);
  const consoleQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(consoleTilt, 0, 0));
  const buildConsolePart = (
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    trimVal = 0
  ): THREE.BufferGeometry => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const offset = new THREE.Vector3(lx, ly, lz).applyQuaternion(consoleQuat).add(consolePos);
    const m = new THREE.Matrix4().compose(offset, consoleQuat, new THREE.Vector3(1, 1, 1));
    geo.applyMatrix4(m);
    return prepGeo(geo, trimVal);
  };

  // Recessed backplate housing strictly behind screen plane (front face at lz = -0.008)
  parts.push(buildConsolePart(0.90, 0.47, 0.12, 0, 0, -0.068, 0));
  // Tapered outer cheek rails behind bezel plane
  parts.push(buildConsolePart(0.036, 0.468, 0.11, -0.456, 0, -0.068, 0));
  parts.push(buildConsolePart(0.036, 0.468, 0.11, 0.456, 0, -0.068, 0));

  // Sleek cyan trim strips (#3CE3F0) hugging the 0.84 x 0.42 MFD perimeter cleanly
  parts.push(buildConsolePart(0.90, 0.020, 0.044, 0, 0.222, -0.020, 1.0));
  parts.push(buildConsolePart(0.90, 0.016, 0.040, 0, -0.220, -0.020, 0.88));
  parts.push(buildConsolePart(0.016, 0.432, 0.040, -0.430, 0, -0.020, 0.92));
  parts.push(buildConsolePart(0.016, 0.432, 0.040, 0.430, 0, -0.020, 0.92));

  // Solid upright pedestal strictly under & behind console plane down to floor pan (y = -0.92)
  parts.push(buildTrimBox(0.76, 0.36, 0.22, 0, -0.78, -1.40, 0, 0, 0, 0));
  // Tapered angled side cheeks connecting console rear edges to front sill cuffs (strictly behind lz = 0)
  parts.push(buildTrimBox(0.32, 0.22, 0.24, -0.62, -0.58, -1.40, -0.26, 0.36, -0.14, 0));
  parts.push(buildTrimBox(0.32, 0.22, 0.24, 0.62, -0.58, -1.40, -0.26, -0.36, 0.14, 0));

  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!merged) throw new Error('Failed to merge watertight observation cockpit geometry');
  return { geometry: merged, consolePos, consoleRotX: consoleTilt };
}

/**
 * Curved Rear Observation Glass inner surface spanning -28.5° to +28.5° (-0.018m radially inward, facing pilot).
 */
export function buildCurvedRearGlassGeometry(): THREE.BufferGeometry {
  const segU = 18;
  const segV = 10;
  const halfAng = (28.5 * Math.PI) / 180;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    // Cover lower 78% of the rear arch so weathered stickers sit comfortably inside view
    const t = 0.05 + (iv / segV) * 0.72;
    const bow = 1 + 0.08 * Math.sin(Math.PI * t);
    const y = THREE.MathUtils.lerp(SILL_Y, CROWN_Y, Math.sin(t * Math.PI * 0.5) * 0.45 + t * 0.55);
    const rx = THREE.MathUtils.lerp(SILL_RX, CROWN_RX, Math.pow(t, 0.92)) * bow - 0.025;
    const rz = THREE.MathUtils.lerp(SILL_RZ, CROWN_RZ, Math.pow(t, 0.92)) * bow - 0.025;

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const a = -halfAng + u * halfAng * 2;
      positions.push(Math.sin(a) * rx, y, Math.cos(a) * rz);
      // Map left-to-right naturally as seen by pilot turning around to face +Z
      uvs.push(1 - u, iv / segV);
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const i0 = iv * (segU + 1) + iu;
      const i1 = i0 + 1;
      const i2 = i0 + segU + 1;
      const i3 = i2 + 1;
      // Winding facing inward toward (0,0,0)
      indices.push(i0, i2, i1, i1, i2, i3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
