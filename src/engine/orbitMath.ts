import type { CompressedPlacement, Quat } from './types';

export const STICK_DEADZONE = 0.12;
export const STICK_CURVE = 1.8;
export const D_MAX = 1800; // Horizon compression threshold D_comp
export const D_CEILING = 7800;
export const D_COMPRESSION_SCALE = 3600;
export const SECTOR_SIZE = 4000;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function shapeRadialStick(rawX: number, rawY: number, out: { x: number; y: number }): void {
  const len = Math.hypot(rawX, rawY);
  if (len <= STICK_DEADZONE) {
    out.x = 0;
    out.y = 0;
    return;
  }
  const clamped = Math.min(len, 1);
  const normalized = (clamped - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  const curved = Math.pow(normalized, STICK_CURVE);
  const invLen = 1 / len;
  out.x = rawX * invLen * curved;
  out.y = rawY * invLen * curved;
}

export function writeHorizonQuaternion(yaw: number, pitch: number, roll: number, out: Quat): void {
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cx = Math.cos(pitch * 0.5);
  const sx = Math.sin(pitch * 0.5);
  const cz = Math.cos(roll * 0.5);
  const sz = Math.sin(roll * 0.5);

  out.x = cy * sx * cz + sy * cx * sz;
  out.y = sy * cx * cz - cy * sx * sz;
  out.z = cy * cx * sz - sy * sx * cz;
  out.w = cy * cx * cz + sy * sx * sz;
}

export function rotateByInverseQuat(
  vx: number,
  vy: number,
  vz: number,
  q: Quat,
  out: { x: number; y: number; z: number }
): void {
  const qx = -q.x;
  const qy = -q.y;
  const qz = -q.z;
  const qw = q.w;
  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;
  out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}

export function stepSpring(
  value: number,
  velocity: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
  out: { value: number; velocity: number }
): void {
  const accel = (target - value) * stiffness - velocity * damping;
  const nextVel = velocity + accel * dt;
  out.value = value + nextVel * dt;
  out.velocity = nextVel;
}

export function compressPlacement(
  bodyX: number,
  bodyY: number,
  bodyZ: number,
  bodyRadius: number,
  shipX: number,
  shipY: number,
  shipZ: number,
  out: CompressedPlacement
): void {
  const dx = bodyX - shipX;
  const dy = bodyY - shipY;
  const dz = bodyZ - shipZ;
  const trueDist = Math.hypot(dx, dy, dz);
  out.trueDistance = trueDist;

  if (trueDist <= 0.0001) {
    out.relX = 0;
    out.relY = 0;
    out.relZ = 0;
    out.renderDistance = 0;
    out.renderRadius = bodyRadius;
    return;
  }

  if (trueDist <= D_MAX) {
    out.relX = dx;
    out.relY = dy;
    out.relZ = dz;
    out.renderDistance = trueDist;
    out.renderRadius = bodyRadius;
    return;
  }

  const excess = trueDist - D_MAX;
  const dRender = D_MAX + (D_CEILING - D_MAX) * (1 - Math.exp(-excess / D_COMPRESSION_SCALE));
  const scale = dRender / trueDist;
  out.relX = dx * scale;
  out.relY = dy * scale;
  out.relZ = dz * scale;
  out.renderDistance = dRender;
  out.renderRadius = bodyRadius * scale;
}

export function computeSectorCoords(
  posX: number,
  posY: number,
  posZ: number
): { sx: number; sy: number; sz: number } {
  return {
    sx: Math.floor(posX / SECTOR_SIZE),
    sy: Math.floor(posY / SECTOR_SIZE),
    sz: Math.floor(posZ / SECTOR_SIZE),
  };
}
