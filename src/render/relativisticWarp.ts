export interface RelativisticWarpState {
  beta: number;
  invGamma: number;
  betaVis: number;
  invGammaVis: number;
  velDirX: number;
  velDirY: number;
  velDirZ: number;
  bhActive: number;
  bhDirX: number;
  bhDirY: number;
  bhDirZ: number;
  cosSkyHalf: number;
  blueShift: number;
  ringStrength: number;
  fovBoostDeg: number;
}

const SQRT3_3_HALF = (3 * Math.sqrt(3)) / 2;
const PHOTON_SPHERE_U = 2 / 3;
const MAX_BETA = 0.99;
const MAX_BETA_VIS = 0.78;
const REL_GATE_LO = 0.10;
const REL_GATE_HI = 0.28;
const FOV_GATE_LO = 0.15;
const FOV_GATE_HI = 0.40;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function createRelativisticWarpState(): RelativisticWarpState {
  return {
    beta: 0, invGamma: 1, betaVis: 0, invGammaVis: 1,
    velDirX: 0, velDirY: 0, velDirZ: -1,
    bhActive: 0, bhDirX: 0, bhDirY: 0, bhDirZ: -1,
    cosSkyHalf: -1, blueShift: 0, ringStrength: 0, fovBoostDeg: 0,
  };
}

export function aberrateDirFwd(
  dx: number, dy: number, dz: number,
  warp: RelativisticWarpState,
  out: { x: number; y: number; z: number }
): number {
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-12) {
    out.x = 0; out.y = 0; out.z = -1;
    return 1;
  }
  const invLen = 1 / Math.sqrt(lenSq);
  const nx = dx * invLen;
  const ny = dy * invLen;
  const nz = dz * invLen;
  const beta = warp.betaVis;
  const ig = warp.invGammaVis;
  if (beta <= 0.001) {
    out.x = nx; out.y = ny; out.z = nz;
    return 1;
  }
  const vx = warp.velDirX, vy = warp.velDirY, vz = warp.velDirZ;
  const cp = nx * vx + ny * vy + nz * vz;
  const denom = Math.max(1e-4, 1 + beta * cp);
  const ax = ((nx - cp * vx) * ig + (cp + beta) * vx) / denom;
  const ay = ((ny - cp * vy) * ig + (cp + beta) * vy) / denom;
  const az = ((nz - cp * vz) * ig + (cp + beta) * vz) / denom;
  const aLenSq = ax * ax + ay * ay + az * az;
  if (aLenSq > 1e-12) {
    const invA = 1 / Math.sqrt(aLenSq);
    out.x = ax * invA; out.y = ay * invA; out.z = az * invA;
  } else {
    out.x = vx; out.y = vy; out.z = vz;
  }
  const obsCp = out.x * vx + out.y * vy + out.z * vz;
  return ig / Math.max(0.08, 1 - beta * obsCp);
}

export function computeRelativisticWarpState(
  velX: number, velY: number, velZ: number,
  speed: number, cruiseMax: number,
  bhDist: number, bhRs: number,
  bhDirX: number, bhDirY: number, bhDirZ: number,
  out: RelativisticWarpState
): RelativisticWarpState {
  const beta = Math.min(MAX_BETA, (Math.max(0, speed) / Math.max(1e-3, cruiseMax)) * MAX_BETA);
  // Zero sky shrinking below 0.10c; exact Lorentz aberration from 0.28c to 0.78c keeps ~11% sky aft.
  const relGate = smoothstep(REL_GATE_LO, REL_GATE_HI, beta);
  const betaVis = Math.min(MAX_BETA_VIS, relGate * beta);
  out.beta = beta;
  out.invGamma = Math.sqrt(Math.max(1e-4, 1 - beta * beta));
  out.betaVis = betaVis;
  out.invGammaVis = Math.sqrt(Math.max(1e-4, 1 - betaVis * betaVis));
  out.fovBoostDeg = 16.0 * smoothstep(FOV_GATE_LO, FOV_GATE_HI, beta) * beta * beta;

  const vLenSq = velX * velX + velY * velY + velZ * velZ;
  if (vLenSq > 1e-12) {
    const invV = 1 / Math.sqrt(vLenSq);
    out.velDirX = velX * invV; out.velDirY = velY * invV; out.velDirZ = velZ * invV;
  } else {
    out.velDirX = 0; out.velDirY = 0; out.velDirZ = -1;
  }

  if (bhRs > 0 && bhDist > 0) {
    out.bhActive = 1;
    const bLenSq = bhDirX * bhDirX + bhDirY * bhDirY + bhDirZ * bhDirZ;
    if (bLenSq > 1e-12) {
      const invB = 1 / Math.sqrt(bLenSq);
      out.bhDirX = bhDirX * invB; out.bhDirY = bhDirY * invB; out.bhDirZ = bhDirZ * invB;
    } else {
      out.bhDirX = 0; out.bhDirY = 0; out.bhDirZ = -1;
    }
    const u = bhRs / bhDist;
    const sinAngle = Math.min(1, SQRT3_3_HALF * u * Math.sqrt(Math.max(0, 1 - u)));
    if (u >= 1.0) {
      out.cosSkyHalf = 1.0;
    } else if (u > PHOTON_SPHERE_U) {
      // Inside the photon sphere (r_s < r < 1.5 r_s), the sky cone contracts to a zenith pinpoint.
      out.cosSkyHalf = Math.sqrt(Math.max(0, 1 - sinAngle * sinAngle));
    } else {
      // Outside the photon sphere, blend smoothly from full sky at r > 8 r_s into the Schwarzschild shadow cone.
      const exactCos = -Math.sqrt(Math.max(0, 1 - sinAngle * sinAngle));
      out.cosSkyHalf = -1.0 + (exactCos + 1.0) * smoothstep(0.08, 0.20, u);
    }
    out.blueShift = smoothstep(0.35, 1.0, u);
    out.ringStrength = smoothstep(0.25, 0.67, u) * (1.0 - smoothstep(0.96, 1.02, u));
  } else {
    out.bhActive = 0; out.bhDirX = 0; out.bhDirY = 0; out.bhDirZ = -1;
    out.cosSkyHalf = -1.0; out.blueShift = 0; out.ringStrength = 0;
  }
  return out;
}

