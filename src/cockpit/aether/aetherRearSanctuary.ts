import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildClockAndPlants } from './aetherClockAndPlants';
import { buildAiMonolithAndHolo } from './aetherHolo';
import { createFlutedGlassMaterial } from './aetherMaterials';
import type { AetherZoneBHandle } from './aetherTypes';
import { MAT_MODE_ISO, MAT_MODE_LINEAR, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

const PI = Math.PI;
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

function buildFlutedRibbon(
  curve: THREE.CatmullRomCurve3, lSeg: number, wSeg: number,
  wFn: (v: number) => number, dFn: (v: number) => number, flutes: number, amp: number,
): THREE.BufferGeometry {
  const pos: number[] = [], uvs: number[] = [], idx: number[] = [], up = V(1, 0, 0), nrm = new THREE.Vector3();
  for (let i = 0; i <= lSeg; i++) {
    const v = i / lSeg, p = curve.getPointAt(v), tg = curve.getTangentAt(v).normalize();
    nrm.crossVectors(up, tg).normalize();
    const hw = wFn(v) * 0.5, dish = dFn(v);
    for (let j = 0; j <= wSeg; j++) {
      const u = j / wSeg, xn = u * 2 - 1, bowl = dish * xn * xn, fl = Math.cos(u * flutes * PI * 2) * amp;
      pos.push(xn * hw, p.y + nrm.y * (bowl + fl), p.z + nrm.z * (bowl + fl));
      uvs.push(u, v);
    }
  }
  const row = wSeg + 1;
  for (let i = 0; i < lSeg; i++) for (let j = 0; j < wSeg; j++) { const a = i * row + j, b = a + 1, c = a + row; idx.push(a, c, b, b, c, c + 1); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}

function mkEdgeRail(curve: THREE.CatmullRomCurve3, side: number, wFn: (v: number) => number, dFn: (v: number) => number, segs = 48): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [], up = V(1, 0, 0), nrm = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const v = i / segs, p = curve.getPointAt(v), tg = curve.getTangentAt(v).normalize();
    nrm.crossVectors(up, tg).normalize();
    const dish = dFn(v); pts.push(V(side * wFn(v) * 0.5, p.y + nrm.y * dish, p.z + nrm.z * dish));
  }
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
}

function prepGlintGeo(geo: THREE.BufferGeometry, mat: THREE.Matrix4): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  g.applyMatrix4(mat);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

