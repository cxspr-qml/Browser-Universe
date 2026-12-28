import * as THREE from 'three';
import type { StarClass } from '../types/space';
import { getStarSurfacePreset } from './starSurface';

const ANALYTIC_STAR_VERT = /* glsl */ `
precision highp float;
uniform vec3 uCamRight, uCamUp, uCamFwd;
uniform float uTanHalfFov, uAspect;
varying highp vec3 vWorldRay;

void main() {
  vWorldRay = uCamFwd
    + uCamRight * (position.x * uTanHalfFov * uAspect)
    + uCamUp * (position.y * uTanHalfFov);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const ANALYTIC_STAR_FRAG = /* glsl */ `
precision mediump float;

uniform highp vec3 uStarToCam, uTanX, uTanY;
uniform highp float uStarHR, uStarCR;
uniform sampler2D uGranTex;
uniform float uHasGranTex, uTime, uSeed, uExposure, uBlend;
uniform vec3 uCoreColor, uCoronaColor;
uniform float uCellScale, uContrast, uSpotStrength, uSpotThresh, uBoilSpeed;
uniform float uLimbU1, uLimbU2, uRimStrength, uLaneSharpness, uHdrGain, uSolarWeight;

varying highp vec3 vWorldRay;

const mat2 GOLDEN_ROT = mat2(-0.7374, 0.6755, -0.6755, -0.7374);
// exp2(-0.6): keeps ~18 cells on the far star disc and ~0.6-1.5 immense cells under the ship at h=18u.
const float OCT_RATIO = 0.659753955;

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  highp vec3 d = normalize(vWorldRay);
  highp float cosTheta = dot(uStarToCam, d);
  highp float k = 1.0 + uStarHR;
  highp float sqrtCR = sqrt(max(0.0, uStarCR));
  // Positive strictly inside the forward star disc; negative outside and behind camera.
  highp float limbSigned = (-sqrtCR / k) - cosTheta;
  highp float aa = max(1e-6, fwidth(limbSigned) * 1.15);
  float alpha = smoothstep(-aa, aa, limbSigned) * clamp(uBlend, 0.0, 1.0);

  // Clamp bR to the horizon tangent for Citardauq hit stability inside the outer AA skirt.
  highp float bR = min(cosTheta * k, -sqrtCR);
  highp float tNearR = uStarCR / max(1e-8, -bR + sqrt(max(0.0, bR * bR - uStarCR)));
  highp vec3 q = uStarToCam * uStarHR + d * tNearR;
  highp vec3 n = normalize(uStarToCam + q);
  highp float mu = max(0.0, dot(n, -d));

  highp vec2 tanXY = vec2(dot(q, uTanX), dot(q, uTanY));
  highp float logAlt = log2(max(uStarHR * 1200.0, 0.002));
  float fOct = floor(logAlt);
  float frac = logAlt - fOct;
  float sA = uCellScale * exp2(0.6 * (9.0 - fOct));
  float odd = mod(fOct, 2.0);
  highp vec2 seedOff = vec2(uSeed * 0.137, uSeed * 0.293);
  highp vec2 uvBase = tanXY * sA + seedOff;
  highp vec2 uvNext = tanXY * (sA * OCT_RATIO) + seedOff;

  float tBoil = uTime * uBoilSpeed;
  vec2 driftA = vec2(tBoil * 0.022, tBoil * 0.013);
  vec2 driftB = vec2(-tBoil * 0.016, tBoil * 0.020);
  // Swap rotation and drift by octave parity so scale, orientation, and motion stay C0-continuous.
  highp vec2 uvA = mix(uvBase, GOLDEN_ROT * uvBase, odd) + mix(driftA, driftB, odd);
  highp vec2 uvB = mix(GOLDEN_ROT * uvNext, uvNext, odd) + mix(driftB, driftA, odd);

  vec4 g = mix(texture2D(uGranTex, uvA), texture2D(uGranTex, uvB), frac * frac * (3.0 - 2.0 * frac));
  float rawLane = mix(0.62, g.r, uHasGranTex);
  float rawDome = mix(0.65, g.g, uHasGranTex);
  float warp = mix(0.5, g.b, uHasGranTex);
  float fine = mix(0.5, g.a, uHasGranTex);

  float lane = smoothstep(mix(0.05, 0.10, uLaneSharpness), mix(0.54, 0.30, uLaneSharpness), rawLane + (warp - 0.5) * 0.06);
  float dome = clamp(rawDome * 0.78 + 0.22 + (fine - 0.34) * 0.16, 0.0, 1.0);
  float cellHeat = clamp(mix(dome * 0.80, lane * (0.42 + 0.58 * dome), clamp(uContrast * 1.9, 0.0, 1.0)), 0.0, 1.0);
  float spotMask = (1.0 - smoothstep(uSpotThresh - 0.12, uSpotThresh, warp)) * min(uSpotStrength, 0.35);
  float heat = clamp(cellHeat * (1.0 - spotMask * 0.55), 0.0, 1.0);

  // DKIST solar ramp: crisp narrow #1E0B02 espresso gutters -> copper -> bright gold -> incandescent #FFF8DC cream.
  vec3 cEspresso = vec3(0.118, 0.043, 0.008), cBronze = vec3(0.420, 0.160, 0.014);
  vec3 cCopper = vec3(0.780, 0.390, 0.065), cGold = vec3(1.000, 0.720, 0.180);
  vec3 cCream = vec3(1.000, 0.960, 0.780);
  vec3 dkist = mix(cEspresso, cBronze, smoothstep(0.04, 0.22, heat));
  dkist = mix(dkist, cCopper, smoothstep(0.20, 0.44, heat));
  dkist = mix(dkist, cGold, smoothstep(0.42, 0.72, heat));
  dkist = mix(dkist, cCream, smoothstep(0.70, 0.96, heat));

  vec3 specDark = uCoronaColor * mix(0.26, 0.06, uLaneSharpness);
  vec3 spectral = mix(specDark, mix(uCoronaColor, uCoreColor, 0.65), smoothstep(0.08, 0.46, heat));
  spectral = mix(spectral, mix(uCoreColor, vec3(1.0, 0.97, 0.88), 0.42), smoothstep(0.46, 0.94, heat));
  vec3 surfaceCol = mix(spectral, dkist, uSolarWeight);

  // Magnetic bright points tucked strictly inside dark intergranular gutters.
  float inGutter = 1.0 - smoothstep(0.03, 0.22, rawLane);
  float brightPt = smoothstep(0.72, 0.94, fine) * inGutter * clamp(uContrast * 2.4, 0.0, 1.0) * (1.0 - spotMask * 0.5);
  surfaceCol += mix(uCoreColor, cCream, 0.65) * brightPt * 1.15;

  float oneMinusMu = 1.0 - float(mu);
  float oneMinusMu2 = oneMinusMu * oneMinusMu;
  float limbDark = clamp(1.0 - uLimbU1 * oneMinusMu - uLimbU2 * oneMinusMu2, 0.22, 1.0);
  float rim = oneMinusMu2 * oneMinusMu2;
  float cellMod = mix(0.26, 1.48, heat);
  // Keep close photosphere intensity below ACES desaturation knee so cells stay vivid gold/orange.
  float starExp = 0.78 * max(0.85, min(1.15, uExposure));
  vec3 hdr = surfaceCol * cellMod * limbDark * max(1.30, uHdrGain * 0.80) * (1.0 - spotMask * 0.35);
  hdr += mix(uCoronaColor, cGold, uSolarWeight * 0.45) * (rim * uRimStrength * 0.75 + rim * rim * 0.55);
  gl_FragColor = vec4(acesFilm(hdr * starExp), alpha);
}
`;

const CELL_SCALE_BY_CLASS: Record<StarClass, number> = { O: 0.62, B: 0.62, A: 0.68, F: 0.95, G: 1.0, K: 1.22, M: 1.35 };
const SOLAR_WEIGHT_BY_CLASS: Record<StarClass, number> = { O: 0.0, B: 0.0, A: 0.05, F: 0.72, G: 1.0, K: 0.38, M: 0.12 };

export class AnalyticStarQuad {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private lastSeed = Number.NaN;

  private readonly camRight = new THREE.Vector3(1, 0, 0);
  private readonly camUp = new THREE.Vector3(0, 1, 0);
  private readonly camFwd = new THREE.Vector3(0, 0, -1);
  private readonly toCam = new THREE.Vector3(0, 1, 0);
  private readonly tanX = new THREE.Vector3(1, 0, 0);
  private readonly tanY = new THREE.Vector3(0, 0, 1);

  constructor() {
    this.geometry = new THREE.PlaneGeometry(2, 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
        uTanHalfFov: { value: Math.tan((60 * Math.PI) / 360) },
        uAspect: { value: 1 },
        uStarToCam: { value: new THREE.Vector3(0, 1, 0) },
        uStarHR: { value: 1 },
        uStarCR: { value: 3 },
        uTanX: { value: new THREE.Vector3(1, 0, 0) },
        uTanY: { value: new THREE.Vector3(0, 0, 1) },
        uGranTex: { value: null },
        uHasGranTex: { value: 0 },
        uCoreColor: { value: new THREE.Color(1, 0.94, 0.78) },
        uCoronaColor: { value: new THREE.Color(1, 0.58, 0.18) },
        uTime: { value: 0 },
        uSeed: { value: 0 },
        uExposure: { value: 1 },
        uBlend: { value: 0 },
        uCellScale: { value: 0.9 },
        uContrast: { value: 0.36 },
        uSpotStrength: { value: 0.28 },
        uSpotThresh: { value: 0.3 },
        uBoilSpeed: { value: 0.13 },
        uLimbU1: { value: 0.46 },
        uLimbU2: { value: 0.24 },
        uRimStrength: { value: 0.48 },
        uLaneSharpness: { value: 0.48 },
        uHdrGain: { value: 1.6 },
        uSolarWeight: { value: 1 },
      },
      vertexShader: ANALYTIC_STAR_VERT,
      fragmentShader: ANALYTIC_STAR_FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    // Draws in skyScene after starfield (-8) and before clearDepth() so spaceScene bodies always occlude it.
    this.mesh.renderOrder = -6;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  setTexture(tex: THREE.DataTexture): void {
    this.material.uniforms.uGranTex.value = tex;
    this.material.uniforms.uHasGranTex.value = 1;
  }

  setVisible(v: boolean): void {
    this.mesh.visible = v;
  }

  update(
    camPosX: number, camPosY: number, camPosZ: number, camQuat: THREE.Quaternion,
    fovDeg: number, aspect: number,
    starCenterX: number, starCenterY: number, starCenterZ: number, starRadius: number,
    starCls: StarClass, isGiant: boolean,
    coreColor: [number, number, number], coronaColor: [number, number, number],
    seed: number, time: number, exposure: number, blend: number
  ): void {
    const active = blend > 0.001 && starRadius > 0;
    this.mesh.visible = active;
    if (!active) return;

    const u = this.material.uniforms;
    const dx = camPosX - starCenterX, dy = camPosY - starCenterY, dz = camPosZ - starCenterZ;
    const dist = Math.hypot(dx, dy, dz);
    const r = Math.max(1e-3, starRadius);
    // Float64 cancellation-free Citardauq distance term: (R + h)^2 - R^2 = h * (2R + h).
    const h = Math.max(0, dist - r);
    const hR = h / r;
    const cR = (h * (2 * r + h)) / (r * r);
    if (dist > 1e-6) this.toCam.set(dx / dist, dy / dist, dz / dist);
    else this.toCam.set(0, 1, 0);

    // Parallel-transport the previous tangent axis onto the sphere normal to avoid hover spin.
    if (seed !== this.lastSeed) {
      this.lastSeed = seed;
      if (Math.abs(this.toCam.y) < 0.9) this.tanX.set(0, 1, 0);
      else this.tanX.set(1, 0, 0);
    }
    this.tanX.addScaledVector(this.toCam, -this.tanX.dot(this.toCam));
    if (this.tanX.lengthSq() < 1e-8) {
      if (Math.abs(this.toCam.x) < 0.9) this.tanX.set(1, 0, 0);
      else this.tanX.set(0, 0, 1);
      this.tanX.addScaledVector(this.toCam, -this.tanX.dot(this.toCam));
    }
    this.tanX.normalize();
    this.tanY.crossVectors(this.toCam, this.tanX).normalize();

    this.camRight.set(1, 0, 0).applyQuaternion(camQuat);
    this.camUp.set(0, 1, 0).applyQuaternion(camQuat);
    this.camFwd.set(0, 0, -1).applyQuaternion(camQuat);

    u.uCamRight.value.copy(this.camRight);
    u.uCamUp.value.copy(this.camUp);
    u.uCamFwd.value.copy(this.camFwd);
    u.uTanHalfFov.value = Math.tan((fovDeg * Math.PI) / 360);
    u.uAspect.value = aspect;
    u.uStarToCam.value.copy(this.toCam);
    u.uStarHR.value = hR;
    u.uStarCR.value = cR;
    u.uTanX.value.copy(this.tanX);
    u.uTanY.value.copy(this.tanY);

    const preset = getStarSurfacePreset(starCls, isGiant);
    u.uCoreColor.value.setRGB(coreColor[0], coreColor[1], coreColor[2]);
    u.uCoronaColor.value.setRGB(coronaColor[0], coronaColor[1], coronaColor[2]);
    u.uTime.value = time;
    u.uSeed.value = ((seed % 19) + 19) % 19;
    u.uExposure.value = exposure;
    u.uBlend.value = Math.min(1, Math.max(0, blend));
    u.uCellScale.value = 0.9 * (isGiant ? 0.42 : CELL_SCALE_BY_CLASS[starCls]);
    u.uContrast.value = preset.contrast;
    u.uSpotStrength.value = preset.spotStrength;
    u.uSpotThresh.value = preset.spotThresh;
    u.uBoilSpeed.value = preset.boilSpeed;
    u.uLimbU1.value = preset.u1;
    u.uLimbU2.value = preset.u2;
    u.uRimStrength.value = preset.rimStrength;
    u.uLaneSharpness.value = preset.laneSharpness;
    u.uHdrGain.value = preset.hdrGain;
    u.uSolarWeight.value = isGiant ? Math.min(0.65, SOLAR_WEIGHT_BY_CLASS[starCls] + 0.25) : SOLAR_WEIGHT_BY_CLASS[starCls];
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
