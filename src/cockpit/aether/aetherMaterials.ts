import * as THREE from 'three';

const STUDIO_VERT = /* glsl */ `
precision highp float;
attribute vec3 aColor;
attribute vec4 aMatProps;
varying vec3 vObjPos; varying vec3 vNormalW; varying vec3 vViewPos;
varying mediump vec3 vColor; varying mediump vec4 vMatProps;
void main() {
  vObjPos = position; vColor = aColor; vMatProps = aMatProps;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewPos = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const STUDIO_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir; uniform mediump vec3 uLightColor;
uniform mediump float uEngineGlow, uWarpPulse, uStarWash, uCockpitFlash, uRedLamp;
uniform float uTime;
varying vec3 vObjPos, vNormalW, vViewPos; varying mediump vec3 vColor; varying mediump vec4 vMatProps;
mediump vec3 toSrgb(mediump vec3 c) {
  mediump vec3 k = clamp(c, 0.0, 1.0);
  return mix(k * 12.92, 1.055 * pow(max(k, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), k));
}
// Analytic studio reflection matching sky #454852, 3 softboxes, and 9 Chebyshev strips (zero atan).
mediump vec3 studioEnv(vec3 R, mediump float rough) {
  mediump float blur = 1.0 - rough * 0.82;
  mediump vec3 sky = mix(vec3(0.036, 0.040, 0.050), vec3(0.064, 0.070, 0.088), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  mediump float e0 = pow(max(dot(R, vec3(0.0, 1.0, 0.0)), 0.0), mix(18.0, 4.0, rough));
  mediump float e1 = pow(max(dot(R, normalize(vec3(28.0, 8.0, -15.0))), 0.0), mix(14.0, 3.5, rough));
  mediump float e2 = pow(max(dot(R, normalize(vec3(-28.0, 5.0, 15.0))), 0.0), mix(12.0, 3.5, rough));
  mediump vec2 rz = R.xz * inversesqrt(max(dot(R.xz, R.xz), 1e-4));
  mediump float c2 = rz.x * rz.x - rz.y * rz.y, s2 = 2.0 * rz.x * rz.y;
  mediump float c4 = c2 * c2 - s2 * s2, s4 = 2.0 * c2 * s2;
  mediump float band = ((c4 * c4 - s4 * s4) * rz.x - (2.0 * c4 * s4) * rz.y) * 0.5 + 0.5;
  mediump float strip = pow(max(band, 0.0), mix(26.0, 2.5, rough)) * (1.0 - abs(R.y) * 0.65);
  return sky + (vec3(1.0, 0.96, 0.90) * e0 * 1.45 + vec3(0.76, 0.88, 1.0) * e1 * 0.95 + vec3(0.95, 0.82, 0.72) * e2 * 0.72 + vec3(0.92, 0.95, 1.0) * strip * 0.85) * blur;
}
highp float ggxD(highp float ndh, highp float a) {
  highp float a2 = max(a * a, 0.002), d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 0.0005);
}
void main() {
  mediump float metal = vMatProps.x, rough = clamp(vMatProps.y, 0.04, 0.98), ao = mix(0.35, 1.0, vMatProps.z), mode = vMatProps.w;
  if (mode > 0.88) {
    mediump vec3 em = vColor * (0.88 + 0.28 * uEngineGlow + 0.35 * uWarpPulse + 0.04 * sin(uTime * 2.4));
    gl_FragColor = vec4(toSrgb(em / (1.0 + 0.18 * em)), 1.0); return;
  }
  vec3 N = normalize(vNormalW); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(vViewPos), L = normalize(uSunDir);
  mediump float mLin = step(0.18, mode) * step(mode, 0.50), mRad = step(0.50, mode) * step(mode, 0.86);
  float gLin = sin(vObjPos.z * 210.0 + vObjPos.x * 40.0) * 0.024;
  mediump vec2 pz = vObjPos.xz * inversesqrt(max(dot(vObjPos.xz, vObjPos.xz), 1e-4));
  mediump float p2 = pz.x * pz.x - pz.y * pz.y, q2 = 2.0 * pz.x * pz.y;
  float gRad = sin(length(vObjPos.xz) * 260.0 + (p2 * p2 - q2 * q2) * 2.2) * 0.024;
  float gIso = fract(sin(dot(floor(vObjPos * 160.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453) * 0.022 - 0.011;
  mediump float grain = mix(mix(gIso, gLin, mLin), gRad, mRad);
  rough = clamp(rough + grain * 0.6, 0.04, 0.98);
  highp float ndv = clamp(dot(N, V), 0.001, 1.0), omv = max(1.0 - ndv, 0.0);
  highp float ndl = max(dot(N, L), 0.0), ndh = max(dot(N, normalize(L + V)), 0.0);
  highp vec3 f0 = mix(vec3(0.04), vColor, metal);
  highp vec3 fres = f0 + (1.0 - f0) * pow(omv, 5.0);
  mediump vec3 diff = vColor * (1.0 - metal) * (0.22 + 0.78 * ndl) * uLightColor * ao;
  mediump vec3 env = studioEnv(reflect(-V, N), rough) * fres * mix(0.65, 1.45, metal) * ao;
  highp float rRough = rough;
  mediump vec3 specCol = uLightColor * (ggxD(ndh, rRough * rRough) * 0.25 * ndl) * mix(vec3(1.0), vColor, metal);
  mediump vec3 fx = vec3(0.22, 0.56, 0.85) * uEngineGlow * 0.14 * max(-N.y, 0.0) + vec3(0.45, 0.28, 0.92) * uWarpPulse * 0.18 * pow(omv, 3.0)
    + vec3(1.0, 0.94, 0.84) * uStarWash * 0.24 * pow(omv, 2.5) + vec3(0.68, 0.82, 1.0) * uCockpitFlash * 0.55 * (0.35 + 0.65 * ndl)
    + vec3(0.95, 0.14, 0.10) * uRedLamp * 0.34 * (0.30 + 0.70 * max(-N.y * 0.5 + 0.5, 0.0));
  mediump vec3 col = (diff + specCol + env + fx) * (1.0 + grain * 1.4);
  gl_FragColor = vec4(toSrgb(col / (1.0 + col * 0.34)), 1.0);
}`;

