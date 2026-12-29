import * as THREE from 'three';
import { BIOME_HEIGHT_GLSL, BIOME_SEED_MOD, biomeToId, getSurfaceAmplitude, resolveSurfaceBiome } from '../sim/biomeHeight';
import type { PlanetBody } from '../types/space';

const GRID_SEG = 24;
const INNER_SEG = 22;
const MAX_DEPTH = 9;
const SPLIT_THRESH = 0.68;
const FLASH_SLOTS = 4;
const FACE_PX = [1, -1, 0, 0, 0, 0], FACE_PY = [0, 0, 1, -1, 0, 0], FACE_PZ = [0, 0, 0, 0, 1, -1];
const FACE_RX = [0, 0, 1, 1, 1, -1], FACE_RZ = [-1, 1, 0, 0, 0, 0];
const FACE_UY = [1, 1, 0, 0, 1, 1], FACE_UZ = [0, 0, -1, 1, 0, 0];

const TERRAIN_VERT = /* glsl */ `
precision highp float;
attribute float aFace;
attribute vec4 aBounds;
uniform float uPlanetR, uAmp, uBaseBias, uBiome, uSeed, uBodyScale;
uniform vec3 uCamLocal;
varying vec3 vSphereN, vWorldN, vCamRel;
varying float vHeightNorm;
${BIOME_HEIGHT_GLSL}
void faceBasis(float fIdx, out vec3 fn, out vec3 fr, out vec3 fu) {
  if (fIdx < 0.5) { fn = vec3(1,0,0); fr = vec3(0,0,-1); fu = vec3(0,1,0); }
  else if (fIdx < 1.5) { fn = vec3(-1,0,0); fr = vec3(0,0,1); fu = vec3(0,1,0); }
  else if (fIdx < 2.5) { fn = vec3(0,1,0); fr = vec3(1,0,0); fu = vec3(0,0,-1); }
  else if (fIdx < 3.5) { fn = vec3(0,-1,0); fr = vec3(1,0,0); fu = vec3(0,0,1); }
  else if (fIdx < 4.5) { fn = vec3(0,0,1); fr = vec3(1,0,0); fu = vec3(0,1,0); }
  else { fn = vec3(0,0,-1); fr = vec3(-1,0,0); fu = vec3(0,1,0); }
}
void main() {
  vec2 gIdx = floor(uv * ${GRID_SEG}.0 + 0.5);
  float isSkirt = min(1.0, step(gIdx.x, 0.5) + step(${GRID_SEG - 0.5}, gIdx.x) + step(gIdx.y, 0.5) + step(${GRID_SEG - 0.5}, gIdx.y));
  vec2 innerIdx = clamp(gIdx - 1.0, 0.0, ${INNER_SEG}.0);
  vec2 cubeUv = aBounds.xy + ((innerIdx - mod(innerIdx, 2.0) * aBounds.w) / ${INNER_SEG}.0) * aBounds.z;
  vec3 fn, fr, fu;
  faceBasis(aFace, fn, fr, fu);
  vec3 sn = normalize(fn + fr * cubeUv.x + fu * cubeUv.y);
  float hC = evalBiomeHeightNorm(uBiome, sn, uSeed);
  vec3 refAxis = abs(sn.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t1 = normalize(cross(refAxis, sn));
  vec3 t2 = cross(sn, t1);
  float eps = clamp(aBounds.z * 0.032, 0.0008, 0.025);
  float h1 = evalBiomeHeightNorm(uBiome, normalize(sn + t1 * eps), uSeed);
  float h2 = evalBiomeHeightNorm(uBiome, normalize(sn + t2 * eps), uSeed);
  float sScale = uAmp / max(uPlanetR * eps, 0.001);
  vec3 wN = normalize(sn - t1 * ((h1 - hC) * sScale) - t2 * ((h2 - hC) * sScale));
  float skirt = isSkirt * clamp(max(0.22, uAmp * 0.16), 0.15, aBounds.z * uPlanetR * 0.12);
  vec3 pCam = (sn * (uPlanetR + uBaseBias + hC * uAmp - skirt) - uCamLocal) * uBodyScale;
  vSphereN = sn; vWorldN = wN; vCamRel = pCam; vHeightNorm = hC;
  gl_Position = projectionMatrix * viewMatrix * vec4(pCam, 1.0);
}
`;

