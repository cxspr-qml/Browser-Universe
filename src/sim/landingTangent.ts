import type { Quat, Vec3d } from '../types/space';
import { smoothstep } from './math';

export const SKIM_PITCH_MIN_RAD = (-22 * Math.PI) / 180;
export const SKIM_PITCH_MAX_RAD = (40 * Math.PI) / 180;
export const SKIM_AVOID_PITCH_RAD = (11 * Math.PI) / 180;
export const SKIM_MAX_BANK_RAD = (20 * Math.PI) / 180;
export const STELLAR_CLAMP_H = 2.0;
export const STELLAR_CUSHION_H = 0.15;

const LEAD_MIN_MOVE = 4;
const LEAD_REF_SKIM = 40;
const STELLAR_SPEED_SLOPE = 0.25;
const STELLAR_V_FLOOR = 0.002;
const STELLAR_V_CAP = 2.5;

const _fwd0: Vec3d = { x: 0, y: 0, z: -1 };
const _right0: Vec3d = { x: 1, y: 0, z: 0 };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeQuat(q: Quat): void {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len > 1e-8) {
    const inv = 1 / len;
    q.x *= inv; q.y *= inv; q.z *= inv; q.w *= inv;
  } else {
    q.x = 0; q.y = 0; q.z = 0; q.w = 1;
  }
}

function writeQuatFromBasis(
  rx: number, ry: number, rz: number,
  ux: number, uy: number, uz: number,
  fx: number, fy: number, fz: number,
  out: Quat
): void {
  // Right-handed basis columns: +X = right, +Y = up, +Z = -forward.
  const m00 = rx, m01 = ux, m02 = -fx, m10 = ry, m11 = uy, m12 = -fy, m20 = rz, m21 = uz, m22 = -fz;
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    out.w = 0.25 * s; out.x = (m21 - m12) / s; out.y = (m02 - m20) / s; out.z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + m00 - m11 - m22)) * 2;
    out.w = (m21 - m12) / s; out.x = 0.25 * s; out.y = (m01 + m10) / s; out.z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + m11 - m00 - m22)) * 2;
    out.w = (m02 - m20) / s; out.x = (m01 + m10) / s; out.y = 0.25 * s; out.z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + m22 - m00 - m11)) * 2;
    out.w = (m10 - m01) / s; out.x = (m02 + m20) / s; out.y = (m12 + m21) / s; out.z = 0.25 * s;
  }
  normalizeQuat(out);
}

/**
 * Parallel-transports ship forward onto the local tangent plane orthogonal to unit normal n.
 * Right-handed frame: outRight = +X, n = +Y, -outFwd = +Z. Handles pole/antipodal states safely.
 */
export function buildTangentFrame(
  q: Quat, nx: number, ny: number, nz: number, outFwd: Vec3d, outRight: Vec3d
): void {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  const fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y));
  const fDotN = fx * nx + fy * ny + fz * nz;
  let tx = fx - nx * fDotN, ty = fy - ny * fDotN, tz = fz - nz * fDotN;
  let tLen = Math.hypot(tx, ty, tz);

  if (tLen < 1e-4) {
    const rx = 1 - 2 * (y * y + z * z), ry = 2 * (x * y + w * z), rz = 2 * (x * z - w * y);
    const rDotN = rx * nx + ry * ny + rz * nz;
    let bx = rx - nx * rDotN, by = ry - ny * rDotN, bz = rz - nz * rDotN;
    let bLen = Math.hypot(bx, by, bz);
    if (bLen < 1e-4) {
      const ax = Math.abs(nx) < 0.85 ? 1 : 0, az = 1 - ax, aDotN = ax * nx + az * nz;
      bx = ax - nx * aDotN; by = -ny * aDotN; bz = az - nz * aDotN;
      bLen = Math.hypot(bx, by, bz) || 1;
    }
    const invB = 1 / bLen; bx *= invB; by *= invB; bz *= invB;
    tx = ny * bz - nz * by; ty = nz * bx - nx * bz; tz = nx * by - ny * bx;
    tLen = Math.hypot(tx, ty, tz) || 1;
  }

  const invT = 1 / tLen;
  outFwd.x = tx * invT; outFwd.y = ty * invT; outFwd.z = tz * invT;
  const ox = outFwd.y * nz - outFwd.z * ny, oy = outFwd.z * nx - outFwd.x * nz, oz = outFwd.x * ny - outFwd.y * nx;
  const invO = 1 / (Math.hypot(ox, oy, oz) || 1);
  outRight.x = ox * invO; outRight.y = oy * invO; outRight.z = oz * invO;
}

/**
 * Yaws strictly around +Y = surfaceNormal and clamps pitch relative to the local horizon.
 * Returns the clamped local-horizon pitch angle (radians).
 */