export function createStudioMetalMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uSunDir: { value: new THREE.Vector3(0.42, 0.68, -0.58).normalize() }, uLightColor: { value: new THREE.Color(0xfff4e6) }, uEngineGlow: { value: 0.35 }, uWarpPulse: { value: 0.0 }, uTime: { value: 0.0 }, uStarWash: { value: 0.0 }, uCockpitFlash: { value: 0.0 }, uRedLamp: { value: 0.0 } },
    vertexShader: STUDIO_VERT, fragmentShader: STUDIO_FRAG, side: THREE.DoubleSide,
  });
}

const GLASS_VERT = /* glsl */ `
precision highp float;
varying vec3 vN, vV, vL;
void main() {
  // Ship-local coordinates keep waveguide bands locked under rig translation.
  vL = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalMatrix * normal; vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const GLASS_FRAG = /* glsl */ `
precision highp float;
uniform float k, uOut, uBleed;
varying vec3 vN, vV, vL;
const vec3 C_WARM = vec3(0.8388, 0.6514, 0.4020);
const vec3 C_PURP = vec3(0.1559, 0.0369, 0.7011);
const vec3 C_WINE = vec3(0.2623, 0.0060, 0.0369);
float wg(float d) { d = max(d, 0.0); return 0.72 * exp(-d / 0.045) + 0.28 * exp(-d / 0.240); }
float wgFl(float d) { d = max(d, 0.0); return 0.78 * exp(-d / 0.032) + 0.22 * exp(-d / 0.140); }
vec3 skHP(vec3 c) { float m = max(c.r, max(c.g, c.b)); return c / (1.0 + max(m, 0.0)); }
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
  vec3 N = normalize(vN), V = normalize(vV); if (dot(N, V) < 0.0) N = -N;
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float rf = pow(max(1.0 - ndv, 1e-4), 2.5);
  float glz = pow(max(dot(reflect(-V, N), normalize(vec3(0.4, 0.7, 0.6))), 0.0), 22.0);
  vec3 baseRgb = vec3(0.56, 0.67, 0.88) + glz * 0.4;
  float baseA = k * (0.045 + 0.42 * rf + 0.3 * glz);
  float couple = mix(0.68, 1.45, pow(max(1.0 - ndv, 1e-4), 3.0)) + pow(max(1.0 - ndv, 1e-4), 5.0) * 0.35;
  float wSc = mix(0.90, 0.78, uOut), pSc = mix(0.95, 0.85, uOut), rSc = mix(0.08, 1.00, uOut);
  float x = vL.x, y = vL.y, z = vL.z;
  float eW = step(-2.25, z) * step(z, -0.06) * wg(min(max(z + 2.185, 0.0), max(-0.06 - z, 0.0))) * wSc;
  float eP = step(0.06, z) * step(z, 2.25) * wg(min(max(z - 0.06, 0.0), max(2.185 - z, 0.0))) * pSc;
  float hG = step(y, -0.90) * step(abs(x), 0.82) * step(abs(z), 0.82) * wg(abs(length(vL.xz) - 0.439));
  eW += hG * step(z, -0.01) * wSc * 0.85; eP += hG * step(0.01, z) * pSc * 0.85;
  float eR = step(2.25, abs(z)) * mix(wg(max(abs(z) - 2.315, 0.0)), wgFl(max(abs(z) - 2.315, 0.0)) * 0.22, step(y, -0.90) * step(z, -2.25)) * rSc;
  vec3 bKN = skHP((C_WARM * eW + C_PURP * (2.65 * eP) + C_WINE * (2.40 * eR)) * couple * uBleed);
  float bA = clamp(max(bKN.r, max(bKN.g, bKN.b)) * 0.78, 0.0, 0.65);
  float outA = clamp(baseA + bA * (1.0 - baseA), 0.0, 0.85);
  gl_FragColor = vec4(mix(baseRgb, toSrgb(bKN), clamp(bA / max(outA, 1e-4), 0.0, 1.0)), outA);
}`;

export function createAetherGlassMaterial(side: THREE.Side): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { k: { value: 1.0 }, uOut: { value: side === THREE.FrontSide ? 1.0 : 0.0 }, uBleed: { value: 1.0 } },
    vertexShader: GLASS_VERT, fragmentShader: GLASS_FRAG, transparent: true, depthWrite: false, side,
  });
}

const FLUTED_VERT = /* glsl */ `
precision highp float; varying vec2 vUv; varying vec3 vN, vV;
void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`;

const FLUTED_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; varying vec3 vN, vV;
void main() {
  float fl = fract(vUv.x * 24.0) * 2.0 - 1.0;
  vec3 N = normalize(vN + vec3(fl * 0.42, 0.0, sqrt(max(0.08, 1.0 - fl * fl * 0.78)) * 0.14 - 0.12));
  vec3 V = normalize(vV); float fres = pow(max(1.0 - abs(dot(N, V)), 0.0), 2.8);
  float spec = pow(max(dot(reflect(-V, N), normalize(vec3(0.35, 0.72, 0.58))), 0.0), 24.0);
  gl_FragColor = vec4(mix(vec3(0.78, 0.90, 1.0), vec3(0.95, 0.98, 1.0), fres * 0.65) + spec * 0.48, clamp(0.18 + 0.42 * fres + spec * 0.24 + (1.0 - abs(fl)) * 0.08, 0.14, 0.74));
}`;

