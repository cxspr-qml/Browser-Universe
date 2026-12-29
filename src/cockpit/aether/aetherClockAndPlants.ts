import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyAtlasUv, ATLAS_UVS } from './aetherMaterials';
import { MAT_MODE_EMISSIVE, MAT_MODE_ISO, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

const PI = Math.PI, V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const makeFresnelMat = (col: number, op: number, pw = 2.4, dbl = false, sp = 0.55): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: dbl ? THREE.DoubleSide : THREE.FrontSide,
  uniforms: { uCol: { value: new THREE.Color(col) }, uOp: { value: op }, uPow: { value: pw }, uSpec: { value: sp } },
  vertexShader: `precision highp float;varying vec3 vN,vV;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`,
  fragmentShader: `precision highp float;uniform vec3 uCol;uniform float uOp,uPow,uSpec;varying vec3 vN,vV;
void main(){vec3 N=normalize(vN),V=normalize(vV);if(dot(N,V)<0.)N=-N;float fr=pow(max(1.-clamp(dot(N,V),0.,1.),0.),uPow);
float s=pow(max(dot(reflect(-V,N),normalize(vec3(.35,.72,.58))),0.),28.)*uSpec;gl_FragColor=vec4(mix(uCol,vec3(.96,.99,1.),fr*.55)+s,clamp(uOp*(.48+fr*1.15)+s*.5,0.,.92));}`,
});
const makeBrassMat = (): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms: { uLight: { value: new THREE.Vector3(0.42, 0.68, -0.58).normalize() } },
  vertexShader: `precision highp float;varying vec3 vN,vV;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`,
  fragmentShader: `precision highp float;uniform vec3 uLight;varying vec3 vN,vV;void main(){vec3 N=normalize(vN),V=normalize(vV),H=normalize(uLight+V);
float ndl=max(dot(N,uLight),0.),fr=pow(max(1.-abs(dot(N,V)),0.),3.),sp=pow(max(dot(N,H),0.),26.);gl_FragColor=vec4(vec3(.86,.71,.36)*(.28+.72*ndl)+vec3(1.,.92,.72)*(sp*.85+fr*.35),1.);}`,
});
function prep(geo: THREE.BufferGeometry, mat?: THREE.Matrix4, keepUv = false): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo; if (g !== geo) geo.dispose();
  if (!keepUv && g.getAttribute('uv')) g.deleteAttribute('uv'); if (mat) g.applyMatrix4(mat); if (!g.getAttribute('normal')) g.computeVertexNormals(); return g;
}
function mergeList(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = list.length > 0 ? mergeGeometries(list, false) : new THREE.BufferGeometry(); for (let i = 0; i < list.length; i++) list[i].dispose(); return out;
}
function buildLoftGeo(pts: THREE.Vector3[], rads: number[], segs: number, rSegs: number, mat: THREE.Matrix4): THREE.BufferGeometry {
  const cv = new THREE.CatmullRomCurve3(pts), pos: number[] = [], idx: number[] = []; let nm = V(1, 0, 0), bn = V(0, 0, 1);
  for (let i = 0; i <= segs; i++) {
    const u = i / segs, tg = cv.getTangent(u).normalize();
    nm = i === 0 ? V(0, 0, 0).crossVectors(tg, Math.abs(tg.y) < 0.92 ? V(0, 1, 0) : V(1, 0, 0)).normalize() : nm.clone().addScaledVector(tg, -nm.dot(tg)).normalize();
    bn = V(0, 0, 0).crossVectors(tg, nm).normalize();
    const ri = u * (rads.length - 1), r0 = Math.floor(ri), rf = ri - r0, rad = rads[r0] * (1 - rf) + rads[Math.min(rads.length - 1, r0 + 1)] * rf, ct = cv.getPoint(u);
    for (let j = 0; j <= rSegs; j++) { const a = (j / rSegs) * PI * 2, ca = Math.cos(a), sa = Math.sin(a); pos.push(ct.x + (nm.x * ca + bn.x * sa) * rad, ct.y + (nm.y * ca + bn.y * sa) * rad, ct.z + (nm.z * ca + bn.z * sa) * rad); }
  }
  const st = rSegs + 1; for (let i = 0; i < segs; i++) for (let j = 0; j < rSegs; j++) { const a = i * st + j, b = (i + 1) * st + j; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return prep(g, mat);
}
function mkGearGeo(rO: number, rI: number, teeth: number, d: number): THREE.BufferGeometry {
  const sh = new THREE.Shape(), st = teeth * 2;
  for (let i = 0; i <= st; i++) { const a = (i / st) * PI * 2, r = i % 2 === 0 ? rO : rO - 0.0045; if (i === 0) sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); else sh.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  const hl = new THREE.Path(); hl.absarc(0, 0, rI, 0, PI * 2, true); sh.holes.push(hl); return new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false });
}

