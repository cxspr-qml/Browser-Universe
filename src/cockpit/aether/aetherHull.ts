import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyAtlasUv, createAetherGlassMaterial } from './aetherMaterials';
import { MAT_MODE_EMISSIVE, MAT_MODE_ISO, MAT_MODE_LINEAR, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

const PI = Math.PI, CY = 0.22, E = 2.25;
const SEC: readonly [number, number][] = [
  [0.95, -0.96], [1.68, -0.28], [1.68, 0.7], [0.95, 1.44],
  [-0.95, 1.44], [-1.68, 0.7], [-1.68, -0.28], [-0.95, -0.96],
];
const _vA = new THREE.Vector3(), _vB = new THREE.Vector3(), _vD = new THREE.Vector3(), _vN = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0), _mTmp = new THREE.Matrix4(), _qTmp = new THREE.Quaternion(), _sOne = new THREE.Vector3(1, 1, 1);

const nrmAt = (p: THREE.Vector3): THREE.Vector3 => new THREE.Vector3(p.x / 2.82, (p.y - CY) / 1.46, 0).normalize();

function buildFilletProfile(): { fil: { a: THREE.Vector2; p: THREE.Vector2; b: THREE.Vector2 }[]; prof: THREE.Vector3[]; arc: THREE.Vector3[] } {
  const fil = SEC.map((c, i) => {
    const r = i === 0 || i === 7 ? 0.18 : 0.36, p = new THREE.Vector2(c[0], c[1]);
    const to = (j: number): THREE.Vector2 => p.clone().add(new THREE.Vector2(SEC[(i + j + 8) % 8][0], SEC[(i + j + 8) % 8][1]).sub(p).setLength(r));
    return { a: to(-1), p, b: to(1) };
  });
  const mk = (closed: boolean): THREE.Path => {
    const h = new THREE.Path(); h.moveTo(fil[0].a.x, fil[0].a.y);
    for (let i = 0; i < 8; i++) { const f = fil[i]; h.quadraticCurveTo(f.p.x, f.p.y, f.b.x, f.b.y); if (i < 7) h.lineTo(fil[i + 1].a.x, fil[i + 1].a.y); }
    if (closed) h.lineTo(fil[0].a.x, fil[0].a.y); return h;
  };
  return {
    fil,
    prof: mk(true).getSpacedPoints(80).slice(0, 80).map((p) => new THREE.Vector3(p.x, p.y, 0)),
    arc: mk(false).getSpacedPoints(72).map((p) => new THREE.Vector3(p.x, p.y, 0)),
  };
}

