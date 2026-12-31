import * as THREE from 'three';

export interface LoftRing {
  readonly y: number;
  readonly rx: number;
  readonly rz: number;
  readonly ox?: number;
  readonly oz?: number;
  readonly sq?: number;
}

export interface LoftOptions {
  readonly capBottom?: boolean;
  readonly capTop?: boolean;
  readonly aoStrength?: number;
}

/** Ensures outward triangle winding for THREE.FrontSide (signed volume or radial test). */
export function ensureOutwardWinding(geo: THREE.BufferGeometry, ref?: THREE.Vector3): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos || pos.count < 3) return geo;
  const idx = geo.getIndex();
  const tris = (idx ? idx.count : pos.count) / 3;
  let score = 0;

  for (let t = 0; t < tris; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0);
    const e1x = pos.getX(i1) - ax, e1y = pos.getY(i1) - ay, e1z = pos.getZ(i1) - az;
    const e2x = pos.getX(i2) - ax, e2y = pos.getY(i2) - ay, e2z = pos.getZ(i2) - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (ref) {
      const mx = (ax + pos.getX(i1) + pos.getX(i2)) / 3 - ref.x;
      const my = (ay + pos.getY(i1) + pos.getY(i2)) / 3 - ref.y;
      const mz = (az + pos.getZ(i1) + pos.getZ(i2)) / 3 - ref.z;
      score += mx * nx + my * ny + mz * nz;
    } else {
      score += ax * nx + ay * ny + az * nz;
    }
  }

  if (score < 0) {
    if (idx) {
      const arr = idx.array as Uint16Array | Uint32Array;
      for (let t = 0; t < tris; t++) {
        const tmp = arr[t * 3 + 1];
        arr[t * 3 + 1] = arr[t * 3 + 2];
        arr[t * 3 + 2] = tmp;
      }
      idx.needsUpdate = true;
    } else {
      const arr = pos.array as Float32Array;
      for (let t = 0; t < tris; t++) {
        const o1 = (t * 3 + 1) * 3, o2 = (t * 3 + 2) * 3;
        for (let k = 0; k < 3; k++) {
          const tmp = arr[o1 + k];
          arr[o1 + k] = arr[o2 + k];
          arr[o2 + k] = tmp;
        }
      }
      pos.needsUpdate = true;
    }
  }
  return geo;
}

/** Smooths vertex normals across coincident verts within creaseDeg (default 35 deg). */
export function smoothCreaseNormals(geo: THREE.BufferGeometry, creaseDeg = 35): THREE.BufferGeometry {
  const work = geo.index ? geo.toNonIndexed() : geo;
  if (work !== geo) geo.dispose();
  const pos = work.getAttribute('position');
  const count = pos.count;
  const tris = Math.floor(count / 3);
  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);
  const fnx = new Float32Array(tris), fny = new Float32Array(tris), fnz = new Float32Array(tris);
  const buckets = new Map<string, number[]>();
  const keyOf = (vi: number) =>
    `${Math.round(pos.getX(vi) * 5000)},${Math.round(pos.getY(vi) * 5000)},${Math.round(pos.getZ(vi) * 5000)}`;

  for (let t = 0; t < tris; t++) {
    const i0 = t * 3;
    const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0);
    const e1x = pos.getX(i0 + 1) - ax, e1y = pos.getY(i0 + 1) - ay, e1z = pos.getZ(i0 + 1) - az;
    const e2x = pos.getX(i0 + 2) - ax, e2y = pos.getY(i0 + 2) - ay, e2z = pos.getZ(i0 + 2) - az;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    fnx[t] = nx / l; fny[t] = ny / l; fnz[t] = nz / l;
    for (let k = 0; k < 3; k++) {
      const key = keyOf(i0 + k);
      let list = buckets.get(key);
      if (!list) { list = []; buckets.set(key, list); }
      list.push(t);
    }
  }

  const normals = new Float32Array(count * 3);
  for (let t = 0; t < tris; t++) {
    const bx = fnx[t], by = fny[t], bz = fnz[t];
    for (let k = 0; k < 3; k++) {
      const vi = t * 3 + k;
      const list = buckets.get(keyOf(vi))!;
      let sx = 0, sy = 0, sz = 0;
      for (let j = 0; j < list.length; j++) {
        const ot = list[j];
        if (bx * fnx[ot] + by * fny[ot] + bz * fnz[ot] >= cosThresh) {
          sx += fnx[ot]; sy += fny[ot]; sz += fnz[ot];
        }
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      normals[vi * 3] = sx / l; normals[vi * 3 + 1] = sy / l; normals[vi * 3 + 2] = sz / l;
    }
  }
  work.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return work;
}

/** Bakes subtle cavity AO into temporary `color` attr (read & stripped by HumanoidPartBuilder). */
export function bakeCavityAo(geo: THREE.BufferGeometry, strength = 0.24): THREE.BufferGeometry {
  if (strength <= 0) return geo;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb) return geo;
  const pos = geo.getAttribute('position'), norm = geo.getAttribute('normal');
  const cx = (bb.min.x + bb.max.x) * 0.5, cy = (bb.min.y + bb.max.y) * 0.5, cz = (bb.min.z + bb.max.z) * 0.5;
  const hy = Math.max((bb.max.y - bb.min.y) * 0.5, 1e-4);
  const aoArr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i) - cx, py = pos.getY(i) - cy, pz = pos.getZ(i) - cz;
    const radial = (px * norm.getX(i) + py * norm.getY(i) + pz * norm.getZ(i)) / (Math.hypot(px, py, pz) || 1);
    const cavity = Math.max(0, Math.min(1, 0.55 + radial * 0.45));
    const endSeam = Math.max(0, Math.abs(py) / hy - 0.78) * 1.1;
    const sky = 0.72 + 0.28 * Math.max(-1, Math.min(1, norm.getY(i)));
    const ao = Math.max(1 - strength, Math.min(1, 1 - strength * ((1 - cavity) * 0.65 + (1 - sky) * 0.28 + endSeam * 0.35)));
    aoArr[i * 3] = ao; aoArr[i * 3 + 1] = ao; aoArr[i * 3 + 2] = ao;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(aoArr, 3));
  return geo;
}