function buildLoungeChair(uber: UberBatchBuilder, outGroup: THREE.Group): {
  flutedMat: THREE.ShaderMaterial; glintMat: THREE.ShaderMaterial; dockRingMat: THREE.MeshBasicMaterial;
  geometries: THREE.BufferGeometry[]; updatePulse: (elapsed: number) => void;
} {
  const chBase = new THREE.Matrix4().compose(V(0.58, -0.955, 1.9), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -PI / 2, 0)), V(1, 1, 1));
  const mTmp = new THREE.Matrix4(), qTmp = new THREE.Quaternion(), eTmp = new THREE.Euler(), vTmp = new THREE.Vector3(), sTmp = new THREE.Vector3(1, 1, 1);
  const putU = (base: THREE.Matrix4, g: THREE.BufferGeometry, c: number, mt: number, rg: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, md = MAT_MODE_ISO): void => {
    eTmp.set(rx, ry, rz); qTmp.setFromEuler(eTmp); vTmp.set(x, y, z); sTmp.set(sx, sy, sz);
    mTmp.compose(vTmp, qTmp, sTmp).premultiply(base); uber.add(g, c, mt, rg, md, 1, mTmp);
  };
  const steel = 0xeef3f8, leather = 0x241a16, stitch = 0x3a2b24;
  const shCurve = new THREE.CatmullRomCurve3([V(0, 1, -0.32), V(0, 0.84, -0.26), V(0, 0.65, -0.18), V(0, 0.46, -0.09), V(0, 0.31, 0.03), V(0, 0.25, 0.18), V(0, 0.3, 0.34), V(0, 0.32, 0.44)], false, 'centripetal');
  const bsCurve = new THREE.CatmullRomCurve3([V(0, 0.28, 0.41), V(0, 0.17, 0.45), V(0, 0.055, 0.3), V(0, 0.024, 0.12), V(0, 0.024, -0.04), V(0, 0.032, -0.155)], false, 'centripetal');
  const shW = (v: number): number => 0.4 + 0.052 * Math.sin(v * PI), shD = (v: number): number => 0.022 * Math.sin(v * PI);
  const bsW = (v: number): number => 0.42 - 0.02 * v, bsD = (): number => 0.01;
  const shNrm = (v: number): THREE.Vector3 => V(0, 0, 0).crossVectors(V(1, 0, 0), shCurve.getTangentAt(v).normalize()).normalize();

  const flutedMat = createFlutedGlassMaterial();
  const shGlassGeo = buildFlutedRibbon(shCurve, 64, 48, shW, shD, 24, 0.0028);
  const bsGlassGeo = buildFlutedRibbon(bsCurve, 48, 48, bsW, bsD, 22, 0.0024);
  const shGlass = new THREE.Mesh(shGlassGeo, flutedMat); shGlass.applyMatrix4(chBase); shGlass.renderOrder = 2; shGlass.frustumCulled = false;
  const bsGlass = new THREE.Mesh(bsGlassGeo, flutedMat); bsGlass.applyMatrix4(chBase); bsGlass.renderOrder = 1; bsGlass.frustumCulled = false;
  outGroup.add(bsGlass, shGlass);

  const glintMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `precision highp float;varying vec3 vN,vV;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `precision highp float;varying vec3 vN,vV;void main(){float fr=pow(max(1.-abs(dot(normalize(vN),normalize(vV))),0.),2.);gl_FragColor=vec4(vec3(.95,.98,1.),clamp(.36+fr*.48,0.,.84));}`,
  });
  const glintParts: THREE.BufferGeometry[] = [];
  [-1, 1].forEach((sd) => {
    glintParts.push(prepGlintGeo(new THREE.TubeGeometry(mkEdgeRail(shCurve, sd * 0.95, shW, shD), 40, 0.0032, 7, false), chBase));
    glintParts.push(prepGlintGeo(new THREE.TubeGeometry(mkEdgeRail(bsCurve, sd * 0.95, bsW, bsD), 32, 0.0028, 7, false), chBase));
  });
  const glintGeo = mergeGeometries(glintParts, false);
  for (let i = 0; i < glintParts.length; i++) glintParts[i].dispose();
  const glintMesh = new THREE.Mesh(glintGeo, glintMat); glintMesh.renderOrder = 3; glintMesh.frustumCulled = false; outGroup.add(glintMesh);

  const heelSh = new THREE.Shape();
  heelSh.moveTo(-0.165, 0); heelSh.lineTo(0.16, 0); heelSh.quadraticCurveTo(0.22, 0.004, 0.24, 0.026);
  heelSh.lineTo(-0.145, 0.034); heelSh.quadraticCurveTo(-0.172, 0.032, -0.172, 0.014); heelSh.closePath();
  const heelGeo = new THREE.ExtrudeGeometry(heelSh, { depth: 0.39, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 3 });
  heelGeo.translate(0, 0, -0.195); heelGeo.rotateY(-PI / 2);
  putU(chBase, heelGeo, steel, 0.96, 0.1, 0, 0, 0, 0, 0, 0, 1, 1, 1, MAT_MODE_LINEAR);

  [-1, 1].forEach((sd) => {
    putU(chBase, new THREE.TubeGeometry(mkEdgeRail(shCurve, sd, shW, shD), 52, 0.013, 10, false), steel, 0.96, 0.1);
    putU(chBase, new THREE.TubeGeometry(mkEdgeRail(bsCurve, sd, bsW, bsD), 44, 0.013, 10, false), steel, 0.96, 0.1);
  });
  const xBar = (y: number, z: number, len: number, r = 0.009): void => putU(chBase, new THREE.CylinderGeometry(r, r, len, 14), steel, 0.96, 0.1, 0, y, z, 0, 0, PI / 2);
  xBar(1, -0.32, 0.4, 0.012); xBar(0.32, 0.44, 0.41, 0.012); xBar(0.28, 0.41, 0.42, 0.01); xBar(0.032, -0.155, 0.4, 0.012);
  const spinePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) { const v = i / 24; spinePts.push(shCurve.getPointAt(v).addScaledVector(shNrm(v), 0.011)); }
  putU(chBase, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spinePts), 36, 0.01, 9, false), steel, 0.96, 0.1);
  [0.32, 0.72].forEach((v) => {
    const p = shCurve.getPointAt(v), n = shNrm(v), hw = shW(v) * 0.5, d = shD(v), rPts: THREE.Vector3[] = [];
    for (let j = 0; j <= 16; j++) { const xn = (j / 16) * 2 - 1; rPts.push(V(xn * hw, p.y + n.y * (d * xn * xn + 0.01), p.z + n.z * (d * xn * xn + 0.01))); }
    putU(chBase, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rPts), 20, 0.0075, 8, false), steel, 0.96, 0.1);
  });

  const lgCurve = new THREE.CatmullRomCurve3([V(0, 0.32, 0.44), V(0, 0.28, 0.545), V(0, 0.205, 0.65), V(0, 0.12, 0.75)], false, 'centripetal');
  [-1, 1].forEach((sd) => putU(chBase, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lgCurve.getPoints(16).map((p) => V(sd * 0.204, p.y, p.z))), 24, 0.0105, 9, false), steel, 0.96, 0.1));
  xBar(0.12, 0.75, 0.41, 0.0105);
  const padSh = new THREE.Shape();
  padSh.moveTo(0.44, 0.306); padSh.quadraticCurveTo(0.595, 0.276, 0.742, 0.108); padSh.lineTo(0.758, 0.126); padSh.quadraticCurveTo(0.61, 0.302, 0.448, 0.338); padSh.closePath();
  const padGeo = new THREE.ExtrudeGeometry(padSh, { depth: 0.362, bevelEnabled: true, bevelThickness: 0.013, bevelSize: 0.009, bevelSegments: 3 });
  padGeo.translate(0, 0, -0.181); padGeo.rotateY(-PI / 2);
  putU(chBase, padGeo, leather, 0.06, 0.42);
  [0.18, 0.4, 0.62, 0.82].forEach((u) => {
    const pt = lgCurve.getPointAt(u);
    putU(chBase, new THREE.CylinderGeometry(0.012, 0.012, 0.355, 12), leather, 0.06, 0.42, 0, pt.y + 0.013, pt.z + 0.006, 0, 0, PI / 2, 1, 1, 1.35);
    putU(chBase, new THREE.CylinderGeometry(0.003, 0.003, 0.36, 8), stitch, 0.08, 0.48, 0, pt.y + 0.006, pt.z + 0.014, 0, 0, PI / 2);
  });
  [-0.176, 0.176].forEach((bx) => putU(chBase, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lgCurve.getPoints(14).map((p) => V(bx, p.y + 0.016, p.z + 0.004))), 18, 0.016, 9, false), leather, 0.06, 0.42));
  putU(chBase, new THREE.CylinderGeometry(0.018, 0.018, 0.356, 14, 1, false, 0, PI), leather, 0.06, 0.42, 0, 0.135, 0.742, 0.45, 0, PI / 2);
  xBar(0.112, 0.762, 0.395, 0.0065);

  const pChg = shCurve.getPointAt(0.32), nChg = shNrm(0.32);
  const dpMat = new THREE.Matrix4().lookAt(pChg.clone().addScaledVector(nChg, -1), pChg, V(0, 1, 0)).setPosition(pChg).premultiply(chBase);
  putU(dpMat, new THREE.CylinderGeometry(0.048, 0.056, 0.016, 24), steel, 0.96, 0.1, 0, 0, -0.01, PI / 2, 0, 0, 1, 1, 1, MAT_MODE_RADIAL);
  putU(dpMat, new THREE.TorusGeometry(0.056, 0.0065, 8, 32), steel, 0.96, 0.1, 0, 0, 0.003);
  putU(dpMat, new THREE.CylinderGeometry(0.05, 0.05, 0.006, 24), 0x10151d, 0.45, 0.26, 0, 0, 0.002, PI / 2);
  putU(dpMat, new THREE.TorusGeometry(0.02, 0.0025, 8, 24), steel, 0.96, 0.1, 0, 0, 0.0055);
  putU(dpMat, new THREE.CylinderGeometry(0.012, 0.012, 0.004, 16), 0x1d2633, 0.65, 0.22, 0, 0, 0.005, PI / 2);
  const dockRingGeo = new THREE.TorusGeometry(0.04, 0.0042, 8, 32);
  const dockRingMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, toneMapped: false });
  const dockRingMesh = new THREE.Mesh(dockRingGeo, dockRingMat);
  dockRingMesh.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, 0.0055).premultiply(dpMat));
  outGroup.add(dockRingMesh);

  const pTop = shCurve.getPointAt(0), nTop = shNrm(0), tTop = shCurve.getTangentAt(0).normalize();
  const hrPos = pTop.clone().addScaledVector(nTop, -0.024).addScaledVector(tTop, -0.012);
  [-0.085, 0.085].forEach((sx) => { const b0 = V(sx, pTop.y, pTop.z), b1 = V(sx, hrPos.y, hrPos.z); putU(chBase, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([b0, b0.clone().lerp(b1, 0.5).addScaledVector(nTop, 0.004), b1]), 10, 0.0075, 8, false), steel, 0.96, 0.1); });
  const hrMat = new THREE.Matrix4().lookAt(hrPos.clone().addScaledVector(nTop, -1), hrPos, V(0, 1, 0)).setPosition(hrPos).premultiply(chBase);
  putU(hrMat, new THREE.CylinderGeometry(0.03, 0.03, 0.24, 16), steel, 0.96, 0.1, 0, 0, -0.006, 0, 0, PI / 2, 1, 1, 0.55);
  putU(hrMat, new THREE.CylinderGeometry(0.032, 0.032, 0.22, 16), leather, 0.06, 0.42, 0, 0, 0.004, 0, 0, PI / 2, 1, 1, 0.72);
  [-0.115, 0.115].forEach((ex) => putU(hrMat, new THREE.SphereGeometry(0.022, 10, 8), steel, 0.96, 0.1, ex, 0, -0.001, 0, 0, 0, 0.65, 1.25, 0.85));

  const cCyan = new THREE.Color(0x00e5ff), cAmber = new THREE.Color(0xffaa22);
  return {
    flutedMat, glintMat, dockRingMat, geometries: [shGlassGeo, bsGlassGeo, glintGeo, dockRingGeo],
    updatePulse(elapsed: number): void { dockRingMat.color.copy(cCyan).lerp(cAmber, 0.5 + 0.5 * Math.sin(elapsed * 2.1)); },
  };
}

const CHARGING_ANCHOR = V(0.58, -0.955, 1.9);

export function buildRearSanctuary(studioMat: THREE.ShaderMaterial, atlasTex: THREE.CanvasTexture): AetherZoneBHandle {
  const group = new THREE.Group(); group.name = 'Aether_ZoneB_RearSanctuary';
  const uber = new UberBatchBuilder();
  const chair = buildLoungeChair(uber, group);
  const clockAndPlants = buildClockAndPlants(uber, atlasTex);
  group.add(clockAndPlants.dynamicGroup);
  const uberMesh = uber.build(studioMat, 'ZoneB_Static_Uber');
  group.add(uberMesh);
  const holo = buildAiMonolithAndHolo(studioMat);
  group.add(holo.group);

  let disposed = false;
  return {
    group,
    getChargingAnchor: (): THREE.Vector3 => CHARGING_ANCHOR,
    update(elapsed: number, _dt: number, visible: boolean): void {
      if (disposed || !visible) return;
      chair.updatePulse(elapsed); clockAndPlants.update(elapsed); holo.update(elapsed, true);
    },
    dispose(): void {
      if (disposed) return; disposed = true;
      uberMesh.geometry.dispose(); uber.dispose();
      for (let i = 0; i < chair.geometries.length; i++) chair.geometries[i].dispose();
      chair.flutedMat.dispose(); chair.glintMat.dispose(); chair.dockRingMat.dispose();
      clockAndPlants.dispose(); holo.dispose();
    },
  };
}
