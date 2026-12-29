import * as THREE from 'three';
import { MAT_MODE_EMISSIVE, MAT_MODE_ISO, MAT_MODE_LINEAR, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

const PI = Math.PI, cl = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const sm = (e0: number, e1: number, x: number): number => { const t = cl((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const ga = (x: number, y: number, sx: number, sy: number): number => Math.exp(-(x * x) / (2 * sx * sx) - (y * y) / (2 * sy * sy));
const ha = (i: number, s: number): number => { const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453123; return x - Math.floor(x); };

function fMask(u: number, v: number): number {
  const jT = 1 - 0.28 * Math.pow(sm(0.18, -0.94, v), 1.32), cF = 1 + 0.08 * ga(0, v - 0.04, 1, 0.3), tT = 1 - 0.09 * Math.pow(sm(0.48, 1, v), 1.55);
  return Math.hypot(Math.abs(u) / (0.87 * jT * cF * tT), v / 0.98);
}

function fDepth(u: number, v: number): number {
  const au = Math.abs(u), r = fMask(u, v);
  const vault = 0.43 * Math.sqrt(Math.max(0, 1 - cl(r * r * 0.82, 0, 1))) - 0.038 * sm(0.36, 0.94, v) - 0.052 * sm(-0.32, -0.96, v) * sm(0.18, 0.68, au);
  const fh = 0.038 * ga(au - 0.22, v - 0.56, 0.24, 0.19) - 0.03 * ga(au - 0.64, v - 0.36, 0.15, 0.18);
  const bY = 0.31 + 0.058 * Math.exp(-Math.pow(au - 0.27, 2) / (2 * 0.17 * 0.17)) - 0.032 * au * au;
  const brow = 0.058 * Math.exp(-Math.pow(v - bY, 2) / (2 * 0.068 * 0.068)) * sm(0.66, 0.1, au) + 0.028 * ga(u, v - 0.31, 0.08, 0.074) - 0.006 * ga(u, v - 0.28, 0.018, 0.048);
  const ex = au - 0.252, ey = v - 0.165, etX = ex * 0.988 + ey * 0.14, etY = -ex * 0.14 + ey * 0.988;
  const orb = -0.108 * ga(etX, etY, 0.145, 0.088) - 0.032 * ga(au - 0.125, v - 0.168, 0.048, 0.05), eb = 0.064 * Math.exp(-(Math.pow(etX / 0.09, 2) + Math.pow(etY / 0.064, 2)) * 1.1) + 0.022 * ga(etX, etY, 0.034, 0.03);
  const lUY = 0.04 * Math.cos(cl(etX / 0.115, -1.5, 1.5)), lLY = -0.032 * Math.cos(cl(etX / 0.112, -1.5, 1.5));
  const lids = (0.034 * Math.exp(-Math.pow(etY - lUY, 2) / (2 * 0.018 * 0.018)) - 0.022 * Math.exp(-Math.pow(etY - (lUY + 0.036), 2) / (2 * 0.014 * 0.014)) + 0.026 * Math.exp(-Math.pow(etY - lLY, 2) / (2 * 0.018 * 0.018)) - 0.015 * Math.exp(-Math.pow(etY - (lLY - 0.028), 2) / (2 * 0.016 * 0.016))) * ga(etX, 0, 0.108, 1);
  const nT = cl((0.26 - v) / 0.36, 0, 1), bW = 0.045 + 0.025 * Math.pow(nT, 1.3);
  const nose = (0.07 + 0.155 * Math.pow(nT, 1.12)) * sm(0.32, 0.2, v) * sm(-0.2, -0.09, v) * Math.exp(-(u * u) / (2 * bW * bW)) - 0.022 * ga(u, v - 0.23, 0.068, 0.042) + 0.112 * ga(u, v + 0.115, 0.066, 0.056) + 0.072 * ga(au - 0.086, v + 0.145, 0.046, 0.042) + 0.034 * ga(u, v + 0.175, 0.022, 0.034) - 0.078 * ga(au - 0.05, v + 0.182, 0.026, 0.02) - 0.038 * ga(u, v + 0.215, 0.078, 0.028);
  const cheek = 0.108 * ga(au - 0.35, v - 0.01, 0.18, 0.115) - 0.034 * ga(au - 0.45, v + 0.28, 0.135, 0.145) - 0.02 * Math.exp(-Math.pow(au - (0.12 + 0.44 * cl(-v - 0.13, 0, 0.36)), 2) / (2 * 0.028 * 0.028)) * sm(-0.12, -0.17, v) * sm(-0.54, -0.38, v);
  const sl = 0.056 * Math.pow(cl(au / 0.275, 0, 1), 1.68), lips = -0.022 * ga(u, v + 0.275, 0.024, 0.042) + 0.016 * ga(au - 0.034, v + 0.275, 0.014, 0.04) + 0.05 * Math.exp(-Math.pow(v + 0.354 - 0.016 * Math.exp(-Math.pow(au - 0.056, 2) / (2 * 0.036 * 0.036)) - sl * 0.6, 2) / (2 * 0.017 * 0.017)) * sm(0.305, 0.16, au) + 0.016 * ga(u, v + 0.36, 0.034, 0.013) - 0.05 * Math.exp(-Math.pow(v + 0.384 - sl, 2) / (2 * 0.01 * 0.01)) * sm(0.31, 0.18, au) - 0.022 * ga(au - 0.262, v + 0.346, 0.028, 0.022) + 0.056 * Math.exp(-Math.pow(v + 0.414 - sl * 0.78, 2) / (2 * 0.021 * 0.021)) * sm(0.278, 0.12, au);
  const chin = -0.048 * ga(u, v + 0.545, 0.145, 0.038) + 0.094 * ga(u, v + 0.695, 0.132, 0.095) + 0.04 * Math.exp(-Math.pow(au - (0.17 + 0.6 * sm(-0.82, -0.22, v)), 2) / (2 * 0.058 * 0.058)) * sm(-0.18, -0.36, v) * sm(-0.88, -0.68, v);
  return Math.max(0, vault + fh + brow + orb + eb + lids + nose + cheek + lips + chin);
}

const neckShape = (t: number): { rx: number; rz: number; y: number; zo: number } => { const c = Math.pow(1 - cl(t / 0.42, 0, 1), 1.8); return { rx: 0.029 + 0.026 * c + 0.005 * Math.pow(t, 2.2), rz: 0.026 + 0.008 * c + 0.006 * Math.pow(t, 2), y: 0.016 + t * 0.134, zo: -0.015 + 0.008 * t }; };

function drawAiDisplay(x: CanvasRenderingContext2D, ts: number): void {
  const W = 1024, H = 512, dot = (cx: number, cy: number, r: number, f: string): void => { x.fillStyle = f; x.beginPath(); x.arc(cx, cy, r, 0, PI * 2); x.fill(); };
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#040c16'); bg.addColorStop(1, '#071422'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.strokeStyle = 'rgba(92,176,224,0.06)'; x.lineWidth = 1;
  for (let gx = 32; gx < W; gx += 32) { x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, H); x.stroke(); } for (let gy = 32; gy < H; gy += 32) { x.beginPath(); x.moveTo(0, gy); x.lineTo(W, gy); x.stroke(); }
  x.strokeStyle = 'rgba(120,210,255,0.28)'; x.lineWidth = 2; x.strokeRect(14, 14, W - 28, H - 28); x.fillStyle = 'rgba(10,26,44,0.88)'; x.fillRect(16, 16, W - 32, 70);
  x.strokeStyle = 'rgba(120,210,255,0.25)'; x.beginPath(); x.moveTo(16, 86); x.lineTo(W - 16, 86); x.stroke(); dot(46, 44, 7, `rgba(126,244,255,${(0.65 + 0.35 * Math.sin(ts * 3.2)).toFixed(2)})`);
  x.textAlign = 'left'; x.fillStyle = '#86b9d8'; x.font = '600 13px system-ui,monospace'; x.fillText('SHIP INTELLIGENCE // CORE ONLINE', 64, 38); x.fillStyle = '#e6f7ff'; x.font = '700 26px system-ui,sans-serif'; x.fillText('AETHER-09', 64, 68);
  x.textAlign = 'center'; x.fillStyle = 'rgba(90,210,235,0.16)'; x.fillRect(W / 2 - 118, 25, 236, 48); x.strokeStyle = '#6be3f5'; x.lineWidth = 1.5; x.strokeRect(W / 2 - 118, 25, 236, 48);
  x.fillStyle = '#aaf4ff'; x.font = '700 15px system-ui,monospace'; x.fillText('ORBITAL OBSERVATORY', W / 2, 46); x.fillStyle = '#dceeff'; x.font = '600 14px system-ui,monospace'; x.fillText('NAV CORE · NOMINAL', W / 2, 65);
  x.textAlign = 'right'; x.fillStyle = '#d8b478'; x.font = '600 13px system-ui,monospace'; x.fillText('ANDROID PILOT // DOCKED', W - 40, 38); x.fillStyle = '#ffe2a8'; x.font = '700 26px system-ui,sans-serif'; x.fillText('SOLIS · UNIT-07', W - 40, 68);
  const lx = 28, ly = 100, lw = 472, lh = 316, ox = lx + lw * 0.5, oy = ly + lh * 0.54;
  x.fillStyle = 'rgba(7,19,33,0.75)'; x.fillRect(lx, ly, lw, lh); x.strokeStyle = 'rgba(120,210,255,0.22)'; x.lineWidth = 1.5; x.strokeRect(lx, ly, lw, lh);
  x.textAlign = 'left'; x.fillStyle = '#78d4f0'; x.font = '700 14px system-ui,monospace'; x.fillText('STELLAR POSITION // ORRERY', lx + 16, ly + 24);
  x.textAlign = 'right'; x.fillStyle = '#9ebad0'; x.font = '600 12px system-ui,monospace'; x.fillText('HELIOCENTRIC · AU SCALE', lx + lw - 16, ly + 24);
  x.strokeStyle = 'rgba(110,195,240,0.10)'; x.lineWidth = 1; for (let a = 0; a < 6; a++) { const g = (a * PI) / 6; x.beginPath(); x.moveTo(ox - Math.cos(g) * 195, oy - Math.sin(g) * 98); x.lineTo(ox + Math.cos(g) * 195, oy + Math.sin(g) * 98); x.stroke(); }
  const sg = x.createRadialGradient(ox, oy, 2, ox, oy, 32); sg.addColorStop(0, '#fff7d6'); sg.addColorStop(0.35, 'rgba(255,198,92,0.75)'); sg.addColorStop(1, 'rgba(255,150,40,0)'); x.fillStyle = sg; x.beginPath(); x.arc(ox, oy, 32, 0, PI * 2); x.fill(); dot(ox, oy, 8, '#fffbe6');
  const pCols = ['#c9a682', '#d8d2c4', '#5fa8e8', '#d9735a', '#e8c474'], pRad = [4, 5, 5.5, 5, 7];
  for (let k = 1; k <= 5; k++) {
    const rX = k * 36, rY = k * 18; x.strokeStyle = k === 5 ? 'rgba(126,244,255,0.48)' : 'rgba(92,168,214,0.26)'; x.lineWidth = k === 5 ? 1.8 : 1.2; x.beginPath(); x.ellipse(ox, oy, rX, rY, -0.12, 0, PI * 2); x.stroke();
    const a = ts * 0.25 * (6 - k) * 0.22 + k * 1.55, px = Math.cos(a) * rX, py = Math.sin(a) * rY, sx = ox + px * 0.993 - py * 0.12, sy = oy + px * 0.12 + py * 0.993; dot(sx, sy, pRad[k - 1], pCols[k - 1]);
    if (k === 5) { x.strokeStyle = '#7ef4ff'; x.lineWidth = 1.6; x.beginPath(); x.arc(sx, sy, 12 + 2.5 * Math.sin(ts * 4), 0, PI * 2); x.stroke(); x.fillStyle = '#aef7ff'; x.font = '700 12px system-ui,monospace'; x.textAlign = 'left'; x.fillText('YOU', Math.min(sx + 15, lx + lw - 44), sy + 4); }
  }
  x.textAlign = 'left'; x.fillStyle = '#89b0cc'; x.font = '600 12px system-ui,monospace'; x.fillText('EPOCH J2026.9  ·  INCL 1.84°  ·  G2V PRIMARY', lx + 16, ly + lh - 12);
  const rx = 524, ry = 100, rw = 472, rh = 316, ux = rx + rw * 0.5, uy = ry + rh * 0.51;
  x.fillStyle = 'rgba(7,19,33,0.75)'; x.fillRect(rx, ry, rw, rh); x.strokeStyle = 'rgba(166,148,255,0.26)'; x.lineWidth = 1.5; x.strokeRect(rx, ry, rw, rh);
  x.textAlign = 'left'; x.fillStyle = '#c4b0ff'; x.font = '700 14px system-ui,monospace'; x.fillText('UNIVERSAL POSITION // COSMIC MAP', rx + 16, ry + 24);
  x.textAlign = 'right'; x.fillStyle = '#a69ec8'; x.font = '600 12px system-ui,monospace'; x.fillText('LOG SCALE · 10⁸ → 10³ LY', rx + rw - 16, ry + 24);
  x.strokeStyle = 'rgba(138,118,245,0.16)'; x.lineWidth = 1.2; for (let i = 0; i < 14; i++) { const a1 = i * 0.46 + 0.2, a2 = a1 + 0.95; x.beginPath(); x.moveTo(ux + Math.cos(a1) * 172, uy + Math.sin(a1) * 98); x.quadraticCurveTo(ux + Math.cos((a1 + a2) * 0.5) * 68, uy + Math.sin((a1 + a2) * 0.5) * 42, ux + Math.cos(a2) * 160, uy + Math.sin(a2) * 92); x.stroke(); }
  ([[172, 98, 'LANIAKEA · 520 Mly', 'rgba(148,125,255,0.28)'], [124, 70, 'LOCAL GROUP · 10 Mly', 'rgba(115,178,255,0.34)'], [76, 42, 'MILKY WAY · ORION ARM', 'rgba(126,244,255,0.44)']] as [number, number, string, string][]).forEach(([a, b, lbl, col], idx) => { x.strokeStyle = col; x.lineWidth = 1.3; x.setLineDash(idx === 0 ? [5, 5] : []); x.beginPath(); x.ellipse(ux, uy, a, b, 0, 0, PI * 2); x.stroke(); x.setLineDash([]); x.textAlign = 'center'; x.fillStyle = idx === 2 ? '#9ef2ff' : '#9ab0d6'; x.font = '600 10px system-ui,monospace'; x.fillText(lbl, ux, uy - b + 12); });
  x.save(); x.translate(ux, uy); x.rotate(ts * 0.06); for (let arm = 0; arm < 4; arm++) { const b0 = arm * PI * 0.5; x.strokeStyle = arm % 2 ? 'rgba(130,210,255,0.38)' : 'rgba(192,160,255,0.34)'; x.lineWidth = 2.2; x.beginPath(); for (let s = 0; s <= 24; s++) { const u = s / 24, rr = 4 + u * 58, g = b0 + u * 2.7; if (s === 0) x.moveTo(Math.cos(g) * rr, Math.sin(g) * rr * 0.55); else x.lineTo(Math.cos(g) * rr, Math.sin(g) * rr * 0.55); } x.stroke(); } x.restore();
  const cg = x.createRadialGradient(ux, uy, 1, ux, uy, 20); cg.addColorStop(0, '#fff2d6'); cg.addColorStop(0.5, 'rgba(168,140,255,0.45)'); cg.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = cg; x.beginPath(); x.arc(ux, uy, 20, 0, PI * 2); x.fill();
  const px = ux + 34, py = uy + 14; x.strokeStyle = '#ffd479'; x.lineWidth = 1.6; x.beginPath(); x.arc(px, py, 8 + 2 * Math.sin(ts * 3.5), 0, PI * 2); x.stroke(); x.beginPath(); x.moveTo(px - 14, py); x.lineTo(px + 14, py); x.moveTo(px, py - 14); x.lineTo(px, py + 14); x.stroke(); dot(px, py, 3.2, '#fff4c2');
  x.textAlign = 'left'; x.fillStyle = '#ffe2a8'; x.font = '700 11px system-ui,monospace'; x.fillText('LOCAL SECTOR', px + 13, py - 2); x.fillStyle = '#a8c4e0'; x.font = '600 10px system-ui,monospace'; x.fillText('26.4 kly FROM CORE', px + 13, py + 11); x.fillStyle = '#9ea6d4'; x.font = '600 12px system-ui,monospace'; x.fillText("RA 14h 29m 43s  ·  DEC -62° 40'  ·  GAL L 313.9°", rx + 16, ry + rh - 12);
  const by = 428; x.fillStyle = 'rgba(8,22,38,0.86)'; x.fillRect(28, by, W - 56, 68); x.strokeStyle = 'rgba(120,210,255,0.22)'; x.lineWidth = 1.5; x.strokeRect(28, by, W - 56, 68);
  for (let i = 0; i < 26; i++) { const h = 6 + Math.abs(Math.sin(ts * 4 + i * 0.62) * Math.sin(i * 0.34 + ts * 1.4)) * 38; x.fillStyle = i % 3 === 0 ? '#b59cff' : '#7ef4ff'; x.fillRect(48 + i * 9.5, by + 34 - h / 2, 4.5, h); }
  x.textAlign = 'left'; x.fillStyle = '#86b9d8'; x.font = '600 13px system-ui,monospace'; x.fillText('HULL INTEGRITY', 330, by + 25); x.fillText('BH THRUSTERS', 525, by + 25); x.fillText('SPEAR PROBE', 720, by + 25);
  x.fillStyle = '#7ef4a8'; x.font = '700 20px system-ui,monospace'; x.fillText('100.0%', 330, by + 51); x.fillStyle = '#8cf0ff'; x.fillText('STANDBY', 525, by + 51); x.fillStyle = '#e6f4ff'; x.fillText('NOMINAL', 720, by + 51);
}

const ROT_AX = `mat3 rotAx(vec3 ax,float a){vec3 n=normalize(ax);float c=cos(a),s=sin(a),ic=1.-c;return mat3(n.x*n.x*ic+c,n.x*n.y*ic-n.z*s,n.x*n.z*ic+n.y*s,n.y*n.x*ic+n.z*s,n.y*n.y*ic+c,n.y*n.z*ic-n.x*s,n.z*n.x*ic-n.y*s,n.z*n.y*ic+n.x*s,n.z*n.z*ic+c);}`;

export function buildAiMonolithAndHolo(studioMat: THREE.ShaderMaterial): { group: THREE.Group; update: (elapsed: number, visible: boolean) => void; dispose: () => void; } {
  const group = new THREE.Group(); group.name = 'SuperAI_Monolith'; group.position.set(-0.5, -0.955, 1.92); group.rotation.y = PI / 2;
  const ub = new UberBatchBuilder(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s1 = new THREE.Vector3(1, 1, 1);
  const put = (g: THREE.BufferGeometry, c: number, mt: number, rg: number, md: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void => { e.set(rx, ry, rz); q.setFromEuler(e); v.set(x, y, z); m.compose(v, q, s1); ub.add(g, c, mt, rg, md, 1, m); };
  const extr = (pts: [number, number][], d: number, c: number, mt: number, rg: number, md: number, z: number): void => put(new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: d, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 3 }), c, mt, rg, md, 0, 0, z);
  const silver = 0xdfe4ee, gun = 0x8a909c, gold = 0xc9a050, rub = 0x20242d;
  put(new THREE.LatheGeometry([[0.136, 0], [0.14, 0.014], [0.082, 0.05], [0.092, 0.14], [0.138, 0.17], [0.001, 0.17]].map(([x, y]) => new THREE.Vector2(x, y)), 32), silver, 0.96, 0.12, MAT_MODE_RADIAL);
  put(new THREE.TorusGeometry(0.139, 0.0065, 10, 48), silver, 1, 0.08, MAT_MODE_ISO, 0, 0.014, 0, PI / 2); put(new THREE.BoxGeometry(0.2, 0.025, 0.2), gun, 1, 0.2, MAT_MODE_LINEAR, 0, 0.19, 0);
  extr([[-0.09, 0.21], [0.09, 0.21], [0.14, 0.28], [0.14, 0.6], [0.09, 0.67], [-0.09, 0.67], [-0.14, 0.6], [-0.14, 0.28]], 0.15, silver, 0.96, 0.12, MAT_MODE_LINEAR, -0.075);
  extr([[-0.06, 0.25], [0.06, 0.25], [0.095, 0.31], [0.095, 0.57], [0.06, 0.63], [-0.06, 0.63], [-0.095, 0.57], [-0.095, 0.31]], 0.006, gun, 1, 0.2, MAT_MODE_ISO, 0.085);
  for (let k = 0; k < 5; k++) { put(new THREE.BoxGeometry(0.13, 0.008, 0.006), silver, 0.96, 0.12, MAT_MODE_LINEAR, 0, 0.28 + k * 0.018, 0.108); put(new THREE.BoxGeometry(0.13, 0.008, 0.006), silver, 0.96, 0.12, MAT_MODE_LINEAR, 0, 0.53 + k * 0.018, 0.108); }
  put(new THREE.TorusGeometry(0.052, 0.009, 8, 8), gold, 0.9, 0.3, MAT_MODE_ISO, 0, 0.445, 0.11, 0, 0, PI / 8); put(new THREE.TorusGeometry(0.033, 0.004, 8, 8), 0x8f62ff, 0, 0.5, MAT_MODE_EMISSIVE, 0, 0.445, 0.11, 0, 0, PI / 8);
  put(new THREE.CircleGeometry(0.028, 8), rub, 0.1, 0.8, MAT_MODE_ISO, 0, 0.445, 0.108);
  ([[0x8f62ff, -0.035], [0x6fd8e0, 0], [0xecd3aa, 0.035]] as [number, number][]).forEach(([c, z]) => put(new THREE.BoxGeometry(0.006, 0.27, 0.008), c, 0, 0.5, MAT_MODE_EMISSIVE, 0.155, 0.44, z));
  [0.34, 0.38, 0.42].forEach((y) => put(new THREE.BoxGeometry(0.008, 0.014, 0.05), rub, 0.1, 0.8, MAT_MODE_ISO, -0.155, y, 0)); put(new THREE.BoxGeometry(0.14, 0.014, 0.1), gold, 0.9, 0.3, MAT_MODE_ISO, 0, 0.685, 0);
  const dsMat = new THREE.Matrix4().compose(new THREE.Vector3(-0.37, 0.52, 0.07), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.35, 0)), s1).multiply(new THREE.Matrix4().makeRotationX(-0.22));
  ub.add(new THREE.BoxGeometry(0.4, 0.26, 0.022), silver, 0.96, 0.12, MAT_MODE_LINEAR, 1, dsMat); ub.add(new THREE.BoxGeometry(0.38, 0.24, 0.006), gun, 1, 0.2, MAT_MODE_ISO, 1, dsMat.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.012)));
  put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.14, 0.33, -0.02), new THREE.Vector3(-0.27, 0.36, -0.02), new THREE.Vector3(-0.37, 0.52, 0.045)]), 32, 0.014, 10), silver, 1, 0.08, MAT_MODE_ISO);
  const monolithMesh = ub.build(studioMat, 'SuperAI_Monolith_Static'); group.add(monolithMesh);

  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 512; const ctx = canvas.getContext('2d')!; drawAiDisplay(ctx, 0);
  const aiTex = new THREE.CanvasTexture(canvas); aiTex.generateMipmaps = false; aiTex.minFilter = aiTex.magFilter = THREE.LinearFilter;
  aiTex.wrapS = aiTex.wrapT = THREE.ClampToEdgeWrapping; aiTex.anisotropy = 1; aiTex.colorSpace = THREE.NoColorSpace; aiTex.needsUpdate = true;
  const scrGeo = new THREE.PlaneGeometry(0.365, 0.228), scrMat = new THREE.MeshBasicMaterial({ map: aiTex, toneMapped: false });
  const scrMesh = new THREE.Mesh(scrGeo, scrMat); scrMesh.applyMatrix4(dsMat.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.017))); group.add(scrMesh);

  const holoGroup = new THREE.Group(); holoGroup.name = 'AI_Hologram'; holoGroup.position.set(0, 0.692, 0); holoGroup.scale.setScalar(0.84); group.add(holoGroup);
  const padGeo = new THREE.CircleGeometry(0.062, 32), padMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `precision highp float;varying vec2 vU;void main(){vU=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `precision highp float;varying vec2 vU;void main(){float r=length(vU),a=1.-smoothstep(0.,1.,r);gl_FragColor=vec4(mix(vec3(.37,.61,.86),vec3(.94,.97,1.),1.-smoothstep(0.,.65,r)),a*a*.9);}`,
  });
  const padDisc = new THREE.Mesh(padGeo, padMat); padDisc.position.y = 0.002; padDisc.rotation.x = -PI / 2; holoGroup.add(padDisc);

  const NX = 44, NY = 56, FW = 0.285, FH = 0.36, ZS = 0.155, FY = 0.292, eps = 0.025, idM = new THREE.Matrix4();
  const cells: { u: number; v: number; r: number; z: number; zx: number; zy: number; ao: number; idx: number }[] = [];
  for (let iy = 0; iy < NY; iy++) for (let ix = 0; ix < NX; ix++) {
    const fu = -1 + 2 * (ix / (NX - 1)), fv = -1 + 2 * (iy / (NY - 1)), r = fMask(fu, fv);
    if (r <= 1.08) { const z = fDepth(fu, fv); cells.push({ u: fu, v: fv, r, z, zx: fDepth(fu + eps, fv) - fDepth(fu - eps, fv), zy: fDepth(fu, fv + eps) - fDepth(fu, fv - eps), ao: cl(0.64 - (fDepth(fu + eps, fv) + fDepth(fu - eps, fv) + fDepth(fu, fv + eps) + fDepth(fu, fv - eps) - 4 * z) * 10.5, 0, 1), idx: iy * NX + ix }); }
  }
  const fGeo = new THREE.BoxGeometry(1, 1, 1), cnt = cells.length, aR = new Float32Array(cnt * 4), aS = new Float32Array(cnt * 4), aSd = new Float32Array(cnt * 4), aN = new Float32Array(cnt * 3), aU = new Float32Array(cnt * 2);
  for (let i = 0; i < cnt; i++) {
    const c = cells[i], dn = cl((c.z - 0.03) / 0.735, 0, 1), nx = -c.zx / (2 * eps * (FW * 0.5 / ZS)), ny = -c.zy / (2 * eps * (FH * 0.5 / ZS)), ln = Math.hypot(nx, ny, 1);
    aR.set([c.u * FW * 0.5, FY + c.v * FH * 0.5, c.z * ZS - 0.055, c.r], i * 4); aS.set([(FW / NX) * 0.86, (FH / NY) * 0.86, 0.0045 + dn * 0.0155, dn], i * 4);
    aSd.set([ha(c.idx, 1), ha(c.idx, 2), ha(c.idx, 3), c.ao], i * 4); aN.set([nx / ln, ny / ln, 1 / ln], i * 3); aU.set([c.u, c.v], i * 2);
  }
  fGeo.setAttribute('aRest', new THREE.InstancedBufferAttribute(aR, 4)); fGeo.setAttribute('aSize', new THREE.InstancedBufferAttribute(aS, 4));
  fGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSd, 4)); fGeo.setAttribute('aNorm', new THREE.InstancedBufferAttribute(aN, 3)); fGeo.setAttribute('aFaceUV', new THREE.InstancedBufferAttribute(aU, 2));
  const fMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: true, blending: THREE.NormalBlending, uniforms: { uTime: { value: 0 }, uLightDir: { value: new THREE.Vector3(0.32, 0.55, 0.77).normalize() } },
    vertexShader: `precision highp float;uniform float uTime;attribute vec4 aRest,aSize,aSeed;attribute vec3 aNorm;attribute vec2 aFaceUV;varying vec3 vWN;varying vec2 vFUV;varying float vD,vAO,vSh,vH,vSp;${ROT_AX}