/** Smooth elliptical/superelliptical loft along Y with verified outward winding. */
export function createLoftedLimb(rings: readonly LoftRing[], radialSegs: number, opts: LoftOptions = {}): THREE.BufferGeometry {
  const capBot = opts.capBottom ?? true, capTop = opts.capTop ?? true;
  const positions: number[] = [], indices: number[] = [];
  for (let r = 0; r < rings.length; r++) {
    const rg = rings[r], ox = rg.ox ?? 0, oz = rg.oz ?? 0, exp = 2 / (rg.sq ?? 2);
    for (let s = 0; s < radialSegs; s++) {
      const a = (s / radialSegs) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      positions.push(ox + Math.sign(ca) * Math.pow(Math.abs(ca), exp) * rg.rx, rg.y, oz + Math.sign(sa) * Math.pow(Math.abs(sa), exp) * rg.rz);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    const a0 = r * radialSegs, b0 = (r + 1) * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const sn = (s + 1) % radialSegs;
      indices.push(a0 + s, b0 + s, b0 + sn, a0 + s, b0 + sn, a0 + sn);
    }
  }
  if (capBot) {
    const ci = positions.length / 3;
    positions.push(rings[0].ox ?? 0, rings[0].y, rings[0].oz ?? 0);
    for (let s = 0; s < radialSegs; s++) indices.push(ci, s, (s + 1) % radialSegs);
  }
  if (capTop) {
    const rg = rings[rings.length - 1], base = (rings.length - 1) * radialSegs, ci = positions.length / 3;
    positions.push(rg.ox ?? 0, rg.y, rg.oz ?? 0);
    for (let s = 0; s < radialSegs; s++) indices.push(ci, base + ((s + 1) % radialSegs), base + s);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  ensureOutwardWinding(geo);
  geo.computeVertexNormals();
  return bakeCavityAo(geo, opts.aoStrength ?? 0.22);
}

/** Elliptical LatheGeometry shell with verified outward winding for FrontSide. */
export function createLatheShell(
  profile: readonly (readonly [number, number])[], radialSegs: number,
  phiStart = 0, phiLength = Math.PI * 2, scaleX = 1, scaleZ = 1, aoStrength = 0.2, refCenter?: THREE.Vector3,
): THREE.BufferGeometry {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0), y)), radialSegs, phiStart, phiLength);
  if (scaleX !== 1 || scaleZ !== 1) geo.scale(scaleX, 1, scaleZ);
  ensureOutwardWinding(geo, refCenter);
  geo.computeVertexNormals();
  return bakeCavityAo(geo, aoStrength);
}

/** Chamfered/beveled tapered armor plate with optional wrap curvature and 35 deg crease normals. */
export function createBeveledPlate(
  w: number, h: number, d: number, bevel = 0.004, corner = 0.006,
  taperTop = 1.0, curveZ = 0, bevelSegs = 1, aoStrength = 0.22,
): THREE.BufferGeometry {
  const b = Math.min(bevel, Math.min(w, h, d) * 0.34);
  const hwB = Math.max(w * 0.5 - b, 0.001), hwT = Math.max(w * 0.5 * taperTop - b, 0.001);
  const hh = Math.max(h * 0.5 - b, 0.001), c = Math.min(corner, Math.min(hwB, hwT, hh) * 0.65);
  const shape = new THREE.Shape();
  shape.moveTo(-hwB + c, -hh); shape.lineTo(hwB - c, -hh); shape.lineTo(hwB, -hh + c);
  shape.lineTo(hwT, hh - c); shape.lineTo(hwT - c, hh); shape.lineTo(-hwT + c, hh);
  shape.lineTo(-hwT, hh - c); shape.lineTo(-hwB, -hh + c); shape.closePath();

  const innerD = Math.max(d - b * 2, 0.001);
  const raw = new THREE.ExtrudeGeometry(shape, { depth: innerD, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: bevelSegs, curveSegments: 1 });
  raw.translate(0, 0, -innerD * 0.5);
  if (curveZ !== 0) {
    const pos = raw.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + curveZ * pos.getX(i) * pos.getX(i));
    pos.needsUpdate = true;
  }
  ensureOutwardWinding(raw);
  return bakeCavityAo(smoothCreaseNormals(raw, 35), aoStrength);
}

/** Smooth curved cable/wire/hose tube with baked vertex cavity AO. */
export function createSculptedTube(
  points: readonly THREE.Vector3[], tubularSegs: number, radius: number, radialSegs: number, aoStrength = 0.16,
): THREE.BufferGeometry {
  const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points as THREE.Vector3[]), tubularSegs, radius, radialSegs, false);
  geo.computeVertexNormals();
  return bakeCavityAo(geo, aoStrength);
}