function makeRingGeo(pts: THREE.Vector3[], z: number, w: number, h: number, r: number, open: boolean): THREE.BufferGeometry {
  const n = pts.length;
  const side = (d: number): THREE.Vector2[] => pts.map((q, i) => {
    const a = pts[open ? Math.max(i - 1, 0) : (i + n - 1) % n], b = pts[open ? Math.min(i + 1, n - 1) : (i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y, ln = Math.hypot(dx, dy) || 1;
    return new THREE.Vector2(q.x + (dy / ln) * d, q.y - (dx / ln) * d);
  });
  const out1 = side(r + h * 0.5), inn = side(r - h * 0.5);
  const sh = open ? new THREE.Shape(out1.concat(inn.reverse())) : new THREE.Shape(out1);
  if (!open) sh.holes.push(new THREE.Path(inn));
  const g = new THREE.ExtrudeGeometry(sh, { depth: w, bevelEnabled: false });
  g.translate(0, 0, z - w * 0.5); return g;
}

function addBar(ub: UberBatchBuilder, a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, color: number, metal: number, rough: number, lift = 0): void {
  _vD.subVectors(b, a); const len = _vD.length(); _vA.addVectors(a, b).multiplyScalar(0.5);
  _vN.copy(nrmAt(_vA)); _vD.normalize(); _vN.addScaledVector(_vD, -_vN.dot(_vD)).normalize();
  _vB.crossVectors(_vN, _vD); _vA.addScaledVector(_vN, lift);
  _mTmp.makeBasis(_vB, _vN, _vD).setPosition(_vA);
  ub.add(new THREE.BoxGeometry(w, h, len), color, metal, rough, MAT_MODE_LINEAR, 0.92, _mTmp);
}

function addBolt(ub: UberBatchBuilder, p: THREE.Vector3, n: THREE.Vector3, r: number, h: number, color: number, metal: number, rough: number): void {
  _qTmp.setFromUnitVectors(_vUp, n); _mTmp.compose(p, _qTmp, _sOne);
  ub.add(new THREE.CylinderGeometry(r, r, h, 6), color, metal, rough, MAT_MODE_RADIAL, 0.95, _mTmp);
}

function buildCollarEdge(h: THREE.Path, w: number, r: number, d: number): void {
  h.moveTo(-0.82, -d * w); h.lineTo(-0.62, -d * w);
  h.bezierCurveTo(-0.42, -d * w, -0.36, -d * r, 0, -d * r);
  h.bezierCurveTo(0.36, -d * r, 0.42, -d * w, 0.62, -d * w); h.lineTo(0.82, -d * w);
}

function buildGlassShell(prof: THREE.Vector3[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [], nProf = prof.length;
  const push = (g: THREE.BufferGeometry): void => {
    const ni = g.index ? g.toNonIndexed() : g; if (ni !== g) g.dispose();
    if (ni.getAttribute('uv')) ni.deleteAttribute('uv'); ni.computeVertexNormals(); parts.push(ni);
  };
  const mv: THREE.Vector3[] = [], mix: number[] = [];
  for (const z of [-E, E]) for (const p of prof) mv.push(new THREE.Vector3(p.x, p.y, z));
  for (let i = 0; i < nProf; i++) { const j = (i + 1) % nProf; mix.push(i, j, j + nProf, i, j + nProf, i + nProf); }
  const mid = new THREE.BufferGeometry().setFromPoints(mv); mid.setIndex(mix); push(mid);
  const mkDome = (dir: number, len: number, droop: number, segs: number): void => {
    const dv: THREE.Vector3[] = [], dix: number[] = [];
    for (let a = 0; a <= segs; a++) {
      const t = Math.sin((a / segs) * (PI * 0.5)), k = Math.sqrt(Math.max(0, 1 - t * t));
      for (let b = 0; b <= nProf; b++) {
        const p = prof[b % nProf].clone(), e = 1 / Math.hypot(p.x / 1.68, (p.y - CY) / 1.21);
        p.lerp(new THREE.Vector3(p.x * e, CY + (p.y - CY) * e, 0), Math.min(1, t * 2.5));
        dv.push(new THREE.Vector3(p.x * k, CY + (p.y - CY) * (p.y < CY ? Math.pow(k, 0.4) : k) - droop * t * t, dir * (E + len * t)));
      }
    }
    for (let a = 0; a < segs; a++) for (let b = 0; b < nProf; b++) { const i = a * (nProf + 1) + b, j = i + nProf + 1; dix.push(i, i + 1, j + 1, i, j + 1, j); }
    const dg = new THREE.BufferGeometry().setFromPoints(dv); dg.setIndex(dix); push(dg);
  };
  mkDome(-1, 2.7, 0.36, 20); mkDome(1, 1.7, 0, 16);
  const q0 = new THREE.Vector3(-0.95, -0.955, -E), q1 = new THREE.Vector3(0.95, -0.955, -E);
  const q2 = new THREE.Vector3(0.6, -0.955, -3.6), q3 = new THREE.Vector3(-0.6, -0.955, -3.6);
  push(new THREE.BufferGeometry().setFromPoints([q0, q1, q2, q0, q2, q3]));
  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) parts[i].dispose();
  return merged;
}

function createIrisDiscMat(atlasTex: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlasTex } },
    vertexShader: `precision highp float; varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `precision highp float; uniform sampler2D uAtlas; varying vec2 vUv; void main(){ vec3 c = texture2D(uAtlas, vUv).rgb; float lum = dot(c, vec3(0.3, 0.55, 0.15)); gl_FragColor = vec4(c * (0.95 + 0.35 * smoothstep(0.62, 0.96, lum)), 1.0); }`,
    side: THREE.FrontSide,
  });
}

export function buildAetherHull(
  studioMat: THREE.ShaderMaterial,
  atlasTex: THREE.CanvasTexture,
  sharedUber?: UberBatchBuilder,
): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group(); group.name = 'Aether_Hull';
  const ub = sharedUber ?? new UberBatchBuilder();
  const { fil, prof, arc } = buildFilletProfile();
  const FRAME = 0xd6dae3, CHROME = 0xeef0f5, DARK_TI = 0x3b424d, TRIM_TI = 0x828c9a, RUBBER = 0x111114;
  const WARM_C = 0xecd3aa, PURP_C = 0x6e36da, WINE_C = 0x8c1236;

  // End hoops & recessed wine waveguide strips
  for (const z of [-E, E]) {
    const d = Math.sign(z);
    ub.add(makeRingGeo(prof, z, 0.13, 0.11, 0, false), FRAME, 1.0, 0.12, MAT_MODE_LINEAR, 0.95);
    for (const r of [-0.022, 0.022]) ub.add(makeRingGeo(prof, z + d * 0.07, 0.016, 0.012, r, false), FRAME, 1.0, 0.12, MAT_MODE_ISO, 0.95);
    ub.add(makeRingGeo(prof, z + d * 0.069, 0.008, 0.024, 0, false), WINE_C, 0.0, 0.2, MAT_MODE_EMISSIVE, 1.0);
  }
  ub.add(makeRingGeo(arc, 0, 0.12, 0.09, 0, true), FRAME, 1.0, 0.12, MAT_MODE_LINEAR, 0.95);
  const grooves: readonly [number, number, number, number][] = [[-E, 1, WARM_C, 0.067], [E, -1, PURP_C, 0.067], [0, -1, WARM_C, 0.062], [0, 1, PURP_C, 0.062]];
  for (const [z, d, colHex, off] of grooves) {
    ub.add(makeRingGeo(z === 0 ? arc : prof, z + d * off, 0.008, 0.022, 0, z === 0), colHex, 0.0, 0.2, MAT_MODE_EMISSIVE, 1.0);
    for (const r of [-0.022, 0.022]) ub.add(makeRingGeo(z === 0 ? arc : prof, z + d * (off + 0.004), 0.016, 0.012, r, z === 0), FRAME, 1.0, 0.14, MAT_MODE_ISO, 0.95);
  }
  const qPt = (i: number, z: number): THREE.Vector3 => { const f = fil[i]; return new THREE.Vector3(0.25 * f.a.x + 0.5 * f.p.x + 0.25 * f.b.x, 0.25 * f.a.y + 0.5 * f.p.y + 0.25 * f.b.y, z); };
  for (const i of [0, 2, 5, 7]) {
    const a = qPt(i, -E), b = qPt(i, E);
    addBar(ub, a, b, 0.07, 0.09, FRAME, 1.0, 0.11); addBar(ub, a, b, 0.0196, 0.012, CHROME, 1.0, 0.07, 0.045);
    for (const [z, r] of [[-E, 0.09], [E, 0.09], [0, 0.065]] as const) {
      const p = qPt(i, z), n = nrmAt(p);
      addBolt(ub, p, n, r, 0.15, FRAME, 1.0, 0.11); addBolt(ub, p.clone().addScaledVector(n, 0.08), n, 0.028, 0.025, CHROME, 1.0, 0.07);
    }
  }
  // Belly hatch collar, glowing tubes, bezels
  const cSh = new THREE.Shape(); buildCollarEdge(cSh, 0.06, 0.43, 1);
  cSh.lineTo(0.82, 0.06); cSh.lineTo(0.62, 0.06); cSh.bezierCurveTo(0.42, 0.06, 0.36, 0.43, 0, 0.43);
  cSh.bezierCurveTo(-0.36, 0.43, -0.42, 0.06, -0.62, 0.06); cSh.lineTo(-0.82, 0.06);
  const cHole = new THREE.Path(); cHole.absarc(0, 0, 0.3, 0, PI * 2, true); cSh.holes.push(cHole);
  ub.add(new THREE.ExtrudeGeometry(cSh, { depth: 0.074, bevelSize: 0.008, bevelThickness: 0.008, curveSegments: 36 }).rotateX(PI * 0.5).translate(0, -0.923, 0), FRAME, 1.0, 0.12, MAT_MODE_ISO, 0.92);
  for (const [d, colHex] of [[1, WARM_C], [-1, PURP_C]] as const) {
    const p = new THREE.Path(); buildCollarEdge(p, 0.069, 0.439, d);
    const cv = new THREE.CatmullRomCurve3(p.getSpacedPoints(64).map((q) => new THREE.Vector3(q.x, -0.96, q.y)));
    ub.add(new THREE.TubeGeometry(cv, 84, 0.01, 6, false), colHex, 0.0, 0.2, MAT_MODE_EMISSIVE, 1.0);
  }
  for (const [r, t] of [[0.3, 0.016], [0.36, 0.009]] as const) ub.add(new THREE.TorusGeometry(r, t, 8, 40).rotateX(PI * 0.5).translate(0, -0.915, 0), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, 1.0);
  // Belly_Iris_Hatch structural flanges, gasket, bolts
  const flPts = [[0.242, -0.009], [0.242, -0.0015], [0.246, 0], [0.258, 0], [0.261, -0.0028], [0.281, -0.0028], [0.285, -0.0004], [0.29, -0.0004], [0.296, -0.0055], [0.296, -0.0095], [0.242, -0.0095]].map((q) => new THREE.Vector2(q[0], q[1]));
  ub.add(new THREE.CylinderGeometry(0.29, 0.29, 0.026, 48).translate(0, -0.966, 0), DARK_TI, 0.85, 0.36, MAT_MODE_RADIAL, 0.82);
  ub.add(new THREE.TorusGeometry(0.289, 0.0022, 6, 48).rotateX(PI * 0.5).translate(0, -0.9408, 0), RUBBER, 0.0, 0.86, MAT_MODE_ISO, 0.9);
  for (const isTop of [true, false]) {
    const fg = new THREE.LatheGeometry(flPts, 48); if (!isTop) fg.scale(1, -1, 1); fg.translate(0, isTop ? -0.9415 : -0.9896, 0);
    ub.add(fg, DARK_TI, 0.85, 0.36, MAT_MODE_RADIAL, 0.92);
    ub.add(new THREE.TorusGeometry(0.25, 0.0032, 8, 48).rotateX(PI * 0.5).translate(0, isTop ? -0.9412 : -0.9896, 0), TRIM_TI, 0.92, 0.24, MAT_MODE_RADIAL, 1.0);
    ub.add(new THREE.TorusGeometry(0.241, 0.0012, 6, 48).rotateX(PI * 0.5).translate(0, isTop ? -0.945 : -0.9862, 0), 0x92ccff, 0.0, 0.2, MAT_MODE_EMISSIVE, 1.0);
    for (let i = 0; i < 8; i++) {
      const a = (i * PI * 2) / 8, bx = Math.cos(a) * 0.271, bzP = Math.sin(a) * 0.271;
      ub.add(new THREE.CylinderGeometry(0.0075, 0.009, 0.0035, 8).translate(bx, isTop ? -0.9436 : -0.9878, bzP), TRIM_TI, 0.9, 0.24, MAT_MODE_RADIAL, 1.0);
      ub.add(new THREE.CylinderGeometry(0.0038, 0.0038, 0.0022, 6).translate(bx, isTop ? -0.9422 : -0.9892, bzP), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, 1.0);
    }
  }
  const ownHullMesh = sharedUber ? null : ub.build(studioMat, 'Aether_Hull_Uber');
  if (ownHullMesh) group.add(ownHullMesh);

  const irisMat = createIrisDiscMat(atlasTex);
  const topIrisGeo = applyAtlasUv(new THREE.CircleGeometry(0.241, 48).rotateX(-PI * 0.5).translate(0, -0.9495, 0), 'irisHatch');
  const botIrisGeo = applyAtlasUv(new THREE.CircleGeometry(0.241, 48).rotateX(PI * 0.5).translate(0, -0.9819, 0), 'irisHatch');
  const irisGeo = mergeGeometries([topIrisGeo, botIrisGeo], false); topIrisGeo.dispose(); botIrisGeo.dispose();
  irisGeo.computeBoundingSphere();
  const irisMesh = new THREE.Mesh(irisGeo, irisMat); irisMesh.name = 'Belly_Iris_Hatch'; irisMesh.frustumCulled = true; group.add(irisMesh);

  // Split BackSide / FrontSide canopy & dome glass shell
  const glassGeo = buildGlassShell(prof);
  const glassInMat = createAetherGlassMaterial(THREE.BackSide), glassOutMat = createAetherGlassMaterial(THREE.FrontSide);
  const glassIn = new THREE.Mesh(glassGeo, glassInMat), glassOut = new THREE.Mesh(glassGeo, glassOutMat);
  glassIn.name = 'Aether_Glass_In'; glassOut.name = 'Aether_Glass_Out';
  glassIn.renderOrder = glassOut.renderOrder = 4;
  glassIn.frustumCulled = glassOut.frustumCulled = false;
  group.add(glassIn, glassOut);

  return {
    group,
    dispose: (): void => {
      if (ownHullMesh) ownHullMesh.geometry.dispose();
      irisGeo.dispose(); irisMat.dispose();
      glassGeo.dispose(); glassInMat.dispose(); glassOutMat.dispose();
    },
  };
}
