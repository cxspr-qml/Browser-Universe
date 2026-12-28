export interface RelativisticWarpState {
  beta: number;
  invGamma: number;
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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function createRelativisticWarpState(): RelativisticWarpState {
  return {
    beta: 0, invGamma: 1, velDirX: 0, velDirY: 0, velDirZ: -1,
    bhActive: 0, bhDirX: 0, bhDirY: 0, bhDirZ: -1,
    cosSkyHalf: -1, blueShift: 0, ringStrength: 0, fovBoostDeg: 0,
  };
}

export function computeRelativisticWarpState(
  velX: number, velY: number, velZ: number,
  speed: number, cruiseMax: number,
  bhDist: number, bhRs: number,
  bhDirX: number, bhDirY: number, bhDirZ: number,
  out: RelativisticWarpState
): RelativisticWarpState {
  const beta = Math.min(MAX_BETA, (Math.max(0, speed) / Math.max(1e-3, cruiseMax)) * MAX_BETA);
  out.beta = beta;
  out.invGamma = Math.sqrt(Math.max(1e-4, 1 - beta * beta));
  out.fovBoostDeg = 16.0 * beta * beta;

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
vec3 applyDopplerTint(vec3 col, float cp, float beta) {
  highp float ig = sqrt(max(1e-4, 1.0 - beta * beta));
  highp float dFac = ig / max(0.08, 1.0 - beta * cp);
  float shift = clamp(log(dFac) * 0.28, -0.38, 0.42);
  vec3 tint = shift >= 0.0
    ? mix(vec3(1.0), vec3(0.70, 0.88, 1.18), shift)
    : mix(vec3(1.0), vec3(1.18, 0.78, 0.52), -shift);
  return col * tint * (1.0 + shift * 0.24);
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