export function applyLocalTangentYawPitch(
  q: Quat, nx: number, ny: number, nz: number,
  dYaw: number, dPitch: number, pitchMinRad: number, pitchMaxRad: number
): number {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  const rawFx = -2 * (x * z + w * y), rawFy = -2 * (y * z - w * x), rawFz = -(1 - 2 * (x * x + y * y));
  const curPitch = Math.asin(clamp(rawFx * nx + rawFy * ny + rawFz * nz, -1, 1));

  buildTangentFrame(q, nx, ny, nz, _fwd0, _right0);
  // Match writeHorizonQuaternion sign convention: positive dYaw turns left (-right0).
  const cy = Math.cos(dYaw), sy = Math.sin(dYaw);
  const fhx = _fwd0.x * cy - _right0.x * sy, fhy = _fwd0.y * cy - _right0.y * sy, fhz = _fwd0.z * cy - _right0.z * sy;
  const rhx = _right0.x * cy + _fwd0.x * sy, rhy = _right0.y * cy + _fwd0.y * sy, rhz = _right0.z * cy + _fwd0.z * sy;

  const nextPitch = clamp(curPitch + dPitch, pitchMinRad, Math.max(pitchMinRad, pitchMaxRad));
  const cp = Math.cos(nextPitch), sp = Math.sin(nextPitch);
  writeQuatFromBasis(
    rhx, rhy, rhz,
    nx * cp - fhx * sp, ny * cp - fhy * sp, nz * cp - fhz * sp,
    fhx * cp + nx * sp, fhy * cp + ny * sp, fhz * cp + nz * sp, q
  );
  return nextPitch;
}

/**
 * Rolls around local forward axis to match writeHorizonQuaternion sign convention
 * (negative bankRad dips the right wing when steering right).
 */
export function applyTangentBank(q: Quat, nx: number, ny: number, nz: number, bankRad: number): void {
  if (Math.abs(bankRad) < 1e-6) return;
  const x = q.x, y = q.y, z = q.z, w = q.w;
  let fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y));
  const fLen = Math.hypot(fx, fy, fz);
  if (fLen < 1e-6) {
    buildTangentFrame(q, nx, ny, nz, _fwd0, _right0);
    fx = _fwd0.x; fy = _fwd0.y; fz = _fwd0.z;
  } else {
    const inv = 1 / fLen; fx *= inv; fy *= inv; fz *= inv;
  }
  const hb = bankRad * 0.5, sb = Math.sin(hb), cb = Math.cos(hb);
  const bx = -fx * sb, by = -fy * sb, bz = -fz * sb;
  q.x = cb * x + bx * w + by * z - bz * y;
  q.y = cb * y - bx * z + by * w + bz * x;
  q.z = cb * z + bx * y - by * x + bz * w;
  q.w = cb * w - bx * x - by * y - bz * z;
  normalizeQuat(q);
}

/**
 * Gain for joystick lead-camera panning: 0 when parked/crawling or landed, 1 in orbital flight.
 */
export function computeSurfaceLeadGain(speed: number, wSkim: number, wLanded: number): number {
  const safeSpd = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  const skim = clamp(Number.isFinite(wSkim) ? wSkim : 0, 0, 1);
  const landed = clamp(Number.isFinite(wLanded) ? wLanded : 0, 0, 1);
  return smoothstep(LEAD_MIN_MOVE, LEAD_REF_SKIM, safeSpd) * (1 + (0.25 - 1) * skim) * (1 - landed);
}

/**
 * Inward-only logarithmic stellar approach speed clamp for altitude ratio h = d / R_star - 1.
 */
export function computeStellarApproachMaxSpeed(starRadius: number, hRatio: number): number {
  const safeR = Number.isFinite(starRadius) ? Math.max(0, starRadius) : 0;
  const h = Number.isFinite(hRatio) ? Math.max(0, hRatio) : 0;
  return safeR * clamp(STELLAR_SPEED_SLOPE * h, STELLAR_V_FLOOR, STELLAR_V_CAP);
}

/**
 * Inward-only radial velocity clamp near a star (h < 2.0); leaves tangential & outbound untouched.
 */
export function clampInwardStellarVel(
  vel: Vec3d, rx: number, ry: number, rz: number, starRadius: number, floorU: number
): void {
  const d = Math.hypot(rx, ry, rz), h = d / starRadius - 1;
  if (h >= STELLAR_CLAMP_H || d <= 1e-3) return;
  const ox = rx / d, oy = ry / d, oz = rz / d;
  const csh = h < STELLAR_CUSHION_H ? 0.2 + 0.8 * smoothstep(floorU / starRadius, STELLAR_CUSHION_H, h) : 1;
  const vMax = computeStellarApproachMaxSpeed(starRadius, Math.max(0, h)) * csh;
  const vn = vel.x * ox + vel.y * oy + vel.z * oz;
  if (vn < -vMax) {
    const e = -vMax - vn;
    vel.x += ox * e; vel.y += oy * e; vel.z += oz * e;
  }
}
