import {
  rotateByInverseQuat,
  shapeRadialStick,
  smoothstep,
  stepSpring,
  writeHorizonQuaternion,
} from '../engine/orbitMath';
import type { ControlInput, ShipState, StarSystem, Vec3d } from './types';

export const V_SURFACE = 15;
export const V_INTERPLANETARY = 1900;
export const V_DEEP = 3800;
export const DEEP_DIST = 95000;
export const ONE_G = 14.0;
export const MAX_GRAV_G = 2.8;
export const MAX_GRAV_ACCEL = ONE_G * MAX_GRAV_G;
export const CUSHION_RATIO = 1.12;
export const STAR_HEAT_BAND = 120;
export const DRAG_ENGINE_ON = 1.45;
export const DRAG_ENGINE_OFF = 0.22;
export const MAX_PITCH_RAD = (78 * Math.PI) / 180;
export const MAX_BANK_RAD = (18 * Math.PI) / 180;
export const MAX_LEAD_YAW_RAD = (7.5 * Math.PI) / 180;
export const MAX_LEAD_PITCH_RAD = (5.0 * Math.PI) / 180;
export const YAW_RATE = 1.25;
export const PITCH_RATE = 1.05;

export function computeAdaptiveCruiseSpeed(nearestAltitude: number, radialDist: number): number {
  const near = smoothstep(25, 2200, Math.max(0, nearestAltitude));
  const midSpeed = V_SURFACE + (V_INTERPLANETARY - V_SURFACE) * near;
  const deepT = smoothstep(65000, DEEP_DIST, Math.max(0, radialDist));
  return midSpeed + (V_DEEP - midSpeed) * deepT;
}

export function createShipStateForSystem(system: StarSystem): ShipState {
  const s: ShipState = {
    posX: system.spawnPos.x,
    posY: system.spawnPos.y,
    posZ: system.spawnPos.z,
    velX: 0, velY: 0, velZ: 0, relSpeed: 0,
    yaw: system.spawnYaw, pitch: system.spawnPitch,
    bankAngle: 0, bankVel: 0,
    leadYaw: 0, leadYawVel: 0,
    leadPitch: 0, leadPitchVel: 0,
    quat: { x: 0, y: 0, z: 0, w: 1 },
    speed: 0, targetSpeed: V_SURFACE, throttleBlend: 0,
    gravPullX: 0, gravPullY: 0, gravPullZ: 0,
    gravMag: 0, gravG: 0,
    gravLocalX: 0, gravLocalY: 0, gravLocalZ: 0,
    nearestName: system.planets[0]?.name ?? system.name,
    nearestDistance: 0, nearestSurfaceDist: 0,
    cushionActive: false, starHeat: 0, engineOn: false,
    activeFrame: { bodyId: null, blend: 0, velX: 0, velY: 0, velZ: 0 },
    starLightDirX: -0.4, starLightDirY: 0.2, starLightDirZ: -0.85,
    starLightR: 0.85, starLightG: 0.92, starLightB: 1.0,
    starClass: system.stars[0]?.cls ?? 'BH',
  };
  writeHorizonQuaternion(s.yaw, s.pitch, 0, s.quat);
  return s;
}

const _stick = { x: 0, y: 0 };
const _spring = { value: 0, velocity: 0 };
const _local = { x: 0, y: 0, z: 0 };
const _bp: Vec3d = { x: 0, y: 0, z: 0 };
const _bv: Vec3d = { x: 0, y: 0, z: 0 };