export const RELATIVISTIC_WARP_GLSL = /* glsl */ `
highp vec3 applySRaberration(highp vec3 d, highp vec3 velDir, highp float beta, highp float invGamma) {
  highp float cp = dot(d, velDir);
  highp vec3 dPerp = d - cp * velDir;
  return (dPerp * invGamma + (cp - beta) * velDir) / max(1e-4, 1.0 - beta * cp);
}
highp vec3 applySRaberrationFwd(highp vec3 d, highp vec3 velDir, highp float beta, highp float invGamma) {
  highp float cp = dot(d, velDir);
  highp vec3 dPerp = d - cp * velDir;
  return (dPerp * invGamma + (cp + beta) * velDir) / max(1e-4, 1.0 + beta * cp);
}
vec3 applyDopplerTint(vec3 col, float cp, float betaVis) {
  highp float ig = sqrt(max(1e-4, 1.0 - betaVis * betaVis));
  highp float dFac = ig / max(0.08, 1.0 - betaVis * cp);
  float shift = clamp(log(dFac), -1.0, 1.0);
  if (shift >= 0.0) {
    float s = clamp(shift, 0.0, 1.0);
    return col * mix(vec3(1.0), vec3(0.68, 0.88, 1.24), s) * (1.0 + 0.65 * s);
  }
  float r = min(1.0, -shift * 1.4);
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  // Cross-shift luminance into crimson and preserve visible aft floor above the ACES toe.
  vec3 spectral = mix(col, vec3(luma * 1.35, luma * 0.28, luma * 0.18), r * 0.72);
  vec3 crimsonBoost = vec3(luma * 0.42, luma * 0.05, luma * 0.03) * r;
  return (spectral * mix(vec3(1.0), vec3(1.48, 0.36, 0.22), r) + crimsonBoost) * max(0.55, 1.0 + shift * 0.45);
}
float bhSkyWindowMask(highp vec3 d, highp vec3 bhDir, highp float cosSkyHalf) {
  if (cosSkyHalf <= -0.999) return 1.0;
  if (cosSkyHalf >= 0.999) return 0.0;
  highp float edgeW = max(0.010, 0.035 * (1.0 - max(0.0, cosSkyHalf)));
  return smoothstep(cosSkyHalf - edgeW, cosSkyHalf + edgeW * 0.45, dot(d, -bhDir));
}
float bhPhotonRing(highp vec3 d, highp vec3 bhDir, highp float cosSkyHalf, float ringStrength) {
  if (ringStrength <= 0.001 || cosSkyHalf <= -0.999 || cosSkyHalf >= 0.999) return 0.0;
  highp float dist = abs(dot(d, -bhDir) - cosSkyHalf);
  highp float w = mix(0.016, 0.007, smoothstep(-0.2, 0.9, cosSkyHalf));
  return exp(-(dist * dist) / max(1e-5, w * w)) * ringStrength;
}
highp vec3 remapBhSkyDir(highp vec3 d, highp vec3 bhDir, highp float cosSkyHalf) {
  if (cosSkyHalf <= -0.999) return d;
  highp vec3 z = -bhDir; highp float ca = dot(d, z);
  highp vec3 perp = d - z * ca; highp float pl = length(perp);
  highp float t = clamp((ca - cosSkyHalf) / max(0.002, 1.0 - cosSkyHalf), 0.0, 1.0);
  highp float caOut = -1.0 + 2.0 * t;
  return pl > 1e-4 ? (perp / pl) * sqrt(max(0.0, 1.0 - caOut * caOut)) + z * caOut : z;
}
highp vec3 remapBhSkyDirFwd(highp vec3 d, highp vec3 bhDir, highp float cosSkyHalf) {
  if (cosSkyHalf <= -0.999) return d;
  highp vec3 z = -bhDir; highp float ca = dot(d, z);
  highp vec3 perp = d - z * ca; highp float pl = length(perp);
  highp float caOut = clamp(cosSkyHalf + 0.5 * (ca + 1.0) * (1.0 - cosSkyHalf), -1.0, 1.0);
  return pl > 1e-4 ? (perp / pl) * sqrt(max(0.0, 1.0 - caOut * caOut)) + z * caOut : z;
}
`;