void main(){float s=smoothstep(.58,1.08,aRest.w),p=pow(s,1.65),h1=aSeed.x,h2=aSeed.y,h3=aSeed.z;vec3 sc=aSize.xyz;sc.xy*=mix(1.,.28+.24*h2,s);sc.z*=mix(1.,.22+.23*h3,s);
mat3 Rm=rotAx(vec3(h1-.5,h2-.5,h3-.5)+vec3(.01),p*(.85*(h2-.5)+.42*sin(uTime*.9+9.1*h3)));vec3 loc=Rm*(position*sc),dir=normalize(vec3(aRest.x*1.15,(aRest.y-.292)*.92,(h3-.35)*.095)+vec3(1e-5));
vec3 ip=aRest.xyz+dir*(.084*p+.013*p*sin(uTime*1.4+6.283*h1))+(vec3(h1,h2,h3)-.5)*(.048*pow(s,1.2))+vec3(0.,.004*sin(uTime*1.15),0.);
gl_Position=projectionMatrix*modelViewMatrix*vec4(ip+loc,1.);vWN=normalize(mat3(modelMatrix)*normalize(mix(aNorm,normalize(Rm*normal),clamp(.28+.55*s,0.,1.))));vFUV=aFaceUV;vD=aSize.w;vAO=aSeed.w;vSh=s;vH=ip.y;vSp=.5+.5*sin(uTime*2.6+h1*41.+h2*23.);}`,
    fragmentShader: `precision highp float;uniform float uTime;uniform vec3 uLightDir;varying vec3 vWN;varying vec2 vFUV;varying float vD,vAO,vSh,vH,vSp;