const TERRAIN_FRAG = /* glsl */ `
precision mediump float;
uniform highp float uBiome;
uniform float uTime, uFade;
uniform vec3 uSunDir, uStarCol, uPrimaryCol, uSecondaryCol, uAccentCol;
uniform vec4 uFlash[4];
varying vec3 vSphereN, vWorldN, vCamRel;
varying float vHeightNorm;
void main() {
  highp vec3 sn = normalize(vSphereN);
  highp vec3 N = normalize(vWorldN);
  highp vec3 V = normalize(-vCamRel);
  highp vec3 L = normalize(uSunDir);
  highp vec3 H = normalize(L + V);
  float hN = clamp(vHeightNorm, 0.0, 1.0);
  highp float macroLit = smoothstep(-0.18, 0.12, dot(sn, L));
  highp float diff = max(dot(N, L), 0.0) * macroLit;
  highp float ndv = clamp(dot(N, V), 0.0, 1.0);
  highp float ndh = max(dot(N, H), 0.0);
  highp float fres = pow(1.0 - ndv, 4.0);
  float flashLit = 0.0;
  for (int i = 0; i < 4; i++) {
    highp vec3 fDir = uFlash[i].xyz;
    highp vec3 df = sn - fDir;
    highp float fall = exp(-(dot(df, df) * 100.0) * 0.45) * uFlash[i].w;
    flashLit += fall * (0.4 + 0.6 * max(dot(N, normalize(fDir - sn * 0.1 + vec3(0.0, 0.0, 1e-5))), 0.0));
  }
  vec3 albedo = mix(uPrimaryCol, uSecondaryCol, hN), specTint = vec3(0.9), emis = vec3(0.0), rim = vec3(0.0);
  float specAmt = 0.15, specPow = 18.0;
  if (uBiome < 0.5) {
    // Diamond rain crystalline anvil with low-saturation Belcour-Barla thin-film Fresnel.
    vec3 cr = mix(vec3(0.36, 0.41, 0.48), vec3(0.68, 0.74, 0.80), smoothstep(0.25, 0.85, hN));
    albedo = mix(cr, uPrimaryCol, 0.18);
    highp float opd = 1.7 * sqrt(max(0.01, 1.0 - (1.0 - ndv * ndv) * 0.42));
    vec3 film = 0.5 + 0.5 * cos(6.2831853 * opd * vec3(1.18, 1.48, 1.88) + vec3(0.1, 1.2, 2.5));
    specTint = mix(vec3(0.82, 0.88, 0.96), film, 0.42);
    specAmt = 0.45 + 0.35 * fres; specPow = 36.0; rim = specTint * fres * 0.22;
  } else if (uBiome < 1.5) {
    // Metallic solid-hydrogen ocean with broad anisotropic specular ripples.
    highp float rip = sin(dot(sn, vec3(62.0, 19.0, 48.0)) + uTime * 1.15) * 0.5 + 0.5;
    albedo = mix(vec3(0.07, 0.10, 0.16), vec3(0.19, 0.25, 0.35), hN * 0.7 + rip * 0.3);
    specTint = mix(vec3(0.58, 0.72, 0.88), vec3(0.86, 0.92, 0.98), fres);
    specAmt = 0.62 * (0.65 + 0.35 * rip); specPow = 14.0; rim = vec3(0.26, 0.36, 0.52) * fres * 0.28;
  } else if (uBiome < 2.5) {
    // Basalt crust with narrow glowing ember fissures confined to low valleys.
    albedo = mix(vec3(0.06, 0.055, 0.055), vec3(0.18, 0.15, 0.13), smoothstep(0.18, 0.9, hN));
    float fis = 1.0 - smoothstep(0.07, 0.22, hN);
    highp float pls = 0.84 + 0.16 * sin(uTime * 1.8 + dot(sn, vec3(24.0, 14.0, 31.0)));
    emis = mix(vec3(0.95, 0.24, 0.03), vec3(1.0, 0.62, 0.16), fis * fis) * fis * pls * 1.15;
    specAmt = 0.12; specPow = 22.0;
  } else if (uBiome < 3.5) {
    // Cryo-methane sea: glossy dark indigo basins beneath frosty slate ridges.
    float isSea = 1.0 - smoothstep(0.12, 0.25, hN);
    albedo = mix(mix(vec3(0.32, 0.40, 0.48), vec3(0.64, 0.73, 0.81), smoothstep(0.22, 0.88, hN)), vec3(0.04, 0.07, 0.15), isSea);
    specTint = mix(vec3(0.75, 0.84, 0.94), vec3(0.55, 0.70, 0.92), isSea);
    specAmt = mix(0.16, 0.72, isSea); specPow = mix(16.0, 52.0, isSea); rim = vec3(0.42, 0.56, 0.72) * fres * 0.2;
  } else if (uBiome < 4.5) {
    // Wind-rippled aeolian dune desert with warm dusty grazing scattering.
    highp float micro = sin(dot(sn, vec3(180.0, 38.0, 125.0)) + hN * 14.0) * 0.04;
    albedo = clamp(mix(mix(vec3(0.38, 0.22, 0.12), uPrimaryCol, 0.28), mix(vec3(0.68, 0.44, 0.26), uSecondaryCol, 0.25), smoothstep(0.15, 0.88, hN)) + micro, 0.0, 1.0);
    specAmt = 0.08; specPow = 10.0; rim = vec3(0.72, 0.48, 0.28) * pow(1.0 - ndv, 3.0) * macroLit * 0.22;
  } else {
    // Deep teal-slate abyssal shelf with restrained bioluminescent valley veining.
    albedo = mix(vec3(0.03, 0.06, 0.09), vec3(0.09, 0.16, 0.20), smoothstep(0.14, 0.85, hN));
    float val = 1.0 - smoothstep(0.06, 0.28, hN);
    highp float vein = 0.55 + 0.45 * sin(dot(sn, vec3(42.0, 29.0, 37.0)) - uTime * 0.65);
    emis = mix(vec3(0.08, 0.48, 0.56), uAccentCol, 0.25) * val * val * vein * 0.52;
    specTint = vec3(0.46, 0.68, 0.78); specAmt = 0.34 * (0.4 + 0.6 * val); specPow = 32.0;
    rim = vec3(0.16, 0.36, 0.46) * fres * 0.16;
  }
  vec3 lit = albedo * (0.045 + 0.04 * (0.5 + 0.5 * sn.y)) + albedo * uStarCol * (diff * 1.15);
  lit += specTint * uStarCol * pow(ndh, specPow) * specAmt * macroLit;
  lit += (albedo * 0.9 + specTint * 0.35) * vec3(0.76, 0.86, 1.0) * flashLit * 0.65;
  lit += rim * (0.25 + 0.75 * macroLit) + emis;
  gl_FragColor = vec4(lit, clamp(uFade, 0.0, 1.0));
}
`;

