import * as THREE from 'three';
import { applyAtlasUv } from './aetherMaterials';

type V3 = readonly [number, number, number];
type V2 = readonly [number, number];

const BLADES = 8, R_OUT = 0.241, R_IN = 0.006, Y_MID = -0.9657, HALF_H = 0.0048, Y_STAG = 0.002;
const HALF_ARC = (Math.PI / BLADES) * 1.12, ARC_SEGS = 4;

const IRIS_VERT = /* glsl */ `
precision highp float;
uniform highp float uOpen;
attribute highp float aBladeIdx;
attribute highp vec3 aHinge;
attribute highp vec2 aSeal;
varying highp vec3 vWorldPos, vNormalW, vObjPos;
varying highp vec2 vUv, vSeal;
varying highp float vBladeIdx;
void main() {
  highp float tB = clamp(clamp(uOpen, 0.0, 1.0) * 1.2 - aBladeIdx * 0.028, 0.0, 1.0);
  highp float phi = tB * tB * (3.0 - 2.0 * tB) * 1.18;
  // Rodrigues pivot around outer r = 0.241 tangent so blades swing outward (-Y).
  highp float th = aBladeIdx * 0.78539816;
  highp vec3 et = vec3(-sin(th), 0.0, cos(th));
  highp float c = cos(phi), s = sin(phi), k = 1.0 - c;
  highp vec3 rel = position - aHinge;
  highp vec3 posL = aHinge + rel * c + cross(et, rel) * s + et * (dot(et, rel) * k);
  highp vec3 nrmL = normal * c + cross(et, normal) * s + et * (dot(et, normal) * k);
  highp vec4 wp = modelMatrix * vec4(posL, 1.0);
  highp vec3 wn = mat3(modelMatrix) * nrmL;
  vWorldPos = wp.xyz;
  vNormalW = wn * inversesqrt(max(dot(wn, wn), 1e-8));
  vObjPos = position; vUv = uv; vSeal = aSeal; vBladeIdx = aBladeIdx;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const IRIS_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uAtlas;
uniform highp float uOpen, uTime;
varying highp vec3 vWorldPos, vNormalW, vObjPos;
varying highp vec2 vUv, vSeal;
varying highp float vBladeIdx;
mediump vec3 toSrgb(mediump vec3 c) {
  mediump vec3 k = clamp(c, vec3(0.0), vec3(1.0));
  return mix(k * 12.92, 1.055 * pow(max(k, vec3(1e-4)), vec3(1.0 / 2.4)) - vec3(0.055), step(vec3(0.0031308), k));
}
void main() {
  highp vec3 N = vNormalW * inversesqrt(max(dot(vNormalW, vNormalW), 1e-8));
  highp vec3 vVec = cameraPosition - vWorldPos;
  highp vec3 V = vVec * inversesqrt(max(dot(vVec, vVec), 1e-8));
  highp vec3 L = normalize(vec3(0.32, 0.78, -0.54));
  highp vec3 hRaw = L + V;
  highp vec3 H = hRaw * inversesqrt(max(dot(hRaw, hRaw), 1e-8));
  highp float rLen = sqrt(max(vObjPos.x * vObjPos.x + vObjPos.z * vObjPos.z, 1e-6));
  highp float brush = sin(rLen * 420.0 + vBladeIdx * 1.7) * 0.025;
  mediump vec3 baseTi = mix(vec3(0.075, 0.088, 0.108), texture2D(uAtlas, vUv).rgb * 0.52, 0.55) * (1.0 + brush * 1.6);
  highp float ndv = clamp(dot(N, V), 0.001, 1.0);
  highp float ndl = clamp((dot(N, L) + 0.42) / 1.42, 0.0, 1.0);
  highp float ndh = max(dot(N, H), 1e-4);
  mediump float omv = max(1.0 - ndv, 0.0);
  mediump float omv2 = omv * omv;
  mediump vec3 f0 = vec3(0.32, 0.36, 0.42);
  mediump vec3 fres = f0 + (vec3(1.0) - f0) * (omv2 * omv2 * omv);
  mediump float spec = (pow(ndh, 48.0) * 0.78 + pow(ndh, 12.0) * 0.22) * ndl;
  mediump vec3 env = mix(vec3(0.05, 0.07, 0.10), vec3(0.24, 0.34, 0.46), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  mediump vec3 lit = baseTi * (0.28 + 0.72 * ndl) + vec3(0.88, 0.94, 1.0) * spec * fres + env * fres * 0.92;
  highp float outerRim = smoothstep(0.88, 0.99, vSeal.x);
  mediump float rimMask = max(smoothstep(0.16, 0.02, vSeal.x) * 0.95, max(smoothstep(0.76, 0.98, abs(vSeal.y)) * 0.65, outerRim * 0.85));
  highp float openK = clamp(uOpen, 0.0, 1.0);
  mediump float pulse = 0.72 + 0.28 * sin(uTime * (2.4 + openK * 4.2) + vBladeIdx * 0.785398);
  mediump vec3 sealCol = mix(vec3(0.22, 0.82, 1.0), vec3(1.0, 0.64, 0.22), openK * 0.78 + 0.22 * (1.0 - outerRim));
  mediump vec3 col = lit + sealCol * rimMask * (0.34 + 0.86 * openK) * pulse;
  gl_FragColor = vec4(toSrgb(col / (vec3(1.0) + col * 0.26)), 1.0);
}`;

function buildIrisBladesGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uvs: number[] = [];
  const bIdx: number[] = [], hng: number[] = [], seal: number[] = [];
  const pv = (p: V3, n: V3, i: number, h: V3, s: V2): void => {
    pos.push(p[0], p[1], p[2]); nrm.push(n[0], n[1], n[2]);
    uvs.push(p[0] / (R_OUT * 2) + 0.5, p[2] / (R_OUT * 2) + 0.5);
    bIdx.push(i); hng.push(h[0], h[1], h[2]); seal.push(s[0], s[1]);
  };
  const ptTri = (a: V3, b: V3, c: V3, hint: V3, i: number, h: V3, sa: V2, sb: V2, sc: V2): void => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const ln = Math.hypot(nx, ny, nz) || 1; nx /= ln; ny /= ln; nz /= ln;
    const fl = nx * hint[0] + ny * hint[1] + nz * hint[2] < 0;
    const fn: V3 = fl ? [-nx, -ny, -nz] : [nx, ny, nz];
    pv(a, fn, i, h, sa); pv(fl ? c : b, fn, i, h, fl ? sc : sb); pv(fl ? b : c, fn, i, h, fl ? sb : sc);
  };
  const pq = (a: V3, b: V3, c: V3, d: V3, hint: V3, i: number, h: V3, s0: V2, s1: V2, s2: V2, s3: V2): void => {
    ptTri(a, b, c, hint, i, h, s0, s1, s2); ptTri(a, c, d, hint, i, h, s0, s2, s3);
  };
  const pt = (r: number, a: number, y: number): V3 => [Math.cos(a) * r, y, Math.sin(a) * r];

  for (let i = 0; i < BLADES; i++) {
    const th = (i * Math.PI * 2) / BLADES, yc = Y_MID + (i - 3.5) * Y_STAG, yT = yc + HALF_H, yB = yc - HALF_H;
    const erX = Math.cos(th), erZ = Math.sin(th), h: V3 = [erX * R_OUT, yc, erZ * R_OUT];
    for (let s = 0; s < ARC_SEGS; s++) {
      const f0 = (s / ARC_SEGS) * 2 - 1, f1 = ((s + 1) / ARC_SEGS) * 2 - 1;
      const a0 = th + f0 * HALF_ARC, a1 = th + f1 * HALF_ARC;
      const i0T = pt(R_IN, a0, yT), i1T = pt(R_IN, a1, yT), o0T = pt(R_OUT, a0, yT), o1T = pt(R_OUT, a1, yT);
      const i0B = pt(R_IN, a0, yB), i1B = pt(R_IN, a1, yB), o0B = pt(R_OUT, a0, yB), o1B = pt(R_OUT, a1, yB);
      pq(i0T, o0T, o1T, i1T, [0, 1, 0], i, h, [0, f0], [1, f0], [1, f1], [0, f1]);
      pq(i0B, i1B, o1B, o0B, [0, -1, 0], i, h, [0, f0], [0, f1], [1, f1], [1, f0]);
      pq(o0T, o0B, o1B, o1T, [erX, 0, erZ], i, h, [1, f0], [1, f0], [1, f1], [1, f1]);
      pq(i0B, i0T, i1T, i1B, [-erX, 0, -erZ], i, h, [0, f0], [0, f0], [0, f1], [0, f1]);
    }
    const aL = th - HALF_ARC, aR = th + HALF_ARC;
    pq(pt(R_IN, aL, yT), pt(R_IN, aL, yB), pt(R_OUT, aL, yB), pt(R_OUT, aL, yT), [Math.sin(aL), 0, -Math.cos(aL)], i, h, [0, -1], [0, -1], [1, -1], [1, -1]);
    pq(pt(R_IN, aR, yB), pt(R_IN, aR, yT), pt(R_OUT, aR, yT), pt(R_OUT, aR, yB), [-Math.sin(aR), 0, Math.cos(aR)], i, h, [0, 1], [0, 1], [1, 1], [1, 1]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); geo.setAttribute('aBladeIdx', new THREE.Float32BufferAttribute(bIdx, 1));
  geo.setAttribute('aHinge', new THREE.Float32BufferAttribute(hng, 3)); geo.setAttribute('aSeal', new THREE.Float32BufferAttribute(seal, 2));
  applyAtlasUv(geo, 'irisHatch'); geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, Y_MID, 0), 0.285);
  return geo;
}

export interface BellyIrisHatchHandle {
  mesh: THREE.Mesh; setOpen(open01: number, elapsed: number): void; dispose(): void;
}
const irisRegistry = new WeakMap<THREE.Object3D, BellyIrisHatchHandle>();

export function createBellyIrisHatch(atlasTex: THREE.CanvasTexture): BellyIrisHatchHandle {
  const geometry = buildIrisBladesGeometry();
  const material = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlasTex }, uOpen: { value: 0.0 }, uTime: { value: 0.0 } },
    vertexShader: IRIS_VERT, fragmentShader: IRIS_FRAG, side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Belly_Iris_Hatch'; mesh.frustumCulled = true;
  let disposed = false;
  const handle: BellyIrisHatchHandle = {
    mesh,
    setOpen(open01: number, elapsed: number): void {
      material.uniforms.uOpen.value = Math.min(1, Math.max(0, open01)); material.uniforms.uTime.value = elapsed;
    },
    dispose(): void { if (disposed) return; disposed = true; geometry.dispose(); material.dispose(); },
  };
  irisRegistry.set(mesh, handle);
  return handle;
}

export function setBellyIrisOpen(root: THREE.Object3D, open01: number, elapsed: number): void {
  const direct = irisRegistry.get(root);
  if (direct) { direct.setOpen(open01, elapsed); return; }
  const obj = root.getObjectByName('Belly_Iris_Hatch');
  const found = obj ? irisRegistry.get(obj) : undefined;
  if (found) found.setOpen(open01, elapsed);
}
