import type { Vec3d } from '../types/space';
import {
  GRAV_PLANET_MU_FACTOR, GRAV_STAR_K, LANDING_BRAKE_RATE,
  LANDING_BRAKE_RATIO, LANDING_TOUCHDOWN_V_U, R_STAR_DEFAULT_U,
} from './constants';
import { smoothstep } from './math';

export interface SphereSweepHit {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  t: number;
}

export function createSphereSweepHit(): SphereSweepHit {
  return { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, t: 0 };
}

/**
 * Density-scaled stellar mu so M/G/O classes share ~31-35 s free-fall from 6 R to 1.08 R.
 */
export function computeStarMu(mass: number, radius: number): number {
  const refR = Math.max(1, 1.5 * R_STAR_DEFAULT_U);
  const rSafe = Number.isFinite(radius) && radius > 1 ? radius : refR;
  const rRatio = Math.max(1e-4, rSafe / refR);
  const mSafe = Number.isFinite(mass) && mass > 0 ? mass : 1;
  const density = Math.max(1e-4, mSafe / (rRatio * rRatio * rRatio));
  return GRAV_STAR_K * Math.pow(density, 0.2) * rSafe * rSafe * rSafe;
}

export function computePlanetMu(mass: number): number {
  const mSafe = Number.isFinite(mass) && mass > 0 ? mass : 0;
  return GRAV_PLANET_MU_FACTOR * mSafe;
}

/**
 * Unclamped Newtonian 1/r^2 acceleration inside soiRadius, tapered only across [0.92, 1.0] * soiRadius.
 */
export function evalSoiGravityAccel(
  dist: number, radius: number, mu: number, soiRadius: number
): number {
  if (!Number.isFinite(dist) || !Number.isFinite(mu) || !Number.isFinite(soiRadius)) return 0;
  if (dist <= 1e-4 || mu <= 0 || soiRadius <= 0 || dist >= soiRadius) return 0;
  const rSafe = Number.isFinite(radius) && radius > 0 ? radius : 1;
  const d2 = Math.max(dist * dist, rSafe * rSafe * 0.25);
  const taper = 1 - smoothstep(0.92 * soiRadius, soiRadius, dist);
  return (mu / d2) * taper;
}

/**
 * Inside an SOI, preserve inward radial velocity (vr < 0) undamped so gravity accelerates
 * relentlessly for both drifting and steady cruise while damping tangential and outbound motion.
 */
export function applyRadialDragSplit(
  vx: number, vy: number, vz: number,
  outX: number, outY: number, outZ: number,
  damp: number, inSoi: boolean, out: Vec3d
): void {
  if (!inSoi) {
    out.x = vx * damp;
    out.y = vy * damp;
    out.z = vz * damp;
    return;
  }
  const vr = vx * outX + vy * outY + vz * outZ;
  const vtx = vx - vr * outX;
  const vty = vy - vr * outY;
  const vtz = vz - vr * outZ;
  const radDamp = vr < 0 ? 1.0 : damp;
  out.x = vtx * damp + vr * radDamp * outX;
  out.y = vty * damp + vr * radDamp * outY;
  out.z = vtz * damp + vr * radDamp * outZ;
}

/**
 * Zero-alloc swept segment-sphere entry test (prev -> next vs barrierR) using Citardauq root
 * to avoid catastrophic cancellation and prevent tunneling at 0.99c or during SURGE.
 */
export function sweepSphereBarrier(
  px: number, py: number, pz: number,
  nx: number, ny: number, nz: number,
  cx: number, cy: number, cz: number,
  barrierR: number, out: SphereSweepHit
): boolean {
  const r = Math.max(0, barrierR);
  const r2 = r * r;
  const p0x = px - cx, p0y = py - cy, p0z = pz - cz;
  const p0LenSq = p0x * p0x + p0y * p0y + p0z * p0z;
  if (p0LenSq <= r2) {
    const ok = p0LenSq > 1e-8;
    const inv = ok ? 1 / Math.sqrt(p0LenSq) : 1;
    const onx = ok ? p0x * inv : 0, ony = ok ? p0y * inv : 1, onz = ok ? p0z * inv : 0;
    out.x = cx + onx * r; out.y = cy + ony * r; out.z = cz + onz * r;
    out.nx = onx; out.ny = ony; out.nz = onz; out.t = 0;
    return true;
  }
  const dx = nx - px, dy = ny - py, dz = nz - pz;
  const a = dx * dx + dy * dy + dz * dz;
  if (a < 1e-12) return false;
  const b = p0x * dx + p0y * dy + p0z * dz;
  if (b >= 0) return false;
  const c = p0LenSq - r2;
  const disc = b * b - a * c;
  if (disc < 0) return false;
  const tEntry = c / (-b + Math.sqrt(disc));
  if (tEntry < 0 || tEntry > 1) return false;
  const ex = p0x + dx * tEntry, ey = p0y + dy * tEntry, ez = p0z + dz * tEntry;
  const eLen = Math.hypot(ex, ey, ez) || 1;
  const onx = ex / eLen, ony = ey / eLen, onz = ez / eLen;
  out.x = cx + onx * r; out.y = cy + ony * r; out.z = cz + onz * r;
  out.nx = onx; out.ny = ony; out.nz = onz; out.t = tEntry;
  return true;
}

/**
 * Exact analytic depression angle of a spherical limb at altitude ratio h = alt / R.
 */
export function evalLimbDepressionRad(hRatio: number): number {
  const h = Number.isFinite(hRatio) ? Math.max(0.001, hRatio) : 0.001;
  return -Math.acos(1 / (1 + h));
}

export function applyTerminalRetroBrake(
  vel: Vec3d, alt: number, radius: number,
  nx: number, ny: number, nz: number,
  gx: number, gy: number, gz: number, dt: number
): void {
  const brakeAlt = LANDING_BRAKE_RATIO * radius;
  if (alt >= brakeAlt) return;
  const hBrake = Math.max(0, alt / Math.max(1e-3, brakeAlt));
  const aG = Math.max(0, -(gx * nx + gy * ny + gz * nz));
  const vSafe = Math.sqrt(2 * aG * brakeAlt) * Math.pow(hBrake, 0.75) * 0.5 + LANDING_TOUCHDOWN_V_U;
  const vn = vel.x * nx + vel.y * ny + vel.z * nz;
  if (vn < -vSafe) {
    const dv = (-vSafe - vn) * (1 - Math.exp(-LANDING_BRAKE_RATE * dt));
    vel.x += nx * dv; vel.y += ny * dv; vel.z += nz * dv;
  }
}
