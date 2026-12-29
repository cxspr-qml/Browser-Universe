import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AetherHudCanvas } from './aetherHudCanvas';
import { applyAtlasUv } from './aetherMaterials';
import type { AetherConsoleHandle, AetherHudState } from './aetherTypes';
import { MAT_MODE_EMISSIVE, MAT_MODE_ISO, MAT_MODE_LINEAR, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

export interface GlowPartEntry { geo: THREE.BufferGeometry; kind: number; }
export interface ExtendedAetherConsoleHandle extends AetherConsoleHandle { readonly glowMesh: THREE.Mesh | null; }
const HALF_PI = Math.PI * 0.5;
const GLOW_VERT = `precision highp float;attribute float aKind;varying vec2 vUv;varying float vKind;void main(){vUv=uv;vKind=aKind;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const GLOW_FRAG = /* glsl */ `precision highp float;
uniform vec3 uLeftCol; uniform float uLeftHaloA, uRightHaloA, uMagGlow; varying vec2 vUv; varying float vKind;
void main() {
  float r = length(vUv - 0.5) * 2.0, radA = smoothstep(1.0, 0.12, r); vec4 o = vec4(0.0);
  if (vKind < 0.5) { float a = radA * 0.45; o = vec4(vec3(1.0, 0.886, 0.722) * a, a); }
  else if (vKind < 1.5) { float a = radA * uLeftHaloA; o = vec4(uLeftCol * a, a); }
  else if (vKind < 2.5) { float a = radA * uRightHaloA; o = vec4(vec3(1.0, 0.133, 0.188) * a, a); }
  else if (vKind < 3.5) { float a = 0.38; o = vec4(vec3(0.282, 0.847, 1.0) * a, a); }
  else if (vKind < 4.5) {
    float core = (1.0 - smoothstep(0.04, 0.45, r)) * 0.92, mid = (1.0 - smoothstep(0.28, 0.85, r)) * 0.42;
    float a = (core + mid) * (1.0 - smoothstep(0.75, 1.0, r)) * uMagGlow;
    o = vec4(mix(vec3(0.24, 0.58, 1.0), vec3(0.74, 0.92, 1.0), core) * a, a);
  } else {
    float a = (1.0 - smoothstep(0.0, 1.0, vUv.y)) * smoothstep(0.0, 0.14, vUv.y) * 0.16 * uMagGlow;
    o = vec4(vec3(0.38, 0.75, 1.0) * a, a);
  }
  gl_FragColor = o;
}`;
const LAMP_VERT = `precision highp float;attribute float aKind;uniform float uHandleDy;varying vec2 vUv;varying float vKind;void main(){vUv=uv;vKind=aKind;vec3 p=position;p.y+=uHandleDy*step(3.5,aKind);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`;
const LAMP_FRAG = /* glsl */ `precision highp float;
uniform sampler2D uAtlas; uniform vec2 uLeftUvOff; uniform vec3 uLeftCol, uRightCol, uIndCol; uniform float uLeftGain, uRightGain;
varying vec2 vUv; varying float vKind;
void main() {
  vec2 tileUv = clamp(vUv, 0.0, 1.0) * 0.488 + 0.006; vec3 c;
  if (vKind < 0.5) c = texture2D(uAtlas, uLeftUvOff + tileUv).rgb * uLeftGain;
  else if (vKind < 1.5) c = texture2D(uAtlas, vec2(0.5, 0.0) + tileUv).rgb * uRightGain;
  else if (vKind < 2.5) c = uLeftCol; else if (vKind < 3.5) c = uRightCol; else c = uIndCol;
  gl_FragColor = vec4(c, 1.0);
}`;

function drawLampCell(g: CanvasRenderingContext2D, ox: number, oy: number, label: string, coreCol: string, edgeCol: string): void {
  g.save(); g.translate(ox, oy); g.scale(2, 2);
  const bg = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  bg.addColorStop(0, coreCol); bg.addColorStop(0.52, edgeCol); bg.addColorStop(1, '#050306'); g.fillStyle = bg; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(0,0,0,0.62)'; g.lineWidth = 3.2;
  for (let i = 0; i <= 256; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 1;
  for (let i = 8; i <= 256; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = 7; g.beginPath(); g.roundRect(24, 24, 208, 208, 56); g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 3.5; g.beginPath(); g.roundRect(33, 33, 190, 190, 48); g.stroke();
  g.font = 'bold 42px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.85)'; g.shadowBlur = 8; g.fillStyle = '#ffffff'; g.fillText(label, 128, 129); g.restore();
}
function makeLampAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
  const g = c.getContext('2d'); if (!g) throw new Error('Could not create 2D context for lamp atlas');
  drawLampCell(g, 0, 0, 'WARP', '#1a90ff', '#06338c'); drawLampCell(g, 512, 0, 'SURGE', '#00e5ff', '#005f73');
  drawLampCell(g, 0, 512, 'ESCAPE', '#ffb020', '#8c2d00'); drawLampCell(g, 512, 512, 'START', '#ff2230', '#780610');
  const tx = new THREE.CanvasTexture(c);
  tx.generateMipmaps = true; tx.minFilter = THREE.LinearMipmapLinearFilter; tx.magFilter = THREE.LinearFilter;
  tx.wrapS = THREE.ClampToEdgeWrapping; tx.wrapT = THREE.ClampToEdgeWrapping; tx.anisotropy = 1; tx.colorSpace = THREE.NoColorSpace; return tx;
}

const domeZ = (y: number): number => 0.016 + 0.036 * Math.cos((y / 0.17) * 1.15);
function buildWingShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.39, 0.44); s.lineTo(0.39, 0.44); s.quadraticCurveTo(0.45, 0.44, 0.45, 0.36); s.lineTo(0.46, 0.1); s.lineTo(0.72, 0.1);
  s.quadraticCurveTo(0.8, 0.1, 0.8, 0.02); s.lineTo(0.8, -0.25); s.quadraticCurveTo(0.8, -0.32, 0.72, -0.32); s.lineTo(0.44, -0.32);
  s.bezierCurveTo(0.28, -0.32, 0.28, -0.43, 0.165, -0.43); s.lineTo(-0.165, -0.43); s.bezierCurveTo(-0.28, -0.43, -0.28, -0.32, -0.44, -0.32);
  s.lineTo(-0.72, -0.32); s.quadraticCurveTo(-0.8, -0.32, -0.8, -0.25); s.lineTo(-0.8, 0.02); s.quadraticCurveTo(-0.8, 0.1, -0.72, 0.1);
  s.lineTo(-0.46, 0.1); s.lineTo(-0.45, 0.36); s.quadraticCurveTo(-0.45, 0.44, -0.39, 0.44); return s;
}
function makeQuadRib(w: number): THREE.BufferGeometry {
  const s = new THREE.Shape(); s.moveTo(-0.17, 0);
  for (let i = 0; i <= 20; i++) { const u = -0.17 + (i / 20) * 0.34; s.lineTo(u, domeZ(u)); }
  s.lineTo(0.17, 0); s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 0.0025, bevelSize: 0.002, bevelSegments: 2 });
  geo.translate(0, 0, -w * 0.5); geo.rotateX(HALF_PI); geo.rotateZ(HALF_PI); return geo;
}
function buildCurvedScalePlates(): THREE.BufferGeometry {
  const sg = 20, pos: number[] = [], uvs: number[] = [], idx: number[] = [];
  for (const xc of [-0.104, 0.104]) {
    const base = pos.length / 3;
    for (let i = 0; i <= sg; i++) {
      const v = i / sg, u = -0.164 + v * 0.328, z = domeZ(u) + 0.0032;
      pos.push(xc - 0.039, u, z, xc + 0.039, u, z); uvs.push(v, 0, v, 1);
    }
    for (let i = 0; i < sg; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx); geo.computeVertexNormals(); return applyAtlasUv(geo, 'scale');
}
function buildCurvedHudGeo(): THREE.BufferGeometry {
  // Exact 2:1 aspect ratio matching 1024x512 canvas texture (zero vertical stretch).
  const hudW = 1.04, hudH = 0.52, hudR = 1.4, geo = new THREE.PlaneGeometry(hudW, hudH, 12, 1), pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) { const a = pos.getX(i) / hudR; pos.setX(i, Math.sin(a) * hudR); pos.setZ(i, (1 - Math.cos(a)) * hudR); }
  geo.computeVertexNormals(); return geo;
}
function squirclePath<T extends THREE.Path>(h: number, r: number, PathCtor: new () => T): T {
  const p = new PathCtor(), i = h - r;
  p.moveTo(-i, -h); p.lineTo(i, -h); p.quadraticCurveTo(h, -h, h, -i);
  p.lineTo(h, i); p.quadraticCurveTo(h, h, i, h);
  p.lineTo(-i, h); p.quadraticCurveTo(-h, h, -h, i);
  p.lineTo(-h, -i); p.quadraticCurveTo(-h, -h, -i, -h);
  return p;
}
function makeSquircleRing(oH: number, oR: number, iH: number, iR: number, depth: number, bevel: boolean): THREE.BufferGeometry {
  const s = squirclePath(oH, oR, THREE.Shape); s.holes.push(squirclePath(iH, iR, THREE.Path));
  return new THREE.ExtrudeGeometry(s, bevel
    ? { depth, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.002, bevelSegments: 2, curveSegments: 10 }
    : { depth, bevelEnabled: false, curveSegments: 10 });
}
function makeButtonCapGeo(): THREE.BufferGeometry {
  const h = 0.049, g = new THREE.ShapeGeometry(squirclePath(h, 0.016, THREE.Shape), 10);
  const pos = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + h) / (h * 2), (pos.getY(i) + h) / (h * 2));
  uv.needsUpdate = true; return g;
}
function prepKindGeo(geo: THREE.BufferGeometry, kind: number, mat?: THREE.Matrix4): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo; if (g !== geo) geo.dispose(); if (mat) g.applyMatrix4(mat);
  const cnt = g.getAttribute('position').count;
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(cnt * 2), 2));
  if (g.getAttribute('normal')) g.deleteAttribute('normal');
  const ka = new Float32Array(cnt); ka.fill(kind); g.setAttribute('aKind', new THREE.Float32BufferAttribute(ka, 1)); return g;
}
function buildStaticConsole(ub: UberBatchBuilder, conMat?: THREE.Matrix4): void {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  const put = (geo: THREE.BufferGeometry, col: number, mt: number, rg: number, mode: number, x: number, y: number, z: number, rx = 0): void => {
    e.set(rx, 0, 0); q.setFromEuler(e); p.set(x, y, z); m.compose(p, q, sc); if (conMat) m.premultiply(conMat);
    ub.add(geo, col, mt, rg, mode, 1, m);
  };
  put(new THREE.ExtrudeGeometry(buildWingShape(), { depth: 0.06, bevelSize: 0.016, bevelThickness: 0.016, bevelSegments: 3, curveSegments: 20 }), 0xc8ced8, 0.92, 0.22, MAT_MODE_LINEAR, 0, 0, -0.08);
  put(new THREE.BoxGeometry(0.32, 0.37, 0.012), 0x8d939f, 1.0, 0.34, MAT_MODE_LINEAR, -0.6, -0.11, 0);
  put(new THREE.BoxGeometry(0.32, 0.37, 0.012), 0x8d939f, 1.0, 0.34, MAT_MODE_LINEAR, 0.6, -0.11, 0);
  put(new THREE.BoxGeometry(0.022, 0.085, 0.016), 0xd4dae4, 0.95, 0.20, MAT_MODE_LINEAR, -0.28, -0.095, 0.016, -0.14);
  put(new THREE.BoxGeometry(0.022, 0.085, 0.016), 0xd4dae4, 0.95, 0.20, MAT_MODE_LINEAR, 0.28, -0.095, 0.016, -0.14);
  put(new THREE.BoxGeometry(0.296, 0.336, 0.012), 0x090b0f, 0.15, 0.92, MAT_MODE_ISO, -0.61, -0.10, 0.020);
  put(makeQuadRib(0.088), 0x3e4652, 0.84, 0.34, MAT_MODE_LINEAR, -0.714, -0.10, 0.014);
  put(makeQuadRib(0.052), 0x3e4652, 0.84, 0.34, MAT_MODE_LINEAR, -0.610, -0.10, 0.014);
  put(makeQuadRib(0.088), 0x3e4652, 0.84, 0.34, MAT_MODE_LINEAR, -0.506, -0.10, 0.014);
  put(new THREE.BoxGeometry(0.300, 0.008, 0.010), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, -0.61, -0.269, 0.024);
  put(new THREE.BoxGeometry(0.300, 0.008, 0.010), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, -0.61, 0.069, 0.024);
  const jb = new THREE.LatheGeometry([[0.132, 0], [0.130, 0.009], [0.118, 0.014], [0.104, 0.014], [0.098, 0.007], [0.084, 0.007], [0.078, 0.002], [0, 0.002]].map(([r, y]) => new THREE.Vector2(r, y)), 32);
  jb.rotateX(HALF_PI); put(jb, 0x1b2028, 0.86, 0.30, MAT_MODE_RADIAL, 0.61, -0.11, 0.014);
  for (const [r, tb, z] of [[0.123, 0.0032, 0.0265], [0.101, 0.0024, 0.028], [0.081, 0.0022, 0.0212]]) put(new THREE.TorusGeometry(r, tb, 8, 36), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 0.61, -0.11, z);
  for (const px of [-0.105, 0.105]) put(makeSquircleRing(0.066, 0.022, 0.052, 0.017, 0.022, true), 0x1a202a, 0.85, 0.24, MAT_MODE_RADIAL, px, -0.305, 0.012);
  put(new THREE.TorusGeometry(0.026, 0.005, 8, 24), 0xc8ced8, 0.94, 0.22, MAT_MODE_RADIAL, 0, -0.455, -0.01);
  put(new THREE.BoxGeometry(0.006, 0.05, 0.006), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, 0, -0.5, -0.01);
  put(new THREE.BoxGeometry(0.034, 0.095, 0.022), 0xf0a030, 0.1, 0.3, MAT_MODE_EMISSIVE, 0, -0.572, -0.01);
  put(new THREE.BoxGeometry(0.042, 0.012, 0.03), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, 0, -0.522, -0.01);
  put(new THREE.BoxGeometry(0.042, 0.012, 0.03), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, 0, -0.622, -0.01);
}
function buildHandleMesh(studioMat: THREE.ShaderMaterial): THREE.Mesh {
  const ub = new UberBatchBuilder(), m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, HALF_PI)), p = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  const armS = new THREE.Shape(); armS.moveTo(-0.022, 0.006); armS.lineTo(0.022, 0.006); armS.lineTo(0.017, 0.095); armS.lineTo(0.012, 0.168); armS.lineTo(-0.012, 0.168); armS.lineTo(-0.018, 0.095); armS.closePath();
  for (const ax of [-0.043, 0.043]) {
    const ag = new THREE.ExtrudeGeometry(armS, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 });
    ag.translate(0, 0, -0.008); ag.rotateX(HALF_PI); ag.rotateZ(HALF_PI); m.makeTranslation(ax, 0, 0); ub.add(ag, 0x1b2028, 0.86, 0.30, MAT_MODE_LINEAR, 1, m);
  }
  const lv = new THREE.CylinderGeometry(0.026, 0.026, 0.20, 20); lv.rotateZ(HALF_PI); m.makeTranslation(0, 0, 0.174); ub.add(lv, 0x171a20, 0.35, 0.72, MAT_MODE_ISO, 1, m);
  for (const cx of [-0.101, 0.101]) { p.set(cx, 0, 0.174); m.compose(p, q, sc); ub.add(new THREE.CylinderGeometry(0.023, 0.027, 0.010, 18), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 1, m); }
  return ub.build(studioMat, 'Aether_Throttle_Handle');
}
function buildStickMesh(studioMat: THREE.ShaderMaterial): THREE.Mesh {
  const ub = new UberBatchBuilder(), pts: THREE.Vector2[] = [new THREE.Vector2(0.060, 0.003)];
  for (let i = 0; i < 5; i++) {
    const t0 = i / 5, t1 = (i + 0.5) / 5, t2 = (i + 1) / 5, rO = 0.056 - t0 * 0.016, rI = 0.040 - t0 * 0.012;
    pts.push(new THREE.Vector2(rO, 0.009 + t0 * 0.076), new THREE.Vector2(rI, 0.006 + t1 * 0.076), new THREE.Vector2(Math.max(0.030, rO - 0.003), 0.004 + t2 * 0.076));
  }
  pts.push(new THREE.Vector2(0.027, 0.088));
  const boot = new THREE.LatheGeometry(pts, 28); boot.rotateX(HALF_PI); ub.add(boot, 0x111317, 0.04, 0.90, MAT_MODE_RADIAL);
  const sh = new THREE.LatheGeometry([[0.026, 0.084], [0.029, 0.098], [0.025, 0.122], [0.027, 0.155], [0.034, 0.178], [0.040, 0.188]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
  sh.rotateX(HALF_PI); ub.add(sh, 0x272e38, 0.80, 0.35, MAT_MODE_RADIAL);
  const kb = new THREE.LatheGeometry([[0.038, 0.184], [0.052, 0.194], [0.059, 0.208], [0.058, 0.220], [0.050, 0.230], [0.041, 0.234], [0.023, 0.2385], [0, 0.2415]].map(([r, y]) => new THREE.Vector2(r, y)), 32);
  kb.rotateX(HALF_PI); ub.add(kb, 0x1b2028, 0.86, 0.30, MAT_MODE_RADIAL);
  const m = new THREE.Matrix4().makeTranslation(0, 0, 0.092); ub.add(new THREE.TorusGeometry(0.030, 0.0026, 8, 28), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 1, m);
  m.makeTranslation(0, 0, 0.214); ub.add(new THREE.TorusGeometry(0.0575, 0.0018, 8, 36), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 1, m);
  return ub.build(studioMat, 'Aether_Flight_Stick');
}

export function buildAetherConsole(
  studioMat: THREE.ShaderMaterial, atlasTex: THREE.CanvasTexture, sharedUber?: UberBatchBuilder,
  extraGlows?: GlowPartEntry[], magGlowUniform?: { value: number },
): ExtendedAetherConsoleHandle {
  const con = new THREE.Group(); con.name = 'Cockpit_Console';
  con.position.set(0, -0.04, -3.05); con.rotation.x = -0.65; con.scale.setScalar(0.55); con.updateMatrix();
  const disposables: Array<{ dispose: () => void }> = [];
  if (sharedUber) buildStaticConsole(sharedUber, con.matrix);
  else { const ub = new UberBatchBuilder(); buildStaticConsole(ub); const sm = ub.build(studioMat, 'Aether_Console_Static'); con.add(sm); disposables.push(sm.geometry); }
  const scaleGeo = buildCurvedScalePlates(), scaleMat = new THREE.MeshBasicMaterial({ map: atlasTex, toneMapped: false });
  const scaleMesh = new THREE.Mesh(scaleGeo, scaleMat); scaleMesh.name = 'Aether_Console_Scale'; scaleMesh.position.set(-0.61, -0.10, 0.014); con.add(scaleMesh); disposables.push(scaleGeo, scaleMat);

  const hudCanvas = new AetherHudCanvas(), hudPivot = new THREE.Group(); hudPivot.name = 'Cockpit_HUD';
  // Dropped and deepened HUD sits +22 mm clear of the silver console front with zero Z-fighting.
  hudPivot.position.set(0, 0.135, 0.064); hudPivot.rotation.x = 0.18; con.add(hudPivot);
  const hudGeo = buildCurvedHudGeo(), hudMat = new THREE.MeshBasicMaterial({ map: hudCanvas.texture, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const hudMesh = new THREE.Mesh(hudGeo, hudMat); hudMesh.name = 'Aether_Hud_Screen'; hudPivot.add(hudMesh); disposables.push(hudGeo, hudMat);

  // Unified opaque lamp assembly (left/right caps, collars, and moving throttle indicator strip) in 1 draw call.
  const lampAtlas = makeLampAtlas(); disposables.push(lampAtlas);
  const lampParts = [
    prepKindGeo(makeButtonCapGeo(), 0, new THREE.Matrix4().makeTranslation(-0.105, -0.305, 0.033)),
    prepKindGeo(makeButtonCapGeo(), 1, new THREE.Matrix4().makeTranslation(0.105, -0.305, 0.033)),
    prepKindGeo(makeSquircleRing(0.053, 0.018, 0.047, 0.015, 0.004, false), 2, new THREE.Matrix4().makeTranslation(-0.105, -0.305, 0.029)),
    prepKindGeo(makeSquircleRing(0.053, 0.018, 0.047, 0.015, 0.004, false), 3, new THREE.Matrix4().makeTranslation(0.105, -0.305, 0.029)),
    prepKindGeo(new THREE.BoxGeometry(0.165, 0.006, 0.003), 4, new THREE.Matrix4().makeTranslation(-0.61, -0.236, 0.214)),
  ];
  const lampGeo = mergeGeometries(lampParts, false); lampParts.forEach((g) => g.dispose());
  const lampMat = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: lampAtlas }, uLeftUvOff: { value: new THREE.Vector2(0, 0.5) },
      uLeftCol: { value: new THREE.Color(0x1a90ff) }, uRightCol: { value: new THREE.Color(0x5c0c14) },
      uIndCol: { value: new THREE.Color(0x224a62) }, uLeftGain: { value: 0.78 }, uRightGain: { value: 0.42 }, uHandleDy: { value: 0 },
    },
    vertexShader: LAMP_VERT, fragmentShader: LAMP_FRAG, toneMapped: false,
  });
  const lampMesh = new THREE.Mesh(lampGeo, lampMat); lampMesh.name = 'Aether_Lamp_Assembly'; con.add(lampMesh); disposables.push(lampGeo, lampMat);

  // Unified additive glow batch in root space (console backlight + halos + jGlow + magPad disc/aura) in 1 draw call.
  const cm = con.matrix;
  const glowParts: THREE.BufferGeometry[] = [
    prepKindGeo(new THREE.PlaneGeometry(1.75, 1.05), 0, new THREE.Matrix4().makeTranslation(0, 0, -0.14).premultiply(cm)),
    prepKindGeo(new THREE.PlaneGeometry(0.175, 0.175), 1, new THREE.Matrix4().makeTranslation(-0.105, -0.305, 0.030).premultiply(cm)),
    prepKindGeo(new THREE.PlaneGeometry(0.175, 0.175), 2, new THREE.Matrix4().makeTranslation(0.105, -0.305, 0.030).premultiply(cm)),
    prepKindGeo(new THREE.RingGeometry(0.048, 0.076, 32), 3, new THREE.Matrix4().makeTranslation(0.61, -0.11, 0.0185).premultiply(cm)),
  ];
  if (extraGlows) for (let i = 0; i < extraGlows.length; i++) glowParts.push(prepKindGeo(extraGlows[i].geo, extraGlows[i].kind));
  const glowGeo = mergeGeometries(glowParts, false); glowParts.forEach((g) => g.dispose());
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uLeftCol: { value: new THREE.Color(0x1a90ff) }, uLeftHaloA: { value: 0.28 }, uRightHaloA: { value: 0.08 }, uMagGlow: magGlowUniform ?? { value: 0.92 } },
    vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  const glowMesh = new THREE.Mesh(glowGeo, glowMat); glowMesh.name = 'Aether_Additive_Glows'; glowMesh.renderOrder = 3; glowMesh.frustumCulled = false; disposables.push(glowGeo, glowMat);

  const handle = new THREE.Group(); handle.position.set(-0.61, -0.23, 0.014); con.add(handle);
  const handleMesh = buildHandleMesh(studioMat); handle.add(handleMesh); disposables.push(handleMesh.geometry);
  const stick = new THREE.Group(); stick.position.set(0.61, -0.11, 0.014); con.add(stick);
  const stickMesh = buildStickMesh(studioMat); stick.add(stickMesh); disposables.push(stickMesh.geometry);

  let lastLeftKind: 'WARP' | 'SURGE' | 'ESCAPE' = 'WARP', disposed = false;
  return {
    group: con, hudTexture: hudCanvas.texture, glowMesh,
    update(hud: AetherHudState, throttle: number, stickX: number, stickY: number, elapsed: number, dt: number, forceRedraw = false): void {
      if (disposed) return;
      hudCanvas.update(hud, elapsed, dt, forceRedraw);
      const t = Math.max(0, Math.min(0.99, throttle)), sx = Math.max(-1, Math.min(1, stickX)), sy = Math.max(-1, Math.min(1, stickY)), dy = t * 0.26;
      handle.position.y = -0.23 + dy; lampMat.uniforms.uHandleDy.value = dy; stick.rotation.set(-sy * 0.26, sx * 0.28, 0);
      const b = hud.btnState;
      if (b.leftKind !== lastLeftKind) {
        lastLeftKind = b.leftKind; const uvOff = lampMat.uniforms.uLeftUvOff.value as THREE.Vector2;
        if (b.leftKind === 'SURGE') uvOff.set(0.5, 0.5); else if (b.leftKind === 'ESCAPE') uvOff.set(0, 0); else uvOff.set(0, 0.5);
        const lHex = b.leftKind === 'ESCAPE' ? 0xffb020 : b.leftKind === 'SURGE' ? 0x00e5ff : 0x1a90ff;
        (lampMat.uniforms.uLeftCol.value as THREE.Color).setHex(lHex); (glowMat.uniforms.uLeftCol.value as THREE.Color).setHex(lHex);
      }
      const pulse = b.pulseHz > 0 ? 0.55 + 0.45 * Math.sin(elapsed * b.pulseHz * Math.PI * 2) : b.warpActive ? 1.0 : 0.72, eng = b.engineOn;
      lampMat.uniforms.uLeftGain.value = b.pulseHz > 0 ? 0.65 + 0.35 * pulse : b.warpActive ? 1.0 : 0.78;
      glowMat.uniforms.uLeftHaloA.value = b.warpActive ? 0.62 : b.pulseHz > 0 ? 0.24 + 0.46 * pulse : 0.28;
      lampMat.uniforms.uRightGain.value = eng ? 1.0 : 0.42; (lampMat.uniforms.uRightCol.value as THREE.Color).setHex(eng ? 0xff2230 : 0x5c0c14);
      glowMat.uniforms.uRightHaloA.value = eng ? 0.48 : 0.08;
      (lampMat.uniforms.uIndCol.value as THREE.Color).setHex(b.warpActive ? 0x1a90ff : b.leftKind === 'ESCAPE' ? 0xff8800 : b.leftKind === 'SURGE' ? 0x00e5ff : eng ? 0xff2230 : 0x224a62);
    },
    setAnisotropy(n: number): void {
      const next = Math.max(1, Math.min(4, Math.floor(n || 1)));
      hudCanvas.setAnisotropy(next);
      if (lampAtlas.anisotropy !== next) { lampAtlas.anisotropy = next; lampAtlas.needsUpdate = true; }
    },
    dispose(): void { if (disposed) return; disposed = true; hudCanvas.dispose(); for (let i = 0; i < disposables.length; i++) disposables[i].dispose(); },
  };
}
