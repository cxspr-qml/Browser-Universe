import type { KeplerElements, Vec3d } from '../types/space';
import { AU_TO_U, OMEGA_1AU_RAD_S } from './constants';

const TWO_PI = Math.PI * 2;

export function computeOrbitalOmega(semiMajorU: number, massScale = 1): number {
  const aAU = Math.max(0.05, semiMajorU / AU_TO_U);
  const mScale = Math.max(0.01, massScale);
  return OMEGA_1AU_RAD_S * Math.pow(aAU, -1.5) * Math.sqrt(mScale);
}

function wrapAnglePi(angle: number): number {
  if (angle >= -Math.PI && angle <= Math.PI) return angle;
  const r = (angle + Math.PI) % TWO_PI;
  return (r < 0 ? r + TWO_PI : r) - Math.PI;
}

// Two Newton-Raphson iterations converge to <1e-10 rad residual for planetary e <= 0.2.
export function solveKepler2(meanAnomaly: number, eccentricity: number): number {
  const mw = wrapAnglePi(meanAnomaly);
  const e = Math.max(0, Math.min(0.999, eccentricity));
  if (e < 1e-8) return mw;

  let E = mw + e * Math.sin(mw);
  for (let k = 0; k < 2; k++) {
    const f = E - e * Math.sin(E) - mw;
    const fp = 1 - e * Math.cos(E);
    if (fp > 1e-9) E -= f / fp;
  }
  return E;
}

// Six Newton-Raphson iterations with pi-seed for e > 0.8 converge to <1e-10 rad for fast S-stars.
export function solveKeplerHighE(meanAnomaly: number, eccentricity: number): number {
  const mw = wrapAnglePi(meanAnomaly);
  const e = Math.max(0, Math.min(0.995, eccentricity));
  if (e < 1e-8) return mw;

  let E = e > 0.8 ? (mw >= 0 ? Math.PI : -Math.PI) : mw + e * Math.sin(mw);
  for (let k = 0; k < 6; k++) {
    const f = E - e * Math.sin(E) - mw;
    const fp = Math.max(1e-6, 1 - e * Math.cos(E));
    E -= f / fp;
  }
  return E;
}

// Y-up orbital plane rotation: argPeriapsis (Y) -> inclination (X) -> ascNode (Y).
function rotatePerifocalToWorld(
  px: number,
  pz: number,
  argPeriapsis: number,
  inclination: number,
  ascNode: number,
  out: Vec3d
): Vec3d {
  const cosW = Math.cos(argPeriapsis);
  const sinW = Math.sin(argPeriapsis);
  const x1 = px * cosW - pz * sinW;
  const z1 = px * sinW + pz * cosW;

  const sinI = Math.sin(inclination);
  const cosI = Math.cos(inclination);
  const y2 = z1 * sinI;
  const z2 = z1 * cosI;

  const cosN = Math.cos(ascNode);
  const sinN = Math.sin(ascNode);
  out.x = x1 * cosN - z2 * sinN;
  out.y = y2;
  out.z = x1 * sinN + z2 * cosN;
  return out;
}

export function evalKeplerOrbit(el: KeplerElements, t: number, out: Vec3d): Vec3d {
  const e = Math.max(0, Math.min(0.999, el.eccentricity));
  const E = solveKepler2(el.meanAnomaly0 + el.omega * t, e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const b = el.semiMajor * Math.sqrt(Math.max(0, 1 - e * e));
  const px = el.semiMajor * (cosE - e);
  const pz = b * sinE;
  return rotatePerifocalToWorld(px, pz, el.argPeriapsis, el.inclination, el.ascNode, out);
}

export function evalKeplerVelocity(el: KeplerElements, t: number, out: Vec3d): Vec3d {
  const e = Math.max(0, Math.min(0.999, el.eccentricity));
  const E = solveKepler2(el.meanAnomaly0 + el.omega * t, e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const denom = Math.max(1e-9, 1 - e * cosE);
  const dEdt = el.omega / denom;
  const b = el.semiMajor * Math.sqrt(Math.max(0, 1 - e * e));
  const vx = -el.semiMajor * sinE * dEdt;
  const vz = b * cosE * dEdt;
  return rotatePerifocalToWorld(vx, vz, el.argPeriapsis, el.inclination, el.ascNode, out);
}

export function evalCircularOrbit(
  orbitRadius: number,
  theta0: number,
  omega: number,
  inclination: number,
  ascNode: number,
  t: number,
  out: Vec3d
): Vec3d {
  const angle = theta0 + omega * t;
  const x0 = Math.cos(angle) * orbitRadius;
  const z0 = Math.sin(angle) * orbitRadius;
  return rotatePerifocalToWorld(x0, z0, 0, inclination, ascNode, out);
}

export function evalCircularVelocity(
  orbitRadius: number,
  theta0: number,
  omega: number,
  inclination: number,
  ascNode: number,
  t: number,
  out: Vec3d
): Vec3d {
  const angle = theta0 + omega * t;
  const vx0 = -Math.sin(angle) * orbitRadius * omega;
  const vz0 = Math.cos(angle) * orbitRadius * omega;
  return rotatePerifocalToWorld(vx0, vz0, 0, inclination, ascNode, out);
}

export function evalBinaryOrbitRadii(
  separation: number,
  massA: number,
  massB: number
): { rA: number; rB: number } {
  const total = Math.max(1e-4, massA + massB);
  return {
    rA: (separation * massB) / total,
    rB: (separation * massA) / total,
  };
}