export function buildClockAndPlants(uber: UberBatchBuilder, atlasTex: THREE.CanvasTexture): {
  dynamicGroup: THREE.Group; update: (elapsed: number) => void; dispose: () => void;
} {
  const dynamicGroup = new THREE.Group(); dynamicGroup.name = 'Clock_And_Plants_Dynamic';
  const mT = new THREE.Matrix4(), qT = new THREE.Quaternion(), eT = new THREE.Euler(), vT = new THREE.Vector3(), sT = new THREE.Vector3(1, 1, 1);
  const putU = (b: THREE.Matrix4, g: THREE.BufferGeometry, c: number, mt: number, rg: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, md = MAT_MODE_ISO): void => {
    eT.set(rx, ry, rz); qT.setFromEuler(eT); vT.set(x, y, z); sT.set(sx, sy, sz); uber.add(g, c, mt, rg, md, 1, mT.compose(vT, qT, sT).premultiply(b));
  };
  const atlasGeos: THREE.BufferGeometry[] = [], trayGeos: THREE.BufferGeometry[] = [], rootGeos: THREE.BufferGeometry[] = [], handGeos: THREE.BufferGeometry[] = [];
  const bowlGeos: THREE.BufferGeometry[] = [], glintGeos: THREE.BufferGeometry[] = [], dewGeos: THREE.BufferGeometry[] = [];
  const putA = (b: THREE.Matrix4, g: THREE.BufferGeometry, key: keyof typeof ATLAS_UVS, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): void => {
    applyAtlasUv(g, key); eT.set(rx, ry, rz); qT.setFromEuler(eT); vT.set(x, y, z); sT.set(sx, sy, sz); atlasGeos.push(prep(g, mT.compose(vT, qT, sT).premultiply(b), true));
  };
  const putG = (list: THREE.BufferGeometry[], b: THREE.Matrix4, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): void => {
    eT.set(rx, ry, rz); qT.setFromEuler(eT); vT.set(x, y, z); sT.set(sx, sy, sz); list.push(prep(g, mT.compose(vT, qT, sT).premultiply(b)));
  };

  // Grandfather Clock static structure
  const clkB = new THREE.Matrix4().compose(V(-0.56, -0.955, 1.44), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, PI / 2, 0)), V(1, 1, 1));
  const brnz = 0x231d19, gold = 0xc99c46, bras = 0xdcb45c, skin = 0xc9b29b, soil = 0x523424, clay = 0x9e5638, stemC = 0x5d8d44, calC = 0x6c9c4a;
  putU(clkB, new THREE.CylinderGeometry(0.108, 0.116, 0.016, 32), brnz, 0.78, 0.3, 0, 0.008, 0, 0, 0, 0, 1, 1, 1, MAT_MODE_RADIAL);
  putU(clkB, new THREE.TorusGeometry(0.113, 0.0045, 10, 48), gold, 0.92, 0.22, 0, 0.016, 0, PI / 2);
  putU(clkB, new THREE.CylinderGeometry(0.098, 0.106, 0.018, 32), brnz, 0.78, 0.3, 0, 0.025, 0); putU(clkB, new THREE.TorusGeometry(0.101, 0.0035, 10, 48), gold, 0.92, 0.22, 0, 0.034, 0, PI / 2);
  putU(clkB, new THREE.CylinderGeometry(0.094, 0.096, 0.18, 32, 1, false, PI * 0.31, PI * 1.38), brnz, 0.78, 0.3, 0, 0.124, 0);
  putU(clkB, new THREE.CylinderGeometry(0.084, 0.084, 0.172, 24, 1, true, PI * 0.31, PI * 1.38), 0x0d0b0a, 0.25, 0.85, 0, 0.124, 0);
  putU(clkB, new THREE.BoxGeometry(0.096, 0.008, 0.075), brnz, 0.78, 0.3, 0, 0.038, 0.038);
  putU(clkB, new THREE.TorusGeometry(0.044, 0.0038, 10, 24, PI), gold, 0.92, 0.22, 0, 0.162, 0.089);
  [-0.044, 0.044].forEach((ax) => putU(clkB, new THREE.CylinderGeometry(0.0038, 0.0038, 0.124, 12), gold, 0.92, 0.22, ax, 0.1, 0.089));
  [-0.02, 0.02].forEach((wx, wi) => {
    const wy = wi === 0 ? 0.096 : 0.112;
    putU(clkB, new THREE.CylinderGeometry(0.0115, 0.0115, 0.074, 18), bras, 0.94, 0.18, wx, wy, 0.042);
    putU(clkB, new THREE.TorusGeometry(0.0118, 0.0022, 8, 20), gold, 0.92, 0.22, wx, wy + 0.037, 0.042, PI / 2); putU(clkB, new THREE.TorusGeometry(0.0118, 0.0022, 8, 20), gold, 0.92, 0.22, wx, wy - 0.037, 0.042, PI / 2);
    putU(clkB, new THREE.SphereGeometry(0.0055, 10, 8), gold, 0.92, 0.22, wx, wy - 0.043, 0.042); putU(clkB, new THREE.CylinderGeometry(0.0016, 0.0016, 0.11, 8), gold, 0.92, 0.22, wx, wy + 0.088, 0.042);
  });
  putU(clkB, new THREE.CylinderGeometry(0.1, 0.096, 0.012, 32), brnz, 0.78, 0.3, 0, 0.218, 0); putU(clkB, new THREE.TorusGeometry(0.101, 0.004, 10, 48), gold, 0.92, 0.22, 0, 0.224, 0, PI / 2);
  for (let i = 0; i < 18; i++) { const a = (i / 18) * PI * 2, px = Math.cos(a) * 0.092, pz = Math.sin(a) * 0.082, fr = pz > 0.042 && Math.abs(px) < 0.085; putU(clkB, new THREE.CylinderGeometry(0.0021, 0.0021, fr ? 0.245 : 0.456, 8), brnz, 0.78, 0.3, px, fr ? 0.346 : 0.452, pz); }
  [0.228, 0.355, 0.468, 0.676].forEach((ry) => putU(clkB, new THREE.TorusGeometry(0.093, 0.0028, 8, 48), gold, 0.92, 0.22, 0, ry, 0, PI / 2, 0, 0, 1, 0.082 / 0.092, 1));
  putU(clkB, new THREE.CylinderGeometry(0.024, 0.032, 0.012, 20), brnz, 0.78, 0.3, 0, 0.23, -0.03); putU(clkB, new THREE.CylinderGeometry(0.004, 0.0052, 0.16, 12), bras, 0.94, 0.18, 0, 0.312, -0.03);
  putU(clkB, new THREE.TorusGeometry(0.03, 0.0022, 8, 28), gold, 0.92, 0.22, 0, 0.362, -0.03, PI / 2); putU(clkB, new THREE.SphereGeometry(0.01, 12, 10), gold, 0.92, 0.22, 0, 0.398, -0.03);
  const dialM = new THREE.Matrix4().makeTranslation(0, 0.56, 0.08).premultiply(clkB);
  putU(dialM, new THREE.CylinderGeometry(0.079, 0.079, 0.022, 32), brnz, 0.78, 0.3, 0, 0, -0.012, PI / 2);
  [-0.785, 0.785, 2.356, -2.356].forEach((a) => putU(dialM, new THREE.BoxGeometry(0.008, 0.008, 0.03), gold, 0.92, 0.22, Math.cos(a) * 0.076, Math.sin(a) * 0.076, -0.022));
  putU(dialM, new THREE.TorusGeometry(0.078, 0.0042, 10, 48), gold, 0.92, 0.22); putU(dialM, new THREE.TorusGeometry(0.058, 0.0026, 8, 40), gold, 0.92, 0.22, 0, 0, 0.001);
  putA(dialM, new THREE.RingGeometry(0.056, 0.077, 40), 'romanDial', 0, 0, 0.002);
  putU(dialM, new THREE.BoxGeometry(0.0036, 0.038, 0.002), gold, 0.92, 0.22, -0.008, 0.014, 0.006, 0, 0, 0.55);
  putU(dialM, new THREE.BoxGeometry(0.0028, 0.052, 0.002), gold, 0.92, 0.22, 0.018, 0.012, 0.007, 0, 0, -1.05);
  putU(dialM, new THREE.CylinderGeometry(0.0055, 0.0055, 0.008, 16), gold, 0.92, 0.22, 0, 0, 0.005, PI / 2);
  putU(clkB, new THREE.CylinderGeometry(0.114, 0.098, 0.018, 32), brnz, 0.78, 0.3, 0, 0.685, 0); putU(clkB, new THREE.CylinderGeometry(0.124, 0.112, 0.01, 32), gold, 0.92, 0.22, 0, 0.694, 0);
  putU(clkB, new THREE.TorusGeometry(0.118, 0.0035, 8, 48), gold, 0.92, 0.22, 0, 0.691, 0, PI / 2); putU(clkB, new THREE.BoxGeometry(0.33, 0.022, 0.165), brnz, 0.78, 0.3, 0, 0.713, 0);
  putU(clkB, new THREE.BoxGeometry(0.342, 0.008, 0.178), gold, 0.92, 0.22, 0, 0.7, 0);
  [-0.154, 0.154].forEach((fx) => putU(clkB, new THREE.SphereGeometry(0.005, 10, 8), gold, 0.92, 0.22, fx, 0.729, -0.074));

  // Animated pendulum & interlocking gears
  const brassMat = makeBrassMat(), dynClk = new THREE.Group(); dynClk.position.set(-0.56, -0.955, 1.44); dynClk.rotation.y = PI / 2; dynamicGroup.add(dynClk);
  const pend = new THREE.Group(); pend.position.set(0, 0.495, 0.036); dynClk.add(pend);
  const pendGeo = mergeList([
    prep(new THREE.CylinderGeometry(0.0024, 0.0024, 0.215, 8), new THREE.Matrix4().makeTranslation(0, -0.108, 0)),
    prep(new THREE.CylinderGeometry(0.022, 0.022, 0.006, 20), new THREE.Matrix4().makeRotationX(PI / 2).premultiply(new THREE.Matrix4().makeTranslation(0, -0.218, 0))),
    prep(new THREE.TorusGeometry(0.022, 0.0028, 8, 24), new THREE.Matrix4().makeTranslation(0, -0.218, 0)),
  ]);
  pend.add(new THREE.Mesh(pendGeo, brassMat));
  const clockGears: { mesh: THREE.Mesh; spd: number }[] = [], gearGeos: THREE.BufferGeometry[] = [];
  ([[0, 0, -0.006, 0.024, 0.014, 14, 0.003, 0.45], [-0.025, 0.018, -0.009, 0.017, 0.009, 11, 0.003, -0.68], [0.026, 0.014, -0.009, 0.015, 0.008, 10, 0.003, -0.76], [0.004, -0.03, -0.008, 0.014, 0.007, 9, 0.003, -0.84]] as number[][]).forEach(([gx, gy, gz, ro, ri, nt, dp, spd]) => {
    const parts = [prep(mkGearGeo(ro, ri, nt, dp))];
    for (let sp = 0; sp < 4; sp++) parts.push(prep(new THREE.BoxGeometry(ro * 1.7, 0.0022, dp * 0.8), new THREE.Matrix4().makeRotationZ((sp * PI) / 4).premultiply(new THREE.Matrix4().makeTranslation(0, 0, dp * 0.5))));
    const g = mergeList(parts), gm = new THREE.Mesh(g, brassMat); gearGeos.push(g); gm.position.set(gx, 0.56 + gy, 0.08 + gz); dynClk.add(gm); clockGears.push({ mesh: gm, spd });
  });

  // 4 zero-clipping Clock Leg Planters
  const mkLeg = (bm: THREE.Matrix4, pts: THREE.Vector3[], r: number, col: number): void => putU(bm, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, r, 7, false), col, 0.04, 0.62);
  const mkPot = (bm: THREE.Matrix4, rt: number, rb: number, h: number, col: number, key?: keyof typeof ATLAS_UVS): void => {
    if (key) putA(bm, new THREE.CylinderGeometry(rt, rb, h, 20, 1, true), key, 0, h / 2, 0);
    else putU(bm, new THREE.CylinderGeometry(rt, rb, h, 20, 1, true), col, 0.06, 0.55, 0, h / 2, 0);
    putU(bm, new THREE.CylinderGeometry(rt - 0.002, rt - 0.002, 0.005, 16), soil, 0, 0.92, 0, h - 0.003, 0); putU(bm, new THREE.TorusGeometry(rt - 0.001, 0.0022, 8, 24), clay, 0, 0.78, 0, h, 0, PI / 2);
  };
  const mkSpray = (bm: THREE.Matrix4, y0: number, cols: number[], stems: number[][]): void => {
    for (const [ang, h, reach, ci] of stems) {
      const cA = Math.cos(ang), sA = Math.sin(ang);
      const cv = new THREE.CatmullRomCurve3([V(cA * 0.004, y0, sA * 0.004), V(cA * reach * 0.42, y0 + h * 0.62, sA * reach * 0.42), V(cA * reach * 0.86, y0 + h, sA * reach * 0.86), V(cA * reach, y0 + h - 0.009, sA * reach)]);
      putU(bm, new THREE.TubeGeometry(cv, 10, 0.0011, 5), stemC, 0, 0.58);
      [1, 0.68].forEach((u, bi) => {
        const bp = cv.getPoint(u), sc = bi ? 0.82 : 1, by = bp.y - (bi ? 0.002 : 0);
        putU(bm, new THREE.ConeGeometry(0.0026, 0.0045, 6), calC, 0, 0.55, bp.x, by + 0.0055, bp.z);
        putU(bm, new THREE.LatheGeometry([[0.0005, 0.006], [0.0032, 0.0045], [0.0052, 0.001], [0.0066, -0.0045], [0.008, -0.0072]].map(([x, y]) => new THREE.Vector2(x, y)), 10), cols[(ci + bi) % cols.length], 0.02, 0.24, bp.x, by, bp.z, sA * 0.18, 0, -cA * 0.18, sc, sc, sc);
        putG(dewGeos, bm, new THREE.SphereGeometry(0.0022, 6, 5), bp.x + cA * 0.0045, by - 0.0085, bp.z + sA * 0.0045);
      });
    }
  };
  const pAt = (x: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, 0.724, 0.056).premultiply(clkB);
  const p1 = pAt(-0.117); mkPot(p1, 0.025, 0.026, 0.034, 0xb53218);
  mkLeg(p1, [V(-0.011, 0.014, 0.008), V(-0.012, 0.024, 0.032), V(-0.013, 0.028, 0.052), V(-0.013, 0.004, 0.058), V(-0.013, -0.018, 0.054)], 0.0044, skin);
  mkLeg(p1, [V(0.011, 0.011, 0.008), V(0.012, 0.011, 0.034), V(0.012, 0.004, 0.05), V(0.012, -0.016, 0.052), V(0.012, -0.03, 0.052)], 0.0044, skin);
  [[-0.013, -0.021, 0.058], [0.012, -0.033, 0.056]].forEach(([fx, fy, fz]) => { putU(p1, new THREE.BoxGeometry(0.011, 0.004, 0.019), 0x1d3e8a, 0, 0.5, fx, fy, fz); putU(p1, new THREE.BoxGeometry(0.012, 0.003, 0.005), 0xf0efea, 0, 0.5, fx, fy + 0.003, fz + 0.002); });
  for (let k = 0; k < 14; k++) { const a = k * 2.39996, tr = k / 14, r = 0.004 + tr * 0.019; putU(p1, new THREE.SphereGeometry(0.008, 7, 5), tr > 0.45 ? 0x9ec098 : 0x6a8c62, 0, 0.68, Math.cos(a) * r, 0.042 + (1 - tr) * 0.008, Math.sin(a) * r, 0, -a, 0.25 + tr * 0.9, 1, 0.42, 1.65); }
  mkSpray(p1, 0.036, [0xf79cb4, 0xfbe4ec, 0xf2f6ff, 0xffb0a2], [[0.3, 0.052, 0.018, 0], [2.1, 0.058, 0.017, 1], [3.8, 0.048, 0.018, 2], [5.3, 0.044, 0.016, 3]]);

  const p2 = pAt(-0.039); mkPot(p2, 0.021, 0.029, 0.042, 0xeceae6, 'gridDress');
  [-0.01, 0.01].forEach((lx) => { mkLeg(p2, [V(lx, 0.011, 0.008), V(lx, 0.011, 0.036), V(lx, 0.004, 0.052), V(lx, -0.014, 0.054)], 0.0042, skin); putU(p2, new THREE.CylinderGeometry(0.0062, 0.0056, 0.018, 12), 0xc92412, 0.1, 0.25, lx, -0.021, 0.055); putU(p2, new THREE.BoxGeometry(0.012, 0.007, 0.018), 0xc92412, 0.1, 0.25, lx, -0.029, 0.059); });
  for (let k = 0; k < 8; k++) { const a = k * 2.39996; putU(p2, new THREE.ConeGeometry(0.0045, 0.024, 5), 0x3f6b32, 0, 0.64, Math.cos(a) * 0.01, 0.05, Math.sin(a) * 0.01, Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55); }
  [[0, 0.082, 0], [0.011, 0.078, 0.006], [-0.012, 0.076, 0.005], [0.007, 0.074, -0.01], [-0.008, 0.072, -0.009], [0.015, 0.068, -0.003], [-0.015, 0.066, -0.002], [0.004, 0.065, 0.013], [-0.006, 0.063, 0.012], [0.012, 0.061, 0.01], [-0.011, 0.06, -0.011]].forEach(([fx, fy, fz], k) => {
    putU(p2, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(fx * 0.25, 0.04, fz * 0.25), V(fx * 0.72, (fy + 0.04) * 0.52, fz * 0.72), V(fx, fy, fz)]), 6, 0.0009, 4), stemC, 0, 0.58);
    const fm = new THREE.Matrix4().compose(V(fx, fy, fz), new THREE.Quaternion().setFromEuler(new THREE.Euler(fz * 16, k * 0.7, -fx * 16)), V(1, 1, 1)).premultiply(p2);
    putU(fm, new THREE.SphereGeometry(0.002, 6, 5), 0xffbe22, 0, 0.38, 0, 0.0012, 0);
    for (let j = 0; j < 5; j++) { const pa = (j * PI * 2) / 5; putU(fm, new THREE.SphereGeometry(0.0034, 6, 4), k % 2 ? 0x9cd6ff : 0x7ac4ff, 0, 0.4, Math.cos(pa) * 0.0044, 0, Math.sin(pa) * 0.0044, 0, -pa, 0, 1.15, 0.28, 0.92); }
    if (k % 3 === 0) putU(fm, new THREE.SphereGeometry(0.0024, 5, 4), 0x6e4ea8, 0, 0.5, 0.003, -0.0045, 0.002);
  });

  const p3 = pAt(0.039); mkPot(p3, 0.024, 0.028, 0.036, 0xd99e26, 'stripePant');
  [-0.011, 0.011].forEach((lx) => { mkLeg(p3, [V(lx, 0.011, 0.008), V(lx, 0.011, 0.036), V(lx, 0.004, 0.052), V(lx, -0.011, 0.054)], 0.0058, 0xd99e26); putU(p3, new THREE.CylinderGeometry(0.0055, 0.0082, 0.008, 12), 0xd99e26, 0.05, 0.45, lx, -0.013, 0.054); mkLeg(p3, [V(lx, -0.014, 0.054), V(lx, -0.028, 0.054)], 0.0038, skin); putU(p3, new THREE.BoxGeometry(0.009, 0.0045, 0.015), skin, 0.04, 0.62, lx, -0.03, 0.058); });
  const cacGeo = new THREE.SphereGeometry(0.0185, 20, 12), cp = cacGeo.attributes.position;
  for (let i = 0; i < cp.count; i++) { const x = cp.getX(i), y = cp.getY(i), z = cp.getZ(i), rib = 1 + 0.1 * Math.cos(Math.atan2(z, x) * 10); cp.setXYZ(i, x * rib, y * 0.92, z * rib); }
  cacGeo.computeVertexNormals(); putU(p3, cacGeo, 0x2d6630, 0, 0.72, 0, 0.05, 0);
  for (let r = 0; r < 10; r++) { const a = (r * PI * 2) / 10; [0.044, 0.052, 0.059].forEach((yy) => { const rr = 0.0185 * Math.sqrt(Math.max(0.12, 1 - Math.pow((yy - 0.05) / 0.017, 2))); putU(p3, new THREE.SphereGeometry(0.0016, 4, 4), 0xefe2be, 0, 0.65, Math.cos(a) * rr * 1.06, yy, Math.sin(a) * rr * 1.06); }); }
  [[-0.006, 0.069, 0.002, 0.18, 0.14], [0.007, 0.068, -0.002, -0.16, -0.16]].forEach(([bx, by, bz, rx, rz]) => {
    const fm = new THREE.Matrix4().compose(V(bx, by, bz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), V(1, 1, 1)).premultiply(p3);
    putU(fm, new THREE.SphereGeometry(0.0036, 7, 5), 0xffe033, 0, 0.38, 0, 0.0015, 0);
    for (let j = 0; j < 10; j++) { const pa = (j * PI) / 5; putU(fm, new THREE.SphereGeometry(0.0034, 6, 4), j % 2 ? 0xffcde2 : 0xff9cc8, 0, 0.3, Math.cos(pa) * 0.0062, 0.0025, Math.sin(pa) * 0.0062, 0, -pa, 0.38, 1.55, 0.26, 0.78); }
  });

  const p4 = pAt(0.117); mkPot(p4, 0.021, 0.028, 0.042, 0x6886a0);
  [-0.01, 0.01].forEach((lx) => { mkLeg(p4, [V(lx, 0.011, 0.008), V(lx, 0.011, 0.035), V(lx, 0.004, 0.051), V(lx, -0.016, 0.052), V(lx, -0.03, 0.052)], 0.004, skin); putU(p4, new THREE.BoxGeometry(0.009, 0.0045, 0.015), skin, 0.04, 0.62, lx, -0.032, 0.056); });
  for (let k = 0; k < 7; k++) { const a = k * 2.39996; putU(p4, new THREE.ConeGeometry(0.0036, 0.024, 5), stemC, 0, 0.58, Math.cos(a) * 0.009, 0.05, Math.sin(a) * 0.009, Math.sin(a) * 0.38, 0, -Math.cos(a) * 0.38); }
  mkSpray(p4, 0.042, [0x7ca6ff, 0xa8b8ff, 0xd6ccff, 0xf2f5ff], [[0.5, 0.054, 0.017, 0], [2.2, 0.058, 0.017, 1], [3.9, 0.049, 0.016, 2], [5.4, 0.046, 0.016, 3]]);

  // Hand Planter Passiflora
  const hpB = new THREE.Matrix4().compose(V(0.55, -0.955, 1.18), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.28, 0)), V(1, 1, 1));
  putG(trayGeos, hpB, new THREE.CylinderGeometry(0.148, 0.154, 0.02, 32), 0, 0.01, 0, 0, 0, 0, 1, 1, 1.14);
  putG(trayGeos, hpB, new THREE.TorusGeometry(0.148, 0.01, 10, 48), 0, 0.02, 0, PI / 2, 0, 0, 1, 1.14, 1); putG(glintGeos, hpB, new THREE.TorusGeometry(0.149, 0.0028, 8, 48), 0, 0.029, 0, PI / 2, 0, 0, 1, 1.14, 1);
  putG(handGeos, hpB, new THREE.LatheGeometry([[0, 0.136], [0.029, 0.138], [0.033, 0.148], [0.048, 0.157], [0.072, 0.166], [0.088, 0.176], [0.092, 0.184], [0.078, 0.182], [0.056, 0.174], [0.001, 0.168]].map(([x, y]) => new THREE.Vector2(x, y)), 36), 0, 0, -0.008, 0, 0, 0, 1.04, 1, 0.98);
  putG(handGeos, hpB, new THREE.SphereGeometry(0.034, 14, 10), -0.066, 0.168, 0.006, 0.15, 0.22, 0.32, 1.18, 0.74, 0.92);
  const bR = (y: number): number => 0.072 + 0.066 * Math.sin(PI * (0.12 + 0.68 * Math.max(0, Math.min(1, (y - 0.175) / 0.14)))) + 0.003;
  ([[-1.42, [0.162, 0.184, 0.21, 0.236, 0.258], [0.0185, 0.0172, 0.0154, 0.013, 0.0102], 0.28, true], [-0.56, [0.174, 0.202, 0.24, 0.278, 0.308], [0.0138, 0.0124, 0.0108, 0.0088, 0.0064], 0.1, false], [-0.16, [0.175, 0.206, 0.246, 0.286, 0.318], [0.0144, 0.013, 0.0112, 0.0092, 0.0068], 0.02, false], [0.22, [0.174, 0.204, 0.242, 0.278, 0.306], [0.0134, 0.012, 0.0104, 0.0084, 0.0062], -0.05, false], [0.58, [0.17, 0.196, 0.228, 0.256, 0.28], [0.0118, 0.0106, 0.009, 0.0074, 0.0054], -0.14, false]] as [number, number[], number[], number, boolean][]).forEach(([az, ys, rads, curl, isT]) => {
    const pts = ys.map((y, i) => { const a = az + curl * Math.sin((i / (ys.length - 1)) * PI * 0.88), d = i === 0 ? (isT ? 0.062 : 0.074) : bR(y) + rads[i] + (i === 1 ? 0.005 : isT ? 0.0035 : 0.003); return V(Math.sin(a) * d, y, -0.008 - Math.cos(a) * d); });
    handGeos.push(buildLoftGeo(pts, rads, 22, 12, hpB)); const end = pts[pts.length - 1]; putG(handGeos, hpB, new THREE.SphereGeometry(rads[rads.length - 1] * 0.98, 10, 8), end.x, end.y, end.z);
  });
  [[0.15, 0.8, 0.022, 1], [1.18, 0.76, 0.02, -1], [2.2, 0.81, 0.022, 1], [3.25, 0.78, 0.02, -1], [4.3, 0.75, 0.019, 1], [5.28, 0.79, 0.022, -1]].forEach(([ang, sp, amp, sg]) => {
    const pts: THREE.Vector3[] = [], rxI = 0.134, rzI = 0.154;
    [[0.14, 0.148, 0], [0.2, 0.114, 0.01], [0.24, 0.068, -0.009], [0.28, 0.026, 0.004]].forEach(([rf, y, lo]) => { const lt = sg * lo; pts.push(V(rf * rxI * Math.cos(ang) - lt * Math.sin(ang), y, -0.008 + rf * rzI * Math.sin(ang) + lt * Math.cos(ang))); });
    for (let s = 1; s <= 5; s++) { const tf = s / 5, rf = 0.3 + (sp - 0.3) * tf, lt = sg * amp * Math.sin(tf * PI * 2); let px = rf * rxI * Math.cos(ang) - lt * Math.sin(ang), pz = rf * rzI * Math.sin(ang) + lt * Math.cos(ang); const er = Math.hypot(px / rxI, pz / rzI); if (er > 0.84) { px *= 0.84 / er; pz *= 0.84 / er; } pts.push(V(px, 0.022 + 0.003 * (1 - tf), pz)); }
    rootGeos.push(buildLoftGeo(pts, [0.0105, 0.0092, 0.0078, 0.0062, 0.0048, 0.0034, 0.0026], 24, 9, hpB));
  });
  const bPts: THREE.Vector2[] = []; for (let i = 0; i <= 36; i++) { const u = i / 36; bPts.push(new THREE.Vector2(0.072 + 0.066 * Math.sin(PI * (0.12 + 0.68 * u)) + 0.0022 * Math.sin(PI * 28 * u), 0.175 + u * 0.14)); }
  bPts.push(new THREE.Vector2(0.102, 0.315), new THREE.Vector2(0.094, 0.265), new THREE.Vector2(0.001, 0.255));
  putG(bowlGeos, hpB, new THREE.LatheGeometry(bPts, 36), 0, 0, -0.008); putG(glintGeos, hpB, new THREE.TorusGeometry(0.106, 0.0026, 8, 48), 0, 0.314, -0.008, PI / 2);
  const rCols = [0x5e6670, 0xc29663, 0x7fb09c, 0x9a7fb8, 0xe8e0d2, 0xc78d82];
  for (let k = 0; k < 32; k++) { const a = k * 2.39996, r = 0.01 + Math.sqrt(k / 32) * 0.084, s0 = 0.85 + (k % 5) * 0.11; putU(hpB, new THREE.DodecahedronGeometry(0.0125, 0), rCols[k % 6], 0.12, 0.48, Math.cos(a) * r, 0.306 + (1 - r / 0.096) * 0.011, -0.008 + Math.sin(a) * r, k * 0.7, a, k * 0.4, 1.18 * s0, 0.62 * s0, 0.94 * s0); }
  for (let k = 0; k < 22; k++) { const a = k * 2.39996, t = k / 22, len = 0.076 + t * 0.082, tilt = 0.16 + t * 0.82; putA(hpB, new THREE.ConeGeometry(0.0145 - t * 0.002, len, 6), 'haworthia', Math.cos(a) * (0.009 + t * 0.026), 0.314 + len * 0.4 * Math.cos(tilt), -0.008 + Math.sin(a) * (0.009 + t * 0.026), Math.sin(a) * tilt, 0, -Math.cos(a) * tilt, 1, 1, 0.45); }
  const pCv = new THREE.CatmullRomCurve3([V(-0.018, 0.31, -0.016), V(-0.042, 0.404, 0.004), V(-0.026, 0.486, 0.048), V(0.012, 0.528, 0.086)]);
  putU(hpB, new THREE.TubeGeometry(pCv, 20, 0.0055, 8), 0x426b36, 0, 0.64);
  [0.32, 0.58].forEach((u, li) => { const lm = new THREE.Matrix4().compose(pCv.getPoint(u), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, li ? 1.8 : -0.9, 0.4)), V(1, 1, 1)).premultiply(hpB); [-0.55, 0, 0.55].forEach((la, j) => putU(lm, new THREE.SphereGeometry(0.025, 10, 8), 0x426b36, 0, 0.64, Math.sin(la) * 0.023, 0, Math.cos(la) * (j === 1 ? 0.032 : 0.023), 0, la, 0, 0.5, 0.11, 1.18)); });
  ([[V(-0.04, 0.395, 0.012), V(-0.155, 0.435, 0.105), 6.5, 0.016], [V(-0.026, 0.465, 0.042), V(0.092, 0.515, 0.138), 7.2, 0.015], [V(-0.012, 0.502, 0.062), V(-0.125, 0.605, 0.095), 6, 0.017], [V(-0.035, 0.43, 0.025), V(0.065, 0.385, 0.142), 5.8, 0.014], [V(0.002, 0.515, 0.075), V(0.055, 0.618, 0.042), 6.8, 0.015]] as [THREE.Vector3, THREE.Vector3, number, number][]).forEach(([sP, eP, tr, r0]) => {
    const pts: THREE.Vector3[] = []; for (let i = 0; i <= 24; i++) { const u = i / 24, a = u * PI * tr, rd = r0 * (1 - u * 0.52) * Math.sin(Math.min(1, u * 2.4) * PI * 0.5); pts.push(V(sP.x + (eP.x - sP.x) * u + Math.cos(a) * rd, sP.y + (eP.y - sP.y) * u + Math.sin(u * PI) * 0.028 + Math.sin(a) * rd * 0.75, sP.z + (eP.z - sP.z) * u + Math.sin(a) * rd)); }
    putU(hpB, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.0019, 6), 0x5c8b42, 0, 0.58);
  });
  const budC = new THREE.CatmullRomCurve3([pCv.getPoint(0.52), pCv.getPoint(0.52).add(V(-0.036, 0.044, 0.018)), pCv.getPoint(0.52).add(V(-0.06, 0.06, 0.048))]);
  putU(hpB, new THREE.TubeGeometry(budC, 10, 0.003, 6), 0x426b36, 0, 0.64);
  const bm = new THREE.Matrix4().compose(budC.getPoint(1), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.8, 0, 0.6)), V(1, 1, 1)).premultiply(hpB);
  putU(bm, new THREE.SphereGeometry(0.016, 10, 8), 0xf2f7eb, 0, 0.52, 0, 0.012, 0, 0, 0, 0, 0.72, 1.38, 0.72);
  for (let k = 0; k < 3; k++) { const a = (k * PI * 2) / 3; putU(bm, new THREE.ConeGeometry(0.007, 0.023, 5), 0x557c41, 0, 0.68, Math.cos(a) * 0.008, 0.006, Math.sin(a) * 0.008, Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4); }
  const flPos = pCv.getPoint(1).applyMatrix4(hpB), flM = new THREE.Matrix4().lookAt(V(0.58, -0.35, 1.9), flPos, V(0, 1, 0)).setPosition(flPos), R_FL = 0.086;
  for (let k = 0; k < 10; k++) { const a = (k * PI) / 5, isS = k % 2 === 0; putU(flM, new THREE.SphereGeometry(isS ? 0.0195 : 0.0205, 10, 8), isS ? 0xeef5e6 : 0xfbfdf8, 0, 0.44, Math.cos(a) * R_FL * 0.54, Math.sin(a) * R_FL * 0.54, -0.006, 0, 0.16, a, isS ? 2.25 : 2.05, 0.78, 0.13); if (isS) putU(flM, new THREE.ConeGeometry(0.0038, 0.014, 4), 0x6c8e4e, 0, 0.62, Math.cos(a) * R_FL * 0.95, Math.sin(a) * R_FL * 0.95, -0.009, 0, 0, a - PI / 2); }
  for (let k = 0; k < 48; k++) { const a = (k * PI * 2) / 48, wv = Math.sin(k * 3.7) * 0.055, ln = R_FL * (0.78 + (k % 2) * 0.11), fg = new THREE.Matrix4().makeRotationZ(a).premultiply(flM);
    putU(fg, new THREE.CylinderGeometry(0.0011, 0.0015, ln * 0.3, 5), 0x2a104a, 0, 0.42, ln * 0.18, 0, 0.004 + wv * 0.02, 0, 0, -PI / 2);
    putU(fg, new THREE.CylinderGeometry(0.001, 0.0013, ln * 0.28, 5), 0xf6f4fc, 0, 0.38, ln * 0.46, 0, 0.006 + wv * 0.04, 0, 0, -PI / 2);
    putU(fg, new THREE.CylinderGeometry(0.0004, 0.001, ln * 0.42, 5), 0x5b4ce8, 0, 0.36, ln * 0.78, 0, 0.003 + wv * 0.06, 0, 0, -PI / 2, 1, 1, 1, MAT_MODE_EMISSIVE);
  }
  for (let k = 0; k < 22; k++) putU(new THREE.Matrix4().makeRotationZ((k * PI * 2) / 22).premultiply(flM), new THREE.CylinderGeometry(0.0008, 0.0012, 0.018, 5), 0x2a104a, 0, 0.46, 0.015, 0, 0.011, 0, -0.62, -PI / 2);
  putU(flM, new THREE.CylinderGeometry(0.0052, 0.0042, 0.032, 10), 0x8eb84e, 0, 0.52, 0, 0, 0.016, PI / 2); putU(flM, new THREE.SphereGeometry(0.0095, 10, 8), 0x8eb84e, 0, 0.52, 0, 0, 0.032, 0, 0, 0, 0.85, 0.85, 1.15);
  for (let k = 0; k < 5; k++) { const sg = new THREE.Matrix4().makeRotationZ((k * PI * 2) / 5).premultiply(flM); putU(sg, new THREE.CylinderGeometry(0.0016, 0.0016, 0.024, 6), 0x8eb84e, 0, 0.52, 0.012, 0, 0.025, 0, 0, -PI / 2); putU(sg, new THREE.BoxGeometry(0.0046, 0.01, 0.0036), 0xe8c438, 0, 0.42, 0.024, 0, 0.024, 0, 0.25, 0); }
  for (let k = 0; k < 3; k++) { const sg = new THREE.Matrix4().makeRotationZ((k * PI * 2) / 3 + 0.3).premultiply(flM); putU(sg, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0.002, 0, 0.038), V(0.013, 0, 0.048), V(0.022, 0, 0.053)]), 8, 0.0016, 6), 0x4e193d, 0, 0.44); putU(sg, new THREE.SphereGeometry(0.0045, 7, 6), 0x4e193d, 0, 0.44, 0.023, 0, 0.053); }

  // Recliner Books & 6 Weathered Earth Stickers
  [0x7a4fc0, 0xd9605c].forEach((c, k) => { const bm2 = new THREE.Matrix4().compose(V(0.42, -0.937 + k * 0.037, 1.56), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, k ? 0.25 : -0.1, 0)), V(1, 1, 1)); putU(bm2, new THREE.BoxGeometry(0.12, 0.035, 0.17), c, 0.1, 0.6); putU(bm2, new THREE.BoxGeometry(0.112, 0.024, 0.174), 0xeee6d8, 0, 0.8, 0.008, 0, 0); });
  const oRear = V(0, 0.22, 2.25);
  const stickerLayout: readonly { yaw: number; y: number; rotZ: number; scale: number }[] = [
    { yaw: -0.84, y: 0.16, rotZ: -0.11, scale: 0.94 }, { yaw: -0.50, y: 0.24, rotZ: 0.09, scale: 0.90 },
    { yaw: -0.19, y: 0.27, rotZ: -0.06, scale: 1.08 }, { yaw: 0.15, y: 0.25, rotZ: 0.10, scale: 1.12 },
    { yaw: 0.53, y: 0.22, rotZ: -0.13, scale: 1.06 }, { yaw: 0.86, y: 0.14, rotZ: 0.08, scale: 0.88 },
  ];
  [4, 5, 1, 3, 0, 2].forEach((k, n) => {
    const sl = stickerLayout[n], d = V(Math.sin(sl.yaw) * 1.66, sl.y, Math.cos(sl.yaw) * 1.68).normalize();
    const hit = oRear.clone().addScaledVector(d, 1 / Math.hypot(d.x / 1.68, d.y / 1.21, d.z / 1.7));
    const q = V(-hit.x / (1.68 * 1.68), -(hit.y - 0.22) / (1.21 * 1.21), -(hit.z - 2.25) / (1.7 * 1.7)).normalize(), pos = hit.addScaledVector(q, 0.02);
    const sg = new THREE.PlaneGeometry(0.22 * sl.scale, 0.155 * sl.scale), uv = sg.attributes.uv;
    const u0 = ((k % 3) * 170 + 4) / 1024, u1 = u0 + 162 / 1024, sy = Math.floor(k / 3) * 256 + 44, v0 = 1 - (sy + 114) / 1024, v1 = 1 - sy / 1024;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
    atlasGeos.push(prep(sg, new THREE.Matrix4().lookAt(pos.clone().add(q), pos, V(0, 1, 0)).setPosition(pos).multiply(new THREE.Matrix4().makeRotationZ(sl.rotZ)), true));
  });

  const atlasMat = new THREE.MeshBasicMaterial({ map: atlasTex, side: THREE.DoubleSide, toneMapped: false });
  const trayMat = makeFresnelMat(0x2c8c94, 0.7), rootMat = makeFresnelMat(0x7a5438, 0.82), handMat = makeFresnelMat(0xe8c4ae, 0.85);
  const bowlMat = makeFresnelMat(0x2eaab0, 0.64, 2.2, true), glintMat = makeFresnelMat(0xebfaff, 0.68, 1.8, false, 1.1), dewMat = makeFresnelMat(0xeaf7ff, 0.86, 2, false, 1.2);
  const addM = (gs: THREE.BufferGeometry[], m: THREE.Material, o: number, name: string): THREE.Mesh => { const ms = new THREE.Mesh(mergeList(gs), m); ms.name = name; ms.renderOrder = o; ms.frustumCulled = false; dynamicGroup.add(ms); return ms; };
  const meshes = [addM(atlasGeos, atlasMat, 0, 'ZoneB_AtlasDecals'), addM(trayGeos, trayMat, 1, 'HP_Tray'), addM(rootGeos, rootMat, 2, 'HP_Roots'), addM(handGeos, handMat, 3, 'HP_Hand'), addM(bowlGeos, bowlMat, 4, 'HP_Bowl'), addM(glintGeos, glintMat, 5, 'HP_Glint'), addM(dewGeos, dewMat, 5, 'Clock_Dew')];
  let disposed = false;
  return {
    dynamicGroup,
    update(elapsed: number): void { if (disposed) return; pend.rotation.z = Math.sin(elapsed * 3.1) * 0.26; for (let i = 0; i < clockGears.length; i++) clockGears[i].mesh.rotation.z = elapsed * clockGears[i].spd; },
    dispose(): void {
      if (disposed) return; disposed = true; pendGeo.dispose(); gearGeos.forEach((g) => g.dispose()); brassMat.dispose();
      meshes.forEach((m) => m.geometry.dispose()); [atlasMat, trayMat, rootMat, handMat, bowlMat, glintMat, dewMat].forEach((m) => m.dispose());
    },
  };
}
