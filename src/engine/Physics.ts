import {
  D_CEILING,
  D_COMPRESSION_SCALE,
  D_MAX,
  SECTOR_SIZE,
  STICK_CURVE,
  STICK_DEADZONE,
  compressPlacement,
  computeSectorCoords,
  rotateByInverseQuat,
  shapeRadialStick,
  smoothstep,
  stepSpring,
  writeHorizonQuaternion,
} from './orbitMath';
import type { BlackHoleDef, ControlInput, PlanetDef, RogueAsteroidDef, ShipState, StarDef } from './types';

export {
  D_CEILING, D_COMPRESSION_SCALE, D_MAX, SECTOR_SIZE,
  STICK_CURVE, STICK_DEADZONE, compressPlacement, computeSectorCoords,
  shapeRadialStick, smoothstep, writeHorizonQuaternion,
};

export const V_SURFACE = 12;
export const V_CRUISE = 64;
export const RAMP_ALTITUDE = 160;
export const BRAKE_ALTITUDE = 80;
export const TAKEOFF_FLOOR = 6;
export const DRAG_ENGINE_ON = 0.55;
export const DRAG_ENGINE_OFF = 0.16;
export const MAX_PITCH_RAD = (78 * Math.PI) / 180;
export const MAX_BANK_RAD = (18 * Math.PI) / 180;
export const MAX_LEAD_YAW_RAD = (7.5 * Math.PI) / 180;
export const MAX_LEAD_PITCH_RAD = (5.0 * Math.PI) / 180;
export const YAW_RATE = 1.25;
export const PITCH_RATE = 1.05;
export const CUSHION_RATIO = 1.12;
export const GRAV_MU_FACTOR = 0.35;
export const MAX_GRAV_ACCEL = 14;
export const SHIP_RADIUS = 2.4;

export function createInitialShipState(): ShipState {
  const state: ShipState = {
    posX: 0, posY: 0, posZ: 0,
    velX: 0, velY: 0, velZ: 0,
    yaw: 0, pitch: 0,
    bankAngle: 0, bankVel: 0,
    leadYaw: 0, leadYawVel: 0,
    leadPitch: 0, leadPitchVel: 0,
    quat: { x: 0, y: 0, z: 0, w: 1 },
    speed: 0, targetSpeed: V_CRUISE, throttleBlend: 0, totalTravel: 0,
    gravPullX: 0, gravPullY: 0, gravPullZ: 0, gravMag: 0,
    gravLocalX: 0, gravLocalY: 0, gravLocalZ: 0,
    nearestName: 'VESPERA', nearestDistance: 1328, nearestSurfaceDist: 1300,
    cushionActive: false, engineOn: false,
    joltTime: 0, joltAmp: 0,
    starLightDirX: -0.46, starLightDirY: 0.13, starLightDirZ: -0.88,
    starLightR: 0.73, starLightG: 0.84, starLightB: 1.0, starClass: 'B',
  };
  writeHorizonQuaternion(0, 0, 0, state.quat);
  return state;
}

const _stick = { x: 0, y: 0 };
const _spring = { value: 0, velocity: 0 };
const _localVec = { x: 0, y: 0, z: 0 };

function computeBodyGravity(
  dx: number, dy: number, dz: number, radius: number, muScale = 1
): { ax: number; ay: number; az: number } {
  const distSq = dx * dx + dy * dy + dz * dz;
  const dist = Math.sqrt(distSq);
  if (dist <= 0.001) return { ax: 0, ay: 0, az: 0 };
  const mu = GRAV_MU_FACTOR * radius * radius * radius * muScale;
  const rawAccel = Math.min(MAX_GRAV_ACCEL, mu / (distSq + radius * radius * 0.25));
  const inv = 1 / dist;
  return { ax: dx * inv * rawAccel, ay: dy * inv * rawAccel, az: dz * inv * rawAccel };
}

export function computeTargetCruiseSpeed(nearestAltitude: number): number {
  const t = smoothstep(0, RAMP_ALTITUDE, Math.max(0, nearestAltitude));
  return V_SURFACE + (V_CRUISE - V_SURFACE) * t;
}