void main(){vec3 c0=vec3(.192,.385,.62),c1=vec3(.548,.735,.905),c2=vec3(.815,.908,.982),c3=vec3(.95,.982,1.);vec3 N=normalize(vWN);float ndl=clamp(dot(N,normalize(uLightDir))*.5+.5,0.,1.),fr=pow(1.-clamp(abs(N.z),0.,1.),2.3);
float tn=clamp(vD*.5+vAO*.36+ndl*.34-.12,0.,1.);vec3 col=mix(mix(c0,c1,smoothstep(0.,.44,tn)),c2,smoothstep(.4,.8,tn));float dE=length(vec2(abs(vFUV.x)-.252,(vFUV.y-.165)*1.28)),pup=exp(-dE*dE*3400.);
float ir=exp(-pow((dE-.032)/.02,2.))*(.72+.28*sin(uTime*1.8)),clt=exp(-length(vec2(abs(vFUV.x)-.238,vFUV.y-.176))*68.);
col=mix(mix(col,c3,clamp(fr*.62+vSh*vSp*.45,0.,1.))+vec3(.52,.88,1.)*ir*.56,vec3(.07,.16,.3),pup*.68)+vec3(.96,.99,1.)*clt*.52+c3*max(0.,.055*sin(vH*135.-uTime*3.6));
gl_FragColor=vec4(col,mix(.95,.24,smoothstep(.26,1.,vSh)));}`,
  });
  const fMesh = new THREE.InstancedMesh(fGeo, fMat, cnt); fMesh.name = 'AI_Hologram_Face'; fMesh.frustumCulled = false; for (let i = 0; i < cnt; i++) fMesh.setMatrixAt(i, idM); fMesh.instanceMatrix.needsUpdate = true; holoGroup.add(fMesh);

  const PN = 720, pPos = new Float32Array(PN * 3), pMeta = new Float32Array(PN * 3);
  for (let i = 0; i < PN; i++) {
    const h1 = ha(i, 11), h2 = ha(i, 23), h3 = ha(i, 37), h4 = ha(i, 53), th = h1 * PI * 2;
    if (i < 500) { const ph = Math.acos(1 - 2 * h2), rb = 0.138 + Math.pow(h3, 0.72) * 0.124; pPos.set([rb * Math.sin(ph) * Math.cos(th) * 1.02, 0.292 + rb * Math.cos(ph) * 1.2, rb * Math.sin(ph) * Math.sin(th) * 0.76], i * 3); }
    else { const u = h3, rb = (0.018 + h2 * 0.052) * (1.15 - u * 0.45); pPos.set([rb * Math.cos(th) * 1.12, 0.006 + u * 0.155, rb * Math.sin(th) * 0.82 - 0.01], i * 3); }
    pMeta.set([h4 * PI * 2, 1.5 + Math.pow(h3, 2) * 3.8, h2 > 0.76 ? 1 : 0], i * 3);
  }
  const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pGeo.setAttribute('aMeta', new THREE.BufferAttribute(pMeta, 3));
  const pMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 }, uPR: { value: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1.5) } },
    vertexShader: `precision highp float;uniform float uTime,uPR;attribute vec3 aMeta;varying float vA,vSp;void main(){float ph=aMeta.x,ri=position.y<.17?mod(position.y+uTime*.045+ph*.02,.165)+.004:position.y;
vec3 p=vec3(position.x+sin(uTime*.55+ph)*.007,ri+cos(uTime*.38+ph*1.3)*.008,position.z+sin(uTime*.52+ph*.7)*.006);vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;
gl_PointSize=clamp(aMeta.y*uPR*(.45/max(-mv.z,.12)),1.,11.);vA=smoothstep(.003,.03,p.y)*(.3+.44*(.55+.45*sin(uTime*2.2+ph*7.)));vSp=aMeta.z;}`,
    fragmentShader: `precision highp float;varying float vA,vSp;void main(){float r=length(gl_PointCoord-.5),f=pow(max(0.,1.-r*2.),1.9)*smoothstep(.5,.42,r);gl_FragColor=vec4(mix(vec3(.533,.714,.886),vec3(.933,.969,1.),vSp*.85+f*.35),f*vA);}`,
  });
  const pPts = new THREE.Points(pGeo, pMat); pPts.frustumCulled = false; holoGroup.add(pPts);

  const beamGeo = new THREE.CylinderGeometry(0.022, 0.046, 0.126, 28, 12, true); beamGeo.translate(0, 0.063, -0.012);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime: { value: 0 } },
    vertexShader: `precision highp float;varying float vY;varying vec3 vN,vV;void main(){vY=position.y;vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `precision highp float;uniform float uTime;varying float vY;varying vec3 vN,vV;void main(){float rm=pow(1.-abs(dot(normalize(vN),normalize(vV))),1.6),bg=exp(-vY*24.)*.55;
float a=(bg+rm*.22)*(1.-smoothstep(.085,.126,vY))*(.72+.28*sin(vY*110.-uTime*4.2));gl_FragColor=vec4(mix(vec3(.3,.64,.96),vec3(.88,.96,1.),clamp(bg+rm*.5,0.,1.)),a*smoothstep(.002,.015,a));}`,
  });
  holoGroup.add(new THREE.Mesh(beamGeo, beamMat));

  const nCells: { x: number; y: number; z: number; nx: number; ny: number; nz: number; sh: number; t: number; idx: number }[] = [];
  for (let iy = 0; iy < 22; iy++) for (let ia = 0; ia < 26; ia++) {
    const t = iy / 21, pr = neckShape(t), ang = -PI * 0.78 + (ia / 25) * PI * 1.56, ca = Math.cos(ang), sa = Math.sin(ang), scm = 0.0028 * Math.exp(-Math.pow(Math.abs(ang) - 0.38, 2) / 0.045) * Math.sin(t * PI);
    nCells.push({ x: sa * (pr.rx + scm), y: pr.y, z: pr.zo + ca * (pr.rz + scm), nx: sa, ny: (t - 0.5) * 0.2, nz: ca, sh: cl(Math.max(sm(0.42, 0.95, Math.abs(ang) / PI) * 0.85, (1 - sm(0.04, 0.34, t)) * 0.95) + sm(0.86, 1, t) * 0.35, 0, 1), t, idx: iy * 26 + ia + 9000 });
  }
  const nGeo = new THREE.BoxGeometry(1, 1, 1), nCnt = nCells.length, naR = new Float32Array(nCnt * 4), naS = new Float32Array(nCnt * 4), naSd = new Float32Array(nCnt * 4), naN = new Float32Array(nCnt * 3);
  for (let i = 0; i < nCnt; i++) { const c = nCells[i], ln = Math.hypot(c.nx, c.ny, c.nz) || 1; naR.set([c.x, c.y, c.z, c.sh], i * 4); naS.set([0.0046, 0.0046, 0.0042, c.t], i * 4); naSd.set([ha(c.idx, 1), ha(c.idx, 2), ha(c.idx, 3), 1 - c.sh * 0.45], i * 4); naN.set([c.nx / ln, c.ny / ln, c.nz / ln], i * 3); }
  nGeo.setAttribute('aRest', new THREE.InstancedBufferAttribute(naR, 4)); nGeo.setAttribute('aSize', new THREE.InstancedBufferAttribute(naS, 4));
  nGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(naSd, 4)); nGeo.setAttribute('aNorm', new THREE.InstancedBufferAttribute(naN, 3));
  const nVoxMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.NormalBlending, uniforms: { uTime: { value: 0 }, uLightDir: { value: new THREE.Vector3(0.32, 0.55, 0.77).normalize() } },
    vertexShader: `precision highp float;uniform float uTime;attribute vec4 aRest,aSize,aSeed;attribute vec3 aNorm;varying vec3 vWN;varying float vSh,vT,vSp;${ROT_AX}
void main(){float s=aRest.w,p=pow(s,1.55),h1=aSeed.x,h2=aSeed.y,h3=aSeed.z;mat3 Rm=rotAx(vec3(h1-.5,h2-.5,h3-.5)+vec3(.01),p*(1.1*(h2-.5)+.55*sin(uTime*1.1+8.3*h3)));
vec3 loc=Rm*(position*aSize.xyz*mix(1.,.32+.35*h2,s)),rd=normalize(vec3(aRest.x,0.,aRest.z+.015)+vec3(1e-5));float bl=(1.-smoothstep(0.,.38,aSize.w))*sin(uTime*2.2+h1*6.283)*.008;
vec3 ip=aRest.xyz+rd*(.042*p+.01*p*sin(uTime*1.6+6.283*h1))+vec3((h1-.5)*.024*p,bl+(h2-.5)*.018*p,(h3-.5)*.022*p)+vec3(0.,.0035*sin(uTime*1.15),0.);
gl_Position=projectionMatrix*modelViewMatrix*vec4(ip+loc,1.);vWN=normalize(mat3(modelMatrix)*normalize(mix(aNorm,normalize(Rm*normal),clamp(.25+.55*s,0.,1.))));vSh=s;vT=aSize.w;vSp=.5+.5*sin(uTime*2.8+h1*39.+h2*19.);}`,
    fragmentShader: `precision highp float;uniform float uTime;uniform vec3 uLightDir;varying vec3 vWN;varying float vSh,vT,vSp;
void main(){vec3 c0=vec3(.192,.385,.62),c1=vec3(.548,.735,.905),c2=vec3(.815,.908,.982),c3=vec3(.95,.982,1.);vec3 N=normalize(vWN);float ndl=clamp(dot(N,normalize(uLightDir))*.5+.5,0.,1.),fr=pow(1.-clamp(abs(N.z),0.,1.),2.2);
float tn=clamp(.32+vT*.26+ndl*.36,0.,1.),al=mix(.84,.16,smoothstep(.18,1.,vSh))*smoothstep(0.,.08,vT);
gl_FragColor=vec4(mix(mix(mix(c0,c1,smoothstep(0.,.45,tn)),c2,smoothstep(.4,.82,tn)),c3,clamp(fr*.55+vSh*vSp*.52,0.,1.)),al*smoothstep(.01,.05,al));}`,
  });
  const nVoxMesh = new THREE.InstancedMesh(nGeo, nVoxMat, nCnt); nVoxMesh.name = 'AI_Hologram_Neck'; nVoxMesh.frustumCulled = false; for (let i = 0; i < nCnt; i++) nVoxMesh.setMatrixAt(i, idM); nVoxMesh.instanceMatrix.needsUpdate = true; holoGroup.add(nVoxMesh);

  const fVerts: number[] = []; for (let k = 0; k < 14; k++) { const a0 = (k / 14) * PI * 2, tw = 0.22 * Math.sin(a0 * 2); let px0 = 0, py0 = 0, pz0 = 0; for (let s = 0; s <= 14; s++) { const t = s / 14, pr = neckShape(t), ang = a0 + tw * (1 - t), rs = t < 0.15 ? 0.78 + 0.22 * (t / 0.15) : 0.94, x = Math.sin(ang) * pr.rx * rs, y = 0.002 + t * 0.142, z = pr.zo + Math.cos(ang) * pr.rz * rs; if (s > 0) fVerts.push(px0, py0, pz0, x, y, z); px0 = x; py0 = y; pz0 = z; } }
  const nfGeo = new THREE.BufferGeometry(); nfGeo.setAttribute('position', new THREE.Float32BufferAttribute(fVerts, 3));
  const nfMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 } },
    vertexShader: `precision highp float;varying float vY;void main(){vY=position.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `precision highp float;uniform float uTime;varying float vY;void main(){float p=.52+.48*sin(vY*90.-uTime*4.8),a=smoothstep(.001,.018,vY)*(1.-smoothstep(.105,.144,vY))*.36*p;gl_FragColor=vec4(mix(vec3(.32,.66,.98),vec3(.92,.98,1.),p*.55+.25),a*smoothstep(.002,.015,a));}`,
  });
  holoGroup.add(new THREE.LineSegments(nfGeo, nfMat));

  let lastDraw = -1, disposed = false;
  return {
    group,
    update(elapsed: number, visible: boolean): void {
      if (disposed || !visible) return;
      fMat.uniforms.uTime.value = elapsed; pMat.uniforms.uTime.value = elapsed; beamMat.uniforms.uTime.value = elapsed;
      nVoxMat.uniforms.uTime.value = elapsed; nfMat.uniforms.uTime.value = elapsed; holoGroup.rotation.y = Math.sin(elapsed * 0.38) * 0.08;
      if (elapsed - lastDraw >= 0.25 || lastDraw < 0) { lastDraw = elapsed; drawAiDisplay(ctx, elapsed); aiTex.needsUpdate = true; }
    },
    dispose(): void {
      if (disposed) return; disposed = true;
      monolithMesh.geometry.dispose(); scrGeo.dispose(); scrMat.dispose(); aiTex.dispose(); padGeo.dispose(); padMat.dispose();
      fGeo.dispose(); fMat.dispose(); pGeo.dispose(); pMat.dispose(); beamGeo.dispose(); beamMat.dispose(); nGeo.dispose(); nVoxMat.dispose(); nfGeo.dispose(); nfMat.dispose(); ub.dispose();
    },
  };
}