export function stepFlightPhysics(
  state: ShipState,
  input: ControlInput,
  system: StarSystem,
  simTime: number,
  rawDt: number,
  freezeControls = false
): void {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (dt <= 0) return;

  if (freezeControls) {
    _stick.x = 0; _stick.y = 0;
  } else {
    shapeRadialStick(input.stickX, input.stickY, _stick);
  }
  state.engineOn = freezeControls ? false : input.engineOn;

  state.yaw -= _stick.x * YAW_RATE * dt;
  state.pitch = Math.max(-MAX_PITCH_RAD, Math.min(MAX_PITCH_RAD, state.pitch + _stick.y * PITCH_RATE * dt));

  stepSpring(state.bankAngle, state.bankVel, -_stick.x * MAX_BANK_RAD, 52, 11.5, dt, _spring);
  state.bankAngle = Math.max(-MAX_BANK_RAD, Math.min(MAX_BANK_RAD, _spring.value));
  state.bankVel = _spring.velocity;

  stepSpring(state.leadYaw, state.leadYawVel, -_stick.x * MAX_LEAD_YAW_RAD, 44, 10.5, dt, _spring);
  state.leadYaw = _spring.value; state.leadYawVel = _spring.velocity;
  stepSpring(state.leadPitch, state.leadPitchVel, _stick.y * MAX_LEAD_PITCH_RAD, 44, 10.5, dt, _spring);
  state.leadPitch = _spring.value; state.leadPitchVel = _spring.velocity;

  writeHorizonQuaternion(state.yaw, state.pitch, state.bankAngle, state.quat);

  const cosPitch = Math.cos(state.pitch);
  const fwdX = -Math.sin(state.yaw) * cosPitch;
  const fwdY = Math.sin(state.pitch);
  const fwdZ = -Math.cos(state.yaw) * cosPitch;

  let gx = 0; let gy = 0; let gz = 0;
  let nearestName = system.name;
  let nearestDist = Number.POSITIVE_INFINITY;
  let nearestSurf = Number.POSITIVE_INFINITY;
  let nearestStarDist = Number.POSITIVE_INFINITY;
  let starHeat = 0;
  let cushionActive = false;

  // Co-moving SOI candidate
  let soiBodyId: string | null = null;
  let soiBlendTarget = 0;
  let soiVx = 0; let soiVy = 0; let soiVz = 0;

  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i];
    st.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX;
    const dy = _bp.y - state.posY;
    const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - st.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = st.name; }
    if (dist < nearestStarDist && dist > 1) {
      nearestStarDist = dist;
      const inv = 1 / dist;
      state.starLightDirX = dx * inv; state.starLightDirY = dy * inv; state.starLightDirZ = dz * inv;
      state.starLightR = st.lightColor[0]; state.starLightG = st.lightColor[1]; state.starLightB = st.lightColor[2];
      state.starClass = st.cls;
    }
    if (dist > 1) {
      const mu = 2.8e7 * st.mass;
      const accel = Math.min(MAX_GRAV_ACCEL, mu / (dist * dist + st.radius * st.radius * 0.25));
      const inv = 1 / dist;
      gx += dx * inv * accel; gy += dy * inv * accel; gz += dz * inv * accel;
    }
    // Gentle outward buoyancy & heat glow inside 120 u of a star surface
    if (surf < STAR_HEAT_BAND) {
      const h = Math.max(0, Math.min(1, 1 - surf / STAR_HEAT_BAND));
      starHeat = Math.max(starHeat, h);
      const inv = dist > 0.001 ? 1 / dist : 0;
      const push = (18 + h * 110) * h;
      gx -= dx * inv * push; gy -= dy * inv * push; gz -= dz * inv * push;
      if (surf < 18) {
        cushionActive = true;
        const safeD = st.radius + 18;
        state.posX = _bp.x - dx * inv * safeD;
        state.posY = _bp.y - dy * inv * safeD;
        state.posZ = _bp.z - dz * inv * safeD;
      }
    }
  }

  if (system.blackHole) {
    const bh = system.blackHole;
    bh.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX; const dy = _bp.y - state.posY; const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - bh.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = bh.name; }
    state.starClass = 'BH';
    state.starLightR = 1.0; state.starLightG = 0.78; state.starLightB = 0.48;
    if (dist > 1) {
      const accel = Math.min(MAX_GRAV_ACCEL, 4.5e7 / (dist * dist + bh.radius * bh.radius * 0.5));
      const inv = 1 / dist;
      gx += dx * inv * accel; gy += dy * inv * accel; gz += dz * inv * accel;
    }
    if (surf < 160) {
      cushionActive = true;
      const inv = dist > 0.001 ? 1 / dist : 0;
      const safeD = bh.radius + 160;
      state.posX = _bp.x - dx * inv * safeD;
      state.posY = _bp.y - dy * inv * safeD;
      state.posZ = _bp.z - dz * inv * safeD;
    }
  }

  for (let i = 0; i < system.planets.length; i++) {
    const pl = system.planets[i];
    pl.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX; const dy = _bp.y - state.posY; const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - pl.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = pl.name; }
    if (dist < pl.soiRadius && dist > 0.1) {
      const accel = Math.min(MAX_GRAV_ACCEL * 0.75, (pl.mass * 0.45) / (dist * dist + pl.radius * pl.radius * 0.3));
      const inv = 1 / dist;
      gx += dx * inv * accel; gy += dy * inv * accel; gz += dz * inv * accel;

      const t = 1 - smoothstep(pl.soiRadius * 0.45, pl.soiRadius, dist);
      if (t > soiBlendTarget) {
        soiBlendTarget = t;
        soiBodyId = pl.id;
        pl.getVelocity(simTime, _bv);
        soiVx = _bv.x; soiVy = _bv.y; soiVz = _bv.z;
      }
    }
  }

  // Clamp total gravity to <= 2.8 G
  const rawGMag = Math.hypot(gx, gy, gz);
  if (rawGMag > MAX_GRAV_ACCEL) {
    const s = MAX_GRAV_ACCEL / rawGMag;
    gx *= s; gy *= s; gz *= s;
  }

  // Blend ship gently into active planetary SOI co-moving orbital frame
  const f = state.activeFrame;
  const fRate = 1 - Math.exp(-3.2 * dt);
  f.blend += (soiBlendTarget - f.blend) * fRate;
  if (soiBodyId) {
    f.bodyId = soiBodyId;
    f.velX += (soiVx - f.velX) * fRate;
    f.velY += (soiVy - f.velY) * fRate;
    f.velZ += (soiVz - f.velZ) * fRate;
  } else if (f.blend < 0.01) {
    f.bodyId = null; f.blend = 0; f.velX = 0; f.velY = 0; f.velZ = 0;
  }

  const alt = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : DEEP_DIST;
  const radialDist = Math.hypot(state.posX, state.posY, state.posZ);
  const targetSpd = computeAdaptiveCruiseSpeed(alt, radialDist);
  state.targetSpeed = targetSpd;
  state.throttleBlend += ((state.engineOn ? 1 : 0) - state.throttleBlend) * (1 - Math.exp(-5.0 * dt));

  const damp = Math.exp(-(state.engineOn ? DRAG_ENGINE_ON : DRAG_ENGINE_OFF) * dt);
  const gain = state.engineOn ? 1 - damp : 0;
  state.velX = state.velX * damp + fwdX * targetSpd * gain + gx * dt;
  state.velY = state.velY * damp + fwdY * targetSpd * gain + gy * dt;
  state.velZ = state.velZ * damp + fwdZ * targetSpd * gain + gz * dt;

  // Carry ship with planet's orbital velocity when inside SOI frame
  state.posX += (state.velX + f.velX * f.blend) * dt;
  state.posY += (state.velY + f.velY * f.blend) * dt;
  state.posZ += (state.velZ + f.velZ * f.blend) * dt;

  // Non-lethal planetary hover cushion at 1.12 * R
  for (let i = 0; i < system.planets.length; i++) {
    const pl = system.planets[i];
    pl.getPosition(simTime, _bp);
    const minDist = pl.radius * CUSHION_RATIO;
    const rx = state.posX - _bp.x; const ry = state.posY - _bp.y; const rz = state.posZ - _bp.z;
    const dist = Math.hypot(rx, ry, rz);
    if (dist < minDist) {
      cushionActive = true;
      const inv = dist > 0.0001 ? 1 / dist : 0;
      const nx = dist > 0.0001 ? rx * inv : 0;
      const ny = dist > 0.0001 ? ry * inv : 1;
      const nz = dist > 0.0001 ? rz * inv : 0;
      state.posX = _bp.x + nx * minDist;
      state.posY = _bp.y + ny * minDist;
      state.posZ = _bp.z + nz * minDist;
      const vn = state.velX * nx + state.velY * ny + state.velZ * nz;
      if (vn < 0) {
        state.velX -= nx * vn * 1.18; state.velY -= ny * vn * 1.18; state.velZ -= nz * vn * 1.18;
      }
      if (minDist - pl.radius < nearestSurf) { nearestSurf = minDist - pl.radius; nearestDist = minDist; nearestName = pl.name; }
    }
  }

  state.starHeat = starHeat;
  state.cushionActive = cushionActive;
  state.gravPullX = gx; state.gravPullY = gy; state.gravPullZ = gz;
  state.gravMag = Math.hypot(gx, gy, gz);
  state.gravG = state.gravMag / ONE_G;
  rotateByInverseQuat(gx, gy, gz, state.quat, _local);
  state.gravLocalX = _local.x; state.gravLocalY = _local.y; state.gravLocalZ = _local.z;
  state.speed = Math.hypot(state.velX, state.velY, state.velZ);
  state.relSpeed = state.speed;
  state.nearestName = nearestName;
  state.nearestDistance = Number.isFinite(nearestDist) ? nearestDist : 0;
  state.nearestSurfaceDist = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : 0;
}
