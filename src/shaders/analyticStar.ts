import * as THREE from 'three';
import type { StarClass } from '../types/space';
import { getStarSurfacePreset, STAR_SHARED_GLSL } from './starSurface';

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
precision highp float;

uniform highp vec3 uStarToCam, uTanX, uTanY;
uniform highp float uStarHR, uStarCR;
uniform sampler2D uGranTex;
uniform float uHasGranTex, uTime, uSeed, uExposure, uBlend;
uniform vec3 uCoreColor, uCoronaColor, uClaretScale;
uniform float uCellScale, uContrast, uSpotStrength, uSpotThresh, uBoilSpeed;
uniform float uLimbU1, uLimbU2, uRimStrength, uLaneSharpness, uHdrGain, uSolarWeight;

varying highp vec3 vWorldRay;

${STAR_SHARED_GLSL}

void main() {
  highp vec3 d = normalize(vWorldRay);
  highp float cosTheta = dot(uStarToCam, d);
  highp float k = 1.0 + uStarHR;
  highp float sqrtCR = sqrt(max(0.0, uStarCR));
  highp float sinLimb = 1.0 / max(1.0001, k);
  highp float cosLimb = -sqrtCR / max(1.0001, k);
  // Positive strictly inside the forward star disc; negative outside and behind camera.
  highp float limbSigned = cosLimb - cosTheta;
  highp float aa = max(1e-6, fwidth(limbSigned) * 1.15);
  highp float discAlpha = smoothstep(-aa, aa, limbSigned);

  // Clamp bR to the horizon tangent for Citardauq hit stability inside the outer AA skirt.
  highp float bR = min(cosTheta * k, -sqrtCR);
  highp float tNearR = uStarCR / max(1e-8, -bR + sqrt(max(0.0, bR * bR - uStarCR)));
  highp vec3 q = uStarToCam * uStarHR + d * tNearR;
  highp vec3 n = normalize(uStarToCam + q);
  highp float mu = max(0.0, dot(n, -d));

  // Gentle axial rotation in object space avoids static textures during long close hovers.
  highp float ang = uTime * 0.008;
  highp float ca = cos(ang);
  highp float sa = sin(ang);
  highp vec3 pRot = vec3(n.x * ca + n.z * sa, n.y, -n.x * sa + n.z * ca);
  highp float fw = max(fwidth(pRot.x), max(fwidth(pRot.y), fwidth(pRot.z)));
  highp float t = uTime * uBoilSpeed;
  highp float granFreq = 34.0 * max(0.35, uCellScale);

  highp vec4 ph = evalPhotosphere(
    pRot, fw, t, uSeed, 3.4, granFreq, uContrast, uSpotStrength, uSpotThresh, uLaneSharpness, 0.56
  );
  highp float heat = ph.x;
  highp float spotAtten = ph.y;
  highp float brightPt = ph.z;
  highp float penumbra = ph.w;

  highp vec3 laneCol = mix(uCoronaColor * 0.38, vec3(0.28, 0.06, 0.01), uSolarWeight);
  highp vec3 midCol = mix(uCoronaColor, uCoreColor, 0.72);
  highp vec3 hotCol = mix(uCoreColor, vec3(1.0, 0.99, 0.95), 0.46);
  highp vec3 plasma = mix(laneCol, midCol, smoothstep(0.08, 0.52, heat));
  plasma = mix(plasma, hotCol, smoothstep(0.50, 0.92, heat));
  plasma = mix(plasma, uCoronaColor * 0.50, clamp(penumbra * 0.55, 0.0, 0.55));
  plasma += mix(uCoreColor, vec3(1.0, 0.98, 0.88), 0.62) * brightPt * 0.92;

  highp vec3 limb = claretLimbRgb(mu, uLimbU1, uLimbU2, uClaretScale);
  highp float om = 1.0 - mu;
  highp float rim = om * om * om * om;
  highp float cellMod = mix(0.54, 1.28, heat);
  highp vec3 hdr = plasma * cellMod * spotAtten * limb * uHdrGain;

  // Close-range Type-II spicule streaks & chromospheric limb Fresnel (d < 1.3 * R_star),
  // tapered below h/R = 0.05 so 1.001R skimming stays a clean boiling plain without rim spikes.
  highp float closeFactor = 1.0 - smoothstep(0.0, 0.30, uStarHR);
  highp float skimCalm = smoothstep(0.0015, 0.05, uStarHR);
  highp vec3 rayPerp = d - uStarToCam * cosTheta;
  highp float rpLen = max(1e-5, length(rayPerp));
  highp vec2 rimDir = vec2(dot(rayPerp, uTanX), dot(rayPerp, uTanY)) / rpLen;
  highp float spN1 = starNoised(vec3(rimDir * 24.0, uTime * 1.45 + uSeed)).x;
  highp float spN2 = starNoised(vec3(rimDir * 52.0, -uTime * 2.15 + uSeed * 0.61)).x;
  highp float spicule = pow(max(0.0, spN1 * 0.55 + spN2 * 0.45), 2.4);

  // Inner grazing chromosphere boost.
  hdr += uCoronaColor * rim * (uRimStrength * 2.1 + closeFactor * (0.45 + 0.75 * skimCalm + 2.4 * spicule * skimCalm));

  // Outer spicule crown jets just past the geometric limb (zero discard, zero spikes at close range).
  highp float angLimb = acos(clamp(cosLimb, -1.0, 1.0));
  highp float angRay = acos(clamp(cosTheta, -1.0, 1.0));
  highp float outAngle = max(0.0, angLimb - angRay);
  highp float jetReach = (0.014 + 0.048 * spicule) * max(0.18, sinLimb) * (0.35 + 1.65 * closeFactor * skimCalm);
  highp float jetFade = (1.0 - smoothstep(0.0, max(1e-4, jetReach), outAngle)) * (1.0 - discAlpha);
  jetFade *= jetFade;
  highp float haloAlpha = jetFade * (0.28 + 0.72 * spicule) * (0.35 + 0.65 * closeFactor * skimCalm);

  // Farther diffraction shimmer stays suppressed at close range.
  highp float spikeFade = smoothstep(0.35, 1.4, uStarHR);
  highp float spikeAxis = pow(max(0.0, 1.0 - min(abs(rimDir.x), abs(rimDir.y)) * 18.0), 4.0);
  highp float spike = spikeAxis * spikeFade * exp(-outAngle * 14.0) * (1.0 - discAlpha) * 0.14;

  highp vec3 rimHdr = mix(uCoronaColor, uCoreColor, 0.25 + 0.35 * spicule) * (haloAlpha * 3.8 + spike * 2.2);
  highp vec3 totalHdr = mix(rimHdr, hdr, discAlpha);
  highp float alpha = clamp(max(discAlpha, max(haloAlpha, spike)), 0.0, 1.0) * clamp(uBlend, 0.0, 1.0);

  highp vec3 mapped = agxMinimal(totalHdr * max(0.85, uExposure));
  mapped += (starIgn(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(mapped, 0.0, 1.0), alpha);
}
`;

const CELL_SCALE_BY_CLASS: Record<StarClass, number> = { O: 0.62, B: 0.62, A: 0.68, F: 0.95, G: 1.0, K: 1.18, M: 1.28 };
const SOLAR_WEIGHT_BY_CLASS: Record<StarClass, number> = { O: 0.0, B: 0.0, A: 0.05, F: 0.72, G: 1.0, K: 0.42, M: 0.16 };
const CLARET_RGB_SCALE = [0.76, 1.0, 1.28] as const;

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
        uClaretScale: { value: new THREE.Vector3(CLARET_RGB_SCALE[0], CLARET_RGB_SCALE[1], CLARET_RGB_SCALE[2]) },
        uTime: { value: 0 },
        uSeed: { value: 0 },
        uExposure: { value: 1 },
        uBlend: { value: 0 },
        uCellScale: { value: 0.9 },
        uContrast: { value: 0.56 },
        uSpotStrength: { value: 0.34 },
        uSpotThresh: { value: 0.3 },
        uBoilSpeed: { value: 0.14 },
        uLimbU1: { value: 0.56 },
        uLimbU2: { value: 0.24 },
        uRimStrength: { value: 0.80 },
        uLaneSharpness: { value: 0.66 },
        uHdrGain: { value: 8.2 },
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
    u.uCellScale.value = isGiant ? 0.36 : CELL_SCALE_BY_CLASS[starCls];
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