export function createFlutedGlassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: FLUTED_VERT, fragmentShader: FLUTED_FRAG, transparent: true, depthWrite: false, side: THREE.FrontSide });
}

export interface AtlasRect { u0: number; v0: number; u1: number; v1: number; }
const PAD = 2 / 1024;
const rect = (x0: number, y0: number, x1: number, y1: number): AtlasRect => ({
  u0: x0 / 1024 + PAD, u1: x1 / 1024 - PAD, v0: 1 - y1 / 1024 + PAD, v1: 1 - y0 / 1024 - PAD,
});

export const ATLAS_UVS = {
  stickers: rect(0, 0, 512, 512), irisHatch: rect(512, 0, 1024, 512),
  romanDial: rect(0, 512, 256, 768), radiator: rect(256, 512, 512, 768),
  scale: rect(512, 512, 768, 768), haworthia: rect(768, 512, 1024, 768),
  gridDress: rect(0, 768, 256, 1024), stripePant: rect(256, 768, 512, 1024),
} as const;

export function applyAtlasUv(geo: THREE.BufferGeometry, key: keyof typeof ATLAS_UVS): THREE.BufferGeometry {
  const r = ATLAS_UVS[key];
  let uv = geo.getAttribute('uv');
  if (!uv) {
    const arr = new Float32Array(geo.getAttribute('position').count * 2).fill(0.5);
    uv = new THREE.Float32BufferAttribute(arr, 2); geo.setAttribute('uv', uv);
  }
  const du = r.u1 - r.u0, dv = r.v1 - r.v0;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, r.u0 + uv.getX(i) * du, r.v0 + uv.getY(i) * dv);
  uv.needsUpdate = true; return geo;
}