export class CdlodTerrain {
  readonly mesh: THREE.Mesh;
  private readonly maxNodes: number;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly faceAttr: THREE.InstancedBufferAttribute;
  private readonly boundsAttr: THREE.InstancedBufferAttribute;
  private readonly instFace: Float32Array;
  private readonly instBounds: Float32Array;
  private readonly nodeFace: Uint8Array;
  private readonly nodeDepth: Uint8Array;
  private readonly nodeU0: Float32Array;
  private readonly nodeV0: Float32Array;
  private readonly nodeSize: Float32Array;
  private readonly nodeRatio: Float32Array;
  private readonly flashUniforms: THREE.Vector4[];
  private activeCount = 0;
  private disposed = false;

  constructor(isMobile: boolean) {
    this.maxNodes = isMobile ? 64 : 128;
    const base = new THREE.PlaneGeometry(1, 1, GRID_SEG, GRID_SEG);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('position', base.getAttribute('position'));
    this.geo.setAttribute('uv', base.getAttribute('uv'));
    base.dispose();

    this.instFace = new Float32Array(this.maxNodes);
    this.instBounds = new Float32Array(this.maxNodes * 4);
    this.faceAttr = new THREE.InstancedBufferAttribute(this.instFace, 1).setUsage(THREE.DynamicDrawUsage);
    this.boundsAttr = new THREE.InstancedBufferAttribute(this.instBounds, 4).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aFace', this.faceAttr);
    this.geo.setAttribute('aBounds', this.boundsAttr);
    this.geo.instanceCount = 0;

    this.nodeFace = new Uint8Array(this.maxNodes); this.nodeDepth = new Uint8Array(this.maxNodes);
    this.nodeU0 = new Float32Array(this.maxNodes); this.nodeV0 = new Float32Array(this.maxNodes);
    this.nodeSize = new Float32Array(this.maxNodes); this.nodeRatio = new Float32Array(this.maxNodes);
    this.flashUniforms = Array.from({ length: FLASH_SLOTS }, () => new THREE.Vector4(0, 1, 0, 0));

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uPlanetR: { value: 100 }, uAmp: { value: 6 }, uBaseBias: { value: 0.06 },
        uBiome: { value: 0 }, uSeed: { value: 0 }, uCamLocal: { value: new THREE.Vector3() },
        uBodyScale: { value: 1 }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uStarCol: { value: new THREE.Vector3(1, 0.98, 0.94) }, uPrimaryCol: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uSecondaryCol: { value: new THREE.Vector3(0.3, 0.3, 0.3) }, uAccentCol: { value: new THREE.Vector3(0.2, 0.7, 0.8) },
        uTime: { value: 0 }, uFade: { value: 0 }, uFlash: { value: this.flashUniforms },
      },
      vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG,
      side: THREE.FrontSide, transparent: true, depthWrite: true,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 0;
  }

  private setNode(
    slot: number, f: number, u0: number, v0: number, size: number, depth: number,
    clx: number, cly: number, clz: number, dx: number, dy: number, dz: number, cosH: number, rad: number
  ): void {
    this.nodeFace[slot] = f;
    this.nodeU0[slot] = u0;
    this.nodeV0[slot] = v0;
    this.nodeSize[slot] = size;
    this.nodeDepth[slot] = depth;
    const uc = u0 + size * 0.5, vc = v0 + size * 0.5;
    const px = FACE_PX[f] + FACE_RX[f] * uc;
    const py = FACE_PY[f] + FACE_UY[f] * vc;
    const pz = FACE_PZ[f] + FACE_RZ[f] * uc + FACE_UZ[f] * vc;
    const invL = 1 / Math.hypot(px, py, pz);
    const nx = px * invL, ny = py * invL, nz = pz * invL;
    if (nx * dx + ny * dy + nz * dz < cosH - 0.9 * size) {
      this.nodeRatio[slot] = 0;
      return;
    }
    const d = Math.hypot(nx * rad - clx, ny * rad - cly, nz * rad - clz);
    const arc = size * 0.785 * rad;
    this.nodeRatio[slot] = arc / Math.max(arc * 0.16, d - arc * 0.55);
  }

  update(
    body: PlanetBody | null, camX: number, camY: number, camZ: number,
    bodyX: number, bodyY: number, bodyZ: number, bodyScale: number,
    sunDir: THREE.Vector3, starCol: [number, number, number],
    elapsed: number, flashVecs?: THREE.Vector4[], enabled = true
  ): void {
    const r = body ? body.radius : 0;
    const clx = camX - bodyX, cly = camY - bodyY, clz = camZ - bodyZ;
    const dist = Math.hypot(clx, cly, clz);
    const isGiant = body !== null && (body.biome === 'gas' || body.biome === 'icegiant');
    const maxAltRatio = isGiant ? 0.14 : 0.85;
    if (this.disposed || !body || !enabled || r <= 0 || dist <= 1e-4 || (dist - r) / r >= maxAltRatio) {
      this.activeCount = 0; this.geo.instanceCount = 0; this.mesh.visible = false;
      return;
    }

    const ratio = Math.max(0, (dist - r) / r);
    const fadeStart = isGiant ? 0.14 : 0.85, fadeFull = isGiant ? 0.08 : 0.6;
    const ft = Math.max(0, Math.min(1, (fadeStart - ratio) / (fadeStart - fadeFull)));
    const amp = isGiant ? Math.min(10, Math.max(2.5, r * 0.02)) : getSurfaceAmplitude(body);
    const meanR = r + amp * 0.5, invD = 1 / dist, cosH = r / Math.max(r, dist);
    const cdx = clx * invD, cdy = cly * invD, cdz = clz * invD;

    let count = 6;
    for (let f = 0; f < 6; f++) this.setNode(f, f, -1, -1, 2, 0, clx, cly, clz, cdx, cdy, cdz, cosH, meanR);
    while (count + 3 <= this.maxNodes) {
      let best = -1, bestR = SPLIT_THRESH;
      for (let i = 0; i < count; i++) {
        if (this.nodeDepth[i] < MAX_DEPTH && this.nodeRatio[i] > bestR) { bestR = this.nodeRatio[i]; best = i; }
      }
      if (best < 0) break;
      const f = this.nodeFace[best], u0 = this.nodeU0[best], v0 = this.nodeV0[best];
      const hs = this.nodeSize[best] * 0.5, nd = this.nodeDepth[best] + 1;
      this.setNode(best, f, u0, v0, hs, nd, clx, cly, clz, cdx, cdy, cdz, cosH, meanR);
      this.setNode(count, f, u0 + hs, v0, hs, nd, clx, cly, clz, cdx, cdy, cdz, cosH, meanR);
      this.setNode(count + 1, f, u0, v0 + hs, hs, nd, clx, cly, clz, cdx, cdy, cdz, cosH, meanR);
      this.setNode(count + 2, f, u0 + hs, v0 + hs, hs, nd, clx, cly, clz, cdx, cdy, cdz, cosH, meanR);
      count += 3;
    }

    for (let i = 0; i < count; i++) {
      this.instFace[i] = this.nodeFace[i];
      const o = i * 4, m = (SPLIT_THRESH - this.nodeRatio[i]) / (SPLIT_THRESH * 0.35);
      this.instBounds[o] = this.nodeU0[i]; this.instBounds[o + 1] = this.nodeV0[i];
      this.instBounds[o + 2] = this.nodeSize[i]; this.instBounds[o + 3] = m < 0 ? 0 : m > 1 ? 1 : m;
    }
    this.activeCount = count; this.geo.instanceCount = count;
    this.faceAttr.needsUpdate = true; this.boundsAttr.needsUpdate = true;

    const u = this.mat.uniforms;
    u.uPlanetR.value = r; u.uAmp.value = amp; u.uBaseBias.value = isGiant ? 0.04 : 0.06;
    u.uBiome.value = biomeToId(resolveSurfaceBiome(body));
    u.uSeed.value = ((body.seed % BIOME_SEED_MOD) + BIOME_SEED_MOD) % BIOME_SEED_MOD;
    (u.uCamLocal.value as THREE.Vector3).set(clx, cly, clz);
    u.uBodyScale.value = bodyScale;
    (u.uSunDir.value as THREE.Vector3).copy(sunDir);
    (u.uStarCol.value as THREE.Vector3).set(starCol[0], starCol[1], starCol[2]);
    (u.uPrimaryCol.value as THREE.Vector3).set(body.primaryColor[0], body.primaryColor[1], body.primaryColor[2]);
    (u.uSecondaryCol.value as THREE.Vector3).set(body.secondaryColor[0], body.secondaryColor[1], body.secondaryColor[2]);
    (u.uAccentCol.value as THREE.Vector3).set(body.accentColor[0], body.accentColor[1], body.accentColor[2]);
    u.uTime.value = ((elapsed % 600) + 600) % 600; u.uFade.value = ft * ft * (3 - 2 * ft);
    for (let i = 0; i < FLASH_SLOTS; i++) {
      if (flashVecs && i < flashVecs.length) this.flashUniforms[i].copy(flashVecs[i]);
      else this.flashUniforms[i].set(0, 1, 0, 0);
    }
    this.mesh.visible = true;
  }

  getActiveNodeCount(): number { return this.activeCount; }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.geo.dispose(); this.mat.dispose();
  }
}