export function stepShipPhysics(
  state: ShipState,
  input: ControlInput,
  planets: readonly PlanetDef[],
  stars: readonly StarDef[],
  blackHoles: readonly BlackHoleDef[],
  rogueAsteroids: readonly RogueAsteroidDef[],
  rawDt: number
): void {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (dt <= 0) return;

  shapeRadialStick(input.stickX, input.stickY, _stick);
  state.engineOn = input.engineOn;

  if (state.joltTime > 0) state.joltTime = Math.max(0, state.joltTime - dt);

  state.yaw -= _stick.x * YAW_RATE * dt;
  state.pitch = Math.max(-MAX_PITCH_RAD, Math.min(MAX_PITCH_RAD, state.pitch + _stick.y * PITCH_RATE * dt));

  stepSpring(state.bankAngle, state.bankVel, -_stick.x * MAX_BANK_RAD, 52, 11.5, dt, _spring);
  state.bankAngle = Math.max(-MAX_BANK_RAD, Math.min(MAX_BANK_RAD, _spring.value));
  state.bankVel = _spring.velocity;

  stepSpring(state.leadYaw, state.leadYawVel, -_stick.x * MAX_LEAD_YAW_RAD, 44, 10.5, dt, _spring);
  state.leadYaw = _spring.value;
  state.leadYawVel = _spring.velocity;

  stepSpring(state.leadPitch, state.leadPitchVel, _stick.y * MAX_LEAD_PITCH_RAD, 44, 10.5, dt, _spring);
  state.leadPitch = _spring.value;
  state.leadPitchVel = _spring.velocity;

  writeHorizonQuaternion(state.yaw, state.pitch, state.bankAngle, state.quat);

  const cosPitch = Math.cos(state.pitch);
  const fwdX = -Math.sin(state.yaw) * cosPitch;
  const fwdY = Math.sin(state.pitch);
  const fwdZ = -Math.cos(state.yaw) * cosPitch;

  // Gather gravity & nearest body / nearest star light
  let gx = 0; let gy = 0; let gz = 0;
  let nearestName = 'DEEP SPACE';
  let nearestDist = Number.POSITIVE_INFINITY;
  let nearestSurf = Number.POSITIVE_INFINITY;
  let nearestStarDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < planets.length; i++) {
    const p = planets[i];
    const dx = p.position.x - state.posX;
    const dy = p.position.y - state.posY;
    const dz = p.position.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - p.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = p.name; }
    if (dist < p.soiRadius) {
      const g = computeBodyGravity(dx, dy, dz, p.radius, 1);
      gx += g.ax; gy += g.ay; gz += g.az;
    }
  }

  for (let i = 0; i < stars.length; i++) {
    const st = stars[i];
    const dx = st.position.x - state.posX;
    const dy = st.position.y - state.posY;
    const dz = st.position.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - st.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = st.name; }
    if (dist < nearestStarDist && dist > 0.001) {
      nearestStarDist = dist;
      const inv = 1 / dist;
      state.starLightDirX = dx * inv;
      state.starLightDirY = dy * inv;
      state.starLightDirZ = dz * inv;
      state.starLightR = st.lightColor[0];
      state.starLightG = st.lightColor[1];
      state.starLightB = st.lightColor[2];
      state.starClass = st.cls;
    }
    if (dist < 1400) {
      const g = computeBodyGravity(dx, dy, dz, st.radius, 1.1);
      gx += g.ax; gy += g.ay; gz += g.az;
    }
  }

  for (let i = 0; i < blackHoles.length; i++) {
    const bh = blackHoles[i];
    const dx = bh.position.x - state.posX;
    const dy = bh.position.y - state.posY;
    const dz = bh.position.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - bh.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = bh.name; }
    if (dist < 1600) {
      const g = computeBodyGravity(dx, dy, dz, bh.radius * 2.8, 1.6);
      gx += g.ax; gy += g.ay; gz += g.az;
    }
  }

  // Clamp total gravity acceleration to 14 u/s²
  const rawGMag = Math.hypot(gx, gy, gz);
  if (rawGMag > MAX_GRAV_ACCEL) {
    const s = MAX_GRAV_ACCEL / rawGMag;
    gx *= s; gy *= s; gz *= s;
  }

  // Altitude-ramped cruise velocity & gentle approach braking below 80 u
  const altitude = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : RAMP_ALTITUDE;
  const targetSpd = computeTargetCruiseSpeed(altitude);
  state.targetSpeed = targetSpd;
  const targetThrottle = input.engineOn ? 1 : 0;
  state.throttleBlend += (targetThrottle - state.throttleBlend) * (1 - Math.exp(-5.0 * dt));

  const drag = input.engineOn ? DRAG_ENGINE_ON : DRAG_ENGINE_OFF;
  const dampFactor = Math.exp(-drag * dt);
  const thrustGain = input.engineOn ? 1 - dampFactor : 0;

  state.velX = state.velX * dampFactor + fwdX * targetSpd * thrustGain + gx * dt;
  state.velY = state.velY * dampFactor + fwdY * targetSpd * thrustGain + gy * dt;
  state.velZ = state.velZ * dampFactor + fwdZ * targetSpd * thrustGain + gz * dt;

  // Approach braking below 80 u altitude when closing in fast
  if (altitude < BRAKE_ALTITUDE && input.engineOn) {
    const brakeT = 1 - altitude / BRAKE_ALTITUDE;
    const brakeDamp = Math.exp(-brakeT * 1.15 * dt);
    state.velX *= brakeDamp; state.velY *= brakeDamp; state.velZ *= brakeDamp;
  }

  // Takeoff speed floor of 6 u/s when engine is on so ship never stalls in a gas-giant well
  if (input.engineOn) {
    const fwdDot = state.velX * fwdX + state.velY * fwdY + state.velZ * fwdZ;
    if (fwdDot < TAKEOFF_FLOOR) {
      const boost = TAKEOFF_FLOOR - fwdDot;
      state.velX += fwdX * boost; state.velY += fwdY * boost; state.velZ += fwdZ * boost;
    }
  }

  const prevX = state.posX; const prevY = state.posY; const prevZ = state.posZ;
  state.posX += state.velX * dt;
  state.posY += state.velY * dt;
  state.posZ += state.velZ * dt;

  // Soft hover cushion at 1.12 * R (planets & stars)
  let cushionActive = false;
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i];
    const minDist = p.radius * CUSHION_RATIO;
    const rx = state.posX - p.position.x;
    const ry = state.posY - p.position.y;
    const rz = state.posZ - p.position.z;
    const dist = Math.hypot(rx, ry, rz);
    if (dist < minDist) {
      cushionActive = true;
      const inv = dist > 0.0001 ? 1 / dist : 0;
      const nx = dist > 0.0001 ? rx * inv : 0;
      const ny = dist > 0.0001 ? ry * inv : 1;
      const nz = dist > 0.0001 ? rz * inv : 0;
      state.posX = p.position.x + nx * minDist;
      state.posY = p.position.y + ny * minDist;
      state.posZ = p.position.z + nz * minDist;
      const vn = state.velX * nx + state.velY * ny + state.velZ * nz;
      if (vn < 0) {
        state.velX -= nx * vn * 1.18;
        state.velY -= ny * vn * 1.18;
        state.velZ -= nz * vn * 1.18;
      }
      if (minDist - p.radius < nearestSurf) { nearestSurf = minDist - p.radius; nearestDist = minDist; nearestName = p.name; }
    }
  }

  // Soft asteroid bounce (restitution 0.35 + brief 0.25s micro-jolt, zero spin-out)
  for (let i = 0; i < rogueAsteroids.length; i++) {
    const a = rogueAsteroids[i];
    const minDist = a.radius + SHIP_RADIUS;
    const rx = state.posX - a.x;
    const ry = state.posY - a.y;
    const rz = state.posZ - a.z;
    const dSq = rx * rx + ry * ry + rz * rz;
    if (dSq < minDist * minDist && dSq > 0.0001) {
      const d = Math.sqrt(dSq);
      const nx = rx / d; const ny = ry / d; const nz = rz / d;
      state.posX = a.x + nx * minDist;
      state.posY = a.y + ny * minDist;
      state.posZ = a.z + nz * minDist;
      const vn = state.velX * nx + state.velY * ny + state.velZ * nz;
      if (vn < 0) {
        const bounce = -(1 + 0.35) * vn;
        state.velX += nx * bounce; state.velY += ny * bounce; state.velZ += nz * bounce;
        state.joltTime = 0.25;
        state.joltAmp = Math.min(1, Math.abs(vn) / 28 + 0.2);
      }
    }
  }

  state.totalTravel += Math.hypot(state.posX - prevX, state.posY - prevY, state.posZ - prevZ);
  state.cushionActive = cushionActive;
  state.gravPullX = gx; state.gravPullY = gy; state.gravPullZ = gz;
  state.gravMag = Math.hypot(gx, gy, gz);
  rotateByInverseQuat(gx, gy, gz, state.quat, _localVec);
  state.gravLocalX = _localVec.x; state.gravLocalY = _localVec.y; state.gravLocalZ = _localVec.z;
  state.speed = Math.hypot(state.velX, state.velY, state.velZ);
  state.nearestName = nearestName;
  state.nearestDistance = Number.isFinite(nearestDist) ? nearestDist : 0;
  state.nearestSurfaceDist = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : 0;
}