function drawIrisTile(x: CanvasRenderingContext2D, ox: number, oy: number): void {
  const cx = ox + 256, cy = oy + 256, bg = x.createRadialGradient(cx, cy, 8, cx, cy, 250);
  bg.addColorStop(0, '#a6b0bc'); bg.addColorStop(0.55, '#6f7884'); bg.addColorStop(1, '#444b55');
  x.fillStyle = bg; x.fillRect(ox, oy, 512, 512);
  let sd = 1337; const rr = (): number => (sd = (sd * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 220; i++) {
    x.strokeStyle = rr() > 0.5 ? `rgba(225,236,248,${(rr() * 0.08).toFixed(3)})` : `rgba(18,22,28,${(rr() * 0.1).toFixed(3)})`;
    x.lineWidth = 0.7 + rr() * 1.1; x.beginPath(); x.arc(cx, cy, 10 + rr() * 238, rr() * 6.28, rr() * 6.28 + 1); x.stroke();
  }
  const n = 8, rc = 0.62 * 242, thMax = Math.asin(242 / (2 * rc));
  for (let k = 0; k < n; k++) {
    const curve = (st: string, lw: number): void => {
      x.strokeStyle = st; x.lineWidth = lw; x.lineCap = 'round'; x.beginPath();
      for (let s = 0; s <= 36; s++) {
        const th = (s / 36) * thMax, rv = 2 * rc * Math.sin(th), a = (k * Math.PI * 2) / n + th;
        if (s) x.lineTo(cx + rv * Math.cos(a), cy - rv * Math.sin(a)); else x.moveTo(cx + rv * Math.cos(a), cy - rv * Math.sin(a));
      }
      x.stroke();
    };
    curve('rgba(16,22,30,0.72)', 5); curve('rgba(146,204,255,0.45)', 3.6); curve('rgba(226,244,255,0.92)', 1.5);
  }
  const pin = x.createRadialGradient(cx, cy, 0, cx, cy, 24);
  pin.addColorStop(0, '#f0f8ff'); pin.addColorStop(0.5, 'rgba(155,212,255,0.45)'); pin.addColorStop(1, 'rgba(140,198,255,0)');
  x.fillStyle = pin; x.beginPath(); x.arc(cx, cy, 24, 0, Math.PI * 2); x.fill();
}

function drawStickersTile(x: CanvasRenderingContext2D, ox: number, oy: number): void {
  x.clearRect(ox, oy, 512, 512);
  const bgs = ['#f59a78', '#e9dcc4', '#3f2b6b', '#f2c14e', '#e9dcc4', '#2b2a55'];
  for (let i = 0; i < 6; i++) {
    const cx = ox + (i % 3) * 170 + 6, cy = oy + Math.floor(i / 3) * 256 + 46;
    const sx = 0, sy = 0;
    x.save(); x.translate(cx, cy); x.scale(158 / 162, 110 / 114);
    x.fillStyle = '#f4e9d8'; x.fillRect(sx, sy, 162, 114); x.fillStyle = bgs[i]; x.fillRect(sx + 6, sy + 6, 150, 102);
    x.fillStyle = '#2b1d3f'; x.textAlign = 'center'; x.font = 'bold 18px system-ui';
    if (i === 0) { x.fillText('Wish you', sx + 81, sy + 48); x.fillText('were here', sx + 81, sy + 76); }
    else if (i === 1) { x.fillStyle = '#2b2a44'; x.fillRect(sx + 24, sy + 26, 114, 62); x.fillStyle = '#e98a3c'; x.fillRect(sx + 34, sy + 34, 94, 16); x.fillStyle = '#eee'; x.beginPath(); x.arc(sx + 58, sy + 70, 11, 0, 7); x.arc(sx + 104, sy + 70, 11, 0, 7); x.fill(); }
    else if (i === 2) { x.fillStyle = '#d9a84a'; x.beginPath(); x.arc(sx + 81, sy + 57, 42, 0, 7); x.fill(); x.strokeStyle = '#6e521c'; x.lineWidth = 2; x.beginPath(); x.arc(sx + 81, sy + 57, 26, 0, 7); x.stroke(); }
    else if (i === 3) { x.beginPath(); x.arc(sx + 58, sy + 44, 7, 0, 7); x.arc(sx + 104, sy + 44, 7, 0, 7); x.fill(); x.strokeStyle = '#2b1d3f'; x.lineWidth = 6; x.beginPath(); x.arc(sx + 81, sy + 54, 32, 0.3, 2.85); x.stroke(); }
    else if (i === 4) { x.fillText('SOL-III', sx + 81, sy + 46); x.fillText('EARTH', sx + 81, sy + 74); for (let k = 0; k < 10; k++) { x.fillStyle = k % 2 ? '#3567b0' : '#d9584a'; x.fillRect(sx + 14 + k * 13, sy + 88, 9, 12); } }
    else { x.fillStyle = '#4aa3c7'; x.beginPath(); x.arc(sx + 81, sy + 57, 38, 0, 7); x.fill(); x.fillStyle = '#7ccf8a'; x.beginPath(); x.arc(sx + 68, sy + 46, 15, 0, 7); x.arc(sx + 96, sy + 72, 11, 0, 7); x.fill(); }
    x.restore();
  }
}

export function createStaticAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
  const x = c.getContext('2d')!; x.fillStyle = '#141820'; x.fillRect(0, 0, 1024, 1024);
  drawStickersTile(x, 0, 0); drawIrisTile(x, 512, 0);
  x.save(); x.translate(128, 640);
  x.beginPath(); x.arc(0, 0, 118, 0, 6.283); x.arc(0, 0, 88, 0, 6.283, true); x.fillStyle = '#1a1512'; x.fill();
  x.strokeStyle = '#d4a64c'; x.lineWidth = 3; x.beginPath(); x.arc(0, 0, 116, 0, 6.283); x.stroke();
  const nums = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  x.fillStyle = '#f0cf7b'; x.font = 'bold 17px Georgia,serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let k = 0; k < 12; k++) { const a = (k * Math.PI) / 6 - Math.PI / 2; x.save(); x.translate(Math.cos(a) * 102, Math.sin(a) * 102); x.rotate(a + Math.PI / 2); x.fillText(nums[k], 0, 0); x.restore(); }
  x.restore();
  x.fillStyle = '#f2f3f5'; x.fillRect(256, 512, 256, 256);
  for (let k = 8; k < 256; k += 12) { x.fillStyle = '#e5e8ee'; x.fillRect(256, 512 + k, 256, 2); }
  x.strokeStyle = '#cfd4dc'; x.lineWidth = 1.5; [342, 426].forEach((u) => { x.beginPath(); x.moveTo(u, 512); x.lineTo(u, 768); x.stroke(); });
  x.fillStyle = '#181e28'; x.fillRect(512, 512, 256, 256); x.strokeStyle = '#8ad4ff'; x.lineWidth = 2;
  for (let k = 0; k < 24; k++) { const px = 524 + k * 10, h = k % 4 === 0 ? 48 : 24; x.beginPath(); x.moveTo(px, 640 - h); x.lineTo(px, 640 + h); x.stroke(); }
  x.fillStyle = '#244722'; x.fillRect(768, 512, 256, 256);
  for (let k = 8; k < 256; k += 18) { x.fillStyle = '#e7eae1'; x.fillRect(768, 512 + k, 256, 4); x.fillStyle = '#325a2a'; x.fillRect(768, 518 + k, 256, 6); }
  x.fillStyle = '#eceae6'; x.fillRect(0, 768, 256, 256); x.strokeStyle = '#2e4a85'; x.lineWidth = 5;
  for (let i = 0; i <= 256; i += 32) { x.beginPath(); x.moveTo(i, 768); x.lineTo(i, 1024); x.stroke(); x.beginPath(); x.moveTo(0, 768 + i); x.lineTo(256, 768 + i); x.stroke(); }
  x.fillStyle = '#d99e26'; x.fillRect(256, 768, 256, 256); x.fillStyle = '#3b281b';
  for (let i = 10; i < 256; i += 24) x.fillRect(256 + i, 768, 5, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping; tex.generateMipmaps = true; tex.anisotropy = 1; tex.needsUpdate = true;
  return tex;
}

export function setStudioEnvFx(mat: THREE.ShaderMaterial, starWash: number, cockpitFlash: number, redLamp: number): void {
  const u = mat.uniforms;
  if (u.uStarWash) u.uStarWash.value = starWash;
  if (u.uCockpitFlash) u.uCockpitFlash.value = cockpitFlash;
  if (u.uRedLamp) u.uRedLamp.value = redLamp;
}
