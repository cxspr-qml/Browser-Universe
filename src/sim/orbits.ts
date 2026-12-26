import type { Vec3d } from './types';

export const KEPLER_K = 18500; // Gives smooth visible angular drift across 30-90s flights

export function computeOrbitalOmega(semiMajor: number, massScale = 1): number {
  const a = Math.max(1000, semiMajor);
  return (KEPLER_K * Math.sqrt(massScale)) / Math.pow(a, 1.5);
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
  const sinI = Math.sin(inclination);
  const cosI = Math.cos(inclination);
  const y1 = z0 * sinI;
  const z1 = z0 * cosI;
  const cosN = Math.cos(ascNode);
  const sinN = Math.sin(ascNode);
  out.x = x0 * cosN - z1 * sinN;
  out.y = y1;
  out.z = x0 * sinN + z1 * cosN;
  return out;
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
  const sinI = Math.sin(inclination);
  const cosI = Math.cos(inclination);
  const vy1 = vz0 * sinI;
  const vz1 = vz0 * cosI;
  const cosN = Math.cos(ascNode);
  const sinN = Math.sin(ascNode);
  out.x = vx0 * cosN - vz1 * sinN;
  out.y = vy1;
  out.z = vx0 * sinN + vz1 * cosN;
  return out;
}

export function evalBinaryOrbitRadii(
  separation: number,
  massA: number,
  massB: number
): { rA: number; rB: number } {
  const total = Math.max(0.0001, massA + massB);
  return {
    rA: (separation * massB) / total,
    rB: (separation * massA) / total,
  };
}
